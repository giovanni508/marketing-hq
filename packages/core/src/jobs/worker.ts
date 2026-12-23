import type { Id, Job, JobKind, JsonValue } from '../contracts/index.ts';
import { DEFAULT_LEASE_SECONDS } from '../contracts/index.ts';
import { ClaudeLimitError } from '../executor/limit.ts';
import type { JobQueue } from './queue.ts';

export interface JobHandlerContext {
  workspaceId: Id;
  deviceId: Id;
  userId: Id;
  /** Scatta con lo Stop, con l'annullamento del job o se il lease è andato perso. */
  signal: AbortSignal;
  /** Collega al job la run appena nata (`job_queue.run_id`), così chi ha lanciato la vede. */
  attachRun?: (runId: Id) => Promise<void>;
}

export type JobHandler = (job: Job, ctx: JobHandlerContext) => Promise<JsonValue | undefined>;

/** L'handler decide che il job non va eseguito (es. agente spento nel frattempo): si chiude come completato, con il motivo. */
export class JobSkipped extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'JobSkipped';
  }
}

/** Non è ancora ora (es. un SMS approvato di sera): il job torna in coda per quel momento, senza consumare un tentativo. */
export class JobPostponed extends Error {
  readonly until: string;
  constructor(message: string, until: string) {
    super(message);
    this.name = 'JobPostponed';
    this.until = until;
  }
}

/**
 * L'handler ha già chiuso il job per conto suo (es. `submit_telegram_transcript` consegna il testo e chiude la
 * trascrizione nello stesso passo): il worker non lo completa né lo fallisce una seconda volta.
 */
export class JobClosedByHandler extends Error {
  constructor(message = 'job chiuso dal gestore') {
    super(message);
    this.name = 'JobClosedByHandler';
  }
}

export interface WorkerOptions {
  queue: JobQueue;
  workspaceId: Id;
  deviceId: Id;
  userId: Id;
  /** Connettori funzionanti su questo computer (da `connector_status`). Valutati a ogni tick. */
  capabilities: () => string[] | Promise<string[]>;
  handlers: Partial<Record<JobKind, JobHandler>>;
  leaseSeconds?: number;
  /** Ogni quanto rinnovare il lease (default: un terzo del lease). */
  heartbeatEveryMs?: number;
  pollEveryMs?: number;
  /** Job in parallelo su questo computer (default 1; l'architettura suggerisce fino a 3). */
  concurrency?: number;
  /** Secondi di attesa prima del nuovo tentativo di un job fallito. */
  retryInSeconds?: number;
  onError?: (error: unknown, job?: Job) => void;
}

/**
 * Worker: prende job dalla coda condivisa ed esegue solo quelli per cui questo computer ha i
 * connettori richiesti (il filtro è nel `claim_job`: `required_capabilities ⊆ capacità`).
 * Rinnova il lease mentre lavora; se il lease è perso o il job annullato, ferma il lavoro.
 */
export class Worker {
  private readonly o: WorkerOptions;
  private readonly running = new Map<Id, AbortController>();
  private timer: ReturnType<typeof setTimeout> | null = null;
  private stopped = true;

  constructor(options: WorkerOptions) {
    this.o = options;
  }

  get activeJobs(): Id[] {
    return [...this.running.keys()];
  }

  /** Ferma il lavoro di un job in corso (Stop dalla consolle). */
  abortJob(jobId: Id): boolean {
    const c = this.running.get(jobId);
    c?.abort();
    return Boolean(c);
  }

  /** Un giro: prende fino a `concurrency` job e li esegue. Restituisce i job completati in questo giro. */
  async tick(): Promise<Job[]> {
    const capacity = (this.o.concurrency ?? 1) - this.running.size;
    const started: Array<Promise<Job | null>> = [];
    for (let i = 0; i < capacity; i++) {
      const caps = await this.o.capabilities();
      const job = await this.o.queue.claimNext(this.o.deviceId, caps, {
        leaseSeconds: this.o.leaseSeconds ?? DEFAULT_LEASE_SECONDS,
        actor: { type: 'person', userId: this.o.userId },
      });
      if (!job) break;
      started.push(this.execute(job));
    }
    return (await Promise.all(started)).filter((j): j is Job => j !== null);
  }

  /** Avvia il ciclo di polling. */
  start(): void {
    if (!this.stopped) return;
    this.stopped = false;
    const loop = async () => {
      if (this.stopped) return;
      try {
        await this.tick();
      } catch (e) {
        this.o.onError?.(e);
      }
      if (!this.stopped) this.timer = setTimeout(loop, this.o.pollEveryMs ?? 5000);
    };
    void loop();
  }

  /** Ferma il ciclo; i job in corso vengono interrotti (torneranno in coda alla scadenza del lease). */
  stop(): void {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    for (const c of this.running.values()) c.abort();
  }

  private async execute(job: Job): Promise<Job | null> {
    const { queue, deviceId } = this.o;
    const controller = new AbortController();
    this.running.set(job.id, controller);
    const lease = this.o.leaseSeconds ?? DEFAULT_LEASE_SECONDS;
    const every = this.o.heartbeatEveryMs ?? Math.max(1000, (lease * 1000) / 3);
    let leaseLost = false;
    // Il heartbeat restituisce gli id rinnovati: se questo job non c'è (annullato o lease perso), si ferma
    // solo lui, anche quando sullo stesso computer girano altri job.
    const hb = setInterval(() => {
      queue
        .heartbeatJobs(deviceId, lease)
        .then((ids) => {
          if (!ids.includes(job.id)) {
            leaseLost = true;
            controller.abort();
          }
        })
        .catch((e) => this.o.onError?.(e, job));
    }, every);

    try {
      const handler = this.o.handlers[job.kind];
      if (!handler)
        throw new Error(
          `nessun esecutore per i job "${job.kind}" su questo computer: resta in coda per altri computer`,
        );
      await queue.start(job.id, deviceId);
      const result = await handler(job, {
        workspaceId: this.o.workspaceId,
        deviceId,
        userId: this.o.userId,
        signal: controller.signal,
        attachRun: async (runId) => {
          await queue.start(job.id, deviceId, runId);
        },
      });
      if (leaseLost) return null; // job annullato o lease perso: non si completa
      return await queue.complete(job.id, deviceId, result ?? null);
    } catch (e) {
      if (leaseLost) return null;
      if (e instanceof JobClosedByHandler) return null;
      if (e instanceof JobSkipped) {
        return await queue.complete(job.id, deviceId, { skipped: e.message });
      }
      const message = (e as Error).message;
      try {
        if (e instanceof ClaudeLimitError)
          return await queue.postpone(job.id, deviceId, {
            reason: message,
            until: e.limit.until,
            pauseDevice: e.limit.allModels,
          });
        if (e instanceof JobPostponed)
          return await queue.postpone(job.id, deviceId, {
            reason: message,
            until: e.until,
            pauseDevice: false,
          });
        return await queue.fail(job.id, deviceId, message, this.o.retryInSeconds ?? 60);
      } catch (e2) {
        this.o.onError?.(e2, job);
        return null;
      }
    } finally {
      clearInterval(hb);
      this.running.delete(job.id);
    }
  }
}
