'use client';

import type { Draft } from '@hq/core/browser';
import { AgentAvatar, Button, buttonClass, cn } from '@hq/ui';
import {
  ArrowClockwise,
  CaretRight,
  Check,
  Play,
  RocketLaunch,
  SealCheck,
  Stop,
} from '@phosphor-icons/react';
import Link from 'next/link';
import { useId, useState } from 'react';
import { Part } from '@/components/approvals/payload';
import { DRAFT_STATUS } from '@/components/approvals/row';
import { LaunchProposalSheet } from '@/components/chat/launch-proposal';
import { PlanAnswer } from '@/components/plan-answer';
import { useToast } from '@/components/toast';
import { WorkOrb } from '@/components/work-orb';
import { useDataSource, useQuery } from '@/data/provider';
import { DataError, type PlanRunView, type PlanStepState } from '@/data/types';
import { agentOf } from '@/lib/chat';
import { eur } from '@/lib/fmt';
import {
  launchGate,
  type PlanStep,
  planStatusLine,
  planSteps,
  STEP_STATE_LABEL,
  stepInstructions,
} from '@/lib/zeno-plan';

const asObj = (v: unknown): Record<string, unknown> | null =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
const text = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null);
const list = (v: unknown): string[] =>
  Array.isArray(v)
    ? v
        .map((x) => (typeof x === 'string' ? x : (text(asObj(x)?.cosa) ?? text(asObj(x)?.motivo) ?? '')))
        .filter(Boolean)
    : [];

/** Ambra solo se tocca alla persona, acqua solo se qualcuno sta lavorando. */
const STATE_INK: Record<PlanStepState, string> = {
  waiting: 'text-text-faint',
  queued: 'text-text-dim',
  running: 'text-live',
  done: 'text-ok',
  awaiting_approval: 'text-signal',
  skipped: 'text-text-faint',
  needs_input: 'text-signal',
  failed: 'text-bad',
  stopped: 'text-text-dim',
};

/** Da quale passo si riprende: il primo fallito o fermato, altrimenti il primo che non è partito. */
function resumeFrom(run: PlanRunView): number | null {
  const s =
    run.steps.findLast((x) => x.state === 'needs_input' || x.state === 'failed' || x.state === 'stopped') ??
    run.steps.find((x) => x.state === 'waiting' && x.launchable);
  return s?.n ?? null;
}

/**
 * Il piano di Zeno: una linea con un agente a ogni fermata. All'approvazione i passi partono da soli, uno dopo l'altro
 * (decisioni 463-469): ogni passo riceve il risultato del precedente, le bozze tornano qui da approvare. Dopo l'avvio la
 * scheda mostra lo stato di ogni passo, il Live e i pulsanti «Ferma il piano» e «Riprendi dal passo N». Il lancio a mano
 * di un singolo passo resta come scorciatoia, con la conferma del lancio normale.
 */
