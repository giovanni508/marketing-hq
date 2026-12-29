'use client';

import type { RunEvent } from '@hq/core/browser';
import {
  AgentAvatar,
  Badge,
  Button,
  cn,
  EmptyState,
  ErrorState,
  Meter,
  Skeleton,
  Tabs,
  Toggle,
} from '@hq/ui';
import { ArrowLeft, CaretRight, Globe, SealCheck } from '@phosphor-icons/react';
import Link from 'next/link';
import { useEffect, useMemo, useRef, useState } from 'react';
import { DRAFT_STATUS } from '@/components/approvals/row';
import { ClaudeNotice } from '@/components/claude-notice';
import { RunDriveBox } from '@/components/drive-trace';
import { RemoveRunsControl, StopOneControl } from '@/components/elimina';
import { Markdown } from '@/components/markdown';
import { SourceChips, SourceList } from '@/components/source-list';
import { WorkOrb } from '@/components/work-orb';
import { useDataSource, useQuery } from '@/data/provider';
import { DataError, type DraftView, type Id, type RunView } from '@/data/types';
import { useApp } from '@/lib/app-context';
import { isRunActive } from '@/lib/elimina';
import { duration, relTime } from '@/lib/fmt';
import { useNow } from '@/lib/hooks';
import { isBrowserToolName, runProgress } from '@/lib/run-event-text';
import { runSources, sourcesOfEvents } from '@/lib/run-sources';
import { isPostponed, runStatusOf } from '@/lib/run-status';
import { type Delivery, deliveryOf, runTitle, storyOf } from './logic';
import { Story } from './story';

/** Un lavoro: chi, per chi e com'è andato, poi il risultato oppure il racconto di come ci è arrivato. */
export function RunDetail({
  seed,
  id,
  wide,
  onBack,
  onGone,
}: {
  /** La riga dell'elenco, se c'è: si mostra subito, prima della lettura completa. */
  seed: RunView | null;
  id: Id;
  wide: boolean;
  onBack: () => void;
  /** Tolto dalla lista. */
  onGone: () => void;
}) {
  const { workspaceId } = useApp();
  const q = useQuery(workspaceId, ['runs', 'agents'], (d) => d.getRun(workspaceId as string, id), [
    workspaceId,
    id,
  ]);
  // un lavoro rifiutato in partenza non è più in coda, anche se l'elenco non lo sa ancora
  const refused = q.error instanceof DataError && q.error.code === 'blocked' ? q.error.message : null;
  const v = refused ? null : (q.data ?? seed);
  const back = wide ? null : (
    <button
      type="button"
      onClick={onBack}
      className="-ml-1 mb-2 inline-flex h-11 items-center gap-1.5 px-1 text-sm text-text-dim hover:text-text"
    >
      <ArrowLeft size={15} aria-hidden /> Tutti i lavori
    </button>
  );
  if (!v)
    return (
      <div>
        {back}
        {refused ? (
          <EmptyState
            title="Questo lavoro non è partito"
            description={`${refused.charAt(0).toUpperCase()}${refused.slice(1)}`}
            action={
              <Button variant="secondary" onClick={onGone}>
                Vai ai lavori
              </Button>
            }
          />
        ) : isGone(q.error) ? (
          <EmptyState
            title="Questo lavoro non c’è più"
            description="È stato tolto dalla lista, oppure il collegamento è di un’altra agenzia."
            action={
              <Button variant="secondary" onClick={onGone}>
                Vai ai lavori
              </Button>
            }
          />
        ) : q.error ? (
          <ErrorState title="Questo lavoro non si apre" description={q.error.message} onRetry={q.reload} />
        ) : (
          <div role="status" aria-busy="true" aria-label="Caricamento del lavoro">
            <Skeleton className="h-72" />
          </div>
        )}
      </div>
    );
  return <Loaded v={v} seed={seed} wide={wide} back={back} onGone={onGone} />;
}

/** Il lavoro non esiste (o l'indirizzo è sbagliato): non è un guasto da riprovare. */
const isGone = (e: Error | undefined | null): boolean =>
  e instanceof DataError && (e.code === 'not_found' || e.code === 'invalid');

