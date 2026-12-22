import type { ComponentProps } from 'react';
import { cn } from '../cn.ts';

type Variant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'agent';
type Size = 'sm' | 'md' | 'lg';

const base =
  'inline-flex select-none items-center justify-center gap-2 whitespace-nowrap border font-semibold transition-[scale,background-color,border-color,color,filter,opacity] duration-200 ease-out-quart disabled:pointer-events-none disabled:opacity-45 aria-disabled:pointer-events-none aria-disabled:opacity-45 active:scale-[0.97]';
const variants: Record<Variant, string> = {
  primary: 'border-transparent bg-signal text-signal-ink hover:bg-signal-hi',
  secondary: 'border-line bg-surface-3/70 text-text hover:border-line-strong hover:bg-surface-3',
  ghost: 'border-transparent bg-transparent text-text-dim hover:bg-surface-3/50 hover:text-text',
  danger: 'border-bad/35 bg-bad-surface text-bad-text hover:border-bad/70',
  agent: 'border-transparent text-cave hover:brightness-110',
};
const sizes: Record<Size, string> = {
  sm: 'h-8 rounded-[11px] px-3 text-xs',
  md: 'h-10 rounded-ctl px-4 text-sm',
  lg: 'h-12 rounded-[16px] px-6 text-base',
};

export function buttonClass(variant: Variant = 'secondary', size: Size = 'md', className?: string) {
  return cn(base, variants[variant], sizes[size], className);
}

/** Anello che gira (a movimento ridotto resta fermo: il testo accanto dice già che è in corso). */
export function Spinner({ size = 14, className }: { size?: number; className?: string }) {
  return (
    <span
      aria-hidden
      className={cn(
        'inline-block shrink-0 rounded-full border-2 border-current border-r-transparent motion-safe:animate-spin',
        className,
      )}
      style={{ width: size, height: size }}
    />
  );
}

/**
 * `busy`: l'azione è partita e sta lavorando. Il pulsante resta leggibile (non sbiadisce come uno spento), mostra un
 * anello che gira, non accetta altri clic e lo dice agli screen reader (`aria-busy`).
 */
export function Button({
  variant = 'secondary',
  size = 'md',
  className,
  type = 'button',
  busy,
  disabled,
  children,
  'aria-busy': ariaBusy,
  ...props
}: ComponentProps<'button'> & { variant?: Variant; size?: Size; busy?: boolean }) {
  return (
    <button
      type={type}
      className={cn(buttonClass(variant, size, className), busy && 'disabled:opacity-100 cursor-progress')}
      disabled={disabled || busy}
      aria-busy={busy || ariaBusy}
      {...props}
    >
      {busy ? <Spinner size={size === 'sm' ? 12 : 14} /> : null}
      {children}
    </button>
  );
}
