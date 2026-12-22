'use client';

import { heroNameOf } from '@hq/core/browser';
import { AgentAvatar, buttonClass, cn } from '@hq/ui';
import { Question } from '@phosphor-icons/react';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { PlanAnswer } from '@/components/plan-answer';
import type { Id } from '@/data/types';
import { agentOf, clockTime } from '@/lib/chat';
import { relTime } from '@/lib/fmt';
import { useNow } from '@/lib/hooks';
import type { Finished, Waiting } from '@/lib/officina';

/** Una domanda che tiene fermo un piano: sta davanti a tutto, e si risponde da qui. */
export function Asking({
  items,
  workspaceId,
  canAnswer,
}: {
  items: readonly Waiting[];
  workspaceId: Id;
  canAnswer: boolean;
}) {
  return items.map((w) => (
    <section
      key={w.id}
      aria-label={`Domanda di ${heroNameOf(w.agentSlug)}`}
      className="rounded-card border border-signal/45 bg-signal/[0.07] px-4 py-4 sm:px-5"
    >
      <h2 className="mb-2.5 flex items-start gap-2.5 text-[15px] font-semibold text-signal">
        <Question size={20} weight="fill" aria-hidden className="mt-px shrink-0" />
        <span>
          {heroNameOf(w.agentSlug)} aspetta una risposta per continuare
          <span className="block text-[13px] font-normal text-text-dim">
            {w.title}
            {w.clientName ? `, per ${w.clientName}` : ''}
          </span>
        </span>
      </h2>
      {canAnswer && w.planDraftId && w.stepN != null ? (
        <PlanAnswer
          workspaceId={workspaceId}
          draftId={w.planDraftId}
          stepN={w.stepN}
          agentSlug={w.agentSlug}
          question={w.question ?? ''}
        />
      ) : (
        <p className="text-[15px] leading-snug">{w.question}</p>
      )}
    </section>
  ));
}

/** Sotto al banco: cosa aspetta te, chi viene dopo, cosa si è chiuso oggi. */
export function Lists({
  waiting,
  finished,
  shown,
  onOpen,
}: {
  waiting: readonly Waiting[];
  finished: readonly Finished[];
  shown: string | null;
  onOpen: (runId: string) => void;
}) {
  const now = useNow();
  const yours = waiting.filter((w) => w.kind === 'approvazione');
  const later = waiting.filter((w) => w.kind === 'coda' || w.kind === 'turno');
  return (
    <>
      {yours.length ? (
        <List title="Aspettano il tuo ok">
          {yours.map((w) => (
            <Row
              key={w.id}
              slug={w.agentSlug}
              title={w.title}
              note={[
                w.clientName ? `per ${w.clientName}` : null,
                w.since ? relTime(w.since, now) : null,
                w.drafts.length > 1 ? `${w.drafts.length} consegne` : null,
              ]}
              on={w.runId != null && w.runId === shown}
              onOpen={w.runId ? () => onOpen(w.runId as string) : undefined}
              end={
                <Link
                  href={w.drafts[0] ? `/approvazioni?bozza=${w.drafts[0].id}` : `/live/${w.runId}`}
                  className={buttonClass('secondary', 'sm', 'shrink-0 max-md:h-11')}
                >
                  Decidi
                </Link>
              }
            />
          ))}
        </List>
      ) : null}
      {later.length ? (
        <List title="Vengono dopo">
          {later.map((w) => (
            <Row
              key={w.id}
              slug={w.agentSlug}
              title={w.title}
              note={[
                w.clientName ? `per ${w.clientName}` : null,
                w.kind === 'turno'
                  ? 'parte da solo quando tocca a lui'
                  : 'in coda, aspetta un computer libero',
              ]}
            />
          ))}
        </List>
      ) : null}
      {finished.length ? (
        <List title="Finiti oggi">
          {finished.map((f) => (
            <Row
              key={f.runId}
              slug={f.agentSlug}
              title={f.title}
              note={[
                f.clientName ? `per ${f.clientName}` : null,
                `alle ${clockTime(f.finishedAt)}`,
                f.sources.length ? `${f.sources.length} fonti` : null,
              ]}
              warn={f.status === 'failed' ? 'non riuscito' : f.status === 'cancelled' ? 'fermato' : null}
              on={f.runId === shown}
              onOpen={() => onOpen(f.runId)}
            />
          ))}
        </List>
      ) : null}
    </>
  );
}

function List({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section aria-label={title}>
      <h2 className="mb-1.5 px-1 text-[13px] font-semibold text-text-dim">{title}</h2>
      <ul className="flex flex-col gap-1.5">{children}</ul>
    </section>
  );
}

function Row({
  slug,
  title,
  note,
  warn,
  on,
  onOpen,
  end,
}: {
  slug: string;
  title: string;
  note: Array<string | null>;
  warn?: string | null;
  on?: boolean;
  onOpen?: (() => void) | undefined;
  end?: ReactNode;
}) {
  const agent = agentOf(slug);
  const text = (
    <span className="min-w-0 flex-1">
      <span className="block truncate text-sm font-semibold">{title}</span>
      <span className="block truncate text-[12.5px] text-text-dim">
        {[heroNameOf(slug), ...note].filter(Boolean).join(', ')}
        {warn ? <span className="text-bad-text">, {warn}</span> : null}
      </span>
    </span>
  );
  const face = agent ? <AgentAvatar name={agent.name} color={agent.color} size={34} dim={!onOpen} /> : null;
  return (
    <li
      className={cn(
        'flex items-center gap-2 rounded-card border border-line/60 bg-surface-3/15 pr-2.5 transition-colors',
        onOpen && 'hover:bg-surface-3/45',
        on && 'border-line-strong bg-surface-3/80',
      )}
    >
      {onOpen ? (
        <button
          type="button"
          onClick={onOpen}
          aria-current={on}
          className="flex min-h-[58px] min-w-0 flex-1 items-center gap-3 rounded-card py-2 pl-3 text-left"
        >
          {face}
          {text}
        </button>
      ) : (
        <div className="flex min-h-[58px] min-w-0 flex-1 items-center gap-3 py-2 pl-3">
          {face}
          {text}
        </div>
      )}
      {end}
    </li>
  );
}
