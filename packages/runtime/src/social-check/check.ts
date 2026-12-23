import {
  type ChatService,
  type HqStore,
  type Id,
  recordSocialOutcome,
  SOCIAL_AGENT,
  SOCIAL_CHECK_AFTER_MS,
  type SocialPost,
  type SocialPostVerdict,
  socialChannelNames,
  socialDateText,
  socialPostVerdict,
} from '@hq/core';
import type { AgencyContext } from '../computer/computer.ts';
import { POSTS_PER_READ, type PostReader } from './reader.ts';

/** Oltre una settimana dalla data non si guarda più: a quel punto lo ha già detto una persona. */
const FORGET_AFTER_MS = 7 * 24 * 60 * 60_000;
/** Attesa dopo una lettura che non dice ancora niente: raddoppia, fino a mezza giornata. */
const FIRST_RETRY_MS = 30 * 60_000;
const LAST_RETRY_MS = 12 * 60 * 60_000;

export interface SocialCheckSweep {
  published: number;
  failed: number;
  /** Ancora da vedere, o non letti. */
  waiting: number;
}

/** Il giro che guarda se i post programmati sono usciti, per UN'agenzia di questo computer (decisione 569). */
export interface SocialCheck {
  start(): void;
  stop(): void;
  sweep(): Promise<SocialCheckSweep>;
}

export interface SocialCheckOptions {
  store: Pick<HqStore, 'clients' | 'clientExtras' | 'drafts' | 'social' | 'socialReader' | 'collaboration'>;
  reader: PostReader;
  chat: Pick<ChatService, 'postAgent'>;
  agency: Pick<AgencyContext, 'workspaceId' | 'workspaceName' | 'role'>;
  userId: Id;
  everyMs?: number;
  /** Default: tra uno e cinque minuti, a caso, così due computer accesi insieme non leggono gli stessi post. */
  firstAfterMs?: number;
  /** Quanto dopo la data si comincia a guardare. */
  afterMs?: number;
  now?: () => Date;
  /** Dopo aver segnato qualcosa: chi guarda la scheda la rilegge. */
  onChange?: () => void;
  onLog?: (line: string) => void;
}

interface Group {
  locationId: string;
  /** Un post in GoHighLevel può coprire due canali: due righe, un id. */
  byId: Map<string, SocialPost[]>;
}

