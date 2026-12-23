import { makeEvent } from '../bus/event-bus.ts';
import {
  DEFAULT_LEASE_SECONDS,
  type EventBus,
  type Id,
  type Job,
  type JobQueueRepository,
  type JsonValue,
} from '../contracts/index.ts';

export type EnqueueInput = Parameters<JobQueueRepository['enqueue']>[0];

export interface JobQueueDeps {
  jobs: JobQueueRepository;
  bus?: EventBus;
  now?: () => Date;
}

/**
 * Client della coda condivisa: claim atomico con lease (`claim_job`), heartbeat, completamento,
 * fallimento con retry e annullamento. Pubblica `job.claimed`, `job.completed` e `job.failed` sul bus.
 */
export class JobQueue {
  private readonly jobs: JobQueueRepository;
  private readonly bus: EventBus | undefined;
  private readonly now: () => Date;

  constructor(deps: JobQueueDeps) {
    this.jobs = deps.jobs;
    this.bus = deps.bus;
    this.now = deps.now ?? (() => new Date());
  }

  /** Accoda un job. Con `dedupeKey` già presente restituisce null (nessun doppione). */
  enqueue(input: EnqueueInput): Promise<Job | null> {
    return this.jobs.enqueue(input);
  }

  /** Prende il prossimo job eseguibile con le capacità di questo computer, oppure null. */
  async claimNext(
    deviceId: Id,
    capabilities: string[],
    options: { leaseSeconds?: number; actor?: { type: 'person'; userId: Id } } = {},
  ): Promise<Job | null> {
    const job = await this.jobs.claim(deviceId, capabilities, options.leaseSeconds ?? DEFAULT_LEASE_SECONDS);
    if (job && this.bus) {
      await this.bus.publish(
        makeEvent(
          'job.claimed',
          job.workspaceId,
          options.actor ?? { type: 'system' },
          {
            jobId: job.id,
            kind: job.kind,
            deviceId,
            leaseUntil: job.leaseUntil ?? this.now().toISOString(),
            attempt: job.attempts,
          },
          this.now(),
        ),
      );
    }
    return job;
  }

  heartbeat(deviceId: Id, leaseSeconds = DEFAULT_LEASE_SECONDS): Promise<number> {
    return this.jobs.heartbeat(deviceId, leaseSeconds);
  }

  /** Rinnova i lease e restituisce gli id dei job ancora in carico a questo computer. */
  heartbeatJobs(deviceId: Id, leaseSeconds = DEFAULT_LEASE_SECONDS): Promise<Id[]> {
    return this.jobs.heartbeatJobs(deviceId, leaseSeconds);
  }

  start(jobId: Id, deviceId: Id, runId: Id | null = null): Promise<Job> {
    return this.jobs.start(jobId, deviceId, runId);
  }

  async complete(jobId: Id, deviceId: Id, result?: JsonValue): Promise<Job> {
    const job = await this.jobs.complete(jobId, deviceId, result);
    await this.bus?.publish(
      makeEvent(
        'job.completed',
        job.workspaceId,
        { type: 'system' },
        { jobId, kind: job.kind, deviceId },
        this.now(),
      ),
    );
    return job;
  }

  /** Fallisce un job: con tentativi residui torna in coda con backoff, altrimenti resta `failed`. */
  async fail(jobId: Id, deviceId: Id, error: string, retryInSeconds = 60): Promise<Job> {
    const job = await this.jobs.fail(jobId, deviceId, error, retryInSeconds);
    await this.bus?.publish(
      makeEvent(
        'job.failed',
        job.workspaceId,
        { type: 'system' },
        { jobId, kind: job.kind, deviceId, error, willRetry: job.status === 'queued' },
        this.now(),
      ),
    );
    return job;
  }

  /** È finito il limite di Claude: il job torna in coda per quell'ora, senza consumare un tentativo. */
  postpone(
    jobId: Id,
    deviceId: Id,
    input: { reason: string; until: string; pauseDevice: boolean },
  ): Promise<Job> {
    return this.jobs.postpone(jobId, deviceId, input);
  }

  cancel(jobId: Id): Promise<Job> {
    return this.jobs.cancel(jobId);
  }

  /** Chiude i job che nessun computer ha preso (vedi `JobQueueRepository.expireUnclaimed`). */
  expireUnclaimed(workspaceId: Id, maxAgeSeconds?: number): Promise<Job[]> {
    return this.jobs.expireUnclaimed(workspaceId, maxAgeSeconds);
  }

  /** Rimette in coda i job con lease scaduto (anche `claim_job` lo fa da solo). */
  releaseExpiredLeases(): Promise<number> {
    return this.jobs.releaseExpiredLeases();
  }
}
