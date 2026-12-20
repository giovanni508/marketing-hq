'use client';

import { Button, Panel } from '@hq/ui';
import { useState } from 'react';
import type { PendingInvite } from '@/data/types';
import { useApp } from '@/lib/app-context';
import { dateShort, ROLE_HELP, ROLE_LABEL } from '@/lib/fmt';

interface ViewProps {
  invites: PendingInvite[];
  /** Id dell'invito su cui sto lavorando (pulsanti spenti). */
  busyId: string | null;
  error: string | null;
  onAccept: (id: string) => void;
  onDecline: (id: string) => void;
}

/**
 * "Inviti in attesa" (decisione 311): nessuno entra in un'agenzia da solo. Si vede solo chi invita, il ruolo e la
 * scadenza: nessun dato di lavoro dell'agenzia finché non si accetta.
 */
export function PendingInvitesView({ invites, busyId, error, onAccept, onDecline }: ViewProps) {
  if (invites.length === 0 && !error) return null;
  return (
    <section aria-labelledby="inviti-titolo" className="mt-7">
      <h2 id="inviti-titolo" className="font-display text-xl">
        Inviti in attesa
      </h2>
      <p className="mt-1 max-w-[62ch] text-sm text-text-dim">
        Queste agenzie ti hanno invitato con il tuo indirizzo email. Non entri in nessuna finché non premi
        «Accetta»: se non conosci chi ti invita, premi «Rifiuta».
      </p>
      {error ? (
        <p role="alert" className="mt-3 text-sm text-bad">
          {error}
        </p>
      ) : null}
      <ul className="mt-3 grid gap-3 sm:grid-cols-2">
        {invites.map((i) => (
          <li key={i.id}>
            <Panel flat className="flex h-full flex-col gap-2 p-4">
              <div className="flex items-start justify-between gap-2">
                <h3 className="font-display text-lg">{i.workspaceName}</h3>
                <span className="rounded-ink border border-signal px-1.5 py-0.5 text-[11px] font-semibold text-signal">
                  {ROLE_LABEL[i.role]}
                </span>
              </div>
              <p className="text-sm text-text-dim">
                Invitato da {i.invitedByName ?? 'una persona dell’agenzia'}. Scade il {dateShort(i.expiresAt)}
                .
              </p>
              <p className="text-xs text-text-faint">{ROLE_HELP[i.role]}</p>
              <div className="mt-auto flex gap-2 pt-1">
                <Button variant="primary" size="sm" disabled={busyId !== null} onClick={() => onAccept(i.id)}>
                  Accetta
                </Button>
                <Button size="sm" disabled={busyId !== null} onClick={() => onDecline(i.id)}>
                  Rifiuta
                </Button>
              </div>
            </Panel>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function PendingInvites() {
  const { invites, acceptInvite, declineInvite } = useApp();
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function run(id: string, fn: (id: string) => Promise<void>) {
    setBusyId(id);
    setError(null);
    try {
      await fn(id);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Non sono riuscito a rispondere all’invito: riprova.');
    } finally {
      setBusyId(null);
    }
  }

  return (
    <PendingInvitesView
      invites={invites}
      busyId={busyId}
      error={error}
      onAccept={(id) => void run(id, acceptInvite)}
      onDecline={(id) => void run(id, declineInvite)}
    />
  );
}
