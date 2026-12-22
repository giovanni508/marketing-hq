'use client';

import { Button, cn } from '@hq/ui';
import Link from 'next/link';
import { useMemo } from 'react';
import { StopAllControl, StopOneControl } from '@/components/elimina';
import { WorkOrb } from '@/components/work-orb';
import { type Query, useQuery } from '@/data/provider';
import type { Id, RunView } from '@/data/types';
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

/**
 * Processi attivi per cliente (run in coda o in corso), aggiornati in tempo reale dall'argomento `runs`. Con la lettura
 * (`q`) chi li mostra distingue «niente in corso» da «non lo so ancora» e da «non riesco a leggerlo».
 */
export function useClientProcesses(workspaceId: Id | null): {
  by: Map<string, ClientProcess[]>;
  q: Query<RunView[]>;
} {
  const q = useQuery(workspaceId, ['runs'], (d) => d.listRuns(workspaceId as string), [workspaceId]);
  const by = useMemo(() => processesByClient(q.data ?? []), [q.data]);
  return { by, q };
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
      className={cn(
        'inline-flex max-w-full items-center gap-2 text-sm font-medium',
        working ? 'text-live' : 'text-text-dim',
      )}
    >
      <WorkOrb size={20} state={working ? 'working' : 'breathing'} color={lead?.color ?? undefined} />
      <span className="truncate">{text}</span>
    </p>
  );
}

/**
 * Nella riga del cliente, fuori dal link della scheda: «Ferma» per tutte le run del cliente che posso fermare
 * (decisione 474), con conferma. Con una sola run niente numero: «Ferma», come nella scheda.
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
  const only = n === 1 ? list?.find((p) => p.kind === 'run' && p.canStop) : undefined;
  if (n === 0) return null;
  return (
    <div className="relative min-w-0" data-testid="client-stop">
      {only ? (
        <StopOneControl workspaceId={workspaceId} runId={only.id} />
      ) : (
        <StopAllControl workspaceId={workspaceId} count={n} clientId={clientId} label="Ferma" />
      )}
    </div>
  );
}

/** Nella scheda del cliente: cosa sta girando adesso e da quanto, con il link alla Live. */
export function ClientActivityPanel({ workspaceId, clientId }: { workspaceId: Id | null; clientId: Id }) {
  const { by, q: runs } = useClientProcesses(workspaceId);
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
    ...(by.get(clientId) ?? []),
    ...importProcesses(history.data?.imports ?? []),
    ...styleProcesses(style.data?.run),
  ];
  if (list.length === 0 && runs.error)
    return (
      <div
        role="alert"
        className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-2 text-[13px] text-bad-text"
      >
        <p>Non riesco a vedere cosa sta girando per questo cliente.</p>
        <Button size="sm" className="max-md:h-11" onClick={runs.reload}>
          Riprova
        </Button>
      </div>
    );
  // a riposo: una riga sola e discreta, per non rubare spazio (soprattutto sul telefono)
  if (list.length === 0)
    return (
      <p data-testid="client-activity-panel" className="mb-4 text-[13px] text-text-faint">
        {runs.data ? 'Niente in corso per questo cliente.' : 'Guardo se c\u2019è un agente al lavoro…'}
      </p>
    );
  const stoppable = stoppableCount(list);
  // il colore dell'acqua solo se qualcuno lavora davvero: chi è in coda aspetta
  const working = list.some((p) => p.state === 'working');
  return (
    <section
      aria-labelledby="adesso-titolo"
      className={cn(
        'mb-4 rounded-card border bg-surface-3/25 p-4',
        working ? 'border-live/35' : 'border-line',
      )}
      data-testid="client-activity-panel"
    >
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <h2 id="adesso-titolo" className={cn('text-sm font-semibold', working ? 'text-live' : 'text-text')}>
          Cosa sta girando adesso
        </h2>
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
            <span className="min-w-0 flex-1 basis-48 text-sm">
              <strong className="font-semibold text-text">{p.who}</strong>{' '}
              <span className="text-text-dim">
                {p.what} {sinceText(p.since, now)}
              </span>
            </span>
            <span className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1 empty:hidden">
              {p.href ? (
                <Link
                  href={p.href}
                  className="inline-flex min-h-8 items-center text-[13px] font-semibold text-text underline underline-offset-4 max-md:min-h-11"
                >
                  Guarda in Live
                </Link>
              ) : null}
              {p.kind === 'run' && p.canStop ? (
                <StopOneControl workspaceId={workspaceId} runId={p.id} />
              ) : null}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
