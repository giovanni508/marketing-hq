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
interface ChannelOptions {
  config: { private?: boolean; postgres_changes_options?: { wait: boolean } };
}
export interface RealtimeClientLike {
  channel(name: string, options?: ChannelOptions): ChannelLike;
  removeChannel(channel: ChannelLike): unknown;
  realtime: { setAuth(token?: string | null): unknown };
}
/** Il token di adesso, quando il client lo chiede. */
export type AccessToken = () => Promise<string | null>;

export interface RealtimeOptions {
  supabase: PublicSupabase;
  fetchImpl?: typeof fetch;
  /** Per i test: crea il client al posto di supabase-js. */
  createClient?: (
    url: string,
    key: string,
    accessToken: AccessToken,
  ) => RealtimeClientLike | Promise<RealtimeClientLike>;
}

interface Token {
  accessToken: string;
  expiresAt: number;
}

const BROADCAST_EVENT = 'hq-event';
/** Racconto dal vivo delle run (decisione 502): stesso canale privato, secondo nome di evento. */
const LIVE_EVENT = 'hq-run-live';
/** Senza token (rete giù, sessione scaduta) si riprova dopo 10 secondi, poi sempre più di rado. */
const RETRY_MS = 10_000;
/** Un canale chiuso dal server si riapre dopo un secondo, poi sempre più di rado. */
const REOPEN_MS = 1_000;
const RETRY_MAX_MS = 60_000;
const REFRESH_MARGIN_MS = 60_000;
const COALESCE_MS = 120;

/**
 * Il client vero. `accessToken` è indispensabile: senza, supabase-js chiede il token alla SUA sessione (che qui non
 * c'è) all'apertura, dopo ogni aggancio e a ogni battito, e ci rimette la chiave pubblica. I canali aperti dopo il
 * primo, e tutti dopo una caduta di rete, entrerebbero da anonimi: niente canale privato e nessuna riga (decisione 506).
 */
