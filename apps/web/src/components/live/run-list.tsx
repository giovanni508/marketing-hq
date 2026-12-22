'use client';

import { AgentAvatar, cn } from '@hq/ui';
import type { KeyboardEvent, Ref } from 'react';
import { WorkOrb } from '@/components/work-orb';
import type { RunView } from '@/data/types';
import { relTime } from '@/lib/fmt';
import { useNow } from '@/lib/hooks';
import { groupRuns, runTitle } from './logic';

/** Solo gli stati che dicono qualcosa: un lavoro riuscito non ha bisogno di un'etichetta. */
const NOTE: Partial<Record<RunView['run']['status'], { text: string; className: string }>> = {
  queued: { text: 'in coda', className: 'text-text-dim' },
  failed: { text: 'non riuscito', className: 'text-bad-text' },
  cancelled: { text: 'fermato', className: 'text-text-dim' },
};

export function RunList({
  runs,
  current,
  onOpen,
  onKeyDown,
  listRef,
  className,
}: {
  runs: readonly RunView[];
  current: string | null;
  onOpen: (id: string) => void;
  onKeyDown?: (e: KeyboardEvent) => void;
  listRef?: Ref<HTMLElement>;
  className?: string;
}) {
  const g = groupRuns(runs);
  const groups = [
    { title: 'Adesso', list: g.now },
    { title: 'Aspettano il tuo ok', list: g.waiting },
    { title: 'Finiti', list: g.done },
  ].filter((x) => x.list.length > 0);
  return (
    <nav
      ref={listRef}
      aria-label="Run recenti"
      onKeyDown={onKeyDown}
      className={cn('flex flex-col gap-4', className)}
    >
      {groups.map((x) => (
        <section key={x.title} aria-label={x.title}>
          <h2 className="mb-1.5 px-1 text-[13px] font-semibold text-text-dim">{x.title}</h2>
          <ul className="flex flex-col gap-1.5">
            {x.list.map((r) => (
              <li key={r.run.id}>
                <Row r={r} on={current === r.run.id} onOpen={() => onOpen(r.run.id)} />
              </li>
            ))}
          </ul>
        </section>
      ))}
    </nav>
  );
}

function Row({ r, on, onOpen }: { r: RunView; on: boolean; onOpen: () => void }) {
  const now = useNow();
  const running = r.run.status === 'running';
  const note = NOTE[r.run.status];
  return (
    <button
      type="button"
      data-id={r.run.id}
      onClick={onOpen}
      aria-current={on}
      className="flex w-full items-start gap-3 rounded-card border border-line/60 bg-surface-3/15 p-3 text-left transition-colors hover:bg-surface-3/45 aria-[current=true]:border-line-strong aria-[current=true]:bg-surface-3/80"
    >
      <AgentAvatar name={r.agent.name} color={r.agent.color} size={38} live={running} />
      <span className="min-w-0 flex-1">
        <span className="line-clamp-2 text-sm font-semibold leading-snug text-text">{runTitle(r.run)}</span>
        <span className="mt-1 flex items-baseline gap-2 text-[12.5px] text-text-dim">
          <span className="min-w-0 flex-1 truncate">
            {r.agent.name}
            {r.client ? `, ${r.client.name}` : ''}
          </span>
          {running ? (
            <span className="inline-flex shrink-0 items-center gap-1.5 self-center text-xs text-live">
              <WorkOrb size={20} color="#5ce8d5" /> al lavoro
            </span>
          ) : (
            <span className="shrink-0 text-xs text-text-faint">
              {note ? <span className={note.className}>{note.text}, </span> : null}
              {relTime(r.run.createdAt, now)}
            </span>
          )}
        </span>
      </span>
    </button>
  );
}
