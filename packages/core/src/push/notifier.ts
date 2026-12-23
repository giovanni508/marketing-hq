import type { Id } from '../contracts/common.ts';
import type { HqEvent } from '../contracts/events.ts';
import type { EventBus, Unsubscribe } from '../contracts/ports.ts';
import { DEFAULT_TIME_ZONE } from '../defaults/time.ts';
import { isClaudeLimitText } from '../executor/limit.ts';
import { FURY_SLUG } from '../jobs/launch.ts';
import {
  alertAudience,
  draftDeciders,
  inQuietHours,
  jobExpiredAudience,
  mentionAudience,
  orderAudience,
} from './audience.ts';
import { buildPushPayload, buildTestPushPayload, KIND_OF_TOPIC, type PushTopic } from './payload.ts';
import {
  DEFAULT_PUSH_PREFERENCES,
  type PushClock,
  type PushDirectory,
  type PushMember,
  type PushPayload,
  type PushSender,
  type PushSendResult,
  type PushSubscriptionRecord,
  systemPushClock,
} from './types.ts';

/** Finestra anti-raffica predefinita: per ogni persona, tipo e cliente, una notifica ogni 5 minuti. */
export const PUSH_WINDOW_MS_DEFAULT = 5 * 60_000;

export interface PushNotifierOptions {
  directory: PushDirectory;
  sender: PushSender;
  clock?: PushClock;
  /** Anti-raffica: la prima notifica parte subito, quelle che arrivano nella finestra si fondono in una sola alla fine. */
  windowMs?: number;
  timeZone?: string;
  /** Righe di log: mai endpoint, chiavi o testi (l'endpoint è un indirizzo con cui chiunque lo conosca può scriverti). */
  onLog?: (line: string) => void;
}

/** Perché una persona è tra i destinatari: serve per ripetere la verifica quando la finestra anti-raffica si chiude. */
interface Basis {
  workspaceId: Id;
  clientId: Id | null;
  requiresCapo: boolean;
  /** Per i lavori non partiti: chi li aveva lanciati (null = nessuno, vanno ai Capi). */
  launcher?: Id | null;
}

interface Window {
  pending: number;
  clientName: string | null;
  basis: Basis;
  cancel: () => void;
}

/** Regole di `audience.ts` per una sola persona, su membri e assegnazioni riletti adesso. */
function stillEligible(topic: PushTopic, members: PushMember[], userId: Id, b: Basis): boolean {
  switch (topic) {
    case 'draft':
      return draftDeciders(members, b.clientId, b.requiresCapo).includes(userId);
    case 'question':
    case 'alert':
      return alertAudience(members, b.clientId).includes(userId);
    case 'mention':
      return mentionAudience(members, [userId], null).includes(userId);
    case 'order_done':
    case 'order_failed':
      return orderAudience(members, userId, b.clientId).includes(userId);
    case 'job_expired':
      return jobExpiredAudience(members, b.launcher ?? null, b.clientId).includes(userId);
  }
}

/** Una notifica di prova ogni 30 secondi e al massimo 10 all'ora, per persona. */
export const PUSH_TEST_MIN_GAP_MS = 30_000;
export const PUSH_TEST_PER_HOUR = 10;

export class PushTestRateLimitError extends Error {
  constructor() {
    super('Troppe prove ravvicinate: riprova tra qualche secondo.');
    this.name = 'PushTestRateLimitError';
  }
}

export interface PushStats {
  sent: number;
  removed: number;
  failed: number;
  skippedPrefs: number;
  skippedQuiet: number;
  /** Avvisi raggruppati non inviati perché la persona, nel frattempo, non è più tra i destinatari. */
  skippedAudience: number;
}

/**
 * Manda le notifiche push dal server fidato, sugli stessi eventi del bus che alimentano chat, Telegram e realtime.
 * Non legge mai il testo di bozze e messaggi per comporre l'avviso (`buildPushPayload` non lo riceve nemmeno).
 */
