'use client';

import { useEffect } from 'react';
import { useQuery } from '@/data/provider';
import type { Id } from '@/data/types';
import { type RunSource, runSources } from './run-sources';

/**
 * Le fonti della run da cui viene una consegna. Si leggono una volta: una run finita non cambia più. Se sta ancora
 * scrivendo il resoconto si riguarda dopo qualche secondo. Una run che non c'è più non è un errore da mostrare.
 */
export function useRunSources(workspaceId: Id | null, runId: Id | null): RunSource[] {
  const { data, refresh } = useQuery(
    runId ? workspaceId : null,
    [],
    async (d) => (workspaceId && runId ? await d.getRun(workspaceId, runId).catch(() => null) : null),
    [workspaceId, runId],
  );
  const writing = data?.run.status === 'running';
  useEffect(() => {
    if (!writing) return;
    const t = setInterval(() => void refresh(), 5000);
    return () => clearInterval(t);
  }, [writing, refresh]);
  return runId ? runSources(data?.run.output) : [];
}
