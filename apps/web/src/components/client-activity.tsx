'use client';

import { Panel } from '@hq/ui';
import { ArrowRight } from '@phosphor-icons/react';
import Link from 'next/link';
import { useMemo } from 'react';
import { StopAllControl, StopOneControl } from '@/components/elimina';
import { WorkOrb } from '@/components/work-orb';
import { useQuery } from '@/data/provider';
import type { Id } from '@/data/types';
import {
  activitySummary,
  type ClientProcess,
  importProcesses,
  processesByClient,
  sinceText,
  stoppableCount,
  styleProcesses,
} from '@/lib/client-activity';
import { useNow } from '@/lib/hooks';

/** Processi attivi per cliente (run in coda o in corso), aggiornati in tempo reale dall'argomento `runs`. */
export function useClientProcesses(workspaceId: Id | null): Map<string, ClientProcess[]> {
  const q = useQuery(workspaceId, ['runs'], (d) => d.listRuns(workspaceId as string), [workspaceId]);
  return useMemo(() => processesByClient(q.data ?? []), [q.data]);
}

/** Nella lista clienti: una riga sola, con l'orb, solo se per quel cliente sta girando qualcosa. */
export function ClientActivityChip({ list }: { list: readonly ClientProcess[] | undefined }) {
  if (!list || list.length === 0) return null;
  const working = list.some((p) => p.state === 'working');
  const lead = list.find((p) => p.state === 'working') ?? list[0];
  const text = activitySummary(list);
  return (
    <p
      role="status"
      data-testid="client-activity"
      className="mt-1.5 inline-flex max-w-full items-center gap-1.5 rounded-full border border-line-strong bg-surface-2 py-0.5 pl-1 pr-2.5 text-xs font-medium text-text"
    >
      <WorkOrb size={20} state={working ? 'working' : 'breathing'} color={lead?.color ?? undefined} />
      <span className="truncate">{text}</span>
    </p>
  );
}

/**
 * Nella lista clienti, fuori dal link della scheda: «Ferma» per tutte le run del cliente che posso fermare
 * (decisione 474), con conferma.
 */
export function ClientStopControl({
  workspaceId,
  clientId,
  list,
}: {
  workspaceId: Id | null;
  clientId: Id;
  list: readonly ClientProcess[] | undefined;
}) {
  const n = stoppableCount(list);
  if (n === 0) return null;
  return (
    <div className="mt-1.5 flex justify-end" data-testid="client-stop">
      <StopAllControl workspaceId={workspaceId} count={n} clientId={clientId} label="Ferma" />
    </div>
  );
}

/** Nella scheda del cliente: cosa sta girando adesso e da quanto, con il link alla Live. */
export function ClientActivityPanel({ workspaceId, clientId }: { workspaceId: Id | null; clientId: Id }) {
  const all = useClientProcesses(workspaceId);
  const history = useQuery(
    workspaceId,
    ['imports'],
    (d) => d.getClientHistory(workspaceId as string, clientId),
    [workspaceId, clientId],
  );
  const style = useQuery(workspaceId, ['style'], (d) => d.getClientStyle(workspaceId as string, clientId), [
    workspaceId,
    clientId,
  ]);
  const now = useNow();
  const list = [
    ...(all.get(clientId) ?? []),
    ...importProcesses(history.data?.imports ?? []),
    ...styleProcesses(style.data?.run),
  ];
  // a riposo: una riga sola e discreta, per non rubare spazio (soprattutto sul telefono)
  if (list.length === 0)
    return (
      <p data-testid="client-activity-panel" className="-mt-2 mb-4 text-xs text-text-faint">
        Niente in corso per questo cliente.
      </p>
    );
  const stoppable = stoppableCount(list);
  return (
    <Panel className="mb-5 p-3.5" data-testid="client-activity-panel">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-semibold">Cosa sta girando adesso</h2>
        {stoppable > 1 ? (
          <StopAllControl workspaceId={workspaceId} count={stoppable} clientId={clientId} />
        ) : null}
      </div>
      <ul className="flex flex-col gap-2" aria-live="polite">
        {list.map((p) => (
          <li key={p.id} className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <WorkOrb
              size={20}
              state={p.state === 'working' ? 'working' : 'breathing'}
              color={p.color ?? undefined}
            />
            <span className="min-w-0 flex-1 text-sm">
              <strong className="font-semibold" style={p.color ? { color: p.color } : undefined}>
                {p.who}
              </strong>{' '}
              <span className="text-text-dim">
                {p.what} {sinceText(p.since, now)}
              </span>
            </span>
            {p.href ? (
              <Link
                href={p.href}
                className="inline-flex items-center gap-1 text-xs font-semibold text-signal underline-offset-4 hover:underline max-md:min-h-11"
              >
                Guarda in Live <ArrowRight size={12} weight="bold" aria-hidden />
              </Link>
            ) : null}
            {p.kind === 'run' && p.canStop ? <StopOneControl workspaceId={workspaceId} runId={p.id} /> : null}
          </li>
        ))}
      </ul>
    </Panel>
  );
}