async function supabaseClient(
  url: string,
  key: string,
  accessToken: AccessToken,
): Promise<RealtimeClientLike> {
  const { createClient } = await import('@supabase/supabase-js');
  return createClient(url, key, { accessToken }) as unknown as RealtimeClientLike;
}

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
  private token: Token | null = null;
  private asking: Promise<Token | null> | null = null;
  private askedAt = 0;
  /** Il server ha chiuso o rifiutato un canale: il token può non valere più, qualunque cosa dica l'orologio di qui. */
  private doubtful = false;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private closed = false;
  private listening = 0;
  private seq = 0;

  constructor(opts: RealtimeOptions) {
    this.opts = opts;
  }

  private async fetchToken(): Promise<Token | null> {
    const f = this.opts.fetchImpl ?? fetch;
    const res = await f('/api/hq/realtime-token', { credentials: 'same-origin', cache: 'no-store' });
    if (!res.ok) return null;
    const body = (await res.json()) as { result?: { accessToken?: string; expiresAt?: string | number } };
    const token = body.result?.accessToken;
    if (!token) return null;
    const exp = body.result?.expiresAt;
    const at = typeof exp === 'number' ? exp : Date.parse(String(exp));
    // senza una scadenza leggibile si richiede tra poco, invece di chiederlo di continuo
    return { accessToken: token, expiresAt: Number.isFinite(at) ? at : Date.now() + 2 * REFRESH_MARGIN_MS };
  }

  /** Una richiesta per volta: canali, battiti e timer chiedono spesso nello stesso istante. */
  private askToken(): Promise<Token | null> {
    this.asking ??= this.fetchToken()
      .then((t) => {
        if (t) {
          this.token = t;
          this.doubtful = false;
        }
        return t;
      })
      .finally(() => {
        this.asking = null;
        this.askedAt = Date.now();
      });
    return this.asking;
  }

  /** Il token della persona; se non se ne può avere uno nuovo resta l'ultimo, mai la chiave pubblica. */
  private readonly accessToken: AccessToken = async () => {
    const t = this.token;
    if (t && !this.doubtful && t.expiresAt - Date.now() > REFRESH_MARGIN_MS) return t.accessToken;
    const fresh = await this.askToken().catch(() => null);
    return (fresh ?? this.token)?.accessToken ?? null;
  };

  /** Il client, creato una volta sola; senza sessione (token negato) `null`, e al prossimo uso si riprova. */
  private ensure(): Promise<RealtimeClientLike | null> {
    if (!this.client) {
      const p = (async () => {
        const t = await this.askToken();
        if (!t) return null;
        const { url, anonKey } = this.opts.supabase;
        const client = await (this.opts.createClient ?? supabaseClient)(url, anonKey, this.accessToken);
        // prima di aprire il primo canale: la richiesta di ingresso parte con il token che c'è in quel momento
        await client.realtime.setAuth(t.accessToken);
        this.scheduleRefresh(client, t.expiresAt - REFRESH_MARGIN_MS);
        return client;
      })().catch(() => null);
      this.client = p;
      void p.then((c) => {
        if (!c && this.client === p) this.client = null;
      });
    }
    return this.client;
  }

  private scheduleRefresh(client: RealtimeClientLike, at: number): void {
    if (this.closed) return;
    this.timer = setTimeout(
      async () => {
        this.timer = null;
        if (this.listening === 0) {
          // nessuna schermata in ascolto (es. uscita dall'account): si smette, il prossimo ascolto ricomincia da capo
          this.client = null;
          this.token = null;
          return;
        }
        const t = await this.askToken().catch(() => null);
        if (t) await client.realtime.setAuth(t.accessToken);
        this.scheduleRefresh(client, t ? t.expiresAt - REFRESH_MARGIN_MS : Date.now() + REFRESH_MARGIN_MS);
      },
      Math.max(5_000, at - Date.now()),
    );
  }

  /** Ascolta le tabelle di un argomento (filtrate per workspace); `onReload` dopo ogni cambiamento e dopo ogni riconnessione. */
  watchTopic(workspaceId: string, topic: Topic, onReload: () => void): () => void {
    let pending: ReturnType<typeof setTimeout> | null = null;
    const fire = () => {
      if (pending) return;
      pending = setTimeout(() => {
        pending = null;
        onReload();
      }, COALESCE_MS);
    };
    const build = (client: RealtimeClientLike) => {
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
      return ch;
    };
    const stop = this.open(build, (again) => {
      // dopo una riconnessione si può aver perso qualche avviso
      if (again) fire();
    });
    return () => {
      stop();
      if (pending) clearTimeout(pending);
      pending = null;
    };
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
    const { live, resync } = extra;
    const build = (client: RealtimeClientLike) => {
      const ch = client
        .channel(`hq:${workspaceId}`, { config: { private: true } })
        .on(
          'broadcast',
          { event: BROADCAST_EVENT },
          (message: { payload?: { type?: unknown; workspaceId?: unknown } }) => {
            const p = message.payload;
            if (!p || typeof p.type !== 'string' || p.workspaceId !== workspaceId) return;
            onTopics(topicsOfEventType(p.type));
          },
        );
      if (!live) return ch;
      return ch.on('broadcast', { event: LIVE_EVENT }, (message: { payload?: unknown }) => {
        live(message.payload);
      });
    };
    return this.open(build, (again) => {
      if (again) resync?.();
    });
  }

  /**
   * Gli eventi di una run (Live): inserimenti in `run_events` filtrati per `run_id`. `onReady` a ogni aggancio del
   * canale: lì chi ascolta rilegge lo storico. Il nome è unico: più ascolti della stessa run non si pestano i piedi.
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
    const build = (client: RealtimeClientLike) => {
      this.seq += 1;
      return (
        client
          // `wait`: l'aggancio si annuncia quando il database sta davvero ascoltando. Senza, si rileggerebbe lo storico
          // un attimo prima e le righe scritte in mezzo non arriverebbero né dall'uno né dall'altro.
          .channel(`${name}:${this.seq}`, { config: { postgres_changes_options: { wait: true } } })
          .on(
            'postgres_changes',
            { event: 'INSERT', schema: 'public', table: 'run_events', filter },
            (payload: { new?: Record<string, unknown> }) => {
              const e = payload.new ? runEventOfRow(payload.new) : null;
              if (e) onEvent(e);
            },
          )
      );
    };
    return this.open(build, () => onReady?.());
  }

  /**
   * Apre un canale e lo tiene aperto finché qualcuno lo vuole. Le cadute di rete le ripara già supabase-js; qui si
   * riprova quando manca il token, quando il canale non si lascia aprire e quando è il server a chiuderlo (token
   * scaduto mentre il computer dormiva, troppi messaggi): in quel caso supabase-js non rientra. `onJoined(true)` da
   * ogni aggancio dopo il primo.
   */
  private open(
    build: (client: RealtimeClientLike) => ChannelLike,
    onJoined: (again: boolean) => void,
  ): () => void {
    let current: { client: RealtimeClientLike; channel: ChannelLike } | null = null;
    let stopped = false;
    let joined = false;
    let joinedAt = 0;
    let wait = 0;
    let retry: ReturnType<typeof setTimeout> | null = null;

    const later = (first: number) => {
      if (stopped || this.closed) return;
      wait = Math.min(Math.max(first, wait * 2), RETRY_MAX_MS);
      retry = setTimeout(() => void attempt(), wait);
    };
    const onStatus = (channel: ChannelLike, status: Status) => {
      if (current?.channel !== channel) return;
      if (status === 'SUBSCRIBED') {
        joinedAt = Date.now();
        onJoined(joined);
        joined = true;
        return;
      }
      // un rifiuto può ripetersi ogni pochi secondi: il token si richiede al massimo una volta al minuto
      if (status === 'CLOSED' || Date.now() - this.askedAt > RETRY_MAX_MS) this.doubtful = true;
      if (status !== 'CLOSED') return;
      current = null;
      if (joinedAt && Date.now() - joinedAt > RETRY_MAX_MS) wait = 0;
      later(REOPEN_MS);
    };
    const attempt = async () => {
      const client = await this.ensure();
      if (stopped) return;
      if (!client) {
        later(RETRY_MS);
        return;
      }
      try {
        if (this.doubtful) await client.realtime.setAuth(await this.accessToken());
        if (stopped) return;
        const channel = build(client);
        current = { client, channel };
        channel.subscribe((status) => onStatus(channel, status));
      } catch {
        current = null;
        later(REOPEN_MS);
      }
    };
    this.listening += 1;
    void attempt();
    return () => {
      if (stopped) return;
      stopped = true;
      this.listening -= 1;
      if (retry) clearTimeout(retry);
      // prima si dimentica il canale, poi si chiude: la nostra chiusura non deve sembrare quella del server
      const c = current;
      current = null;
      if (c) void Promise.resolve(c.client.removeChannel(c.channel)).catch(() => undefined);
    };
  }

  close(): void {
    this.closed = true;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.client = null;
  }
}
