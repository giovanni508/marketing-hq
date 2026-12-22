'use client';

import { heroNameOf } from '@hq/core/browser';
import { AgentAvatar, buttonClass, cn, EmptyState, ErrorState, Skeleton } from '@hq/ui';
import Link from 'next/link';
import { useEffect, useMemo, useRef, useState } from 'react';
import { ClaudeCodeNews } from '@/components/claude-code/entry';
import { useDock } from '@/components/shell/dock-context';
import type { Id } from '@/data/types';
import { useApp } from '@/lib/app-context';
import { agentOf } from '@/lib/chat';
import { useRoomFor } from '@/lib/hooks';
import type { Bench, OfficinaView as Officina } from '@/lib/officina';
import { BenchPanel, DonePanel } from './bench';
import { atWork, doneOf, nextBench } from './logic';
import { Asking, Lists } from './queue';
import { Talk } from './talk';
import { useOfficina } from './use-officina';

/** Quanto si resta sulla consegna appena arrivata prima di passare a chi sta ancora lavorando. */
const LINGER_MS = 6_000;

/** L'Officina: gli agenti al lavoro adesso, cosa si dicono e cosa stanno costruendo. */
export function OfficinaScreen() {
  const { workspaceId } = useApp();
  const { view, loading, error } = useOfficina(workspaceId);
  const dock = useDock();
  const box = useRef<HTMLDivElement>(null);
  const wide = useRoomFor(box, 760);
  return (
    <div
      ref={box}
      data-piena={wide ? '' : undefined}
      className={cn('min-w-0', wide && 'flex h-full min-h-0 flex-col')}
    >
      <header className="mb-4 shrink-0">
        <h1 className="font-display text-[1.7rem] leading-[1.08] sm:text-[2rem]">Officina</h1>
        <p aria-live="polite" className="mt-1 min-h-[1.4em] text-sm text-text-dim">
          {loading ? '' : `${atWork(view.benches.map((b) => b.agentSlug))}.`}
        </p>
        {/* con la chat aperta l'avviso è già lì accanto */}
        {dock.open ? null : <ClaudeCodeNews className="mt-3 w-full max-w-md" />}
      </header>
      {error && !view.benches.length ? (
        <ErrorState title="Non riesco a leggere l’Officina" description={error} />
      ) : loading || wide == null || !workspaceId ? (
        <div
          role="status"
          aria-busy="true"
          aria-label="Apro l’Officina"
          className="grid gap-4 @3xl:grid-cols-2"
        >
          <Skeleton className="h-[26rem]" />
          <Skeleton className="h-[26rem] max-md:hidden" />
        </div>
      ) : (
        <Loaded view={view} workspaceId={workspaceId} wide={wide} />
      )}
    </div>
  );
}

