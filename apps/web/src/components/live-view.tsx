'use client';

import type { RunEvent } from '@hq/core/browser';
import {
  AgentAvatar,
  Badge,
  Balloon,
  Button,
  EmptyState,
  Meter,
  PageTitle,
  Panel,
  PanelHeader,
} from '@hq/ui';
import { Globe, Stop, Warning } from '@phosphor-icons/react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Boundary, SkeletonRows } from '@/components/common';
import { RunDriveBox } from '@/components/drive-trace';
import { RemoveRunsControl, StopAllControl } from '@/components/elimina';
import { useToast } from '@/components/toast';
import { WorkOrb } from '@/components/work-orb';
import { useDataSource, useQuery } from '@/data/provider';
import type { RunView } from '@/data/types';
import { useApp } from '@/lib/app-context';
import { isRunActive, stoppableRuns } from '@/lib/elimina';
import { duration, relTime, timeOnly } from '@/lib/fmt';
import { useNow } from '@/lib/hooks';
import {
  type HumanEvent,
  humanizeAgentText,
  humanizeLog,
  humanizePhase,
  humanizeTool,
  isBrowserToolName,
} from '@/lib/run-event-text';

const STATUS: Record<string, { label: string; color: string }> = {
  queued: { label: 'In coda', color: 'var(--color-text-dim)' },
  running: { label: 'In corso', color: 'var(--color-ok)' },
  awaiting_approval: { label: 'Attende approvazione', color: 'var(--color-signal)' },
  succeeded: { label: 'Completata', color: 'var(--color-ok)' },
  failed: { label: 'Fallita', color: 'var(--color-bad)' },
  cancelled: { label: 'Fermata', color: 'var(--color-text-dim)' },
};
const KIND: Record<RunEvent['kind'], string> = {
  log: 'Log',
  text: 'Messaggio',
  tool_use: 'Strumento',
  tool_result: 'Risultato',
  phase: 'Fase',
  score: 'Autovalutazione',
  error: 'Errore',
};

export function LiveView({ runId }: { runId: string | null }) {
  const { workspaceId } = useApp();
  const q = useQuery(workspaceId, ['runs', 'agents'], (d) => d.listRuns(workspaceId as string), [
    workspaceId,
  ]);
  return (
    <>
      <PageTitle
        title="Live"
        subtitle="Gli eventi di una run mentre accadono. Puoi fermarla o toglierla dalla lista in qualsiasi momento."
      />
      <Boundary q={q} errorTitle="Non riesco a caricare le run" skeleton={<SkeletonRows n={4} h="h-20" />}>
        {(runs) => {
          if (runs.length === 0)
            return (
              <EmptyState
                title="Nessuna run ancora"
                description="Lancia un agente da una postazione o dai un ordine a Zeno (Nick Fury): la run comparirà qui."
                action={
                  <Link
                    href="/agenti"
                    className="text-sm font-semibold text-signal underline underline-offset-4"
                  >
                    Vai agli agenti
                  </Link>
                }
              />
            );
          // `job_<id>` è un lancio ancora in coda: quando nasce la run, lo stesso indirizzo porta alla run vera
          const chosen =
            runs.find((r) => r.run.id === runId || (runId != null && runId === `job_${r.jobId}`)) ??
            runs.find((r) => r.run.status === 'running') ??
            runs[0];
          // Ferma tutto e pulizia della lista (decisioni 472-474): solo ciò che la persona può toccare
          const stoppable = stoppableRuns(runs);
          const finished = runs.filter((r) => r.canRemove && !isRunActive(r.run)).map((r) => r.run.id);
          return (
            <>
              {stoppable.length || finished.length ? (
                <div className="mb-3 flex flex-wrap items-center gap-2" data-testid="live-actions">
                  <StopAllControl workspaceId={workspaceId} count={stoppable.length} />
                  <RemoveRunsControl
                    workspaceId={workspaceId}
                    runIds={finished}
                    label={`Togli le finite (${finished.length})`}
                    confirmText={`Tolgo ${finished.length === 1 ? '1 run finita' : `${finished.length} run finite`} dalla lista? Costi e storico restano.`}
                  />
                </div>
              ) : null}
              <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,300px)_minmax(0,1fr)]">
                <RunList runs={runs} current={chosen?.run.id ?? null} />
                {chosen ? <Stream key={chosen.run.id} view={chosen} /> : null}
              </div>
            </>
          );
        }}
      </Boundary>
    </>
  );
}

