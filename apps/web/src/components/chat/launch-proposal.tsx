'use client';

import {
  type ChatWorkProposal,
  monthFromText,
  PLAN_AGENT,
  PLAN_AUTOMATION,
  planGoesElsewhere,
} from '@hq/core/browser';
import { AgentAvatar, Button, Sheet } from '@hq/ui';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useToast } from '@/components/toast';
import { useDataSource, useQuery } from '@/data/provider';
import { DataError, type Id, liveIdOf } from '@/data/types';
import { agentOf } from '@/lib/chat';
import { useNow } from '@/lib/hooks';
import { inkOf } from '@/lib/ink';
import { monthChoices, monthName, startingDraftText } from '@/lib/launch';

export interface LaunchTarget {
  /** Automazione da lanciare (passo di un piano); senza, parte l'azione manuale predefinita della postazione. */
  automationId: string;
  automationName: string;
}

/**
 * Passo di conferma di una proposta di lavoro nata da una menzione. Non lancia nulla da solo: mostra cosa partirebbe
 * (agente, cliente, istruzioni), gli eventuali blocchi del lancio normale e aspetta il clic su "Lancia".
 * Il lancio è lo stesso della postazione dell'agente (`launchAgent`: stessi controlli, stesse opzioni salvate).
 * Serve anche ai passi del piano di Zeno: con `automation` il lancio è quello di quell'automazione e `description`
 * dice da dove arriva la proposta.
 */
export function LaunchProposalSheet({
  workspaceId,
  proposal: asked,
  clientName,
  onClose,
  onLaunched,
  automation: step,
  description = 'Dalla chat non parte nulla da solo: conferma qui e si apre il Live.',
}: {
  workspaceId: Id;
  proposal: ChatWorkProposal | null;
  clientName: string | null;
  onClose: () => void;
  onLaunched: () => void;
  automation?: LaunchTarget | null;
  description?: string;
}) {
  // la proposta per cui qualcuno ha detto «no, serve proprio lui»
  const [kept, setKept] = useState<ChatWorkProposal['text'] | null>(null);
  // il piano editoriale lo scrive sempre Sole, anche se in chat è stato menzionato un altro (decisione 586)
  const moved = !step && asked && kept !== asked.text && planGoesElsewhere(asked.agentSlug, asked.text);
  const proposal = moved ? { ...asked, agentSlug: PLAN_AGENT } : asked;
  const automation = moved ? { automationId: PLAN_AUTOMATION, automationName: 'Piano editoriale' } : step;
  return (
    <Sheet
      open={proposal != null}
      onOpenChange={(o) => {
        if (!o) onClose();
      }}
      title={
        proposal
          ? `Lanciare ${agentOf(proposal.agentSlug)?.hero.name ?? 'un agente'}?`
          : 'Lanciare un agente?'
      }
      description={description}
      side="right"
    >
      {proposal ? (
        <ProposalBody
          workspaceId={workspaceId}
          proposal={proposal}
          clientName={clientName}
          onClose={onClose}
          onLaunched={onLaunched}
          automation={automation ?? null}
          instead={moved ? { slug: asked.agentSlug, keep: () => setKept(asked.text) } : null}
        />
      ) : null}
    </Sheet>
  );
}

