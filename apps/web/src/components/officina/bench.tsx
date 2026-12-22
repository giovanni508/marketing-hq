'use client';

import type { AgentCatalogEntry } from '@hq/core/browser';
import { Badge, buttonClass, cn, Skeleton } from '@hq/ui';
import { Broadcast, FileText, SealCheck } from '@phosphor-icons/react';
import Link from 'next/link';
import { StopOneControl } from '@/components/elimina';
import { HtmlPreview } from '@/components/html-preview';
import { SourceChips, SourceList } from '@/components/source-list';
import { WorkOrb } from '@/components/work-orb';
import { useQuery } from '@/data/provider';
import type { Id } from '@/data/types';
import { relTime } from '@/lib/fmt';
import { useNow } from '@/lib/hooks';
import { BENCH_STEPS, type Bench } from '@/lib/officina';
import { Building } from './building';
import type { Done } from './logic';
import { StepRail } from './step-rail';

const shell =
  'panel @container flex flex-col gap-5 px-4 py-4 sm:px-5 motion-safe:animate-[pagina-dentro_240ms_var(--ease-out-quart)_backwards]';

/** Il banco: chi, per chi, a che punto è, e la cosa che sta prendendo forma. */
export function BenchPanel({
  bench,
  agent,
  workspaceId,
  tall,
}: {
  bench: Bench;
  agent: AgentCatalogEntry;
  workspaceId: Id;
  tall: boolean;
}) {
  const now = useNow();
  const { plan } = bench;
  return (
    <article aria-label={bench.title} className={shell}>
      <header className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2.5">
        <div className="min-w-0 flex-1 basis-44">
          <h2 className="break-words font-display text-[1.2rem] leading-snug @2xl:text-[1.4rem]">
            {bench.title}
          </h2>
          <p className="mt-0.5 text-[13px] text-text-dim">
            {agent.name} per {bench.clientName ?? 'l’agenzia'}, iniziato {relTime(bench.startedAt, now)}
          </p>
          {plan ? (
            <p className="mt-0.5 text-[13px] text-text-dim">
              Passo {plan.position} di {plan.total} del piano
              {plan.next ? `. Poi tocca a ${plan.next}` : ', l’ultimo'}
            </p>
          ) : null}
        </div>
        {bench.canStop === false ? null : (
          <StopOneControl workspaceId={workspaceId} runId={bench.runId} label="Ferma" />
        )}
      </header>

      <StepRail steps={bench.steps} agent={agent} attempt={bench.attempt} working />

      <p
        className={cn(
          'flex items-start gap-2.5 text-[15px] leading-snug',
          bench.quietSince ? 'text-text-dim' : 'text-text',
        )}
      >
        <WorkOrb size={20} color="#5ce8d5" className="mt-px shrink-0" />
        <span className="min-w-0 [overflow-wrap:anywhere]">{bench.now}</span>
      </p>

      <Building bench={bench} tall={tall} />

      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5">
        {bench.building ? <SourceChips sources={bench.sources} max={3} /> : null}
        <Link
          href={`/live/${bench.runId}`}
          className={buttonClass('ghost', 'sm', '-mx-3 max-md:h-11')}
          title="Tutti i passaggi, uno per uno"
        >
          <Broadcast size={15} aria-hidden /> Tutti i passaggi
        </Link>
      </div>
    </article>
  );
}

const DONE_STEPS: Bench['steps'] = BENCH_STEPS.map((s) => ({ ...s, state: 'fatto' }));

const OUTCOME: Record<Done['outcome'], { label: string; color?: string }> = {
  'da approvare': { label: 'Aspetta il tuo ok', color: 'var(--color-signal)' },
  riuscito: { label: 'Fatto', color: 'var(--color-ok)' },
  'non riuscito': { label: 'Non riuscito', color: 'var(--color-bad)' },
  fermato: { label: 'Fermato' },
};

