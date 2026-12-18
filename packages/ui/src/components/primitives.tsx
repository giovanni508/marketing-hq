import type { ComponentProps, CSSProperties, ReactNode } from 'react';
import { cn } from '../cn.ts';

/** Pannello a vignetta: contorno a inchiostro, ombra dura, retino facoltativo. */
export function Panel({
  className,
  tone,
  flat,
  ...props
}: ComponentProps<'div'> & { tone?: boolean; flat?: boolean }) {
  return <div className={cn(flat ? 'ink-panel-flat' : 'ink-panel', tone && 'tone', className)} {...props} />;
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
      className={cn('flex items-center justify-between gap-3 border-b-2 border-ink px-4 py-2.5', className)}
    >
      <h2 id={id} className="text-sm font-semibold tracking-tight text-text">
        {title}
      </h2>
      {aside ? <div className="flex items-center gap-2 text-xs text-text-dim">{aside}</div> : null}
    </div>
  );
}

/** Titolo di pagina in carattere display, con linea cinetica sottostante. */
export function PageTitle({
  title,
  subtitle,
  actions,
  color,
}: {
  title: string;
  subtitle?: ReactNode;
  actions?: ReactNode;
  color?: string;
}) {
  return (
    <header className="mb-6 flex flex-wrap items-end justify-between gap-4">
      <div className="min-w-0">
        <h1
          className="font-display text-[1.75rem] leading-[1.1] tracking-tight text-text sm:text-4xl"
          style={
            color
              ? ({ textShadow: `3px 3px 0 color-mix(in oklab, ${color} 55%, black)` } as CSSProperties)
              : undefined
          }
        >
          {title}
        </h1>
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
        'inline-flex items-center gap-1 rounded-ink border border-line-strong bg-surface-2 px-1.5 py-0.5 text-[11px] font-medium leading-none text-text-dim',
        className,
      )}
      style={color ? { borderColor: color, color } : undefined}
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
        ? 'rotate-45 rounded-[1px]'
        : light === 'red'
          ? 'rounded-[1px]'
          : 'rounded-full bg-transparent';
  return (
    <span
      role="img"
      aria-label={LIGHT_LABEL[light]}
      className={cn(
        'inline-block shrink-0 border-2 border-ink',
        shape,
        pulse && 'animate-pulse-ring',
        className,
      )}
      style={{
        width: size,
        height: size,
        background: light === 'grey' ? 'transparent' : c,
        boxShadow: light === 'grey' ? `inset 0 0 0 1.5px ${c}` : undefined,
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
      className={cn('h-2 w-full overflow-hidden rounded-[2px] border border-ink bg-cave-deep', className)}
    >
      <div
        className="h-full transition-[width] duration-700 ease-out-quart"
        style={{ width: `${pct}%`, background: color }}
      />
    </div>
  );
}

export function Kbd({ children }: { children: ReactNode }) {
  return (
    <kbd className="rounded-[2px] border border-line-strong bg-surface-2 px-1 font-mono text-[10px] text-text-dim">
      {children}
    </kbd>
  );
}

export function Divider({ className }: { className?: string }) {
  return <hr className={cn('border-0 border-t border-line', className)} />;
}
