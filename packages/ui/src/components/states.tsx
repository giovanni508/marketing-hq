import type { ReactNode } from 'react';
import { cn } from '../cn.ts';
import { buttonClass } from './button.tsx';

export function Skeleton({ className }: { className?: string }) {
  return <div aria-hidden className={cn('skeleton', className)} />;
}

/** Stato vuoto: spiega cosa manca e come popolarlo. */
export function EmptyState({
  title,
  description,
  action,
  className,
  glyph,
}: {
  title: string;
  description?: ReactNode;
  action?: ReactNode;
  className?: string;
  glyph?: ReactNode;
}) {
  return (
    <div
      className={cn(
        'tone flex flex-col items-center gap-3 rounded-ink border-2 border-dashed border-line px-6 py-10 text-center',
        className,
      )}
    >
      {glyph ? <div className="text-text-faint">{glyph}</div> : null}
      <p className="font-display text-lg text-text">{title}</p>
      {description ? <p className="max-w-[48ch] text-sm text-text-dim">{description}</p> : null}
      {action}
    </div>
  );
}

/** Stato di errore: cosa è andato storto e come ripartire. Mai vago, mai colpevolizzante. */
export function ErrorState({
  title,
  description,
  onRetry,
  className,
}: {
  title: string;
  description?: ReactNode;
  onRetry?: () => void;
  className?: string;
}) {
  return (
    <div
      role="alert"
      className={cn(
        'flex flex-col items-start gap-3 rounded-ink border-2 border-bad/60 bg-[#2a1517] p-5',
        className,
      )}
    >
      <p className="font-display text-lg text-[#ffb4b3]">{title}</p>
      {description ? <p className="max-w-[60ch] text-sm text-text-dim">{description}</p> : null}
      {onRetry ? (
        <button type="button" className={buttonClass('secondary', 'sm')} onClick={onRetry}>
          Riprova
        </button>
      ) : null}
    </div>
  );
}
