'use client';

import { Badge, Button } from '@hq/ui';
import { useState } from 'react';
import { keepFocus } from '@/components/keep-focus';
import { useToast } from '@/components/toast';
import type { PendingInvite } from '@/data/types';
import { useApp } from '@/lib/app-context';
import { dateShort, ROLE_HELP, ROLE_LABEL } from '@/lib/fmt';

type Answer = 'accept' | 'decline';

interface ViewProps {
  invites: PendingInvite[];
  /** Id dell'invito su cui sto lavorando (pulsanti spenti). */
  busyId: string | null;
  /** Quale delle due risposte sta partendo: quel pulsante mostra l'attesa. */
  busyWith?: Answer | null;
  error: string | null;
  onAccept: (id: string) => void;
  onDecline: (id: string) => void;
}

/**
 * "Inviti in attesa" (decisione 311): nessuno entra in un'agenzia da solo. Si vede solo chi invita, il ruolo e la
 * scadenza: nessun dato di lavoro dell'agenzia finché non si accetta.
 */
export function PendingInvitesView({ invites, busyId, busyWith, error, onAccept, onDecline }: ViewProps) {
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
      <ul className="mt-3 flex flex-col gap-3">
        {invites.map((i) => (
          <li key={i.id}>
            <div className="flex flex-col gap-2 rounded-card border border-signal/45 bg-warn-surface/70 p-4">
              <div className="flex items-start justify-between gap-3">
                <h3 className="min-w-0 break-words font-display text-lg leading-snug">{i.workspaceName}</h3>
                <Badge className="mt-0.5 shrink-0">{ROLE_LABEL[i.role]}</Badge>
              </div>
              <p className="text-sm text-text-dim">
                Invitato da {i.invitedByName ?? 'una persona dell’agenzia'}. Scade il {dateShort(i.expiresAt)}
                .
              </p>
              <p className="text-xs text-text-dim">{ROLE_HELP[i.role]}</p>
              <div className="mt-auto flex gap-2 pt-1">
                <Button
                  variant="primary"
                  size="sm"
                  className="max-md:h-11"
                  busy={busyId === i.id && busyWith === 'accept'}
                  disabled={busyId !== null}
                  onClick={() => onAccept(i.id)}
                >
                  Accetta
                </Button>
                <Button
                  size="sm"
                  className="max-md:h-11"
                  busy={busyId === i.id && busyWith === 'decline'}
                  disabled={busyId !== null}
                  onClick={() => onDecline(i.id)}
                >
                  Rifiuta
                </Button>
              </div>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** `onAnswered`: l'invito a cui si è risposto sparisce con i suoi pulsanti, la pagina decide dove va il fuoco. */
export function PendingInvites({ onAnswered }: { onAnswered?: () => void }) {
  const { invites, acceptInvite, declineInvite } = useApp();
  const toast = useToast();
  const [busy, setBusy] = useState<{ id: string; answer: Answer } | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function run(id: string, answer: Answer) {
    const name = invites.find((i) => i.id === id)?.workspaceName ?? 'questa agenzia';
    const refocus = keepFocus();
    setBusy({ id, answer });
    setError(null);
    try {
      await (answer === 'accept' ? acceptInvite : declineInvite)(id);
      toast(answer === 'accept' ? `Ora fai parte di ${name}.` : `Hai rifiutato l’invito di ${name}.`, 'ok');
      onAnswered?.();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Non sono riuscito a rispondere all’invito: riprova.');
      refocus();
    } finally {
      setBusy(null);
    }
  }

  return (
    <PendingInvitesView
      invites={invites}
      busyId={busy?.id ?? null}
      busyWith={busy?.answer ?? null}
      error={error}
      onAccept={(id) => void run(id, 'accept')}
      onDecline={(id) => void run(id, 'decline')}
    />
  );
}