export function ZenoPlan({
  draft,
  workspaceId,
  clientName,
  role,
  onLaunched,
  onOpenDraft,
}: {
  draft: Draft;
  workspaceId: string;
  clientName: string | null;
  role: string | null;
  onLaunched?: (step: PlanStep) => void;
  /** Apre una bozza prodotta da un passo (nella stessa pagina delle Approvazioni). */
  onOpenDraft?: (draftId: string) => void;
}) {
  const ds = useDataSource();
  const toast = useToast();
  const steps = planSteps(draft.payload);
  const p = asObj(draft.payload);
  const gate = launchGate(draft.status, role);
  const decided = draft.status !== 'pending' && draft.status !== 'rejected';
  const runQ = useQuery(
    decided ? workspaceId : null,
    ['drafts', 'runs'],
    (d) => d.getPlanRun(workspaceId, draft.id),
    [workspaceId, draft.id, draft.status],
  );
  const run = decided ? (runQ.data ?? null) : null;
  const [open, setOpen] = useState<PlanStep | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const whyId = useId();
  const summary = text(p?.sintesi_per_il_capo);
  const maxCost = asObj(p?.costo_massimo);
  const excluded = list(p?.esclusi);
  const prereq = list(p?.prerequisiti);
  const risks = list(p?.rischi);
  const canStart = decided && (role === 'capo' || role === 'manager');
  const from = run ? resumeFrom(run) : null;
  const current = run?.steps.find((s) => s.state === 'queued' || s.state === 'running') ?? null;

  async function act(kind: 'start' | 'stop' | 'resume', n?: number) {
    setBusy(kind === 'resume' ? `resume:${n}` : kind);
    setErr(null);
    try {
      if (kind === 'start') await ds.startPlan(workspaceId, draft.id);
      else if (kind === 'stop') await ds.stopPlan(workspaceId, draft.id);
      else await ds.resumePlan(workspaceId, draft.id, n as number);
      toast(
        kind === 'stop'
          ? 'Piano fermato: i passi dopo non partono.'
          : 'Il piano è partito: i passi vanno da soli, uno dopo l’altro.',
        'ok',
      );
      await runQ.refresh();
    } catch (e) {
      setErr(e instanceof DataError || e instanceof Error ? e.message : 'Non ci sono riuscito.');
    } finally {
      setBusy(null);
    }
  }

  const line =
    draft.status === 'pending'
      ? 'Con il tuo ok i passi partono da soli, uno dopo l’altro. Pubblicazioni e spese tornano qui da approvare.'
      : draft.status === 'rejected'
        ? (gate.why ?? '')
        : run
          ? planStatusLine(run)
          : runQ.loading
            ? 'Controllo a che punto è il piano…'
            : 'Il piano non è partito.';

  return (
    <div className="flex flex-col gap-5" data-testid="zeno-plan">
      {summary ? <p className="max-w-[68ch] text-[15px] leading-relaxed">{summary}</p> : null}

      <div id={whyId} className="flex flex-wrap items-center gap-x-4 gap-y-2.5">
        <p role="status" className="min-w-0 flex-1 basis-72 text-sm text-text-dim">
          {line}
        </p>
        {run || (decided && !runQ.loading) ? (
          <div className="flex flex-wrap items-center gap-2">
            {current?.liveId ? (
              <Link href={`/live/${current.liveId}`} className={buttonClass('secondary', 'sm')}>
                <Play size={14} aria-hidden />
                Guarda dal vivo
              </Link>
            ) : null}
            {run?.canStop ? (
              <Button size="sm" variant="danger" busy={busy === 'stop'} onClick={() => void act('stop')}>
                <Stop size={14} aria-hidden />
                Ferma il piano
              </Button>
            ) : null}
            {run?.canResume && from != null ? (
              <Button
                size="sm"
                // con una domanda aperta la strada giusta è rispondere, qui sotto
                variant={run.status === 'needs_input' ? 'ghost' : 'primary'}
                busy={busy === `resume:${from}`}
                onClick={() => void act('resume', from)}
              >
                <ArrowClockwise size={14} aria-hidden />
                {run.status === 'needs_input' ? 'Riprendi senza rispondere' : `Riprendi dal passo ${from}`}
              </Button>
            ) : null}
            {!run && canStart ? (
              <Button size="sm" variant="primary" busy={busy === 'start'} onClick={() => void act('start')}>
                <RocketLaunch size={14} aria-hidden />
                Fai partire il piano
              </Button>
            ) : null}
          </div>
        ) : null}
        {err ? (
          <p role="alert" className="w-full text-[13px] text-bad-text">
            {err}
          </p>
        ) : null}
      </div>

      <ol className="flex flex-col" aria-label="Passi del piano">
        {steps.map((s, i) => {
          const entry = agentOf(s.agentSlug);
          const live = run?.steps.find((x) => x.n === s.n) ?? null;
          const state = live?.state ?? null;
          const last = i === steps.length - 1;
          const passed = state === 'done' || state === 'awaiting_approval';
          return (
            <li
              key={`${s.n}-${s.automationId}`}
              aria-current={state === 'running' ? 'step' : undefined}
              className="relative grid grid-cols-[auto_minmax(0,1fr)] gap-x-3.5 pb-6 last:pb-0"
            >
              {last ? null : (
                <span
                  aria-hidden
                  className={cn(
                    'absolute bottom-0 left-[17px] top-[42px] w-[2px] rounded-full transition-colors duration-700',
                    passed ? 'bg-live' : 'bg-surface-3',
                  )}
                />
              )}
              {entry ? (
                <AgentAvatar
                  name={entry.name}
                  color={entry.color}
                  size={36}
                  live={state === 'running'}
                  dim={state === 'skipped'}
                />
              ) : (
                <span aria-hidden className="h-9 w-9 rounded-full bg-surface-3" />
              )}
              <div className="min-w-0 pt-0.5">
                <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5">
                  <h3 className="min-w-0 text-[15px] font-semibold leading-snug">
                    {s.n}. {s.automationName}
                    <span className="ml-2 text-[13px] font-normal text-text-dim">{s.hero}</span>
                  </h3>
                  {state ? (
                    <span
                      className={cn(
                        'inline-flex shrink-0 items-center gap-1.5 text-[13px] font-medium',
                        STATE_INK[state],
                      )}
                    >
                      {state === 'running' ? <WorkOrb size={20} color="#5ce8d5" /> : null}
                      {state === 'done' ? <Check size={14} weight="bold" aria-hidden /> : null}
                      {STEP_STATE_LABEL[state]}
                    </span>
                  ) : null}
                </div>
                {s.output ? (
                  <p className="mt-0.5 max-w-[68ch] text-sm leading-relaxed text-text-dim">{s.output}</p>
                ) : null}
                {s.approval || s.costMaxEur ? (
                  <p className="mt-0.5 text-[13px] text-text-faint">
                    {[
                      s.approval ? `Approva: ${s.approval}` : null,
                      s.costMaxEur ? `spesa al massimo ${eur(s.costMaxEur)}` : null,
                    ]
                      .filter(Boolean)
                      .join(', ')}
                  </p>
                ) : null}
                {live?.reason && (state === 'skipped' || state === 'failed') ? (
                  <p className={cn('mt-1 text-[13px]', state === 'failed' ? 'text-bad-text' : 'text-warn')}>
                    {live.reason}
                  </p>
                ) : !live && s.notLaunchableWhy ? (
                  <p className="mt-1 text-[13px] text-warn">{`Si salta: ${s.notLaunchableWhy}`}</p>
                ) : null}
                {state === 'needs_input' && live?.question ? (
                  <div className="mt-3 rounded-card border border-signal/45 bg-signal/[0.07] px-4 py-3.5">
                    {run?.canResume ? (
                      <PlanAnswer
                        workspaceId={workspaceId}
                        draftId={draft.id}
                        stepN={s.n}
                        agentSlug={s.agentSlug}
                        question={live.question}
                        onDone={() => void runQ.refresh()}
                      />
                    ) : (
                      <p className="text-[15px] leading-snug">{live.question}</p>
                    )}
                  </div>
                ) : null}
                {live && live.drafts.length > 0 ? (
                  <ul className="mt-2 flex flex-col gap-1.5">
                    {live.drafts.map((d) => (
                      <li key={d.id}>
                        <StepDraft d={d} {...(onOpenDraft ? { onOpen: onOpenDraft } : {})} />
                      </li>
                    ))}
                  </ul>
                ) : null}
                <div className="-ml-2.5 mt-1 flex flex-wrap items-center gap-x-1 empty:hidden">
                  {live?.liveId && state !== 'running' && state !== 'queued' ? (
                    <Link href={`/live/${live.liveId}`} className={buttonClass('ghost', 'sm')}>
                      Com’è andato
                    </Link>
                  ) : null}
                  {run?.canResume &&
                  live &&
                  live.n !== from &&
                  live.launchable &&
                  (live.state === 'waiting' || live.state === 'failed' || live.state === 'stopped') ? (
                    <Button
                      size="sm"
                      variant="ghost"
                      busy={busy === `resume:${s.n}`}
                      onClick={() => void act('resume', s.n)}
                    >
                      Riprendi da qui
                    </Button>
                  ) : null}
                  {s.launchable && gate.ok && decided ? (
                    <Button
                      size="sm"
                      variant="ghost"
                      aria-describedby={whyId}
                      title="Lancia solo questo passo, fuori dalla sequenza"
                      onClick={() => setOpen(s)}
                    >
                      Lancia a mano
                    </Button>
                  ) : null}
                </div>
              </div>
            </li>
          );
        })}
      </ol>

      {typeof maxCost?.eur === 'number' ? (
        <p className="text-sm text-text-dim">
          Costo massimo del piano: <span className="num font-semibold text-text">{eur(maxCost.eur)}</span>
          {text(maxCost.calcolo) ? (
            <span className="text-text-faint">{` (${text(maxCost.calcolo)})`}</span>
          ) : null}
        </p>
      ) : null}

      <div>
        {(
          [
            ['Prerequisiti', prereq],
            ['Rimasto fuori', excluded],
            ['Rischi', risks],
          ] as const
        ).map(([title, items]) =>
          items.length > 0 ? (
            <Part key={title} label={title} count={items.length}>
              <ul className="flex list-disc flex-col gap-1.5 pl-4 text-sm leading-relaxed text-text-dim">
                {items.map((x) => (
                  <li key={x}>{x}</li>
                ))}
              </ul>
            </Part>
          ) : null,
        )}
      </div>

      <LaunchProposalSheet
        workspaceId={workspaceId}
        proposal={
          open
            ? {
                agentSlug: open.agentSlug,
                clientId: draft.clientId,
                text: stepInstructions(draft.title, open),
              }
            : null
        }
        clientName={clientName}
        automation={open ? { automationId: open.automationId, automationName: open.automationName } : null}
        description="Scorciatoia: lancia solo questo passo, fuori dalla sequenza del piano. Stessi controlli del lancio dalla postazione. Si apre il Live."
        onClose={() => setOpen(null)}
        onLaunched={() => {
          if (!open) return;
          onLaunched?.(open);
        }}
      />
    </div>
  );
}

