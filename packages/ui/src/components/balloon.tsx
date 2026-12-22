import type { CSSProperties, ReactNode } from 'react';
import { cn } from '../cn.ts';

/** Fumetto con le parole di un agente. `think` per le nuvolette (stato "sta pensando"). */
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
  /** Colore dell'agente che parla: tinge appena il bordo. */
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
      style={
        accent
          ? ({ borderColor: `color-mix(in oklab, ${accent} 45%, transparent)` } as CSSProperties)
          : undefined
      }
    >
      {children}
    </div>
  );
}

/**
 * Luce che si apre da un punto e si spegne: una volta sola, quando succede qualcosa (cliente creato, ordine partito).
 * Decorativa (aria-hidden); con movimento ridotto non si vede.
 */
export function LightBurst({
  color = 'var(--color-signal)',
  className,
  x = '50%',
  y = '50%',
}: {
  color?: string;
  className?: string;
  x?: string;
  y?: string;
}) {
  return (
    <span
      aria-hidden
      className={cn('light-burst pointer-events-none absolute inset-0 animate-burst', className)}
      style={{
        ['--lb-color' as string]: color,
        ['--lb-x' as string]: x,
        ['--lb-y' as string]: y,
      }}
    />
  );
}
