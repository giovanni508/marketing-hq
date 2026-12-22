import type { ChatMessage, RunEvent, RunLive } from '@hq/core/browser';
import { type DataSource, OFFICINA_MAX_EVENTS, OFFICINA_MAX_RUNS } from '../../data/source.ts';
import type { Id, PlanRunView, RunView } from '../../data/types.ts';
import { type OfficinaView, officinaView, slimRunEvent } from '../../lib/officina.ts';

/**
 * Mette insieme ciò che serve all'Officina (run, eventi, testo dal vivo, chat, piani) e ricalcola il racconto al
 * massimo una volta ogni 150 ms. Sta fuori da React per poterlo provare; il componente usa `useOfficina`.
 *
 * I messaggi dal vivo può mandarli chiunque operi nell'agenzia: valgono solo per una run al lavoro che è nella lista
 * letta dal server, non fanno rileggere la lista a raffica e non restano in memoria.
 */
export interface OfficinaState {
  view: OfficinaView;
  loading: boolean;
  error: string | null;
}

export const OFFICINA_EVERY_MS = 150;
/** Ogni quanto si ricalcola senza novità, per le frasi che scadono da sole. */
const CLOCK_MS = 4_000;
/** Per quanto si continua a ricalcolare quando al banco non c'è nessuno: qualche riga arriva dopo un attimo. */
const TAIL_MS = 15_000;
/** L'ultima riga di una run si scrive dopo la chiusura: si rilegge un attimo dopo (decisione 506). */
export const OFFICINA_AFTER_END_MS = 1_500;
/** Pausa tra due riletture uguali (di più se l'ultima non è riuscita), e attesa prima di riprovare da soli. */
const READ_GAP_MS = 500;
const READ_FAILED_GAP_MS = 2_000;
const READ_RETRY_MS = 10_000;
/** Una run che non è nella lista: la si cerca subito, poi al massimo ogni tanto. */
const LOOKUP_MS = 10_000;
/** Due messaggi dal vivo arrivati quasi insieme possono essersi scambiati di posto. */
const REORDER_MS = 2_000;
/** Da quanto dev'essere finita una run perché la sua lettura sia definitiva. */
const SETTLED_MS = 2 * 60_000;
const DAY_MS = 24 * 3600_000;
const CHAT_CHANNELS = 8;
/** Run non ancora nella lista di cui si tiene qualcosa da parte. */
const UNKNOWN_MAX = 20;

const EMPTY: OfficinaView = { benches: [], waiting: [], finished: [], talk: [] };
export const OFFICINA_LOADING: OfficinaState = { view: EMPTY, loading: true, error: null };

const active = (r: RunView): boolean => r.run.status === 'running' || r.run.status === 'queued';

/**
 * Una lettura per volta, con una pausa tra l'una e l'altra: le richieste arrivate nel frattempo valgono un solo altro
 * giro. Se non riesce, riprova da sola.
 */
class Reading {
  private readonly job: () => Promise<void>;
  private timer: ReturnType<typeof setTimeout> | null = null;
  /** Quando serve la prossima lettura, chiesta anche mentre un'altra è in corso. */
  private due = Number.POSITIVE_INFINITY;
  /** Prima di quando non si rilegge. */
  private from = 0;
  private busy = false;
  private open = false;

  constructor(job: () => Promise<void>) {
    this.job = job;
  }

  /** Chiede una lettura, tra `wait` ms o prima se qualcun altro ha più fretta. */
  ask(wait = 0): void {
    if (!this.open) return;
    this.due = Math.min(this.due, Date.now() + wait);
    if (this.busy) return;
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.run(), Math.max(this.due, this.from) - Date.now());
  }

  start(): void {
    this.open = true;
  }

  stop(): void {
    this.open = false;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.due = Number.POSITIVE_INFINITY;
  }

  private async run(): Promise<void> {
    this.timer = null;
    this.busy = true;
    this.due = Number.POSITIVE_INFINITY;
    const failed = await this.job().then(
      () => false,
      () => true,
    );
    this.busy = false;
    this.from = Date.now() + (failed ? READ_FAILED_GAP_MS : READ_GAP_MS);
    if (failed) this.ask(READ_RETRY_MS);
    else if (this.due < Number.POSITIVE_INFINITY) this.ask(this.due - Date.now());
  }
}

/** Ciò che è arrivato di una run, oltre alla sua riga nella lista. */
interface Heard {
  events: Map<Id, RunEvent>;
  live: RunLive | null;
  /** L'orario di chi ha scritto l'ultimo messaggio dal vivo. */
  sentAt: number;
  /** Quando è arrivata l'ultima novità, sull'orologio di qui; 0 se mai. */
  at: number;
}