/** La bozza di un passo: si apre qui, nella stessa pagina, o dal Live. */
function StepDraft({
  d,
  onOpen,
}: {
  d: PlanRunView['steps'][number]['drafts'][number];
  onOpen?: (draftId: string) => void;
}) {
  const pending = d.status === 'pending';
  const cls =
    'flex min-h-11 w-full items-center gap-2.5 rounded-ctl border border-line/70 bg-surface-3/20 px-3 py-2 text-left text-sm transition-colors hover:border-line-strong hover:bg-surface-3/50';
  const inner = (
    <>
      <SealCheck
        size={17}
        weight={pending ? 'regular' : 'fill'}
        aria-hidden
        className={cn('shrink-0', pending ? 'text-signal' : 'text-text-faint')}
      />
      <span className="min-w-0 flex-1 truncate">{d.title}</span>
      <span className={cn('shrink-0 text-xs', pending ? 'text-signal' : 'text-text-dim')}>
        {pending ? 'aspetta te' : DRAFT_STATUS[d.status].label.toLowerCase()}
      </span>
      <CaretRight size={13} aria-hidden className="shrink-0 text-text-faint" />
    </>
  );
  return onOpen ? (
    <button type="button" className={cls} onClick={() => onOpen(d.id)}>
      {inner}
    </button>
  ) : (
    <Link href={`/approvazioni?bozza=${d.id}`} className={cls}>
      {inner}
    </Link>
  );
}
