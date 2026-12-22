import { RunEvent } from '@hq/core/browser';
import type { PublicSupabase } from './public-config.ts';
import { tablesForTopic, topicsOfEventType } from './realtime-topics.ts';
import type { Topic } from './source.ts';

/**
 * Supabase Realtime nel browser (decisione 216): un client supabase-js usato SOLO per il tempo reale, con il token di
 * accesso preso da `/api/hq/realtime-token` (in memoria, mai in `localStorage`; il token di rinnovo resta nel cookie
 * httpOnly e lo usa il server). Nessuna lettura di dati da qui: gli eventi dicono solo "ricarica".
 */

type Status = string;
interface ChannelLike {
  on(type: string, filter: Record<string, unknown>, cb: (payload: never) => void): ChannelLike;
  subscribe(cb?: (status: Status, error?: Error) => void): ChannelLike;
}
export interface RealtimeClientLike {
  channel(name: string, options?: { config: { private: boolean } }): ChannelLike;
  removeChannel(channel: ChannelLike): unknown;
  realtime: { setAuth(token?: string | null): unknown };
}

export interface RealtimeOptions {
  supabase: PublicSupabase;
  fetchImpl?: typeof fetch;
  /** Per i test: crea il client al posto di supabase-js. */
  createClient?: (url: string, key: string) => RealtimeClientLike | Promise<RealtimeClientLike>;
}

const BROADCAST_EVENT = 'hq-event';
/** Racconto dal vivo delle run (decisione 502): stesso canale privato, secondo nome di evento. */
const LIVE_EVENT = 'hq-run-live';
const RETRY_MS = 10_000;
const REFRESH_MARGIN_MS = 60_000;
const COALESCE_MS = 120;

const camel = (s: string): string => s.replace(/_([a-z0-9])/g, (_m, c: string) => c.toUpperCase());
const DATE_KEYS = new Set(['createdAt']);

/** Riga di `run_events` (snake_case, date di Postgres) → `RunEvent`; null se non è valida. */
export function runEventOfRow(row: Record<string, unknown>): RunEvent | null {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(row)) {
    const key = camel(k);
    out[key] = DATE_KEYS.has(key) && typeof v === 'string' ? new Date(v).toISOString() : v;
  }
  const p = RunEvent.safeParse(out);
  return p.success ? p.data : null;
}

export class SupabaseRealtime {
  private readonly opts: RealtimeOptions;
  private client: Promise<RealtimeClientLike | null> | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private closed = false;
  private seq = 0;
  /** Canali in uscita, per nome: finché non se ne sono andati `channel(nome)` restituirebbe quello vecchio. */
  private readonly leaving = new Map<string, Promise<unknown>>();

  constructor(opts: RealtimeOptions) {
    this.opts = opts;
  }

  private async fetchToken(): Promise<{ accessToken: string; expiresAt: number } | null> {
    const f = this.opts.fetchImpl ?? fetch;
    const res = await f('/api/hq/realtime-token', { credentials: 'same-origin', cache: 'no-store' });
    if (!res.ok) return null;
    const body = (await res.json()) as { result?: { accessToken?: string; expiresAt?: string | number } };
    const token = body.result?.accessToken;
    if (!token) return null;
    const exp = body.result?.expiresAt;
    return { accessToken: token, expiresAt: typeof exp === 'number' ? exp : Date.parse(String(exp)) };
  }

  /** Il client, creato una volta sola; senza sessione (token negato) `null`, e al prossimo uso si riprova. */
  private ensure(): Promise<RealtimeClientLike | null> {
    if (!this.client) {
      const p = (async () => {
        const t = await this.fetchToken();
        if (!t) return null;
        const { url, anonKey } = this.opts.supabase;
        const client = this.opts.createClient
          ? await this.opts.createClient(url, anonKey)
          : await (async () => {
              const { createClient } = await import('@supabase/supabase-js');
              return createClient(url, anonKey, {
                auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
              }) as unknown as RealtimeClientLike;
            })();
        await client.realtime.setAuth(t.accessToken);
        this.scheduleRefresh(client, t.expiresAt);
        return client;
      })().catch(() => null);
      this.client = p;
      void p.then((c) => {
        if (!c && this.client === p) this.client = null;
      });
    }
    return this.client;
  }

  private scheduleRefresh(client: RealtimeClientLike, expiresAt: number): void {
    if (this.closed) return;
    const wait = Math.max(5_000, expiresAt - Date.now() - REFRESH_MARGIN_MS);
    this.timer = setTimeout(async () => {
      try {
        const t = await this.fetchToken();
        if (t) {
          await client.realtime.setAuth(t.accessToken);
          this.scheduleRefresh(client, t.expiresAt);
          return;
        }
      } catch {
        /* si riprova */
      }
      this.scheduleRefresh(client, Date.now() + 2 * REFRESH_MARGIN_MS);
    }, wait);
  }

