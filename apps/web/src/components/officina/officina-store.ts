import type { ChatMessage, RunEvent, RunLive } from '@hq/core/browser';
import { type DataSource, OFFICINA_MAX_EVENTS, OFFICINA_MAX_RUNS } from '../../data/source.ts';
import type { Id, PlanRunView, RunView } from '../../data/types.ts';
import { type OfficinaView, officinaView, slimRunEvent } from '../../lib/officina.ts';

/**
 * Mette insieme ciò che serve all'Officina (run, eventi, testo dal vivo, chat, piani) e ricalcola il racconto al
 * massimo una volta ogni 150 ms. Sta fuori da React per poterlo provare; il componente usa `useOfficina`.
 */
export interface OfficinaState {
  view: OfficinaView;
  loading: boolean;
  error: string | null;
}

export const OFFICINA_EVERY_MS = 150;
/** Ogni quanto si ricalcola senza novità, per le righe di attesa. */
const CLOCK_MS = 5_000;
/** L'ultima riga di una run si scrive dopo la chiusura: si rilegge un attimo dopo (decisione 506). */
export const OFFICINA_AFTER_END_MS = 1_500;
const DAY_MS = 24 * 3600_000;
const CHAT_CHANNELS = 8;

const EMPTY: OfficinaView = { benches: [], waiting: [], finished: [], talk: [] };
export const OFFICINA_LOADING: OfficinaState = { view: EMPTY, loading: true, error: null };

const active = (r: RunView): boolean => r.run.status === 'running' || r.run.status === 'queued';

/** Esegue `job` una volta per volta; le richieste arrivate nel frattempo valgono un solo altro giro. */
function coalesced(job: () => Promise<void>): () => void {
  let running = false;
  let again = false;
  const run = async () => {
    if (running) {
      again = true;
      return;
    }
    running = true;
    do {
      again = false;
      await job().catch(() => undefined);
    } while (again);
    running = false;
  };
  return () => void run();
}

export class OfficinaStore {
  private state: OfficinaState = OFFICINA_LOADING;
  private readonly listeners = new Set<() => void>();
  private runs: RunView[] = [];
  private plans: PlanRunView[] = [];
  private messages: ChatMessage[] = [];
  private readonly events = new Map<string, RunEvent>();
  private readonly live = new Map<Id, RunLive>();
  /** L'orario di chi scrive, per scartare un messaggio arrivato fuori ordine. */
  private readonly sentAt = new Map<Id, string>();
  /** Run di cui si è già chiesto lo storico. */
  private readonly read = new Set<Id>();
  /** Run sconosciute già viste passare: non si richiede la lista a ogni loro evento. */
  private readonly asked = new Set<Id>();
  private offs: Array<() => void> = [];
  private readonly timers = new Set<ReturnType<typeof setTimeout>>();
  private pending: ReturnType<typeof setTimeout> | null = null;
  private clock: ReturnType<typeof setInterval> | null = null;
  private emittedAt = 0;
  private started = false;

  private readonly ds: DataSource;
  private readonly ws: Id;

  constructor(ds: DataSource, ws: Id) {
    this.ds = ds;
    this.ws = ws;
  }

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  readonly getState = (): OfficinaState => this.state;

  start(): void {
    if (this.started) return;
    this.started = true;
    const { ds, ws } = this;
    this.offs = [
      ds.subscribeOfficina(ws, {
        event: (e) => this.onEvent(e),
        live: (l) => this.onLive(l),
        resync: () => this.resync(),
      }),
      ds.subscribe(ws, 'runs', () => this.refreshRuns()),
      ds.subscribe(ws, 'chat', () => this.refreshChat()),
    ];
    this.clock = setInterval(() => {
      if (this.state.view.benches.length) this.emit();
    }, CLOCK_MS);
    this.resync();
  }

  stop(): void {
    this.started = false;
    for (const off of this.offs) off();
    this.offs = [];
    for (const t of this.timers) clearTimeout(t);
    this.timers.clear();
    if (this.pending) clearTimeout(this.pending);
    this.pending = null;
    if (this.clock) clearInterval(this.clock);
    this.clock = null;
  }

  private onEvent(e: RunEvent): void {
    if (!this.started || this.events.has(e.id)) return;
    this.events.set(e.id, slimRunEvent(e));
    this.discover(e.runId);
    this.emit();
  }

  private onLive(l: RunLive): void {
    if (!this.started) return;
    if ((this.sentAt.get(l.runId) ?? '') > l.at) return;
    this.sentAt.set(l.runId, l.at);
    // l'ora di arrivo: l'orologio del computer che scrive può essere sbagliato, quello di qui è quello di «adesso»
    this.live.set(l.runId, { ...l, at: this.ds.now().toISOString() });
    this.discover(l.runId);
    this.emit();
  }