export class PushNotifier {
  readonly stats: PushStats = {
    sent: 0,
    removed: 0,
    failed: 0,
    skippedPrefs: 0,
    skippedQuiet: 0,
    skippedAudience: 0,
  };
  private readonly d: PushDirectory;
  private readonly sender: PushSender;
  private readonly clock: PushClock;
  private readonly windowMs: number;
  private readonly tz: string;
  private readonly log: (line: string) => void;
  private readonly windows = new Map<string, Window>();
  private readonly tests = new Map<Id, number[]>();
  private readonly inflight = new Set<Promise<unknown>>();
  private off: Unsubscribe | null = null;

  constructor(o: PushNotifierOptions) {
    this.d = o.directory;
    this.sender = o.sender;
    this.clock = o.clock ?? systemPushClock;
    this.windowMs = o.windowMs ?? PUSH_WINDOW_MS_DEFAULT;
    this.tz = o.timeZone ?? DEFAULT_TIME_ZONE;
    this.log = o.onLog ?? (() => undefined);
  }

  attach(bus: EventBus): Unsubscribe {
    this.off?.();
    const off = bus.subscribeAll((e) => this.track(this.handle(e)));
    this.off = off;
    return () => {
      off();
      if (this.off === off) this.off = null;
    };
  }

  private track<T>(p: Promise<T>): Promise<T> {
    const safe = p.catch((e) => {
      this.log(`push: ${e instanceof Error ? e.message : String(e)}`);
      return undefined as T;
    });
    this.inflight.add(safe);
    void safe.finally(() => this.inflight.delete(safe));
    return safe;
  }

  /** Aspetta gli invii in corso (test e chiusura). */
  async idle(): Promise<void> {
    while (this.inflight.size > 0) await Promise.all([...this.inflight]);
  }

  /** Ferma i timer delle finestre (le notifiche raggruppate ancora in attesa si perdono: sono solo un promemoria). */
  close(): void {
    this.off?.();
    this.off = null;
    for (const w of this.windows.values()) w.cancel();
    this.windows.clear();
  }

  /**
   * Notifica di prova ai dispositivi di una persona (nessuna scelta, silenzio o finestra: lo ha chiesto lei adesso).
   * Limitata per persona (`PushTestRateLimitError`): senza limite sarebbe un modo per far partire richieste a ripetizione.
   */
  async test(userId: Id): Promise<{ sent: number; removed: number; failed: number }> {
    const now = this.clock.now();
    const recent = (this.tests.get(userId) ?? []).filter((t) => now - t < 3_600_000);
    const last = recent.at(-1);
    if ((last !== undefined && now - last < PUSH_TEST_MIN_GAP_MS) || recent.length >= PUSH_TEST_PER_HOUR) {
      this.tests.set(userId, recent);
      throw new PushTestRateLimitError();
    }
    this.tests.set(userId, [...recent, now]);
    const out = { sent: 0, removed: 0, failed: 0 };
    const subs = await this.d.subscriptions([userId]);
    const results = await Promise.allSettled(subs.map((sub) => this.send(sub, buildTestPushPayload())));
    for (const r of results)
      out[
        r.status === 'fulfilled'
          ? r.value === 'ok'
            ? 'sent'
            : r.value === 'gone'
              ? 'removed'
              : 'failed'
          : 'failed'
      ]++;
    return out;
  }

  /**
   * Un lavoro chiuso perché nessun computer idoneo lo ha preso (`expire_unclaimed_jobs`): non c'è un evento sul bus,
   * lo chiama chi chiude i job. Avvisa chi lo aveva lanciato o, senza lanciatore, i Capi. Il contenuto resta generico
   * (tipo e cliente): mai il nome dell'agente o il motivo del job.
   */
  async notifyJobExpired(job: { workspaceId: Id; clientId: Id | null; createdBy: Id | null }): Promise<void> {
    await this.track(
      (async () => {
        const members = await this.d.members(job.workspaceId);
        const users = jobExpiredAudience(members, job.createdBy, job.clientId);
        await this.plan(
          job.workspaceId,
          job.clientId,
          new Map(users.map((u) => [u, ['job_expired' as PushTopic]])),
          { channel: job.clientId ? `cliente:${job.clientId}` : 'squadra' },
          false,
          job.createdBy,
        );
      })(),
    );
  }

