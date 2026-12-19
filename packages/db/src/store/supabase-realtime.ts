import { HqEvent, type RealtimeBridge } from '@hq/core';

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
): RealtimeBridge {
  let channel: RealtimeChannelLike | null = null;
  let subscribed: Promise<void> = Promise.resolve();
  const handlers = new Set<(event: HqEvent) => void | Promise<void>>();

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
        c.subscribe((status, error) => options.onStatus?.(status, error));
      });
    return c;
  };

  return {
    async send(event) {
      const c = ensure();
      await subscribed;
      await c.send({ type: 'broadcast', event: EVENT_NAME, payload: event });
    },
    onReceive(handler) {
      handlers.add(handler);
      void ensure();
      return () => {
        handlers.delete(handler);
        if (handlers.size === 0 && channel) {
          void client.removeChannel(channel);
          channel = null;
        }
      };
    },
  };
}