/** Un lavoro finito: cosa ha consegnato e cosa resta da fare. */
export function DonePanel({
  done,
  agent,
  workspaceId,
  tall,
}: {
  done: Done;
  agent: AgentCatalogEntry;
  workspaceId: Id;
  tall: boolean;
}) {
  const now = useNow();
  const good = done.outcome === 'da approvare' || done.outcome === 'riuscito';
  const [first] = done.drafts;
  const files = useQuery(
    first ? workspaceId : null,
    ['drafts'],
    (d) => (first ? d.getDraftFiles(workspaceId, first.id) : Promise.resolve([])),
    [workspaceId, first?.id],
  );
  const page = files.data?.find((f) => f.mime === 'text/html');
  const o = OUTCOME[done.outcome];
  return (
    <article aria-label={done.title} className={shell}>
      <header className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2.5">
        <div className="min-w-0 flex-1 basis-44">
          <h2 className="break-words font-display text-[1.2rem] leading-snug @2xl:text-[1.4rem]">
            {done.title}
          </h2>
          <p className="mt-0.5 text-[13px] text-text-dim">
            {agent.name} per {done.clientName ?? 'l’agenzia'}
            {done.at ? `, ${relTime(done.at, now)}` : ''}
          </p>
        </div>
        <Badge color={o.color}>{o.label}</Badge>
      </header>
      {good ? <StepRail steps={DONE_STEPS} agent={agent} working={false} /> : null}
      {done.summary ? <p className="max-w-[68ch] text-[15px] leading-relaxed">{done.summary}</p> : null}
      {good ? null : (
        <p className="text-sm text-text-dim">
          {done.outcome === 'fermato'
            ? 'Si è fermato prima della consegna. Puoi rilanciarlo quando vuoi.'
            : 'Nel dettaglio trovi il motivo e cosa aveva già fatto.'}
        </p>
      )}
      {done.drafts.length ? (
        <ul className="flex flex-col gap-2">
          {done.drafts.map((d) => (
            <li
              key={d.id}
              className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-card border border-line bg-surface-3/25 py-2.5 pl-4 pr-2.5"
            >
              <SealCheck size={19} aria-hidden className="shrink-0 text-signal" />
              <span className="min-w-0 flex-1 basis-44 text-sm font-medium [overflow-wrap:anywhere]">
                {d.title}
              </span>
              <Link
                href={`/approvazioni?bozza=${d.id}`}
                className={buttonClass(
                  done.outcome === 'da approvare' ? 'primary' : 'secondary',
                  'sm',
                  'max-md:h-11',
                )}
              >
                {done.outcome === 'da approvare' ? 'Guarda e decidi' : 'Apri la bozza'}
              </Link>
            </li>
          ))}
        </ul>
      ) : null}
      {page ? (
        <HtmlPreview
          html={page.content}
          name={page.name}
          className={tall ? 'h-[clamp(360px,56vh,900px)]' : 'h-[clamp(360px,60vh,600px)]'}
        />
      ) : first && files.loading && !files.data ? (
        <Skeleton className="h-40" />
      ) : null}
      {done.files.length ? (
        <ul className="flex flex-col gap-1 text-sm">
          {done.files.map((f) => (
            <li key={f.url}>
              <a
                href={f.url}
                target="_blank"
                rel="noreferrer noopener"
                className="inline-flex min-h-9 items-center gap-2 underline decoration-line-strong underline-offset-4 max-md:min-h-11"
              >
                <FileText size={16} aria-hidden className="shrink-0 text-text-dim" /> {f.name}
              </a>
            </li>
          ))}
        </ul>
      ) : null}
      <SourceList sources={done.sources} />
      <div>
        <Link href={`/live/${done.runId}`} className={buttonClass('ghost', 'sm', '-ml-3 max-md:h-11')}>
          <Broadcast size={15} aria-hidden /> Com’è andata, passo per passo
        </Link>
      </div>
    </article>
  );
}
