import { HqEvent, type RealtimeBridge } from '@hq/core';

/** Canale Realtime minimo (broadcast), compatibile con `supabase.channel(...)`. */
export interface RealtimeChannelLike {
  on(
    type: 'broadcast',
    filter: { event: string },
    callback: (message: { payload: unknown }) => void,
  ): RealtimeChannelLike;
  subscribe(callback?: (status: string) => void): RealtimeChannelLike;
  send(message: { type: 'broadcast'; event: string; payload: unknown }): Promise<unknown>;
}

export interface RealtimeClientLike {
  channel(name: string): RealtimeChannelLike;
  removeChannel(channel: RealtimeChannelLike): Promise<unknown> | unknown;
}

const EVENT_NAME = 'hq-event';

/**
 * Ponte tra l'event bus locale e Supabase Realtime (broadcast su un canale per workspace):
 * gli eventi di un computer arrivano agli altri. Gli eventi remoti si rivalidano con Zod.
 */
export function createSupabaseRealtimeBridge(
  client: RealtimeClientLike,
  workspaceId: string,
): RealtimeBridge {
  let channel: RealtimeChannelLike | null = null;
  const handlers = new Set<(event: HqEvent) => void | Promise<void>>();

  const ensure = (): RealtimeChannelLike => {
    if (channel) return channel;
    channel = client
      .channel(`hq:${workspaceId}`)
      .on('broadcast', { event: EVENT_NAME }, ({ payload }) => {
        const parsed = HqEvent.safeParse(payload);
        if (!parsed.success || parsed.data.workspaceId !== workspaceId) return;
        for (const h of handlers) void h(parsed.data);
      })
      .subscribe();
    return channel;
  };

  return {
    async send(event) {
      await ensure().send({ type: 'broadcast', event: EVENT_NAME, payload: event });
    },
    onReceive(handler) {
      handlers.add(handler);
      ensure();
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