  /** Quali notifiche nascono da un evento. Gli eventi che non c'entrano si ignorano. */
  async handle(event: HqEvent): Promise<void> {
    switch (event.type) {
      case 'draft.created': {
        const p = event.payload;
        const members = await this.d.members(event.workspaceId);
        await this.plan(
          event.workspaceId,
          p.clientId,
          new Map(draftDeciders(members, p.clientId, p.requiresCapo).map((u) => [u, ['draft' as PushTopic]])),
          { draftId: p.draftId },
          p.requiresCapo,
        );
        return;
      }
      case 'chat.message_posted': {
        const m = event.payload.message;
        const members = await this.d.members(event.workspaceId);
        const authorUser = m.author.type === 'person' ? m.author.userId : null;
        const plan = new Map<Id, PushTopic[]>();
        const add = (u: Id, t: PushTopic) => plan.set(u, [...(plan.get(u) ?? []), t]);
        if (m.author.type === 'agent' && (m.kind === 'question' || m.kind === 'alert'))
          for (const u of alertAudience(members, m.clientId)) add(u, m.kind);
        const mentioned = m.mentions.flatMap((x) => (x.type === 'person' ? [x.userId] : []));
        for (const u of mentionAudience(members, mentioned, authorUser)) add(u, 'mention');
        await this.plan(event.workspaceId, m.clientId, plan, { channel: m.channel }, false);
        return;
      }
      case 'run.finished':
      case 'run.failed': {
        const p = event.payload;
        if (p.agentSlug !== FURY_SLUG) return;
        // finito il limite di Claude: l'ordine riparte da solo, non è andato male
        if (event.type === 'run.failed' && isClaudeLimitText(event.payload.error)) return;
        // finita con stato `cancelled` = l'ha fermata una persona: nessun avviso; `failed` = non riuscito
        const status = event.type === 'run.finished' ? event.payload.status : 'failed';
        if (status === 'cancelled') return;
        const failed = status === 'failed';
        const launcher = await this.d.runLauncher(p.runId);
        const members = await this.d.members(event.workspaceId);
        await this.plan(
          event.workspaceId,
          p.clientId,
          new Map(
            orderAudience(members, launcher, p.clientId).map((u) => [
              u,
              [failed ? 'order_failed' : 'order_done'] as PushTopic[],
            ]),
          ),
          { runId: p.runId },
          false,
        );
        return;
      }
      default:
        return;
    }
  }

  /**
   * Una notifica per persona e messaggio: se un messaggio vale più di un motivo (una domanda che ti menziona) vince il
   * primo il cui tipo la persona ha acceso.
   */
  private async plan(
    workspaceId: Id,
    clientId: Id | null,
    candidates: Map<Id, PushTopic[]>,
    target: { draftId?: Id; channel?: string; runId?: Id },
    requiresCapo: boolean,
    launcher?: Id | null,
  ): Promise<void> {
    if (candidates.size === 0) return;
    const basis: Basis = {
      workspaceId,
      clientId,
      requiresCapo,
      ...(launcher !== undefined ? { launcher } : {}),
    };
    const jobs: Promise<void>[] = [];
    const users = [...candidates.keys()];
    const [prefs, subs] = await Promise.all([this.d.preferences(users), this.d.subscriptions(users)]);
    const withDevice = new Set(subs.map((s) => s.userId));
    let clientName: string | null | undefined;
    for (const [userId, topics] of candidates) {
      if (!withDevice.has(userId)) continue;
      const p = prefs.get(userId) ?? DEFAULT_PUSH_PREFERENCES;
      const topic = topics.find((t) => p[KIND_OF_TOPIC[t]]);
      if (!topic) {
        this.stats.skippedPrefs++;
        continue;
      }
      if (clientName === undefined)
        clientName = clientId ? await this.d.clientName(workspaceId, clientId) : null;
      jobs.push(this.offer(userId, topic, clientName ?? null, basis, target));
    }
    // gli invii a persone e dispositivi diversi partono insieme: uno lento non ritarda gli altri
    await Promise.allSettled(jobs);
  }