export class OfficinaStore {
  private state: OfficinaState = OFFICINA_LOADING;
  private readonly listeners = new Set<() => void>();
  private runs: RunView[] = [];
  private plans: PlanRunView[] = [];
  private readonly heard = new Map<Id, Heard>();
  /** Le ultime battute di ogni canale, con l'ora dell'ultima: un canale fermo non si rilegge. */
  private readonly chat = new Map<string, { last: string; messages: ChatMessage[] }>();
  /** Run di cui si è letto lo storico, e quelle finite per cui non serve più rileggerlo. */
  private readonly read = new Set<Id>();
  private readonly settled = new Set<Id>();
  /** Si sta cercando una run che non è nella lista; e quando la si è cercata l'ultima volta. */
  private looking = false;
  private lookedAt = Number.NEGATIVE_INFINITY;
  private offs: Array<() => void> = [];
  private readonly timers = new Set<ReturnType<typeof setTimeout>>();
  private pending: ReturnType<typeof setTimeout> | null = null;
  private clock: ReturnType<typeof setInterval> | null = null;
  private emittedAt = 0;
  private changedAt = 0;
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
    this.runsReading.start();
    this.chatReading.start();
    const { ds, ws } = this;
    this.offs = [
      ds.subscribeOfficina(ws, {
        event: (e) => this.onEvent(e),
        live: (l) => this.onLive(l),
        resync: () => this.resync(),
      }),
      ds.subscribe(ws, 'runs', () => this.runsReading.ask()),
      // decidere una bozza non cambia la sua run: chi aspetta l'ok si sa da qui
      ds.subscribe(ws, 'drafts', () => this.runsReading.ask()),
      ds.subscribe(ws, 'chat', () => this.chatReading.ask()),
    ];
    this.clock = setInterval(() => {
      if (this.state.view.benches.length || Date.now() - this.changedAt < TAIL_MS) this.emit();
    }, CLOCK_MS);
    this.resync();
  }

  stop(): void {
    this.started = false;
    for (const off of this.offs) off();
    this.offs = [];
    this.runsReading.stop();
    this.chatReading.stop();
    for (const t of this.timers) clearTimeout(t);
    this.timers.clear();
    if (this.pending) clearTimeout(this.pending);
    this.pending = null;
    if (this.clock) clearInterval(this.clock);
    this.clock = null;
  }

  private nowMs(): number {
    return this.ds.now().getTime();
  }

  // ---------------------------------------------------------------- ciò che arriva
  private onEvent(e: RunEvent): void {
    if (!this.started) return;
    const h = this.about(e.runId);
    if (!h || h.events.has(e.id)) return;
    h.events.set(e.id, slimRunEvent(e));
    h.at = this.nowMs();
    this.cap(h);
    this.changed();
  }

  private onLive(l: RunLive): void {
    if (!this.started) return;
    const h = this.about(l.runId);
    if (!h) return;
    const now = this.nowMs();
    const sentAt = Date.parse(l.at);
    // scritto prima ma arrivato subito dopo: si sono scambiati di posto. Più tardi invece vale: un orario sbagliato, o
    // falso, non deve zittire chi scrive davvero
    if (h.live && sentAt < h.sentAt && now - h.at < REORDER_MS) return;
    h.sentAt = sentAt;
    h.at = now;
    // l'ora di arrivo: l'orologio del computer che scrive può essere sbagliato, quello di qui è quello di «adesso»
    h.live = { ...l, at: new Date(now).toISOString() };
    this.changed();
  }

  /** Dove mettere ciò che arriva di una run; null se non c'è più posto per run che la lista non conosce. */
  private about(runId: Id): Heard | null {
    const known = this.runs.some((r) => r.run.id === runId);
    if (!known) this.lookFor();
    let h = this.heard.get(runId);
    if (!h) {
      if (!known && this.heard.size >= OFFICINA_MAX_RUNS + UNKNOWN_MAX) return null;
      h = { events: new Map(), live: null, sentAt: 0, at: 0 };
      this.heard.set(runId, h);
    }
    return h;
  }

  /** Una run nata da poco: si rilegge la lista, ma non a ogni suo messaggio. */
  private lookFor(): void {
    this.looking = true;
    this.runsReading.ask(Math.max(0, this.lookedAt + LOOKUP_MS - Date.now()));
  }

  // ---------------------------------------------------------------- ciò che si legge
  /** Aggancio o caduta di rete: si rilegge tutto, tranne lo storico delle run già chiuse. */
  private resync(): void {
    if (!this.started) return;
    for (const id of this.read) if (!this.settled.has(id)) this.read.delete(id);
    this.runsReading.ask();
    this.chatReading.ask();
  }

  private readonly runsReading = new Reading(async () => {
    if (this.looking) this.lookedAt = Date.now();
    this.looking = false;
    try {
      const [runs, plans] = await Promise.all([this.ds.listRuns(this.ws), this.ds.listPlanRuns(this.ws)]);
      if (!this.started) return;
      const ended = this.runs
        .filter((r) => r.run.status === 'running')
        .map((r) => r.run.id)
        .filter((id) => runs.some((r) => r.run.id === id && !active(r)));
      const stamp = (list: RunView[]) => list.map((r) => `${r.run.id}:${r.run.status}`).join();
      // una run nata o cambiata porta di solito un messaggio in chat (i passi di un piano li scrive il database)
      if (stamp(runs) !== stamp(this.runs)) {
        this.changedAt = Date.now();
        this.chatReading.ask();
      }
      this.runs = runs;
      this.plans = plans;
      const relevant = this.relevant();
      this.forget(new Set(relevant));
      if (ended.length) this.later(() => this.readEnded(ended), OFFICINA_AFTER_END_MS);
      await this.readEvents(relevant.filter((id) => !this.read.has(id)));
      this.set({ loading: false, error: null });
    } catch (e) {
      this.set({
        loading: false,
        error: e instanceof Error ? e.message : 'Non riesco a leggere l’Officina.',
      });
      throw e;
    }
  });

  private readonly chatReading = new Reading(async () => {
    const channels = await this.ds.listChatChannels(this.ws);
    const since = this.nowMs() - DAY_MS;
    const recent = channels
      .flatMap((c) => (c.lastMessageAt ? [{ key: c.channel.key, last: c.lastMessageAt }] : []))
      .filter((c) => Date.parse(c.last) >= since)
      .sort((a, b) => Date.parse(b.last) - Date.parse(a.last))
      .slice(0, CHAT_CHANNELS);
    await Promise.all(
      recent.map(async ({ key, last }) => {
        if (this.chat.get(key)?.last === last) return;
        const { messages } = await this.ds.listChatMessages(this.ws, key, { limit: 50 });
        this.chat.set(key, { last, messages });
      }),
    );
    for (const key of [...this.chat.keys()]) if (!recent.some((c) => c.key === key)) this.chat.delete(key);
    this.changed();
  });

  /** Le run di cui servono gli eventi: quelle al lavoro e quelle finite nelle ultime 24 ore. */
  private relevant(): Id[] {
    const since = this.nowMs() - DAY_MS;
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
    const asked = this.nowMs();
    for (const id of ids) this.read.add(id);
    try {
      const events = await this.ds.listRunEventsOf(this.ws, ids);
      if (!this.started) return;
      for (const e of events) {
        const h = this.about(e.runId);
        if (!h || h.events.has(e.id)) continue;
        h.events.set(e.id, e);
        h.at = Math.max(h.at, Math.min(this.nowMs(), Date.parse(e.createdAt)));
      }
      for (const id of ids) {
        const run = this.runs.find((r) => r.run.id === id)?.run;
        if (run?.finishedAt && asked - Date.parse(run.finishedAt) > SETTLED_MS) this.settled.add(id);
      }
      this.changed();
    } catch (e) {
      // si richiedono al prossimo giro
      for (const id of ids) this.read.delete(id);
      throw e;
    }
  }

  private readEnded(ids: Id[]): void {
    this.readEvents(ids).then(
      () => {
        if (this.started) for (const id of ids) this.settled.add(id);
      },
      () => this.runsReading.ask(READ_RETRY_MS),
    );
  }

  /** Una giornata lunga non deve far crescere la memoria: resta ciò che serve, e il dal vivo solo di chi lavora. */
  private forget(relevant: ReadonlySet<Id>): void {
    for (const [id, h] of this.heard) {
      if (!relevant.has(id)) this.heard.delete(id);
      else if (!this.runs.some((r) => r.run.id === id && r.run.status === 'running')) h.live = null;
    }
    for (const ids of [this.read, this.settled]) for (const id of ids) if (!relevant.has(id)) ids.delete(id);
  }

  /** Di una run lunghissima si tengono gli ultimi eventi, come li darebbe il server. */
  private cap(h: Heard): void {
    if (h.events.size <= OFFICINA_MAX_EVENTS * 2) return;
    const last = [...h.events.values()].sort((a, b) => a.seq - b.seq).slice(-OFFICINA_MAX_EVENTS);
    h.events = new Map(last.map((e) => [e.id, e]));
  }

  private later(job: () => void, ms: number): void {
    const t = setTimeout(() => {
      this.timers.delete(t);
      job();
    }, ms);
    this.timers.add(t);
  }

  // ---------------------------------------------------------------- ciò che si racconta
  private set(patch: Partial<OfficinaState>): void {
    if (!this.started) return;
    this.state = { ...this.state, ...patch };
    this.emit();
  }

  private changed(): void {
    this.changedAt = Date.now();
    this.emit();
  }

  private emit(): void {
    if (!this.started || this.pending) return;
    const wait = Math.max(0, this.emittedAt + OFFICINA_EVERY_MS - Date.now());
    this.pending = setTimeout(() => {
      this.pending = null;
      this.emittedAt = Date.now();
      this.state = { ...this.state, view: this.view() };
      for (const l of this.listeners) l();
    }, wait);
  }

  private view(): OfficinaView {
    const events: RunEvent[] = [];
    const live: RunLive[] = [];
    const heard: Record<Id, string> = {};
    for (const [id, h] of this.heard) {
      for (const e of h.events.values()) events.push(e);
      if (h.live) live.push(h.live);
      if (h.at) heard[id] = new Date(h.at).toISOString();
    }
    return officinaView({
      runs: this.runs,
      events,
      live,
      messages: [...this.chat.values()].flatMap((c) => c.messages),
      plans: this.plans,
      now: this.ds.now(),
      heard,
    });
  }
}
