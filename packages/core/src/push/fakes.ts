import type { Id } from '../contracts/common.ts';
import {
  DEFAULT_PUSH_PREFERENCES,
  type PushClock,
  type PushDirectory,
  type PushMember,
  type PushPayload,
  type PushPreferences,
  type PushSender,
  type PushSendResult,
  type PushSubscriptionRecord,
} from './types.ts';

/** Invio finto: registra cosa partirebbe e a chi, senza rete. `respond` decide l'esito per endpoint. */
export class FakePushSender implements PushSender {
  readonly sent: Array<{ endpoint: string; payload: PushPayload }> = [];
  respond: (endpoint: string) => PushSendResult = () => ({ ok: true });
  async send(sub: { endpoint: string }, payload: PushPayload): Promise<PushSendResult> {
    this.sent.push({ endpoint: sub.endpoint, payload });
    return this.respond(sub.endpoint);
  }
}

/** Orologio manuale: il tempo passa solo con `advance`. */
export class ManualPushClock implements PushClock {
  private t: number;
  private seq = 0;
  private readonly timers = new Map<number, { at: number; fn: () => void }>();
  constructor(start = Date.UTC(2026, 11, 19, 10, 0, 0)) {
    this.t = start;
  }
  now(): number {
    return this.t;
  }
  after(ms: number, fn: () => void): () => void {
    const id = ++this.seq;
    this.timers.set(id, { at: this.t + ms, fn });
    return () => {
      this.timers.delete(id);
    };
  }
  advance(ms: number): void {
    const end = this.t + ms;
    for (;;) {
      const next = [...this.timers.entries()]
        .filter(([, v]) => v.at <= end)
        .sort((a, b) => a[1].at - b[1].at)[0];
      if (!next) break;
      this.timers.delete(next[0]);
      this.t = next[1].at;
      next[1].fn();
    }
    this.t = end;
  }
  set(ms: number): void {
    this.t = ms;
  }
}

/** Rubrica finta in memoria. */
export class FakePushDirectory implements PushDirectory {
  readonly membersByWs = new Map<Id, PushMember[]>();
  readonly clients = new Map<Id, string>();
  readonly launchers = new Map<Id, Id | null>();
  readonly prefs = new Map<Id, PushPreferences>();
  subs: PushSubscriptionRecord[] = [];
  readonly removed: string[] = [];
  async members(ws: Id): Promise<PushMember[]> {
    return this.membersByWs.get(ws) ?? [];
  }
  async clientName(_ws: Id, clientId: Id): Promise<string | null> {
    return this.clients.get(clientId) ?? null;
  }
  async runLauncher(runId: Id): Promise<Id | null> {
    return this.launchers.get(runId) ?? null;
  }
  async preferences(userIds: readonly Id[]): Promise<Map<Id, PushPreferences>> {
    return new Map(userIds.map((u) => [u, this.prefs.get(u) ?? DEFAULT_PUSH_PREFERENCES]));
  }
  async subscriptions(userIds: readonly Id[]): Promise<PushSubscriptionRecord[]> {
    return this.subs.filter((s) => userIds.includes(s.userId));
  }
  async removeSubscription(endpoint: string): Promise<void> {
    this.removed.push(endpoint);
    this.subs = this.subs.filter((s) => s.endpoint !== endpoint);
  }
}
