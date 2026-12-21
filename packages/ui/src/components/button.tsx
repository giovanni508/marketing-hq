import type { ComponentProps } from 'react';
import { cn } from '../cn.ts';

type Variant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'agent';
type Size = 'sm' | 'md' | 'lg';

const base =
  'inline-flex select-none items-center justify-center gap-2 whitespace-nowrap rounded-ink border-2 border-ink font-semibold transition-[transform,box-shadow,background-color,opacity] duration-150 ease-out-quart disabled:pointer-events-none disabled:opacity-45 aria-disabled:pointer-events-none aria-disabled:opacity-45 active:translate-x-[2px] active:translate-y-[2px] active:shadow-none';
const variants: Record<Variant, string> = {
  primary: 'bg-signal text-signal-ink shadow-ink-sm hover:bg-[#f6c973]',
  secondary: 'bg-surface-3 text-text shadow-ink-sm hover:bg-[#2a3a4d]',
  ghost:
    'border-transparent bg-transparent text-text-dim shadow-none hover:bg-surface-2 hover:text-text active:translate-x-0 active:translate-y-0',
  danger: 'bg-[#3a1a1d] text-[#ffb4b3] shadow-ink-sm hover:bg-[#4a2024]',
  agent: 'text-cave shadow-ink-sm hover:brightness-110',
};
const sizes: Record<Size, string> = {
  sm: 'h-8 px-3 text-xs',
  md: 'h-10 px-4 text-sm',
  lg: 'h-12 px-6 text-base',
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