  /** Una run nata da poco: si rilegge la lista, una volta. */
  private discover(runId: Id): void {
    if (this.asked.has(runId) || this.runs.some((r) => r.run.id === runId)) return;
    this.asked.add(runId);
    this.refreshRuns();
  }

  /** Aggancio o caduta di rete: si rilegge tutto, storico compreso. */
  private resync(): void {
    if (!this.started) return;
    this.read.clear();
    this.refreshRuns();
    this.refreshChat();
  }

  private readonly refreshRuns = coalesced(async () => {
    if (!this.started) return;
    try {
      const [runs, plans] = await Promise.all([this.ds.listRuns(this.ws), this.ds.listPlanRuns(this.ws)]);
      if (!this.started) return;
      const ended = this.runs
        .filter((r) => r.run.status === 'running')
        .map((r) => r.run.id)
        .filter((id) => runs.some((r) => r.run.id === id && !active(r)));
      const stamp = (list: RunView[]) => list.map((r) => `${r.run.id}:${r.run.status}`).join();
      // una run nata o cambiata porta di solito un messaggio in chat (i passi di un piano li scrive il database)
      if (stamp(runs) !== stamp(this.runs)) this.refreshChat();
      this.runs = runs;
      this.plans = plans;
      if (ended.length) this.later(() => void this.readEvents(ended), OFFICINA_AFTER_END_MS);
      const missing = this.relevant().filter((id) => !this.read.has(id));
      await this.readEvents(missing);
      this.set({ loading: false, error: null });
    } catch (e) {
      this.set({
        loading: false,
        error: e instanceof Error ? e.message : 'Non riesco a leggere l’Officina.',
      });
      throw e;
    }
  });

  private readonly refreshChat = coalesced(async () => {
    if (!this.started) return;
    const channels = await this.ds.listChatChannels(this.ws);
    const since = this.ds.now().getTime() - DAY_MS;
    const keys = channels
      .filter((c) => c.lastMessageAt && Date.parse(c.lastMessageAt) >= since)
      .sort((a, b) => (b.lastMessageAt ?? '').localeCompare(a.lastMessageAt ?? ''))
      .slice(0, CHAT_CHANNELS)
      .map((c) => c.channel.key);
    const pages = await Promise.all(keys.map((key) => this.ds.listChatMessages(this.ws, key, { limit: 50 })));
    if (!this.started) return;
    this.messages = pages.flatMap((p) => p.messages);
    this.emit();
  });

  /** Le run di cui servono gli eventi: quelle al lavoro e quelle finite nelle ultime 24 ore. */
  private relevant(): Id[] {
    const since = this.ds.now().getTime() - DAY_MS;
    return this.runs
      .filter(
        (r) =>
          r.run.status === 'running' ||
          (r.run.status !== 'queued' && Date.parse(r.run.finishedAt ?? r.run.createdAt) >= since),
      )
      .sort((a, b) => Number(active(b)) - Number(active(a)) || b.run.createdAt.localeCompare(a.run.createdAt))
      .slice(0, OFFICINA_MAX_RUNS)
      .map((r) => r.run.id);
  }

  private async readEvents(ids: Id[]): Promise<void> {
    if (!this.started || ids.length === 0) return;
    for (const id of ids) this.read.add(id);
    try {
      const events = await this.ds.listRunEventsOf(this.ws, ids);
      if (!this.started) return;
      for (const e of events) this.events.set(e.id, e);
      this.trim();
      this.emit();
    } catch (e) {
      // si richiedono al prossimo giro
      for (const id of ids) this.read.delete(id);
      throw e;
    }
  }

  /** Una giornata lunga non deve far crescere la memoria senza fine. */
  private trim(): void {
    const extra = this.events.size - OFFICINA_MAX_RUNS * OFFICINA_MAX_EVENTS;
    if (extra <= 0) return;
    for (const id of [...this.events.keys()].slice(0, extra)) this.events.delete(id);
  }

  private later(job: () => void, ms: number): void {
    const t = setTimeout(() => {
      this.timers.delete(t);
      job();
    }, ms);
    this.timers.add(t);
  }

  private set(patch: Partial<OfficinaState>): void {
    this.state = { ...this.state, ...patch };
    this.emit();
  }

  private emit(): void {
    if (!this.started || this.pending) return;
    const wait = Math.max(0, this.emittedAt + OFFICINA_EVERY_MS - Date.now());
    this.pending = setTimeout(() => {
      this.pending = null;
      this.emittedAt = Date.now();
      this.state = {
        ...this.state,
        view: officinaView({
          runs: this.runs,
          events: [...this.events.values()],
          live: [...this.live.values()],
          messages: this.messages,
          plans: this.plans,
          now: this.ds.now(),
        }),
      };
      for (const l of this.listeners) l();
    }, wait);
  }
}
