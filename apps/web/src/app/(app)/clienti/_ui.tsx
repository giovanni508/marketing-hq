'use client';

import { cn, Skeleton } from '@hq/ui';
import { CaretRight } from '@phosphor-icons/react';
import type { ReactNode } from 'react';

/** Apertura nativa (tastiera e screen reader gratis) per le cose rare. */
export function Disclosure({
  summary,
  children,
  className,
}: {
  summary: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <details className={cn('group', className)}>
      <summary className="flex min-h-11 cursor-pointer select-none list-none items-center gap-2 rounded-ctl text-[13px] font-semibold text-text-dim hover:text-text [&::-webkit-details-marker]:hidden">
        <CaretRight
          size={12}
          weight="bold"
          aria-hidden
          className="transition-transform duration-200 ease-out-quart group-open:rotate-90 motion-reduce:transition-none"
        />
        {summary}
      </summary>
      <div className="pt-1">{children}</div>
    </details>
  );
}

/** Le iniziali del cliente in un quadrato stondato: si riconosce a colpo d'occhio anche senza logo. */
export function ClientMark({ name, className }: { name: string; className?: string }) {
  const initials = name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() ?? '')
    .join('');
  return (
    <span
      aria-hidden
      className={cn(
        'grid h-12 w-12 shrink-0 place-items-center rounded-ctl border border-line-strong bg-surface-3/70 font-display text-base text-text',
        className,
      )}
    >
      {initials}
    </span>
  );
}

/** La forma vera della scheda cliente mentre si carica: stesse misure della testata, delle schede e delle colonne. */
export function ClientPageSkeleton() {
  return (
    <div className="@container/cliente">
      <div className="grid grid-cols-1 gap-x-5 @[45rem]:grid-cols-[clamp(18.5rem,40cqw,28rem)_minmax(0,1fr)] @[45rem]:grid-rows-[auto_1fr]">
        <div className="@container min-w-0 @[45rem]:col-start-2">
          <HeaderSkeleton />
        </div>
        <Skeleton className="mb-5 h-[34rem] @[45rem]:col-start-1 @[45rem]:row-span-2 @[45rem]:row-start-1 @[45rem]:mb-0 @[45rem]:h-[calc(100dvh-8.75rem)]" />
        <div className="@container min-w-0 @[45rem]:col-start-2">
          <Skeleton className="mb-5 h-12 w-full max-w-xl" />
          <div className="grid grid-cols-1 gap-4 @3xl:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)]">
            <Skeleton className="h-80" />
            <div className="flex flex-col gap-4">
              <Skeleton className="h-52" />
              <Skeleton className="h-32" />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

function HeaderSkeleton() {
  return (
    <div className="mb-4 flex flex-col gap-4 @5xl:flex-row @5xl:items-start @5xl:justify-between">
      <div className="flex min-w-0 flex-1 items-start gap-4">
        <Skeleton className="h-16 w-16 shrink-0" />
        <div className="min-w-0 flex-1">
          {/* sul telefono nome e descrizione vanno a capo, e il link al sito ha una riga sua */}
          <Skeleton className="h-15 w-2/3 max-w-sm @xl:h-9" />
          <Skeleton className="mt-2 h-9 w-full max-w-md @xl:h-4" />
          <Skeleton className="mt-3 mb-10 h-5 w-52 @xl:mb-0" />
        </div>
      </div>
      <Skeleton className="h-[6.5rem] w-full @md:h-12 @md:w-[26rem]" />
    </div>
  );
}
