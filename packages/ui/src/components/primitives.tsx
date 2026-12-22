import type { ComponentProps, CSSProperties, ReactNode } from 'react';
import { cn } from '../cn.ts';

/** Riquadro dentro una lastra. `tone` accende un alone di luce nel colore `--tone-color`. */
export function Panel({
  className,
  tone,
  flat,
  ...props
}: ComponentProps<'div'> & { tone?: boolean; flat?: boolean }) {
  return <div className={cn(flat ? 'panel-flat' : 'panel', tone && 'tone', className)} {...props} />;
}

export function PanelHeader({
  title,
  aside,
  className,
  id,
}: {
  title: ReactNode;
  aside?: ReactNode;
  className?: string;
  id?: string;
}) {
  return (
    <div
      className={cn(
        'flex flex-wrap items-center justify-between gap-x-3 gap-y-1 border-b border-line px-4 py-3',
        className,
      )}
    >
      <h2 id={id} className="text-[15px] font-semibold tracking-tight text-text">
        {title}
      </h2>
      {aside ? <div className="flex items-center gap-2 text-xs text-text-dim">{aside}</div> : null}
    </div>
  );
}

/** Titolo di schermata: Saira allargata, con le azioni principali a destra. */
export function PageTitle({
  title,
  subtitle,
  actions,
}: {
  title: string;
  subtitle?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <header className="mb-6 flex flex-wrap items-end justify-between gap-4">
      <div className="min-w-0">
        <h1 className="font-display text-[1.7rem] leading-[1.08] text-text sm:text-[2.1rem]">{title}</h1>
        {subtitle ? <p className="mt-2 max-w-[65ch] text-sm text-text-dim">{subtitle}</p> : null}
      </div>
      {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
    </header>
  );
}

export function Badge({ className, color, children, ...props }: ComponentProps<'span'> & { color?: string }) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 rounded-chip border border-line bg-surface-3/40 px-2 py-1 text-[11.5px] font-medium leading-none text-text-dim',
        className,
      )}
      style={
        color
          ? {
              borderColor: `color-mix(in oklab, ${color} 38%, transparent)`,
              background: `color-mix(in oklab, ${color} 13%, transparent)`,
              color,
            }
          : undefined
      }
      {...props}
    >
      {children}
    </span>
  );
}

export type Light = 'green' | 'yellow' | 'red' | 'grey';
const LIGHT_COLOR: Record<Light, string> = {
  green: 'var(--color-ok)',
  yellow: 'var(--color-warn)',
  red: 'var(--color-bad)',
  grey: 'var(--color-off)',
};
export const LIGHT_LABEL: Record<Light, string> = {
  green: 'Funziona',
  yellow: 'Attenzione',
  red: 'Errore',
  grey: 'Non collegato',
};

/** Spia: colore + forma diversa per ogni stato, così non dipende solo dal colore. */
export function StatusLight({
  light,
  size = 10,
  pulse,
  className,
}: {
  light: Light;
  size?: number;
  pulse?: boolean;
  className?: string;
}) {
  const c = LIGHT_COLOR[light];
  const shape =
    light === 'green'
      ? 'rounded-full'
      : light === 'yellow'
        ? 'rotate-45 rounded-[2px]'
        : light === 'red'
          ? 'rounded-[2px]'
          : 'rounded-full';
  return (
    <span
      role="img"
      aria-label={LIGHT_LABEL[light]}
      className={cn('inline-block shrink-0', shape, pulse && 'animate-pulse-ring', className)}
      style={{
        // il rombo ruotato sembra più grande: lo si riduce di poco per dare lo stesso peso alle quattro forme
        width: light === 'yellow' ? size * 0.82 : size,
        height: light === 'yellow' ? size * 0.82 : size,
        background: light === 'grey' ? 'transparent' : c,
        boxShadow:
          light === 'grey'
            ? `inset 0 0 0 1.5px ${c}`
            : pulse
              ? undefined
              : `0 0 ${size}px -1px color-mix(in oklab, ${c} 75%, transparent)`,
        ['--pulse' as string]: c,
      }}
    />
  );
}

export function Meter({
  value,
  max = 100,
  color = 'var(--color-signal)',
  label,
  className,
}: {
  value: number;
  max?: number;
  color?: string;
  label: string;
  className?: string;
}) {
  const pct = Math.max(0, Math.min(100, (value / max) * 100));
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuenow={Math.round(pct)}
      aria-valuemin={0}
      aria-valuemax={100}
      className={cn('h-1.5 w-full overflow-hidden rounded-full bg-surface-3/70', className)}
    >
      <div
        className="h-full rounded-full transition-[width] duration-700 ease-out-quart"
        style={{ width: `${pct}%`, background: color }}
      />
    </div>
  );
}

export function Kbd({ children }: { children: ReactNode }) {
  return (
    <kbd className="rounded-[6px] border border-line-strong bg-surface-3/50 px-1.5 py-px font-sans text-[11px] text-text-dim">
      {children}
    </kbd>
  );
}

export function Divider({ className }: { className?: string }) {
  return <hr className={cn('border-0 border-t border-line', className)} />;
}

/** Variabile CSS del colore di un alone (`.tone`), da mettere in `style`. */
export function toneStyle(color: string, percent = 16): CSSProperties {
  return { ['--tone-color' as string]: `color-mix(in oklab, ${color} ${percent}%, transparent)` };
}