function Loaded({
  v,
  seed,
  wide,
  back,
  onGone,
}: {
  v: RunView;
  seed: RunView | null;
  wide: boolean;
  back: React.ReactNode;
  onGone: () => void;
}) {
  const ds = useDataSource();
  const now = useNow();
  const { workspaceId } = useApp();
  const [events, setEvents] = useState<RunEvent[]>([]);
  const [technical, setTechnical] = useState(false);
  const run = v.run;
  const live = run.status === 'running';
  const active = isRunActive(run);
  // i permessi vengono dalla lista (la vista di dettaglio li ha uguali); senza, si mostra come prima
  const canStop = (v.canStop ?? seed?.canStop ?? true) && active;
  const canRemove = v.canRemove ?? seed?.canRemove ?? false;
  const delivery = useMemo(() => deliveryOf(run), [run]);
  const [picked, setPicked] = useState<string | null>(null);
  // mentre lavora interessa come procede; quando ha finito, cosa ha consegnato
  const tab = picked ?? (delivery && !active ? 'risultato' : 'racconto');

  useEffect(() => {
    if (!workspaceId) return;
    setEvents([]);
    return ds.subscribeRunEvents(workspaceId, run.id, (e) =>
      setEvents((s) => (s.some((x) => x.id === e.id) ? s : [...s, e])),
    );
  }, [ds, workspaceId, run.id]);

  const items = useMemo(() => storyOf(events, technical), [events, technical]);
  const progress = live ? runProgress(events, run.status) : 0;
  // mentre lavora: i siti che sta leggendo, appena li apre
  const reading = useMemo(
    () => (live ? sourcesOfEvents(events).filter((s) => s.opened) : []),
    [live, events],
  );
  const onBrowser = live && events.some((e) => e.kind === 'tool_use' && isBrowserToolName(e.message));
  const st = runStatusOf(run);

  // chi guarda in fondo resta sull'ultima riga; chi è tornato su a rileggere non viene spostato
  const body = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  // biome-ignore lint/correctness/useExhaustiveDependencies: conta l'arrivo di righe nuove
  useEffect(() => {
    const el = body.current;
    if (el && wide && live && tab === 'racconto' && stick.current) el.scrollTop = el.scrollHeight;
  }, [items.length, wide, live, tab]);

  const facts = [
    `${run.launchedBy ? `Lanciato da ${v.launcherName}` : 'Partito da solo'}${v.deviceName ? ` su ${v.deviceName}` : ''}`,
    run.durationMs ? `durato ${duration(run.durationMs)}` : null,
  ].filter(Boolean);

  return (
    <article
      aria-label={runTitle(run)}
      className={cn(
        'panel @container min-w-0 motion-safe:animate-[pagina-dentro_240ms_var(--ease-out-quart)_backwards]',
        wide ? 'flex min-h-0 flex-col overflow-hidden' : 'px-4 pb-4 sm:px-5',
      )}
    >
      <header className={cn('border-b border-line', wide ? 'px-5 py-4' : '-mx-4 px-4 py-3 sm:-mx-5 sm:px-5')}>
        {back}
        <div className="flex items-start gap-3.5">
          <AgentAvatar name={v.agent.name} color={v.agent.color} size={46} live={live} />
          <div className="min-w-0 flex-1">
            <h2 className="break-words font-display text-[1.15rem] leading-snug text-text @2xl:text-[1.35rem]">
              {runTitle(run)}
            </h2>
            <p className="mt-0.5 text-[13px] text-text-dim">
              {v.agent.name} per {v.client?.name ?? 'l’agenzia'}, {relTime(run.createdAt, now)}
            </p>
            <p className="mt-0.5 text-[13px] text-text-faint">{facts.join(', ')}</p>
            <Badge color={st.color} className="mt-2 @md:hidden">
              {st.label}
            </Badge>
          </div>
          <Badge color={st.color} className="shrink-0 @max-md:hidden">
            {st.label}
          </Badge>
        </div>
        {run.error ? (
          <p
            role={isPostponed(run) ? 'status' : 'alert'}
            className={cn(
              'mt-3 rounded-ctl px-3.5 py-2.5 text-sm',
              isPostponed(run) ? 'bg-surface-3 text-text' : 'bg-bad-surface text-bad-text',
            )}
          >
            {run.error}
          </p>
        ) : null}
        {live ? (
          <div className="mt-3.5">
            <Meter value={progress} max={1} color="var(--color-live)" label="Avanzamento stimato della run" />
          </div>
        ) : null}
        {reading.length ? (
          <div className="mt-3">
            <SourceChips sources={reading} />
          </div>
        ) : null}
        {canStop || (!active && canRemove) ? (
          <div className={cn('mt-2.5 flex flex-wrap items-center gap-2', !canStop && '-ml-2.5')}>
            {canStop ? (
              <>
                <StopOneControl
                  workspaceId={workspaceId}
                  runId={run.id}
                  label={live ? 'Ferma' : 'Annulla il lancio'}
                />
                <RemoveRunsControl
                  workspaceId={workspaceId}
                  runIds={[run.id]}
                  label="Ferma e togli dalla lista"
                  confirmText="Lo fermo e lo tolgo dalla lista? Costi e storico restano."
                  quiet
                  onDone={onGone}
                />
              </>
            ) : (
              <RemoveRunsControl
                workspaceId={workspaceId}
                runIds={[run.id]}
                label="Togli dalla lista"
                confirmText="Lo tolgo dalla lista? Costi e storico restano."
                quiet
                onDone={onGone}
              />
            )}
          </div>
        ) : null}
      </header>

      <div
        ref={body}
        onScroll={(e) => {
          const el = e.currentTarget;
          stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60;
        }}
        className={cn(wide ? 'min-h-0 flex-1 overflow-y-auto px-5 py-4 [scrollbar-width:thin]' : 'pt-4')}
      >
        {onBrowser ? (
          <div
            data-testid="browser-session"
            className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-card border border-live/35 bg-surface-3/30 px-3.5 py-3 text-[13px] text-text-dim"
          >
            <Globe size={18} aria-hidden className="text-live" />
            <span className="min-w-0 flex-1 basis-60">
              Sta usando il browser di questo computer: la finestra è visibile. Se la chiudi, il lavoro si
              ferma.
            </span>
            {canStop ? (
              <StopOneControl
                workspaceId={workspaceId}
                runId={run.id}
                label="Ferma la sessione del browser"
              />
            ) : null}
          </div>
        ) : null}
        <Tabs
          label="Cosa guardare"
          value={tab}
          onValueChange={setPicked}
          bare={!delivery || active}
          tabs={[
            { value: 'risultato', label: 'Risultato' },
            { value: 'racconto', label: 'Come ci è arrivato' },
          ]}
        >
          {tab === 'risultato' && delivery ? (
            <Result v={v} delivery={delivery} />
          ) : (
            <>
              {run.status === 'queued' ? (
                <div className="mb-4 empty:hidden">
                  <ClaudeNotice />
                </div>
              ) : null}
              <ol aria-label="Eventi della run" aria-live="polite" className="flex flex-col gap-2.5">
                {events.length === 0 ? (
                  <li className="mx-auto max-w-sm py-10 text-center text-sm text-text-dim">
                    {run.status === 'queued'
                      ? 'È in coda: parte appena un computer con i collegamenti giusti lo prende in carico.'
                      : live
                        ? 'Sta per cominciare…'
                        : 'Di questo lavoro non è rimasto il racconto.'}
                  </li>
                ) : (
                  <Story items={items} agent={v.agent} />
                )}
                {live && events.length > 0 ? (
                  <li className="flex items-center gap-2 pt-1 text-sm text-live sm:pl-[4.15rem]">
                    <WorkOrb size={20} color="#5ce8d5" /> {v.agent.name} sta lavorando
                  </li>
                ) : null}
              </ol>
              {events.length > 0 ? (
                <div className="mt-6 flex items-center gap-2.5 border-t border-line pt-3 text-[13px] text-text-dim">
                  <Toggle
                    checked={technical}
                    onCheckedChange={setTechnical}
                    color="var(--color-text-dim)"
                    label="Mostra i passaggi tecnici"
                  />
                  <span aria-hidden>Passaggi tecnici, per capire un guasto</span>
                </div>
              ) : null}
            </>
          )}
        </Tabs>
      </div>
    </article>
  );
}

