'use client';

import { cn } from '@hq/ui';
import { CornersOut, type Icon, Minus, Plus } from '@phosphor-icons/react';
import type { KeyboardEvent } from 'react';
import { resetView, turnView, useViewFlags, zoomView } from './view-store';

const TURN: Record<string, [number, number]> = {
  ArrowLeft: [0.2, 0],
  ArrowRight: [-0.2, 0],
  ArrowUp: [0, 0.12],
  ArrowDown: [0, -0.12],
};

/** Avvicinati, allontanati, vista d'insieme: gli stessi gesti di rotella e trascinamento, anche da tastiera. */
export function ZoomButtons({ selected, onOverview }: { selected: boolean; onOverview: () => void }) {
  const { closer, farther, moved } = useViewFlags();
  // con il fuoco su un pulsante le frecce girano la stanza
  const keys = (e: KeyboardEvent) => {
    const t = TURN[e.key];
    if (!t || e.ctrlKey || e.altKey || e.metaKey) return;
    e.preventDefault();
    turnView(t[0], t[1], 6);
  };
  const button = (label: string, title: string, I: Icon, on: boolean, act: () => void) => (
    <button
      type="button"
      aria-label={label}
      title={title}
      // `aria-disabled` e non `disabled`: arrivati al limite il fuoco non deve sparire
      aria-disabled={!on || undefined}
      aria-describedby="giro-tastiera"
      onKeyDown={keys}
      onClick={() => {
        if (on) act();
      }}
      className={cn(
        'grid h-10 w-10 place-items-center rounded-ctl text-text-dim transition-[scale,background-color,color] hover:bg-surface-3/70 hover:text-text active:scale-[0.94] pointer-coarse:h-11 pointer-coarse:w-11',
        !on && 'opacity-45 hover:bg-transparent hover:text-text-dim active:scale-100',
      )}
    >
      <I size={18} weight="bold" aria-hidden />
    </button>
  );
  return (
    <fieldset
      aria-label="Zoom della Caverna"
      className="glass pointer-events-auto absolute bottom-1 left-2 z-10 flex flex-col rounded-[17px] p-1 shadow-float"
    >
      {button('Avvicina', 'Avvicina (rotella)', Plus, closer, () => zoomView(0.7))}
      {button('Allontana', 'Allontana (rotella)', Minus, farther, () => zoomView(1 / 0.7))}
      {button("Vista d'insieme", "Vista d'insieme", CornersOut, moved || selected, () => {
        resetView();
        onOverview();
      })}
      <span id="giro-tastiera" className="sr-only">
        Con le frecce giri la stanza
      </span>
    </fieldset>
  );
}
