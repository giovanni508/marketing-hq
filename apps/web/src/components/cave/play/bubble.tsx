'use client';

import { cn } from '@hq/ui';
import { Confetti } from '@phosphor-icons/react';
import { inkOf } from '@/lib/ink';
import type { Play } from './play-store';

/**
 * La battuta del gioco. Bordo tratteggiato, codina a pallini e la scritta «per gioco»: si deve capire al volo che non è
 * un messaggio della chat.
 */
export function PlayLine({
  line,
  color,
  name,
  className,
}: {
  line: string;
  color: string;
  name: string;
  className?: string;
}) {
  return (
    <div
      role="status"
      data-testid="gioco-battuta"
      className={cn(
        'relative rounded-card border-2 border-dashed bg-cave/90 px-3 py-2 text-[13px] leading-snug text-text motion-safe:animate-rise',
        className,
      )}
      style={{ borderColor: `color-mix(in oklab, ${color} 65%, transparent)` }}
    >
      <span className="mb-0.5 flex items-center gap-1.5 text-[11px] font-medium text-text-dim">
        <Confetti size={13} aria-hidden style={{ color: inkOf(color) }} />
        {name}, per gioco
      </span>
      <span className="block [overflow-wrap:anywhere]">{line}</span>
    </div>
  );
}

/** La battuta sopra la testa dell'agente, nella scena 3D. */
export function PlayBubble({ play, color, name }: { play: Play; color: string; name: string }) {
  if (!play.line) return null;
  const dot = { borderColor: `color-mix(in oklab, ${color} 65%, transparent)` };
  return (
    <div style={{ transform: 'translate(-26px, calc(-100% - 22px))', width: 'max-content', maxWidth: 236 }}>
      <PlayLine line={play.line} color={color} name={name} className="shadow-float" />
      <span
        aria-hidden
        className="absolute -bottom-3 left-5 h-2.5 w-2.5 rounded-full border-2 bg-cave"
        style={dot}
      />
      <span
        aria-hidden
        className="absolute -bottom-5 left-[14px] h-1.5 w-1.5 rounded-full border bg-cave"
        style={dot}
      />
    </div>
  );
}
