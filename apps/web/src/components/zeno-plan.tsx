'use client';

import type { Draft } from '@hq/core/browser';
import { AgentAvatar, Badge, Button } from '@hq/ui';
import { Lock, RocketLaunch } from '@phosphor-icons/react';
import { useId, useState } from 'react';
import { LaunchProposalSheet } from '@/components/chat/launch-proposal';
import { agentOf } from '@/lib/chat';
import { eur } from '@/lib/fmt';
import { launchGate, type PlanStep, planSteps, stepInstructions } from '@/lib/zeno-plan';

const asObj = (v: unknown): Record<string, unknown> | null =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
const text = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null);
const list = (v: unknown): string[] =>
  Array.isArray(v)
    ? v
        .map((x) => (typeof x === 'string' ? x : (text(asObj(x)?.cosa) ?? text(asObj(x)?.motivo) ?? '')))
        .filter(Boolean)
    : [];

/**
 * Il piano di Zeno come sequenza di vignette numerate. Zeno propone e non lancia: ogni passo ha il suo "Lancia il passo N",
 * che apre la conferma del lancio normale (stessi controlli della postazione). Nessun lancio parte da solo, né all'approvazione
 * né aprendo la pagina; i passi su automazioni non attive restano senza pulsante, con il motivo.
 */
export function ZenoPlan({
  draft,
  workspaceId,
  clientName,
  role,
  onLaunched,
}: {
  draft: Draft;
  workspaceId: string;
  clientName: string | null;
  role: string | null;
  onLaunched?: (step: PlanStep) => void;
}) {
  const steps = planSteps(draft.payload);
  const p = asObj(draft.payload);
  const gate = launchGate(draft.status, role);
  const [open, setOpen] = useState<PlanStep | null>(null);
  const [launched, setLaunched] = useState<ReadonlySet<number>>(new Set());
  const whyId = useId();
  const summary = text(p?.sintesi_per_il_capo);
  const maxCost = asObj(p?.costo_massimo);
  const excluded = list(p?.esclusi);
  const prereq = list(p?.prerequisiti);
  const risks = list(p?.rischi);

  return (
    <div className="flex flex-col gap-4" data-testid="zeno-plan">
      {summary ? <p className="max-w-[65ch] text-sm leading-relaxed">{summary}</p> : null}

      <p id={whyId} className="flex items-start gap-2 text-xs text-text-dim">
        <Lock size={14} aria-hidden className="mt-px shrink-0" />
        <span>
          {gate.ok
            ? 'Zeno non lancia nulla: ogni passo lo avvii tu, quando vuoi, con la conferma del lancio normale.'
            : (gate.why ?? '')}
        </span>
      </p>

      <ol className="flex flex-col gap-2.5" aria-label="Passi del piano">
        {steps.map((s) => {
          const entry = agentOf(s.agentSlug);
          const done = launched.has(s.n);
          return (
            <li
              key={`${s.n}-${s.automationId}`}
              className="relative grid grid-cols-[auto_minmax(0,1fr)] gap-3 rounded-ink border-2 border-ink bg-surface-2 p-3 sm:grid-cols-[auto_minmax(0,1fr)_auto]"
            >
              <span
                aria-hidden
                className="grid h-9 w-9 place-items-center rounded-ink border-2 border-ink bg-signal font-display text-lg text-signal-ink"
              >
                {s.n}
              </span>
              <div className="min-w-0">
                <p className="flex flex-wrap items-center gap-2 text-sm font-semibold leading-snug">
                  {entry ? <AgentAvatar name={entry.name} color={entry.color} size={22} /> : null}
                  <span style={entry ? { color: entry.color } : undefined}>{s.hero}</span>
                  <span className="font-normal text-text-dim">{s.automationName}</span>
                </p>
                {s.output ? <p className="mt-1 text-sm text-text-dim">Atteso: {s.output}</p> : null}
                <p className="mt-1.5 flex flex-wrap items-center gap-1.5">
                  {s.approval ? <Badge>{`Approva: ${s.approval}`}</Badge> : null}
                  {s.costMaxEur ? <Badge color="#f2706f">{`al massimo ${eur(s.costMaxEur)}`}</Badge> : null}
                  {s.start ? <Badge color="#86bbea">{s.start}</Badge> : null}
                </p>
                {s.condition ? <p className="mt-1 text-xs text-text-faint">Prima: {s.condition}</p> : null}
                {s.notLaunchableWhy ? (
                  <p className="mt-1.5 text-xs text-warn">{s.notLaunchableWhy}</p>
                ) : s.automaticStart && gate.ok ? (
                  <p className="mt-1.5 text-xs text-text-dim">
                    Di norma parte dal flusso normale: lancialo a mano solo se serve.
                  </p>
                ) : null}
              </div>
              {s.launchable ? (
                <div className="col-start-2 sm:col-start-3 sm:self-center">
                  <Button
                    size="sm"
                    variant={done ? 'ghost' : 'secondary'}
                    disabled={!gate.ok}
                    aria-describedby={whyId}
                    onClick={() => setOpen(s)}
                  >
                    <RocketLaunch size={16} aria-hidden />
                    {done ? `Rilancia il passo ${s.n}` : `Lancia il passo ${s.n}`}
                  </Button>
                </div>
              ) : null}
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
        description="Il passo parte solo con la tua conferma: stessi controlli del lancio dalla postazione. Si apre il Live."
        onClose={() => setOpen(null)}
        onLaunched={() => {
          if (!open) return;
          setLaunched((s) => new Set([...s, open.n]));
          onLaunched?.(open);
        }}
      />
    </div>
  );
}
