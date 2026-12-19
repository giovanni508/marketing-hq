import type { CSSProperties, ReactNode } from 'react';
import { cn } from '../cn.ts';

/** Balloon di carta per i messaggi degli agenti. `think` per le nuvolette (stato "sta pensando"). */
export function Balloon({
  children,
  className,
  think,
  tail = true,
  accent,
}: {
  children: ReactNode;
  className?: string;
  think?: boolean;
  tail?: boolean;
  accent?: string;
}) {
  return (
    <div
      className={cn(
        'balloon px-3.5 py-2.5 text-sm leading-snug',
        tail && !think && 'balloon-tail',
        think && 'balloon-think',
        className,
      )}
      style={accent ? ({ boxShadow: `3px 3px 0 ${accent}` } as CSSProperties) : undefined}
    >
      {children}
    </div>
  );
}

/** Linee cinetiche animate: un lampo che si espande dal centro. Decorativo (aria-hidden). */
export function SpeedLines({
  color = 'var(--color-signal)',
  className,
  burst,
  x = '50%',
  y = '50%',
}: {
  color?: string;
  className?: string;
  /** true: un solo scoppio; false: statico. */
  burst?: boolean;
  x?: string;
  y?: string;
}) {
  return (
    <span
      aria-hidden
      className={cn(
        'speed-lines pointer-events-none absolute inset-0',
        burst && 'animate-kinetic',
        className,
      )}
      style={{
        ['--sl-color' as string]: color,
        ['--sl-x' as string]: x,
        ['--sl-y' as string]: y,
        opacity: burst ? undefined : 0.12,
      }}
    />
  );
}

/** Onomatopea in stile manga ("ZUUM", "PING"): testo display inclinato con contorno. */
export function Onomatopoeia({
  children,
  color = 'var(--color-signal)',
  className,
}: {
  children: ReactNode;
  color?: string;
  className?: string;
}) {
  return (
    <span
      aria-hidden
      className={cn('pointer-events-none inline-block -rotate-6 select-none font-display text-lg', className)}
      style={{ color, WebkitTextStroke: '2px var(--color-ink)', paintOrder: 'stroke fill' } as CSSProperties}
    >
      {children}
    </span>
  );
}