  /** Ascolta le tabelle di un argomento (filtrate per workspace); `onReload` dopo ogni cambiamento e dopo ogni riconnessione. */
  watchTopic(workspaceId: string, topic: Topic, onReload: () => void): () => void {
    return this.open(async (client) => {
      let pending: ReturnType<typeof setTimeout> | null = null;
      const fire = () => {
        if (pending) return;
        pending = setTimeout(() => {
          pending = null;
          onReload();
        }, COALESCE_MS);
      };
      let ch = client.channel(`hq-db:${workspaceId}:${topic}`);
      for (const table of tablesForTopic(topic)) {
        for (const event of ['INSERT', 'UPDATE'] as const)
          ch = ch.on(
            'postgres_changes',
            { event, schema: 'public', table, filter: `workspace_id=eq.${workspaceId}` },
            fire,
          );
        // Gli eventi DELETE di postgres_changes NON passano dalle RLS e non si possono filtrare per workspace (la riga
        // cancellata porta solo la chiave): arrivano anche le cancellazioni di altre agenzie. Non si usano come dato
        // (né id né contenuto vengono letti o salvati); se la riga dichiara un altro workspace si ignora, altrimenti si
        // ricarica soltanto (la ricarica passa dalle RLS) (decisione 325).
        ch = ch.on(
          'postgres_changes',
          { event: 'DELETE', schema: 'public', table },
          (payload: { old?: { workspace_id?: unknown } }) => {
            const ws = payload?.old?.workspace_id;
            if (typeof ws === 'string' && ws !== workspaceId) return;
            fire();
          },
        );
      }
      let first = true;
      ch.subscribe((status) => {
        if (status !== 'SUBSCRIBED') return;
        // dopo una riconnessione si può aver perso qualche avviso
        if (!first) fire();
        first = false;
      });
      return () => {
        if (pending) clearTimeout(pending);
        void client.removeChannel(ch);
      };
    });
  }

  /**
   * Il canale privato `hq:<workspace>`: gli eventi del bus dei computer (servono solo a ricaricare, decisione 110) e, se
   * richiesti, i messaggi dal vivo delle run (li valida chi li riceve). Uno solo per agenzia.
   */
  watchBroadcast(
    workspaceId: string,
    onTopics: (topics: Topic[]) => void,
    extra: { live?: (payload: unknown) => void; resync?: () => void } = {},
  ): () => void {
    const name = `hq:${workspaceId}`;
    return this.open(async (client) => {
      await this.leaving.get(name);
      let ch = client
        .channel(name, { config: { private: true } })
        .on(
          'broadcast',
          { event: BROADCAST_EVENT },
          (message: { payload?: { type?: unknown; workspaceId?: unknown } }) => {
            const p = message.payload;
            if (!p || typeof p.type !== 'string' || p.workspaceId !== workspaceId) return;
            onTopics(topicsOfEventType(p.type));
          },
        );
      const { live, resync } = extra;
      if (live)
        ch = ch.on('broadcast', { event: LIVE_EVENT }, (message: { payload?: unknown }) => {
          live(message.payload);
        });
      let first = true;
      ch.subscribe((status) => {
        if (status !== 'SUBSCRIBED') return;
        if (!first) resync?.();
        first = false;
      });
      return () => {
        const gone = Promise.resolve(client.removeChannel(ch)).catch(() => undefined);
        this.leaving.set(name, gone);
        void gone.then(() => {
          if (this.leaving.get(name) === gone) this.leaving.delete(name);
        });
      };
    });
  }

  /**
   * Gli eventi di una run (Live): inserimenti in `run_events` filtrati per `run_id`. `onReady` a ogni aggancio del
   * canale: lì chi ascolta rilegge lo storico. Il nome è unico per non riprendere un canale che si sta chiudendo.
   */
  watchRunEvents(runId: string, onEvent: (e: RunEvent) => void, onReady?: () => void): () => void {
    return this.watchInserts(`hq-run:${runId}`, `run_id=eq.${runId}`, onEvent, onReady);
  }

  /** Gli eventi di tutte le run dell'agenzia (Officina, decisione 506): li filtrano le RLS. */
  watchWorkspaceRunEvents(
    workspaceId: string,
    onEvent: (e: RunEvent) => void,
    onReady?: () => void,
  ): () => void {
    return this.watchInserts(`hq-runs:${workspaceId}`, `workspace_id=eq.${workspaceId}`, onEvent, onReady);
  }

  private watchInserts(
    name: string,
    filter: string,
    onEvent: (e: RunEvent) => void,
    onReady?: () => void,
  ): () => void {
    return this.open(async (client) => {
      this.seq += 1;
      const ch = client
        .channel(`${name}:${this.seq}`)
        .on(
          'postgres_changes',
          { event: 'INSERT', schema: 'public', table: 'run_events', filter },
          (payload: { new?: Record<string, unknown> }) => {
            const e = payload.new ? runEventOfRow(payload.new) : null;
            if (e) onEvent(e);
          },
        );
      ch.subscribe((status) => {
        if (status === 'SUBSCRIBED') onReady?.();
      });
      return () => void client.removeChannel(ch);
    });
  }

  /** Apre un ascolto; se il token non arriva (rete giù) riprova finché qualcuno lo vuole ancora. */
  private open(setup: (client: RealtimeClientLike) => Promise<() => void>): () => void {
    let off: (() => void) | null = null;
    let stopped = false;
    let retry: ReturnType<typeof setTimeout> | null = null;
    const attempt = (wait: number) => {
      void this.ensure().then(async (client) => {
        if (stopped) return;
        if (!client) {
          if (!this.closed) retry = setTimeout(() => attempt(Math.min(wait * 2, 6 * RETRY_MS)), wait);
          return;
        }
        const undo = await setup(client);
        if (stopped) undo();
        else off = undo;
      });
    };
    attempt(RETRY_MS);
    return () => {
      stopped = true;
      if (retry) clearTimeout(retry);
      off?.();
      off = null;
    };
  }

  close(): void {
    this.closed = true;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.client = null;
  }
}