  private async offer(
    userId: Id,
    topic: PushTopic,
    clientName: string | null,
    basis: Basis,
    target: { draftId?: Id; channel?: string; runId?: Id },
  ): Promise<void> {
    const key = `${userId}|${topic}|${basis.clientId ?? '-'}`;
    const w = this.windows.get(key);
    if (w) {
      w.pending++;
      w.basis = basis;
      return;
    }
    this.open(key, userId, topic, clientName, basis);
    await this.deliver(userId, topic, basis.clientId, clientName, 1, target);
  }

  private open(key: string, userId: Id, topic: PushTopic, clientName: string | null, basis: Basis): void {
    const w: Window = { pending: 0, clientName, basis, cancel: () => undefined };
    w.cancel = this.clock.after(this.windowMs, () => {
      const cur = this.windows.get(key);
      if (cur !== w) return;
      if (w.pending === 0) {
        this.windows.delete(key);
        return;
      }
      const n = w.pending;
      w.pending = 0;
      // chiusa la finestra si rileggono ruolo e assegnazioni: chi nel frattempo è uscito o ha perso il cliente non riceve
      void this.track(
        (async () => {
          const members = await this.d.members(w.basis.workspaceId);
          if (!stillEligible(topic, members, userId, w.basis)) {
            this.windows.delete(key);
            this.stats.skippedAudience++;
            return;
          }
          this.open(key, userId, topic, clientName, w.basis);
          await this.deliver(userId, topic, w.basis.clientId, clientName, n, {});
        })(),
      );
    });
    this.windows.set(key, w);
  }

  private async deliver(
    userId: Id,
    topic: PushTopic,
    clientId: Id | null,
    clientName: string | null,
    count: number,
    target: { draftId?: Id; channel?: string; runId?: Id },
  ): Promise<void> {
    // le scelte si rileggono all'invio: chi ha spento il tipo (o è di notte) nel frattempo non riceve nulla
    const prefs = (await this.d.preferences([userId])).get(userId) ?? DEFAULT_PUSH_PREFERENCES;
    if (!prefs[KIND_OF_TOPIC[topic]]) {
      this.stats.skippedPrefs++;
      return;
    }
    if (inQuietHours(prefs, new Date(this.clock.now()), this.tz)) {
      this.stats.skippedQuiet++;
      return;
    }
    const payload = buildPushPayload({ topic, clientId, clientName, count, target });
    const subs = await this.d.subscriptions([userId]);
    const results = await Promise.allSettled(subs.map((sub) => this.send(sub, payload)));
    for (const r of results) {
      const v = r.status === 'fulfilled' ? r.value : 'failed';
      if (v === 'ok') this.stats.sent++;
      else if (v === 'gone') this.stats.removed++;
      else this.stats.failed++;
    }
  }

  /** Un invio; una iscrizione scaduta (404/410) si cancella subito. */
  private async send(sub: PushSubscriptionRecord, payload: PushPayload): Promise<'ok' | 'gone' | 'failed'> {
    let r: PushSendResult;
    try {
      r = await this.sender.send(sub, payload);
    } catch {
      r = { ok: false, gone: false };
    }
    if (r.ok) return 'ok';
    if (r.gone) {
      await this.d.removeSubscription(sub.endpoint);
      return 'gone';
    }
    this.log(`push: invio non riuscito${r.status ? ` (${r.status})` : ''}`);
    return 'failed';
  }
}

export type { PushMember };
