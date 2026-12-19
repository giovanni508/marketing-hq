import type { Id } from '../contracts/common.ts';
import type { HqEvent } from '../contracts/events.ts';
import type { EventBus, Unsubscribe } from '../contracts/ports.ts';
import { DEFAULT_TIME_ZONE } from '../defaults/time.ts';
import { FURY_SLUG } from '../jobs/launch.ts';
import { alertAudience, draftDeciders, inQuietHours, mentionAudience, orderAudience } from './audience.ts';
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

interface Window {
  pending: number;
  clientName: string | null;
  cancel: () => void;
}

export interface PushStats {
  sent: number;
  removed: number;
  failed: number;
  skippedPrefs: number;
  skippedQuiet: number;
}

/**
 * Manda le notifiche push dal server fidato, sugli stessi eventi del bus che alimentano chat, Telegram e realtime.
 * Non legge mai il testo di bozze e messaggi per comporre l'avviso (`buildPushPayload` non lo riceve nemmeno).
 */
export class PushNotifier {
  readonly stats: PushStats = { sent: 0, removed: 0, failed: 0, skippedPrefs: 0, skippedQuiet: 0 };
  private readonly d: PushDirectory;
  private readonly sender: PushSender;
  private readonly clock: PushClock;
  private readonly windowMs: number;
  private readonly tz: string;
  private readonly log: (line: string) => void;
  private readonly windows = new Map<string, Window>();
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

  /** Notifica di prova ai dispositivi di una persona (nessuna scelta, silenzio o finestra: lo ha chiesto lei adesso). */
  async test(userId: Id): Promise<{ sent: number; removed: number; failed: number }> {
    const out = { sent: 0, removed: 0, failed: 0 };
    for (const sub of await this.d.subscriptions([userId])) {
      const r = await this.send(sub, buildTestPushPayload());
      out[r === 'ok' ? 'sent' : r === 'gone' ? 'removed' : 'failed']++;
    }
    return out;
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
        await this.plan(event.workspaceId, m.clientId, plan, { channel: m.channel });
        return;
      }
      case 'run.finished':
      case 'run.failed': {
        const p = event.payload;
        if (p.agentSlug !== FURY_SLUG) return;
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
            orderAudience(members, launcher).map((u) => [
              u,
              [failed ? 'order_failed' : 'order_done'] as PushTopic[],
            ]),
          ),
          { runId: p.runId },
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
  ): Promise<void> {
    if (candidates.size === 0) return;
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
      await this.offer(userId, topic, clientId, clientName ?? null, target);
    }
  }

  private async offer(
    userId: Id,
    topic: PushTopic,
    clientId: Id | null,
    clientName: string | null,
    target: { draftId?: Id; channel?: string; runId?: Id },
  ): Promise<void> {
    const key = `${userId}|${topic}|${clientId ?? '-'}`;
    const w = this.windows.get(key);
    if (w) {
      w.pending++;
      return;
    }
    this.open(key, userId, topic, clientId, clientName);
    await this.deliver(userId, topic, clientId, clientName, 1, target);
  }

  private open(
    key: string,
    userId: Id,
    topic: PushTopic,
    clientId: Id | null,
    clientName: string | null,
  ): void {
    const w: Window = { pending: 0, clientName, cancel: () => undefined };
    w.cancel = this.clock.after(this.windowMs, () => {
      const cur = this.windows.get(key);
      if (cur !== w) return;
      if (w.pending === 0) {
        this.windows.delete(key);
        return;
      }
      const n = w.pending;
      w.pending = 0;
      this.open(key, userId, topic, clientId, clientName);
      void this.track(this.deliver(userId, topic, clientId, clientName, n, {}));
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
    for (const sub of await this.d.subscriptions([userId])) {
      const r = await this.send(sub, payload);
      if (r === 'ok') this.stats.sent++;
      else if (r === 'gone') this.stats.removed++;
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