function Loaded({ view, workspaceId, wide }: { view: Officina; workspaceId: Id; wide: boolean }) {
  const { role } = useApp();
  const [shown, setShown] = useState<string | null>(null);
  /** Un lavoro finito aperto dall'elenco: si resta lì finché non se ne sceglie un altro. */
  const [pinned, setPinned] = useState(false);
  const [only, setOnly] = useState(false);
  const plan = useRef<string | null>(null);

  const bench = view.benches.find((b) => b.runId === shown) ?? null;
  const done = bench ? null : doneOf(view, shown);
  useEffect(() => {
    if (bench) plan.current = bench.plan?.draftId ?? null;
  }, [bench]);

  const next = pinned && done ? null : nextBench(view, shown, plan.current);
  const lingering = done != null;
  useEffect(() => {
    if (!next) return;
    if (!lingering) return setShown(next);
    const t = setTimeout(() => setShown(next), LINGER_MS);
    return () => clearTimeout(t);
  }, [next, lingering]);

  const open = (runId: string, finished = false) => {
    setPinned(finished);
    setShown(runId);
  };
  const slug = bench?.agentSlug ?? done?.agentSlug;
  const agent = slug ? agentOf(slug) : undefined;
  const target = useMemo(() => (shown && slug ? { runId: shown, agentSlug: slug } : null), [shown, slug]);
  const asking = view.waiting.filter((w) => w.kind === 'risposta');

  const stand = (
    <>
      <Asking items={asking} workspaceId={workspaceId} canAnswer={role === 'capo' || role === 'manager'} />
      {view.benches.length > 1 || (done && view.benches.length) ? (
        <Workers benches={view.benches} shown={shown} onOpen={open} />
      ) : null}
      {bench && agent ? (
        <BenchPanel key={bench.runId} bench={bench} agent={agent} workspaceId={workspaceId} tall={wide} />
      ) : done && agent ? (
        <DonePanel key={done.runId} done={done} agent={agent} workspaceId={workspaceId} tall={wide} />
      ) : view.benches.length ? null : (
        <Idle />
      )}
    </>
  );
  const lists = (
    <Lists
      waiting={view.waiting}
      finished={view.finished}
      shown={shown}
      onOpen={(runId) => open(runId, true)}
    />
  );
  const talk = (
    <Talk
      talk={view.talk}
      only={only && target != null}
      onOnly={setOnly}
      shown={target}
      className={wide ? 'min-h-0' : 'max-h-[70dvh] min-h-64'}
    />
  );

  return wide ? (
    <div className="grid min-h-0 flex-1 grid-cols-[minmax(290px,40%)_minmax(0,1fr)] gap-4">
      {talk}
      <div className="-mr-2 flex min-h-0 flex-col gap-5 overflow-y-auto pb-1 pr-2 [scrollbar-width:thin]">
        {stand}
        {lists}
      </div>
    </div>
  ) : (
    <div className="flex flex-col gap-5">
      {stand}
      {talk}
      {lists}
    </div>
  );
}

/** Chi è al banco: si tocca un agente per guardare il suo lavoro. */
function Workers({
  benches,
  shown,
  onOpen,
}: {
  benches: readonly Bench[];
  shown: string | null;
  onOpen: (runId: string) => void;
}) {
  return (
    <fieldset className="-mx-1 flex shrink-0 gap-1.5 overflow-x-auto px-1 py-1 [scrollbar-width:none]">
      <legend className="sr-only">Chi sta lavorando</legend>
      {benches.map((b) => {
        const a = agentOf(b.agentSlug);
        if (!a) return null;
        const step = b.steps.find((s) => s.state === 'ora');
        return (
          <button
            key={b.runId}
            type="button"
            aria-pressed={b.runId === shown}
            onClick={() => onOpen(b.runId)}
            className="flex min-h-[54px] shrink-0 items-center gap-2.5 rounded-[18px] border border-transparent py-1.5 pl-2 pr-4 text-left transition-colors hover:bg-surface-3/40 aria-pressed:border-line-strong aria-pressed:bg-surface-3/80"
          >
            <AgentAvatar name={a.name} color={a.color} size={36} live />
            <span className="leading-tight">
              <span className="block text-sm font-semibold">{heroNameOf(b.agentSlug)}</span>
              <span className="block text-[12.5px] text-text-dim">{step?.label ?? 'Al lavoro'}</span>
            </span>
          </button>
        );
      })}
    </fieldset>
  );
}

function Idle() {
  const dock = useDock();
  const { role } = useApp();
  return (
    <EmptyState
      title="Il banco è libero"
      description={
        role === 'viewer'
          ? 'Quando un agente comincia un lavoro, qui vedi cosa scrive e cosa costruisce, dal vivo.'
          : 'Dai un lavoro alla squadra: qui vedi cosa scrivono e cosa costruiscono, dal vivo.'
      }
      action={
        role === 'viewer' ? null : (
          <div className="flex flex-wrap justify-center gap-2">
            <button
              type="button"
              onClick={dock.order}
              className={buttonClass('primary', 'md', 'max-md:h-11')}
            >
              Dai un ordine a Zeno
            </button>
            <Link href="/agenti" className={buttonClass('secondary', 'md', 'max-md:h-11')}>
              Scegli un agente
            </Link>
          </div>
        )
      }
    />
  );
}