/** Cosa ha consegnato: la sintesi, ciò che aspetta una decisione, il rapporto da leggere, fonti e file. */
function Result({ v, delivery }: { v: RunView; delivery: Delivery }) {
  const { workspaceId } = useApp();
  const drafts = useQuery(workspaceId, ['drafts', 'presence'], (d) => d.listDrafts(workspaceId as string), [
    workspaceId,
  ]);
  const mine = (drafts.data ?? []).filter((d) => d.draft.runId === v.run.id);
  return (
    <div className="flex flex-col gap-6">
      {delivery.summary ? (
        <p className="max-w-[68ch] text-[15.5px] leading-relaxed text-text">{delivery.summary}</p>
      ) : null}
      {delivery.questions.length ? (
        <section className="rounded-card border border-signal/40 bg-signal/[0.07] px-4 py-3.5">
          <h3 className="text-sm font-semibold text-signal">
            {delivery.questions.length === 1 ? 'Ha una domanda per te' : 'Ha delle domande per te'}
          </h3>
          <ul className="mt-1.5 flex flex-col gap-1.5 text-sm">
            {delivery.questions.map((x) => (
              <li key={x}>{x}</li>
            ))}
          </ul>
        </section>
      ) : null}
      {mine.length ? (
        <section>
          <h3 className="mb-2 text-[15px] font-semibold">
            {mine.length === 1 ? 'Una consegna' : `${mine.length} consegne`}
          </h3>
          <ul className="flex flex-col gap-1.5">
            {mine.map((d) => (
              <li key={d.draft.id}>
                <DraftLink v={d} />
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {delivery.report ? (
        <section>
          <h3 className="mb-3 border-b border-line pb-2 font-display text-[1.15rem] leading-snug">
            {delivery.report.title}
          </h3>
          {delivery.report.markdown ? (
            <Markdown>{delivery.report.content}</Markdown>
          ) : (
            <pre className="max-h-[32rem] overflow-auto whitespace-pre-wrap break-words rounded-ctl border border-line bg-cave-deep/60 p-3 font-mono text-xs text-text-dim">
              {delivery.report.content}
            </pre>
          )}
        </section>
      ) : null}
      <SourceList sources={runSources(v.run.output)} title="Le fonti che ha usato" />
      <RunDriveBox output={v.run.output} hasClient={v.client != null} />
      {delivery.score ? (
        <p className="text-[13px] text-text-dim">
          Voto del revisore:{' '}
          <span className="num font-semibold text-text">{delivery.score.toFixed(1).replace('.', ',')}</span>{' '}
          su 5
        </p>
      ) : null}
    </div>
  );
}

function DraftLink({ v }: { v: DraftView }) {
  const pending = v.draft.status === 'pending';
  return (
    <Link
      href={`/approvazioni?bozza=${v.draft.id}`}
      className="flex min-h-12 items-center gap-3 rounded-ctl border border-line/70 bg-surface-3/20 px-3.5 py-2.5 text-sm transition-colors hover:border-line-strong hover:bg-surface-3/50"
    >
      <SealCheck
        size={18}
        weight={pending ? 'regular' : 'fill'}
        aria-hidden
        className={cn('shrink-0', pending ? 'text-signal' : 'text-text-faint')}
      />
      <span className="min-w-0 flex-1 truncate font-medium text-text">{v.draft.title}</span>
      <span className={cn('shrink-0 text-xs', pending ? 'text-signal' : 'text-text-dim')}>
        {pending ? 'aspetta te' : DRAFT_STATUS[v.draft.status].label.toLowerCase()}
      </span>
      <CaretRight size={14} aria-hidden className="shrink-0 text-text-faint" />
    </Link>
  );
}