export function createSocialCheck(o: SocialCheckOptions): SocialCheck {
  const { workspaceId, workspaceName, role } = o.agency;
  const now = o.now ?? (() => new Date());
  const log = (line: string) => o.onLog?.(`agenzia ${workspaceName}: ${line}`);
  const wait = new Map<string, { tries: number; until: number }>();
  let timers: Array<ReturnType<typeof setTimeout>> = [];
  let stopper = new AbortController();
  let started = false;
  let running: Promise<SocialCheckSweep> | null = null;
  let lastProblem = '';

  const later = (id: string) => {
    const tries = (wait.get(id)?.tries ?? 0) + 1;
    wait.set(id, {
      tries,
      until: now().getTime() + Math.min(FIRST_RETRY_MS * 2 ** (tries - 1), LAST_RETRY_MS),
    });
  };

  /** I post da guardare adesso, per cliente: solo quelli su cui la persona di questo computer può operare. */
  const groups = async (): Promise<Group[]> => {
    const t = now().getTime();
    const due = await o.store.social.duePosts?.(workspaceId, {
      from: new Date(t - FORGET_AFTER_MS).toISOString(),
      to: new Date(t - (o.afterMs ?? SOCIAL_CHECK_AFTER_MS)).toISOString(),
    });
    const open = (due ?? []).filter((p) => p.externalId && (wait.get(p.externalId)?.until ?? 0) <= t);
    if (open.length === 0) return [];
    const mine = new Set(
      (await o.store.clients.list(workspaceId, role === 'capo' ? {} : { assignedTo: o.userId })).map(
        (c) => c.id,
      ),
    );
    const out: Group[] = [];
    for (const clientId of new Set(open.map((p) => p.clientId))) {
      if (!mine.has(clientId)) continue;
      const accounts = await o.store.clientExtras.listAccounts(clientId);
      const locationId = accounts.find((a) => a.service === 'ghl' && a.kind === 'location')?.externalId;
      if (!locationId) continue;
      const byId = new Map<string, SocialPost[]>();
      for (const p of open)
        if (p.clientId === clientId && p.externalId)
          byId.set(p.externalId, [...(byId.get(p.externalId) ?? []), p]);
      out.push({ locationId, byId });
    }
    return out;
  };

  /** Un post che manca lo dice Sole nella chat del cliente, che avvisa chi lo segue: una volta sola tra tutti i computer. */
  const tell = async (id: string, rows: readonly SocialPost[], reason: string) => {
    const first = rows[0];
    if (!first) return;
    const channels = socialChannelNames(rows.map((r) => r.channel));
    await o.chat
      .postAgent({
        workspaceId,
        clientId: first.clientId,
        agentSlug: SOCIAL_AGENT,
        kind: 'alert',
        text: `Il post di ${socialDateText(first.scheduledAt)} su ${channels} non è uscito. ${reason}. Dalla scheda del cliente, sezione Social, si riprogramma con una data nuova.`,
        dedupeKey: `social:${id}:non-uscito`,
      })
      .catch(() => null);
  };

  const settle = async (
    id: string,
    rows: SocialPost[],
    verdict: Exclude<SocialPostVerdict, { outcome: 'waiting' }>,
  ): Promise<boolean> => {
    const first = rows[0] as SocialPost;
    const saved = await recordSocialOutcome(
      { store: o.store, now: now() },
      { planId: first.planId, itemRef: first.itemRef, channels: rows.map((r) => r.channel) },
      verdict,
    );
    wait.delete(id);
    if (saved && verdict.outcome === 'failed') await tell(id, saved.rows, verdict.reason);
    return saved !== null;
  };

  const once = async (signal: AbortSignal): Promise<SocialCheckSweep> => {
    const out: SocialCheckSweep = { published: 0, failed: 0, waiting: 0 };
    let problem = '';
    for (const g of await groups()) {
      const ids = [...g.byId.keys()];
      for (let i = 0; i < ids.length && !signal.aborted; i += POSTS_PER_READ) {
        const some = ids.slice(i, i + POSTS_PER_READ);
        const r = await o.reader.read({ locationId: g.locationId, ids: some }, signal);
        if (signal.aborted) break;
        if (!r.ok) problem = r.reason;
        for (const id of some) {
          const rows = g.byId.get(id) ?? [];
          const post = r.ok ? r.posts.get(id) : undefined;
          const verdict: SocialPostVerdict =
            post && rows[0] ? socialPostVerdict(post, rows[0].scheduledAt, now()) : { outcome: 'waiting' };
          if (verdict.outcome === 'waiting') {
            later(id);
            out.waiting++;
          } else if (await settle(id, rows, verdict)) out[verdict.outcome]++;
        }
        // senza connettore è inutile chiedere gli altri
        if (!r.ok && r.connector) break;
      }
      if (signal.aborted) break;
    }
    if (out.published > 0)
      log(out.published === 1 ? '1 post social è uscito' : `${out.published} post social sono usciti`);
    if (out.failed > 0)
      log(out.failed === 1 ? '1 post social non è uscito' : `${out.failed} post social non sono usciti`);
    // lo stesso problema non si ripete a ogni giro
    if (problem && problem !== lastProblem) log(`post social non controllati: ${problem}`);
    lastProblem = problem;
    if (out.published + out.failed > 0) o.onChange?.();
    return out;
  };

  const sweep = () => {
    running ??= once(stopper.signal).finally(() => {
      running = null;
    });
    return running;
  };
  const safeSweep = () =>
    void sweep().catch((e: unknown) => log(`post social non controllati: ${(e as Error).message}`));

  return {
    sweep,
    start() {
      if (role === 'viewer' || started) return;
      started = true;
      stopper = new AbortController();
      timers = [
        setTimeout(safeSweep, o.firstAfterMs ?? 60_000 + Math.random() * 240_000),
        setInterval(safeSweep, o.everyMs ?? 15 * 60_000),
      ];
      for (const t of timers) t.unref?.();
    },
    stop() {
      started = false;
      stopper.abort();
      for (const t of timers) clearTimeout(t);
      timers = [];
    },
  };
}
