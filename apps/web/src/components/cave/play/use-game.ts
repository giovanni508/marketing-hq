'use client';

import { useCallback } from 'react';
import { useReducedMotion } from '@/lib/hooks';
import { emoteRequest, nextRow, prankRequest, type Row } from './game';
import type { MoveId } from './moves';
import type { Prank } from './play-store';
import { readySounds } from './sounds';
import { requestPlay } from './stage-calls';

const rows = new Map<string, Row>();

/** I comandi del gioco per un agente: tutto resta in questa pagina, niente server e niente chat. */
export function useGame(slug: string): { prank: (p: Prank) => void; emote: (m: MoveId) => void } {
  const reduced = useReducedMotion();
  return {
    prank: useCallback(
      (p: Prank) => {
        const now = performance.now();
        const key = `${slug}.${p}`;
        const prev = rows.get(key);
        // due clic quasi insieme sono uno solo
        if (prev && now - prev.at < 220) return;
        const row = nextRow(prev, now);
        rows.set(key, row);
        // un complimento e la pace è fatta: gli schiocchi ripartono da capo
        if (p !== 'frusta') rows.delete(`${slug}.frusta`);
        readySounds();
        requestPlay(prankRequest(slug, p, row, reduced));
      },
      [slug, reduced],
    ),
    emote: useCallback((m: MoveId) => requestPlay(emoteRequest(slug, m, reduced)), [slug, reduced]),
  };
}
