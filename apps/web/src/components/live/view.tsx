'use client';

import { buttonClass, cn, EmptyState, Skeleton } from '@hq/ui';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { type KeyboardEvent, useEffect, useRef } from 'react';
import { Boundary, SkeletonRows } from '@/components/common';
import { RemoveRunsControl, StopAllControl } from '@/components/elimina';
import { useQuery } from '@/data/provider';
import type { RunView } from '@/data/types';
import { useApp } from '@/lib/app-context';
import { stoppableRuns } from '@/lib/elimina';
import { useRoomFor } from '@/lib/hooks';
import { usePaneAddress } from '@/lib/use-pane-address';
import { findRun, groupRuns } from './logic';
import { RunDetail } from './run-detail';
import { RunList } from './run-list';

const address = (id: string | null) => (id ? `/live/${encodeURIComponent(id)}` : '/live');

/**
 * Live: ogni lavoro, dal lancio alla consegna. Elenco e dettaglio affiancati se c'è spazio, se no uno alla volta. Il
 * lavoro aperto è nell'indirizzo (`/live/<id>`), lo stesso dei collegamenti in chat, su Telegram e nelle notifiche.
 */
export function LiveView() {
  const { workspaceId } = useApp();
  const pathname = usePathname();
  const asked = decodeURIComponent(pathname.split('/')[2] ?? '') || null;
  const q = useQuery(workspaceId, ['runs', 'agents'], (d) => d.listRuns(workspaceId as string), [
    workspaceId,
  ]);
  const box = useRef<HTMLDivElement>(null);
  const wide = useRoomFor(box, 700);
  const open = usePaneAddress({ box, wide, opened: asked, address });
  const alone = wide === false && asked != null;
  return (
    <div
      ref={box}
      data-piena={wide ? '' : undefined}
      className={cn('min-w-0', wide && 'flex h-full min-h-0 flex-col')}
    >
      <Boundary
        q={wide == null ? { ...q, data: undefined } : q}
        errorTitle="Non riesco a caricare i lavori"
        skeleton={
          wide ? (
            <div className="grid grid-cols-[minmax(250px,34%)_minmax(0,1fr)] gap-5 pt-16">
              <SkeletonRows n={5} h="h-20" />
              <Skeleton className="h-96" />
            </div>
          ) : (
            <SkeletonRows n={4} h="h-24" />
          )
        }
      >
        {(runs) => <Loaded runs={runs} asked={asked} wide={wide === true} alone={alone} onOpen={open} />}
      </Boundary>
    </div>
  );
}

function Loaded({
  runs,
  asked,
  wide,
  alone,
  onOpen,
}: {
  runs: RunView[];
  asked: string | null;
  wide: boolean;
  alone: boolean;
  onOpen: (id: string | null, from?: 'elenco' | 'altro') => void;
}) {
  const { workspaceId } = useApp();
  const rows = useRef<HTMLElement>(null);
  const g = groupRuns(runs);
  const order = [...g.now, ...g.waiting, ...g.done];
  const seed = asked ? findRun(runs, asked) : wide ? (order[0] ?? null) : null;
  // un lavoro fuori dall'elenco (vecchio, o appena nato) si apre lo stesso: lo legge il dettaglio
  const id = seed?.run.id ?? asked;

  useEffect(() => {
    if (!wide || !id) return;
    rows.current
      ?.querySelector(`[data-id="${CSS.escape(id)}"]`)
      ?.scrollIntoView({ block: 'nearest', behavior: 'instant' });
  }, [wide, id]);

  function onKey(e: KeyboardEvent) {
    if (!wide || (e.key !== 'ArrowDown' && e.key !== 'ArrowUp')) return;
    const at = order.findIndex((r) => r.run.id === id);
    const next = order[at + (e.key === 'ArrowDown' ? 1 : -1)];
    if (at < 0 || !next) return;
    e.preventDefault();
    onOpen(next.run.id);
    rows.current
      ?.querySelector<HTMLElement>(`[data-id="${CSS.escape(next.run.id)}"]`)
      ?.focus({ preventScroll: true });
  }

  // Ferma tutto e pulizia della lista (decisioni 472-474): solo ciò che la persona può toccare
  const stoppable = stoppableRuns(runs);
  const finished = g.done.filter((r) => r.canRemove).map((r) => r.run.id);

  return (
    <>
      <header
        className={cn('mb-5 flex shrink-0 flex-wrap items-center justify-between gap-3', alone && 'hidden')}
      >
        <h1 className="font-display text-[1.7rem] leading-[1.08] text-text sm:text-[2rem]">Live</h1>
        {stoppable.length || finished.length ? (
          <div className="flex flex-wrap items-center gap-2" data-testid="live-actions">
            <StopAllControl workspaceId={workspaceId} count={stoppable.length} />
            <RemoveRunsControl
              workspaceId={workspaceId}
              runIds={finished}
              label={`Togli i finiti (${finished.length})`}
              confirmText={`Tolgo ${finished.length === 1 ? '1 lavoro finito' : `${finished.length} lavori finiti`} dalla lista? Costi e storico restano.`}
              quiet
            />
          </div>
        ) : null}
      </header>
      {runs.length === 0 && !asked ? (
        <EmptyState
          title="Ancora nessun lavoro"
          description="Dai un ordine a Zeno nella chat, o lancia un agente: qui vedi come procede e cosa consegna."
          action={
            <Link href="/agenti" className={buttonClass('secondary')}>
              Scegli un agente
            </Link>
          }
        />
      ) : (
        <div className={cn(wide && 'grid min-h-0 flex-1 grid-cols-[minmax(250px,34%)_minmax(0,1fr)] gap-5')}>
          {alone ? null : (
            <RunList
              runs={runs}
              current={id}
              onOpen={(x) => onOpen(x, 'elenco')}
              onKeyDown={onKey}
              listRef={rows}
              className={wide ? '-mr-2 min-h-0 overflow-y-auto pr-2 [scrollbar-width:thin]' : undefined}
            />
          )}
          {id && (wide || alone) ? (
            <RunDetail
              key={id}
              id={id}
              seed={seed}
              wide={wide}
              onBack={() => onOpen(null)}
              onGone={() => onOpen(null)}
            />
          ) : null}
        </div>
      )}
    </>
  );
}
