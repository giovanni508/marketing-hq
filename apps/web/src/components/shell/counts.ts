'use client';

import { useMemo } from 'react';
import { useQuery } from '@/data/provider';
import { useApp } from '@/lib/app-context';

/** Quante consegne aspettano una decisione di chi sta guardando. */
export function usePendingCount(): number {
  const { workspaceId } = useApp();
  const q = useQuery(workspaceId, ['drafts'], (d) => d.listDrafts(workspaceId as string), [workspaceId]);
  return useMemo(
    () => (q.data ?? []).filter((d) => d.draft.status === 'pending' && d.canDecide).length,
    [q.data],
  );
}
