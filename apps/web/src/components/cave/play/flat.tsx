'use client';

import { cn } from '@hq/ui';
import type { ReactNode } from 'react';
import { MOVES } from './moves';
import type { Play } from './play-store';

/**
 * Il gioco senza la stanza 3D (telefono e vista 2D): la stessa mossa raccontata con l'avatar, in CSS. Con il movimento
 * ridotto `play.move` è vuoto e l'avatar resta fermo.
 */
export function PlayAvatar({ play, children }: { play: Play | null; children: ReactNode }) {
  const move = play?.move ?? null;
  return (
    <span className="relative inline-flex shrink-0">
      <span
        key={play && move ? play.id : 'fermo'}
        className={cn('inline-flex', move && `gioco-mossa gioco-${move}`)}
        style={
          move
            ? { animationDuration: `${MOVES[move].seconds}s`, animationDelay: `${play?.delay ?? 0}ms` }
            : undefined
        }
      >
        {children}
      </span>
      {move && play?.prank === 'frusta' ? (
        <span
          key={`s${play.id}`}
          aria-hidden
          className="gioco-schiocco pointer-events-none absolute -right-7 -top-3 rounded-chip bg-text px-1.5 py-0.5 text-[11px] font-bold leading-tight text-cave"
          style={{ animationDelay: `${play.delay ?? 0}ms` }}
        >
          Sciac!
        </span>
      ) : null}
    </span>
  );
}
