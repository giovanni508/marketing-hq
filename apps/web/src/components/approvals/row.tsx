'use client';

import type { Draft } from '@hq/core/browser';
import { AgentAvatar, Badge } from '@hq/ui';
import { Lock } from '@phosphor-icons/react';
import type { DraftView } from '@/data/types';
import { eur, relTime } from '@/lib/fmt';
import { useNow } from '@/lib/hooks';
import { waitingLabel } from './logic';

export const DRAFT_STATUS: Record<Draft['status'], { label: string; color: string }> = {
  pending: { label: 'In attesa', color: 'var(--color-signal)' },
  approved: { label: 'Approvata', color: 'var(--color-ok)' },
  edited: { label: 'Modificata e approvata', color: 'var(--color-info)' },
  rejected: { label: 'Rifiutata', color: 'var(--color-bad)' },
  executed: { label: 'Eseguita', color: 'var(--color-ok)' },
  failed: { label: 'Non riuscita', color: 'var(--color-bad)' },
};

/** Lo stato da mostrare: se non si sa com'è andata non è «Non riuscita» (decisione 560). */
export const statusOf = (v: DraftView): { label: string; color: string } =>
  v.execution?.state === 'unverified'
    ? { label: 'Esito incerto', color: 'var(--color-signal)' }
    : DRAFT_STATUS[v.draft.status];

/** Riga dell'elenco: titolo, agente e cliente. Le etichette ci sono solo quando dicono qualcosa di diverso dal solito. */
export function DraftRow({ v, showStatus }: { v: DraftView; showStatus: boolean }) {
  const now = useNow();
  const d = v.draft;
  const waiting = waitingLabel(v);
  return (
    <>
      <AgentAvatar name={v.agent.name} color={v.agent.color} size={38} />
      <span className="min-w-0 flex-1">
        <span className="line-clamp-2 text-sm font-semibold leading-snug text-text">{d.title}</span>
        <span className="mt-1 flex items-baseline gap-2 text-[12.5px] text-text-dim">
          <span className="min-w-0 flex-1 truncate">
            {v.agent.name}
            {v.client ? `, ${v.client.name}` : ''}
          </span>
          <span className="shrink-0 text-xs text-text-faint">{relTime(d.createdAt, now)}</span>
        </span>
        <span className="mt-1.5 flex flex-wrap items-center gap-1.5 text-xs text-text-faint empty:hidden">
          {showStatus && !v.canConfirmOutcome ? (
            <Badge color={statusOf(v).color}>{statusOf(v).label}</Badge>
          ) : null}
          {waiting ? <Badge color={`var(--color-${waiting.tone})`}>{waiting.text}</Badge> : null}
          {d.estimatedCostEur ? <Badge color="var(--color-bad)">{eur(d.estimatedCostEur)}</Badge> : null}
          {v.lockedByName ? <Badge color="var(--color-info)">{v.lockedByName} la modifica</Badge> : null}
          {d.status === 'pending' && !v.canDecide ? (
            <span className="inline-flex items-center gap-1">
              <Lock size={12} aria-hidden />
              {d.requiresCapo ? 'la decide il Capo' : 'non la decidi tu'}
            </span>
          ) : null}
        </span>
      </span>
    </>
  );
}
