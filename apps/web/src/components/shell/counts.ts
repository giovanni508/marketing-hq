'use client';

import { useMemo } from 'react';
import { waitsForMe } from '@/components/approvals/logic';
import { useQuery } from '@/data/provider';
import { useApp } from '@/lib/app-context';

/** Quante consegne aspettano chi sta guardando: da decidere, o già approvate ma ancora da chiudere. */
export function usePendingCount(): number {
  const { workspaceId } = useApp();
  const q = useQuery(workspaceId, ['drafts'], (d) => d.listDrafts(workspaceId as string), [workspaceId]);
  return useMemo(
    () => (q.data ?? []).filter((d) => (d.draft.status === 'pending' && d.canDecide) || waitsForMe(d)).length,
    [q.data],
  );
}
