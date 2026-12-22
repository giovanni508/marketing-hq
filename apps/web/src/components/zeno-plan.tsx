'use client';

import type { Draft } from '@hq/core/browser';
import { AgentAvatar, Badge, Button, buttonClass } from '@hq/ui';
import { ArrowClockwise, Lightning, Play, RocketLaunch, Stop } from '@phosphor-icons/react';
import Link from 'next/link';
import { useId, useState } from 'react';
import { LaunchProposalSheet } from '@/components/chat/launch-proposal';
import { useToast } from '@/components/toast';
import { useDataSource, useQuery } from '@/data/provider';
import { DataError, type PlanRunView, type PlanStepState } from '@/data/types';
import { agentOf } from '@/lib/chat';
import { eur } from '@/lib/fmt';
import { inkOf } from '@/lib/ink';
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

const STATE_COLOR: Record<PlanStepState, string | undefined> = {
  waiting: undefined,
  queued: 'var(--color-info)',
  running: 'var(--color-info)',
  done: 'var(--color-ok)',
  awaiting_approval: 'var(--color-signal)',
  skipped: undefined,
  needs_input: 'var(--color-signal)',
  failed: 'var(--color-bad)',
  stopped: 'var(--color-bad)',
};

/** Da quale passo si riprende: il primo fallito o fermato, altrimenti il primo che non è partito. */
function resumeFrom(run: PlanRunView): number | null {
  const s =
    run.steps.findLast((x) => x.state === 'needs_input' || x.state === 'failed' || x.state === 'stopped') ??
    run.steps.find((x) => x.state === 'waiting' && x.launchable);
  return s?.n ?? null;
}

/**
 * Il piano di Zeno come sequenza di vignette numerate. All'approvazione i passi partono da soli, uno dopo l'altro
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

  return (
    <div className="flex flex-col gap-4" data-testid="zeno-plan">
      {summary ? <p className="max-w-[65ch] text-sm leading-relaxed">{summary}</p> : null}

      <div id={whyId} className="flex flex-col gap-2 rounded-ctl border border-line bg-cave-deep p-3 text-sm">
        <p className="flex items-start gap-2">
          <Lightning size={16} aria-hidden className="mt-0.5 shrink-0 text-signal" />
          <span>
            {draft.status === 'pending'
              ? 'Approvando, i passi partono da soli uno dopo l’altro; le pubblicazioni e le spese tornano qui da approvare.'
              : draft.status === 'rejected'
                ? (gate.why ?? '')
                : run
                  ? planStatusLine(run)
                  : runQ.loading
                    ? 'Controllo lo stato del piano…'
                    : 'Il piano non è partito.'}
          </span>
        </p>
        {run || (decided && !runQ.loading) ? (
          <div className="flex flex-wrap items-center gap-2">
            {current?.liveId ? (
              <Link href={`/live/${current.liveId}`} className={buttonClass('secondary', 'sm')}>
                <Play size={14} aria-hidden />
                Segui nel Live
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
                variant="primary"
                busy={busy === `resume:${from}`}
                onClick={() => void act('resume', from)}
              >
                <ArrowClockwise size={14} aria-hidden />
                {`Riprendi dal passo ${from}`}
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
          <p role="alert" className="text-xs text-bad">
            {err}
          </p>
        ) : null}
      </div>

      <ol className="flex flex-col gap-2.5" aria-label="Passi del piano">
        {steps.map((s) => {
          const entry = agentOf(s.agentSlug);
          const live = run?.steps.find((x) => x.n === s.n) ?? null;
          const state = live?.state ?? null;
          return (
            <li
              key={`${s.n}-${s.automationId}`}
              className="relative grid grid-cols-[auto_minmax(0,1fr)] gap-3 rounded-ctl border border-line bg-surface-2 p-3 sm:grid-cols-[auto_minmax(0,1fr)_auto]"
            >
              <span
                aria-hidden
                className="grid h-9 w-9 place-items-center rounded-ctl bg-signal font-display text-lg text-signal-ink"
              >
                {s.n}
              </span>
              <div className="min-w-0">
                <p className="flex flex-wrap items-center gap-2 text-sm font-semibold leading-snug">
                  {entry ? <AgentAvatar name={entry.name} color={entry.color} size={22} /> : null}
                  <span style={entry ? { color: inkOf(entry.color) } : undefined}>{s.hero}</span>
                  <span className="font-normal text-text-dim">{s.automationName}</span>
                  {state ? <Badge color={STATE_COLOR[state]}>{STEP_STATE_LABEL[state]}</Badge> : null}
                </p>
                {s.output ? <p className="mt-1 text-sm text-text-dim">Atteso: {s.output}</p> : null}
                <p className="mt-1.5 flex flex-wrap items-center gap-1.5">
                  {s.approval ? <Badge>{`Approva: ${s.approval}`}</Badge> : null}
                  {s.costMaxEur ? (
                    <Badge color="var(--color-bad)">{`al massimo ${eur(s.costMaxEur)}`}</Badge>
                  ) : null}
                </p>
                {live?.reason && (state === 'skipped' || state === 'failed') ? (
                  <p className={`mt-1.5 text-xs ${state === 'failed' ? 'text-bad' : 'text-warn'}`}>
                    {live.reason}
                  </p>
                ) : !live && s.notLaunchableWhy ? (
                  <p className="mt-1.5 text-xs text-warn">{`Si salta: ${s.notLaunchableWhy}`}</p>
                ) : null}
                {live && (live.liveId || live.drafts.length > 0) ? (
                  <p className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
                    {live.liveId ? (
                      <Link href={`/live/${live.liveId}`} className="underline underline-offset-2">
                        Live del passo {s.n}
                      </Link>
                    ) : null}
                    {live.drafts.map((d) =>
                      onOpenDraft ? (
                        <button
                          key={d.id}
                          type="button"
                          className="underline underline-offset-2"
                          onClick={() => onOpenDraft(d.id)}
                        >
                          {d.status === 'pending' ? `Da approvare: ${d.title}` : d.title}
                        </button>
                      ) : (
                        <Link
                          key={d.id}
                          href={`/approvazioni?bozza=${d.id}`}
                          className="underline underline-offset-2"
                        >
                          {d.status === 'pending' ? `Da approvare: ${d.title}` : d.title}
                        </Link>
                      ),
                    )}
                  </p>
                ) : null}
              </div>
              <div className="col-start-2 flex flex-wrap gap-2 sm:col-start-3 sm:flex-col sm:items-end sm:self-center">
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
                    {`Riprendi da qui`}
                  </Button>
                ) : null}
                {s.launchable && gate.ok && decided ? (
                  <Button
                    size="sm"
                    variant="ghost"
                    aria-describedby={whyId}
                    title="Scorciatoia: lancia solo questo passo, fuori dalla sequenza"
                    onClick={() => setOpen(s)}
                  >
                    <RocketLaunch size={14} aria-hidden />
                    Lancia a mano
                  </Button>
                ) : null}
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

      {[
        ['Prerequisiti', prereq],
        ['Rimasto fuori', excluded],
        ['Rischi', risks],
      ].map(([title, items]) =>
        (items as string[]).length > 0 ? (
          <details key={title as string} className="text-sm">
            <summary className="cursor-pointer select-none font-semibold text-text-dim">
              {title as string} ({(items as string[]).length})
            </summary>
            <ul className="mt-1.5 list-disc pl-5 text-text-dim">
              {(items as string[]).map((x) => (
                <li key={x}>{x}</li>
              ))}
            </ul>
          </details>
        ) : null,
      )}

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
