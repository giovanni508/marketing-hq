import { cutText, HqEvent, type RealtimeBridge, RunLive, type RunLivePublisher } from '@hq/core';

/** Canale Realtime minimo (broadcast), compatibile con `supabase.channel(...)`. */
export interface RealtimeChannelLike {
  on(
    type: 'broadcast',
    filter: { event: string },
    callback: (message: { payload: unknown }) => void,
  ): RealtimeChannelLike;
  subscribe(callback?: (status: string, error?: Error) => void): RealtimeChannelLike;
  send(message: { type: 'broadcast'; event: string; payload: unknown }): Promise<unknown>;
}

/** Opzioni del canale: `private: true` = Realtime Authorization (policy su `realtime.messages`). */
export interface RealtimeChannelOptions {
  config: { private: boolean; broadcast?: { self?: boolean } };
}

export interface RealtimeClientLike {
  channel(name: string, options?: RealtimeChannelOptions): RealtimeChannelLike;
  removeChannel(channel: RealtimeChannelLike): Promise<unknown> | unknown;
  /** supabase-js: passa al socket Realtime il JWT della sessione (serve ai canali privati). */
  realtime?: { setAuth(token?: string | null): Promise<void> | void };
}

const EVENT_NAME = 'hq-event';
/** Racconto dal vivo delle run (decisione 502): secondo nome di evento sullo stesso canale privato. */
export const RUN_LIVE_EVENT = 'hq-run-live';
/** Sotto il limite di 256 KB di un broadcast, con margine per la busta. */
const LIVE_MAX_BYTES = 200_000;
/** Un canale chiuso dal server si riapre dopo un secondo, poi sempre più di rado. */
const REOPEN_MS = 1_000;
const REOPEN_MAX_MS = 60_000;

/** Se il messaggio pesa troppo, si accorcia l'anteprima del file (mai si perde il resto). */
function fitLive(live: RunLive): RunLive {
  let out = live;
  while (out.artifact && new TextEncoder().encode(JSON.stringify(out)).length > LIVE_MAX_BYTES) {
    const content = cutText(out.artifact.content, Math.floor(out.artifact.content.length * 0.8));
    out = { ...out, artifact: { ...out.artifact, content, complete: false } };
  }
  return out;
}

/** Nome del canale del workspace (privato: lo autorizzano le policy della migrazione 20261219001700). */
export const realtimeTopic = (workspaceId: string): string => `hq:${workspaceId}`;

export interface RealtimeBridgeOptions {
  /** Stato della sottoscrizione (`SUBSCRIBED`, `CHANNEL_ERROR` se le policy rifiutano, `TIMED_OUT`, `CLOSED`). */
  onStatus?: (status: string, error?: Error) => void;
}

/**
 * Ponte tra l'event bus locale e Supabase Realtime: broadcast su un canale PRIVATO per workspace (decisione 137):
 * ricevono solo i membri, trasmette solo chi opera (non il Viewer). Gli eventi remoti si rivalidano con Zod e,
 * come sempre (decisione 110), non sono fonti di verità: chi li usa rilegge il DB, e la chat si legge dal DB.
 */
export function createSupabaseRealtimeBridge(
  client: RealtimeClientLike,
  workspaceId: string,
  options: RealtimeBridgeOptions = {},
): RealtimeBridge & RunLivePublisher {
  let channel: RealtimeChannelLike | null = null;
  let subscribed: Promise<void> = Promise.resolve();
  let wait = 0;
  let joinedAt = 0;
  let reopen: ReturnType<typeof setTimeout> | null = null;
  const handlers = new Set<(event: HqEvent) => void | Promise<void>>();

  /**
   * Le cadute di rete le ripara supabase-js; un canale chiuso dal server (token scaduto mentre il computer dormiva,
   * troppi messaggi) invece non rientra più, e il computer resterebbe sordo fino al riavvio.
   */
  const closedByServer = () => {
    channel = null;
    if (joinedAt && Date.now() - joinedAt > REOPEN_MAX_MS) wait = 0;
    wait = Math.min(Math.max(REOPEN_MS, wait * 2), REOPEN_MAX_MS);
    if (reopen) clearTimeout(reopen);
    reopen = setTimeout(() => {
      reopen = null;
      if (handlers.size > 0) void ensure();
    }, wait);
    reopen.unref?.();
  };

  const ensure = (): RealtimeChannelLike => {
    if (channel) return channel;
    const c = client
      .channel(realtimeTopic(workspaceId), { config: { private: true } })
      .on('broadcast', { event: EVENT_NAME }, ({ payload }) => {
        const parsed = HqEvent.safeParse(payload);
        if (!parsed.success || parsed.data.workspaceId !== workspaceId) return;
        for (const h of handlers) void h(parsed.data);
      });
    channel = c;
    // il socket deve avere il JWT della persona prima di entrare in un canale privato: poi la sottoscrizione
    subscribed = Promise.resolve()
      .then(() => client.realtime?.setAuth())
      .catch((e: unknown) => options.onStatus?.('AUTH_ERROR', e as Error))
      .then(() => {
        c.subscribe((status, error) => {
          options.onStatus?.(status, error);
          if (channel !== c) return;
          if (status === 'SUBSCRIBED') joinedAt = Date.now();
          else if (status === 'CLOSED') closedByServer();
        });
      });
    return c;
  };

  return {
    async send(event) {
      const c = ensure();
      await subscribed;
      await c.send({ type: 'broadcast', event: EVENT_NAME, payload: event });
    },
    async publish(live) {
      const parsed = RunLive.safeParse(live);
      if (!parsed.success) return;
      const c = ensure();
      await subscribed;
      await c.send({ type: 'broadcast', event: RUN_LIVE_EVENT, payload: fitLive(parsed.data) });
    },
    onReceive(handler) {
      handlers.add(handler);
      void ensure();
      return () => {
        handlers.delete(handler);
        if (handlers.size > 0) return;
        if (reopen) clearTimeout(reopen);
        reopen = null;
        // prima si dimentica il canale, poi si chiude: la nostra chiusura non deve sembrare quella del server
        const c = channel;
        channel = null;
        if (c) void client.removeChannel(c);
      };
    },
  };
}