function RunList({ runs, current }: { runs: RunView[]; current: string | null }) {
  const now = useNow();
  return (
    <nav aria-label="Run recenti" className="min-w-0">
      <ul className="flex gap-2 overflow-x-auto pb-1 lg:flex-col lg:overflow-visible max-lg:[&>li:only-child]:min-w-full">
        {runs.map((r) => {
          const st = STATUS[r.run.status] ?? { label: r.run.status, color: 'var(--color-text-dim)' };
          return (
            <li key={r.run.id} className="min-w-[17rem] lg:min-w-0">
              <Link
                href={`/live/${r.run.id}`}
                aria-current={current === r.run.id ? 'page' : undefined}
                className="panel-flat flex items-center gap-3 p-3 transition-colors hover:bg-surface-2 aria-[current=page]:border-signal aria-[current=page]:bg-surface-2"
              >
                <AgentAvatar name={r.agent.name} color={r.agent.color} size={34} />
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-semibold leading-snug">{r.agent.name}</span>
                  <span className="block text-xs leading-snug text-text-dim [overflow-wrap:anywhere]">
                    {r.client?.name ?? 'Workspace'} · {relTime(r.run.createdAt, now)}
                  </span>
                  <Badge color={st.color} className="mt-1.5 lg:hidden">
                    {st.label}
                  </Badge>
                </span>
                <Badge color={st.color} className="max-lg:hidden">
                  {st.label}
                </Badge>
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

/** Il messaggio dell'agente chiude con il blocco `hq-output/1`: la sintesi si legge, il JSON si apre a richiesta. */
function Details({ children, onPaper }: { children: string; onPaper?: boolean }) {
  return (
    <details className="mt-2 text-xs">
      <summary
        className={`cursor-pointer select-none font-semibold max-md:inline-flex max-md:min-h-11 max-md:items-center ${onPaper ? 'text-text-dim' : 'text-text-dim'}`}
      >
        Dettagli
      </summary>
      <pre className="mt-1.5 max-h-60 overflow-auto whitespace-pre-wrap break-words rounded-ctl border border-line bg-cave-deep p-2 font-mono text-[11px] text-text-dim">
        {children}
      </pre>
    </details>
  );
}

/** Traduzione di un evento in frase semplice; null = si mostra il messaggio com'è. */
function humanOf(e: RunEvent): HumanEvent | null {
  if (e.kind === 'text') return humanizeAgentText(e.message);
  if (e.kind === 'log' || e.kind === 'error') return humanizeLog(e.message, e.data);
  if (e.kind === 'phase') return humanizePhase(e.message);
  if (e.kind === 'tool_use' || e.kind === 'tool_result') return humanizeTool(e.kind, e.message, e.data);
  return null;
}

function AgentText({ text }: { text: string }) {
  const at = text.search(/```\s*json\s+hq-output/i);
  if (at < 0) return <>{text}</>;
  const head = text.slice(0, at).trim();
  const block = text
    .slice(at)
    .replace(/^```\s*json\s+hq-output\s*/i, '')
    .replace(/```\s*$/, '')
    .trim();
  return (
    <>
      {head ? <span className="block">{head}</span> : null}
      <span className="mt-1.5 block text-xs font-semibold text-text-dim">Consegna pronta.</span>
      <Details onPaper>{block}</Details>
    </>
  );
}

function Stream({ view }: { view: RunView }) {
  const ds = useDataSource();
  const router = useRouter();
  const toast = useToast();
  const { workspaceId } = useApp();
  const [events, setEvents] = useState<RunEvent[]>([]);
  const [confirmStop, setConfirmStop] = useState(false);
  const [stopping, setStopping] = useState(false);
  const box = useRef<HTMLOListElement>(null);
  const stick = useRef(true);
  const detail = useQuery(
    workspaceId,
    ['runs', 'agents'],
    (d) => d.getRun(workspaceId as string, view.run.id),
    [workspaceId, view.run.id],
  );
  const v = detail.data ?? view;
  const run = v.run;
  const live = run.status === 'running';
  const active = isRunActive(run);
  // i permessi vengono dalla lista (la vista di dettaglio li ha uguali); senza, si mostra come prima
  const canStop = (v.canStop ?? view.canStop ?? true) && active;
  const canRemove = v.canRemove ?? view.canRemove ?? false;

  useEffect(() => {
    if (!workspaceId) return;
    setEvents([]);
    return ds.subscribeRunEvents(workspaceId, run.id, (e) =>
      setEvents((s) => (s.some((x) => x.id === e.id) ? s : [...s, e])),
    );
  }, [ds, workspaceId, run.id]);

  useEffect(() => {
    const el = box.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, []);

  const progress = useMemo(
    () => (live ? Math.min(0.95, 0.15 + events.length * 0.1) : run.status === 'queued' ? 0 : 1),
    [live, events.length, run.status],
  );
  const st = STATUS[run.status] ?? { label: run.status, color: 'var(--color-text-dim)' };

  async function stop() {
    if (!workspaceId) return;
    setStopping(true);
    try {
      await ds.stopRun(workspaceId, run.id);
      toast(
        run.status === 'queued' ? 'Lancio annullato.' : 'Run fermata. Il computer smette e non riparte.',
        'ok',
      );
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Non sono riuscito a fermarla.', 'error');
    } finally {
      setStopping(false);
      setConfirmStop(false);
    }
  }

  return (
    <Panel className="min-w-0" tone>
      <PanelHeader
        title={
          <span className="flex items-center gap-2.5">
            <AgentAvatar name={v.agent.name} color={v.agent.color} size={30} />
            <span>
              {v.agent.name}
              <span className="ml-2 text-xs font-normal text-text-dim max-sm:ml-0 max-sm:block">
                {v.client?.name ?? 'Workspace'}
              </span>
            </span>
          </span>
        }
        aside={
          <span className="flex items-center gap-2">
            {live ? <WorkOrb color={v.agent.color} /> : null}
            <Badge color={st.color}>{st.label}</Badge>
          </span>
        }
      />
      <div className="flex flex-col gap-3 p-4">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-text-dim">
          <span>Lanciata da {v.launcherName}</span>
          {v.deviceName ? <span>su {v.deviceName}</span> : null}
          {run.durationMs ? <span>durata {duration(run.durationMs)}</span> : null}
          {run.score ? <span>punteggio {run.score.toFixed(1).replace('.', ',')}/5</span> : null}
          {run.error ? <span className="text-bad">{run.error}</span> : null}
          <span className="ml-auto flex flex-wrap items-center gap-2">
            {canStop ? (
              confirmStop ? (
                <>
                  <span className="text-text">{live ? 'Fermare la run?' : 'Annullare il lancio?'}</span>
                  <Button
                    size="sm"
                    variant="danger"
                    className="max-md:h-11"
                    onClick={stop}
                    disabled={stopping}
                  >
                    {stopping ? <WorkOrb /> : null}
                    Sì, ferma
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    className="max-md:h-11"
                    onClick={() => setConfirmStop(false)}
                  >
                    No
                  </Button>
                </>
              ) : (
                <>
                  <Button
                    size="sm"
                    variant="danger"
                    className="max-md:h-11"
                    onClick={() => setConfirmStop(true)}
                  >
                    <Stop size={14} weight="fill" aria-hidden /> {live ? 'Stop' : 'Annulla'}
                  </Button>
                  <RemoveRunsControl
                    workspaceId={workspaceId}
                    runIds={[run.id]}
                    label="Ferma ed elimina"
                    confirmText="Fermo la run e la tolgo dalla lista? Costi e storico restano."
                    onDone={() => router.replace('/live')}
                  />
                </>
              )
            ) : null}
            {!active && canRemove ? (
              <RemoveRunsControl
                workspaceId={workspaceId}
                runIds={[run.id]}
                label="Elimina dalla lista"
                confirmText="Tolgo questa run dalla lista? Costi e storico restano."
                onDone={() => router.replace('/live')}
              />
            ) : null}
            {run.status === 'awaiting_approval' ? (
              <Link
                href="/approvazioni"
                className="inline-flex items-center font-semibold text-signal underline underline-offset-4 max-md:min-h-11"
              >
                Vai alle approvazioni
              </Link>
            ) : null}
          </span>
        </div>
        {live && events.some((e) => e.kind === 'tool_use' && isBrowserToolName(e.message)) ? (
          <div
            data-testid="browser-session"
            className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-ctl border border-line bg-surface-2 px-3 py-2 text-xs text-text-dim"
          >
            <Globe size={14} aria-hidden />
            <span>
              L&rsquo;agente sta usando il browser di questo computer: la finestra è visibile. Chiudere la
              finestra o premere il pulsante ferma la sessione e la run.
            </span>
            <Button size="sm" variant="danger" className="ml-auto" onClick={() => setConfirmStop(true)}>
              <Stop size={14} weight="fill" aria-hidden /> Ferma la sessione del browser
            </Button>
          </div>
        ) : null}
        <Meter value={progress} max={1} color={v.agent.color} label="Avanzamento stimato della run" />
        <ol
          ref={box}
          aria-label="Eventi della run"
          aria-live="polite"
          onScroll={(e) => {
            const el = e.currentTarget;
            stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
          }}
          className="flex h-[min(52dvh,520px)] min-h-72 flex-col gap-2.5 overflow-y-auto rounded-ctl border border-line bg-cave-deep p-3"
        >
          {events.length === 0 ? (
            <li className="m-auto max-w-sm text-center text-sm text-text-dim">
              {run.status === 'queued'
                ? 'In coda: la run parte appena un computer con i connettori giusti prende il lavoro.'
                : 'In attesa del primo evento…'}
            </li>
          ) : null}
          {events.map((e) => {
            const h = humanOf(e);
            return (
              <li key={e.id} className="flex gap-3 text-sm max-sm:flex-col max-sm:gap-0.5">
                <span className="num w-[62px] shrink-0 pt-0.5 text-[11px] text-text-faint max-sm:w-auto">
                  {timeOnly(e.createdAt)}
                </span>
                <div className="min-w-0 flex-1">
                  {e.kind === 'text' ? (
                    <Balloon accent={v.agent.color} className="text-[13px]">
                      {h ? (
                        <>
                          {h.text}
                          {h.details ? <Details onPaper>{h.details}</Details> : null}
                        </>
                      ) : (
                        <AgentText text={e.message} />
                      )}
                    </Balloon>
                  ) : (
                    <div
                      className={
                        e.kind === 'tool_use' || e.kind === 'tool_result'
                          ? 'font-mono text-xs text-live'
                          : h?.tone === 'warn'
                            ? 'font-medium text-warn'
                            : e.kind === 'error'
                              ? 'text-bad'
                              : e.kind === 'score'
                                ? 'font-medium text-signal'
                                : e.kind === 'phase'
                                  ? 'font-semibold'
                                  : 'text-text-dim'
                      }
                    >
                      <span className="mr-2 rounded-[6px] bg-surface-2 px-1 py-0.5 text-[10px] font-medium text-text-faint">
                        {KIND[e.kind]}
                      </span>
                      {h?.tone === 'warn' ? (
                        <Warning size={14} weight="fill" aria-hidden className="mr-1 inline align-[-2px]" />
                      ) : null}
                      {h ? h.text : e.message}
                      {h?.note ? (
                        <span className="mt-0.5 block text-xs font-normal opacity-90">{h.note}</span>
                      ) : null}
                      {h?.link ? (
                        <a
                          href={h.link.href}
                          target="_blank"
                          rel="noreferrer noopener"
                          className="mt-0.5 block text-xs font-semibold text-signal underline underline-offset-4"
                        >
                          {h.link.label}
                        </a>
                      ) : null}
                      {h?.details ? <Details>{h.details}</Details> : null}
                    </div>
                  )}
                </div>
              </li>
            );
          })}
        </ol>
        {!live && run.output ? <RunDriveBox output={run.output} hasClient={v.client != null} /> : null}
      </div>
    </Panel>
  );
}