/** Contenuto del passo di conferma: la lettura dei blocchi parte solo quando c'è una proposta aperta. */
function ProposalBody({
  workspaceId,
  proposal,
  clientName,
  onClose,
  onLaunched,
  automation,
  instead,
}: {
  workspaceId: Id;
  proposal: ChatWorkProposal;
  clientName: string | null;
  onClose: () => void;
  onLaunched: () => void;
  automation: LaunchTarget | null;
  /** Chi era stato menzionato, quando il lavoro è passato a chi lo fa davvero. */
  instead: { slug: string; keep: () => void } | null;
}) {
  const ds = useDataSource();
  const router = useRouter();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const now = useNow();
  // un piano è di un mese: quello scritto nel messaggio, o quello che il sistema sceglierebbe da solo
  const month =
    automation?.automationId === PLAN_AUTOMATION
      ? (monthFromText(proposal.text, now) ?? monthChoices(now).suggested)
      : null;
  const entry = agentOf(proposal.agentSlug);
  const first = instead ? agentOf(instead.slug)?.hero.name : undefined;
  // il dettaglio dà i motivi che bloccano il lancio (agente spento, connettore mancante, ruolo)
  const detail = useQuery(
    workspaceId,
    ['agents', 'connectors'],
    (d) => d.getAgentDetail(workspaceId, proposal.agentSlug, proposal.clientId),
    [workspaceId, proposal.agentSlug, proposal.clientId],
  );
  const blockers = detail.data?.launchBlockers ?? [];
  const from = detail.data?.automations.find((a) => a.automation.id === automation?.automationId)
    ?.startingDrafts?.[0];

  const launch = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await ds.launchAgent(workspaceId, {
        agentSlug: proposal.agentSlug,
        clientId: proposal.clientId,
        ...(automation ? { automationId: automation.automationId } : {}),
        ...(proposal.text.trim() ? { instructions: proposal.text.trim() } : {}),
        ...(month && instead ? { month } : {}),
        ...(from ? { sourceDraftId: from.id } : {}),
      });
      toast(`${entry?.hero.name ?? 'L’agente'} è partito: lo segui in Live.`, 'ok');
      onLaunched();
      onClose();
      router.push(`/live/${liveIdOf(res)}`);
    } catch (e) {
      setError(e instanceof DataError || e instanceof Error ? e.message : 'Non sono riuscito a lanciarlo.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      {entry ? (
        <div className="flex flex-col gap-4">
          <div className="flex items-center gap-3">
            <AgentAvatar name={entry.name} color={entry.color} size={52} />
            <div className="min-w-0">
              <p className="font-display text-lg leading-tight" style={{ color: inkOf(entry.color) }}>
                {entry.hero.name}
              </p>
              <p className="text-xs text-text-dim">
                {entry.name}, {entry.role.toLowerCase()}
              </p>
            </div>
          </div>
          <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1.5 text-sm">
            {automation ? (
              <>
                <dt className="text-text-faint">Automazione</dt>
                <dd>{automation.automationName}</dd>
              </>
            ) : null}
            <dt className="text-text-faint">Cliente</dt>
            <dd>{clientName ?? 'Nessuno (workspace)'}</dd>
            {month && instead ? (
              <>
                <dt className="text-text-faint">Mese</dt>
                <dd>{monthName(month)}</dd>
              </>
            ) : null}
            {from ? (
              <>
                <dt className="text-text-faint">Parte da</dt>
                <dd>{startingDraftText(from)}</dd>
              </>
            ) : null}
            <dt className="text-text-faint">Istruzioni</dt>
            <dd className="whitespace-pre-wrap break-words [overflow-wrap:anywhere]">
              {proposal.text.trim() || 'Nessuna: parte con le opzioni salvate della postazione.'}
            </dd>
          </dl>
          {instead && first ? (
            <div role="status" className="rounded-ctl border border-line bg-surface-2 p-3 text-sm">
              <p>
                Il piano editoriale lo scrive sempre {entry.hero.name}: per questo parte {entry.hero.name} e
                non {first}.
              </p>
              <button
                type="button"
                onClick={instead.keep}
                className="mt-1 min-h-11 text-text-dim underline underline-offset-4 hover:text-text"
              >
                Non è un piano, serve {first}
              </button>
            </div>
          ) : null}
          {blockers.length > 0 ? (
            <ul
              className="flex flex-col gap-1.5 rounded-ctl border border-line bg-surface-2 p-3 text-sm"
              role="alert"
            >
              {blockers.map((b) => (
                <li key={b} className="text-warn">
                  {b}
                </li>
              ))}
            </ul>
          ) : null}
          {error ? (
            <p role="alert" className="text-sm text-bad">
              {error}
            </p>
          ) : null}
          <div className="flex flex-wrap gap-2">
            <Button
              onClick={() => void launch()}
              disabled={busy || detail.loading || blockers.length > 0}
              aria-busy={busy}
            >
              {busy ? 'Lancio…' : `Lancia ${entry.hero.name}`}
            </Button>
            <Button variant="ghost" onClick={onClose}>
              Annulla
            </Button>
          </div>
        </div>
      ) : null}
    </>
  );
}
