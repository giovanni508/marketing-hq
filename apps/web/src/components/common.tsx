'use client';

import { Badge, ErrorState, Skeleton } from '@hq/ui';
import type { ReactNode } from 'react';
import type { Query } from '@/data/provider';
import { LEVEL_LABEL } from '@/lib/fmt';

/** Gestisce caricamento (scheletro con la stessa forma), errore e vuoto in un punto solo. */
export function Boundary<T>({
  q,
  skeleton,
  children,
  errorTitle = 'Non riesco a caricare i dati',
}: {
  q: Query<T>;
  skeleton?: ReactNode;
  children: (data: T) => ReactNode;
  errorTitle?: string;
}) {
  if (q.error) return <ErrorState title={errorTitle} description={q.error.message} onRetry={q.reload} />;
  if (!q.data)
    return (
      <div role="status" aria-busy="true" aria-label="Caricamento">
        {skeleton ?? (
          <div className="flex flex-col gap-3">
            <Skeleton className="h-10 w-1/3" />
            <Skeleton className="h-40" />
            <Skeleton className="h-40" />
          </div>
        )}
      </div>
    );
  return <>{children(q.data)}</>;
}

export const LEVEL_COLOR = {
  read: 'var(--color-off)',
  draft: 'var(--color-info)',
  action: 'var(--color-signal)',
  spend: 'var(--color-bad)',
} as const;

export function LevelBadge({ level }: { level: keyof typeof LEVEL_LABEL }) {
  return <Badge color={LEVEL_COLOR[level]}>{LEVEL_LABEL[level]}</Badge>;
}

export function SkeletonRows({ n = 5, h = 'h-16' }: { n?: number; h?: string }) {
  return (
    <div className="flex flex-col gap-2.5">
      {Array.from({ length: n }, (_, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: scheletri identici e statici
        <Skeleton key={`s${i}`} className={h} />
      ))}
    </div>
  );
}
