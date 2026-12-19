'use client';

import type { ChatChannelKey, ChatMessage } from '@hq/core/browser';
import { type RefObject, useEffect, useRef } from 'react';
import type { DataSource } from '@/data/source';
import type { Id } from '@/data/types';

/** Il messaggio più recente tra quelli visibili (l'ordine è quello della conversazione, il più vecchio per primo). */
export function newestVisible(ids: readonly string[], visible: ReadonlySet<string>): string | null {
  for (let i = ids.length - 1; i >= 0; i--) {
    const id = ids[i] as string;
    if (visible.has(id)) return id;
  }
  return null;
}

const SETTLE_MS = 600;

/**
 * Segna letto solo ciò che si vede: osserva le righe (`data-message-id`) dentro l'area che scorre e, a scheda in primo piano,
 * dopo una breve pausa segna letto fino al messaggio più recente visibile. Un messaggio arrivato mentre si legge più in alto
 * non si segna: si segna quando ci si arriva. Una sola scrittura per avanzamento, mai due volte lo stesso messaggio.
 */
export function useMarkVisibleRead({
  ds,
  workspaceId,
  channel,
  scroller,
  messages,
}: {
  ds: Pick<DataSource, 'markChatRead'>;
  workspaceId: Id;
  channel: ChatChannelKey;
  scroller: RefObject<HTMLElement | null>;
  messages: readonly ChatMessage[];
}) {
  const marked = useRef<string | null>(null);
  const markedAt = useRef(-1);
  const order = useRef<string[]>([]);
  const visible = useRef(new Set<string>());
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const key = `${workspaceId}|${channel}`;
  const ids = messages.map((m) => m.id).join(',');

  // cambia canale: si riparte da zero
  // biome-ignore lint/correctness/useExhaustiveDependencies: `key` identifica workspace e canale
  useEffect(() => {
    marked.current = null;
    markedAt.current = -1;
    visible.current = new Set();
  }, [key]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: `ids` e `key` riassumono messaggi e canale
  useEffect(() => {
    const root = scroller.current;
    if (!root || messages.length === 0) return;
    order.current = messages.map((m) => m.id);
    const seen = visible.current;

    const flush = () => {
      timer.current = null;
      if (document.visibilityState === 'hidden') return;
      const id = newestVisible(order.current, seen);
      if (!id) return;
      const at = order.current.indexOf(id);
      if (at <= markedAt.current) return;
      const prev = { id: marked.current, at: markedAt.current };
      marked.current = id;
      markedAt.current = at;
      void ds.markChatRead(workspaceId, channel, id).catch(() => {
        // non scritto: si riprova al prossimo avanzamento
        if (marked.current === id) {
          marked.current = prev.id;
          markedAt.current = prev.at;
        }
      });
    };
    const schedule = () => {
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(flush, SETTLE_MS);
    };

    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          const id = (e.target as HTMLElement).dataset.messageId;
          if (!id) continue;
          // "visibile" = si vede almeno metà del messaggio, oppure metà dell'area (messaggi più alti dell'area)
          const half =
            e.intersectionRatio >= 0.5 ||
            e.intersectionRect.height >= (e.rootBounds?.height ?? Number.POSITIVE_INFINITY) * 0.5;
          if (e.isIntersecting && half) seen.add(id);
          else seen.delete(id);
        }
        schedule();
      },
      { root, threshold: [0, 0.25, 0.5, 0.75, 1] },
    );
    for (const el of root.querySelectorAll<HTMLElement>('[data-message-id]')) io.observe(el);
    document.addEventListener('visibilitychange', schedule);
    return () => {
      io.disconnect();
      document.removeEventListener('visibilitychange', schedule);
      if (timer.current) clearTimeout(timer.current);
      timer.current = null;
    };
  }, [ds, workspaceId, channel, scroller, ids, key]);
}
