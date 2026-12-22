'use client';

import type { DriveClientStatus } from '@hq/core/browser';
import { Badge, Button, Field, Input, Panel, PanelHeader, StatusLight } from '@hq/ui';
import { ArrowSquareOut, CaretDown } from '@phosphor-icons/react';
import { useState } from 'react';
import { Boundary, SkeletonRows } from '@/components/common';
import { useToast } from '@/components/toast';
import { WorkOrb } from '@/components/work-orb';
import { useDataSource, useQuery } from '@/data/provider';
import { useApp } from '@/lib/app-context';
import { DRIVE_GUIDE_STEPS, GOOGLE_CLOUD_CONSOLE_URL, validateDriveClientForm } from '@/lib/drive-agenzia';

/**
 * Impostazioni dell'agenzia → Google Drive (decisioni 364-371). Il Capo incolla ID client e client secret del client
 * "App desktop" del progetto Google Cloud Interno dell'agenzia; gli altri vedono solo lo stato. Il secret non torna mai
 * indietro dal server: dopo il salvataggio il campo si svuota.
 */
export function DriveClientPanel() {
  const ds = useDataSource();
  const toast = useToast();
  const { workspaceId, role } = useApp();
  const q = useQuery(workspaceId, ['settings', 'activity'], (d) => d.getDriveClient(workspaceId as string), [
    workspaceId,
  ]);
  const [busy, setBusy] = useState(false);

  async function run(action: () => Promise<unknown>, done: string): Promise<boolean> {
    setBusy(true);
    try {
      await action();
      toast(done, 'ok');
      q.reload();
      return true;
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Operazione non riuscita.', 'error');
      return false;
    } finally {
      setBusy(false);
    }
  }

  return (
    <Boundary q={q} errorTitle="Non riesco a leggere Google Drive" skeleton={<SkeletonRows n={1} h="h-32" />}>
      {(status) => (
        <DriveClientPanelView
          status={status}
          canManage={role === 'capo'}
          busy={busy}
          onSave={(input) =>
            run(
              () => ds.setDriveClient(workspaceId as string, input),
              'Google Drive configurato per l\u2019agenzia.',
            )
          }
          onClear={() =>
            run(() => ds.clearDriveClient(workspaceId as string), 'Configurazione di Google Drive tolta.')
          }
        />
      )}
    </Boundary>
  );
}

/** Il disegno della scheda (puro: lo si prova senza server). `canManage` = chi guarda è il Capo. */
export function DriveClientPanelView({
  status,
  canManage,
  busy = false,
  onSave,
  onClear,
}: {
  status: DriveClientStatus;
  /** Chi guarda è il Capo: solo lui vede il modulo (il database lo ricontrolla comunque). */
  canManage: boolean;
  busy?: boolean;
  onSave?: (input: { clientId: string; clientSecret: string }) => Promise<boolean>;
  onClear?: () => Promise<boolean>;
}) {
  const isCapo = canManage;
  const [clientId, setClientId] = useState('');
  const [secret, setSecret] = useState('');
  const [errors, setErrors] = useState<{ clientId?: string; clientSecret?: string }>({});
  const [confirmClear, setConfirmClear] = useState(false);

  async function save() {
    const e = validateDriveClientForm(clientId, secret);
    setErrors(e);
    if (e.clientId || e.clientSecret || !onSave) return;
    const ok = await onSave({ clientId: clientId.trim(), clientSecret: secret.trim() });
    if (ok) {
      // il secret non resta nel browser
      setClientId('');
      setSecret('');
    }
  }

  return (
    <Panel>
      <PanelHeader
        title="Google Drive dell'agenzia"
        aside={
          <Badge color={status.configured ? 'var(--color-ok)' : undefined}>
            {status.configured ? 'Configurato' : 'Non configurato'}
          </Badge>
        }
      />
      <div className="flex flex-col gap-4 p-4">
        <p className="flex items-start gap-2.5 text-sm">
          <span className="mt-1">
            <StatusLight light={status.configured ? 'green' : 'grey'} size={10} />
          </span>
          <span>
            {status.configured ? (
              <>
                Google Drive è configurato per l&apos;agenzia. ID client:{' '}
                <code
                  data-testid="drive-client-id"
                  className="rounded-sm bg-surface-3 px-1 py-0.5 font-mono text-xs"
                >
                  {status.clientId ?? status.clientIdMasked}
                </code>
                . Ognuno lo collega dal proprio computer (pagina «Collega Claude»).
              </>
            ) : isCapo ? (
              'Google Drive non è ancora configurato: senza, nessuno può collegare le cartelle dei clienti.'
            ) : (
              'Il Capo non ha ancora configurato Google Drive dell\u2019agenzia: finché non lo fa, nessuno può collegarlo.'
            )}
          </span>
        </p>

        {isCapo ? (
          <>
            <details className="group" open={!status.configured}>
              <summary className="flex min-h-11 cursor-pointer select-none items-center gap-2 text-sm text-text-dim hover:text-text">
                <CaretDown size={14} aria-hidden className="transition-transform group-open:rotate-180" />
                Come si crea il client Google (5 passi)
              </summary>
              <ol className="mt-1 flex flex-col gap-3">
                {DRIVE_GUIDE_STEPS.map((s, i) => (
                  <li key={s.title} className="flex gap-3">
                    <span
                      aria-hidden
                      className="num grid h-6 w-6 shrink-0 place-items-center rounded-full border border-line bg-surface-3 text-xs font-bold"
                    >
                      {i + 1}
                    </span>
                    <div className="min-w-0">
                      <h3 className="text-sm font-semibold">{s.title}</h3>
                      <p className="mt-0.5 max-w-[62ch] text-sm leading-relaxed text-text-dim">{s.body}</p>
                    </div>
                  </li>
                ))}
              </ol>
              <a
                href={GOOGLE_CLOUD_CONSOLE_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="mt-3 inline-flex min-h-11 items-center gap-1 text-sm text-text underline underline-offset-4"
              >
                Apri Google Cloud
                <ArrowSquareOut size={13} aria-hidden />
                <span className="sr-only">(si apre in una nuova scheda)</span>
              </a>
            </details>

            <form
              noValidate
              autoComplete="off"
              className="flex flex-col gap-4"
              onSubmit={(e) => {
                e.preventDefault();
                void save();
              }}
            >
              <Field label="ID client" error={errors.clientId} hint="Finisce con .apps.googleusercontent.com">
                {({ id, describedBy, invalid }) => (
                  <Input
                    id={id}
                    name="drive-client-id"
                    value={clientId}
                    onChange={(e) => setClientId(e.target.value)}
                    placeholder="123456789012-abc….apps.googleusercontent.com"
                    autoComplete="off"
                    spellCheck={false}
                    aria-describedby={describedBy}
                    aria-invalid={invalid}
                  />
                )}
              </Field>
              <Field
                label="Client secret"
                error={errors.clientSecret}
                hint="Comincia con GOCSPX-. Dopo il salvataggio non si rivede più."
              >
                {({ id, describedBy, invalid }) => (
                  <Input
                    id={id}
                    name="drive-client-secret"
                    type="password"
                    value={secret}
                    onChange={(e) => setSecret(e.target.value)}
                    placeholder="GOCSPX-…"
                    autoComplete="new-password"
                    spellCheck={false}
                    aria-describedby={describedBy}
                    aria-invalid={invalid}
                  />
                )}
              </Field>
              <div className="flex flex-wrap items-center gap-3">
                <Button type="submit" variant="primary" disabled={busy || !onSave}>
                  {busy ? <WorkOrb /> : null}
                  {busy ? 'Salvo…' : status.configured ? 'Sostituisci il client' : 'Salva il client'}
                </Button>
                {status.configured ? (
                  confirmClear ? (
                    <span className="flex flex-wrap items-center gap-2 text-sm">
                      Tolgo la configurazione? Nessuno potrà più collegare Drive.
                      <Button
                        type="button"
                        variant="danger"
                        disabled={busy || !onClear}
                        onClick={async () => {
                          if (await onClear?.()) setConfirmClear(false);
                        }}
                      >
                        Sì, rimuovi
                      </Button>
                      <Button type="button" onClick={() => setConfirmClear(false)}>
                        Annulla
                      </Button>
                    </span>
                  ) : (
                    <Button type="button" disabled={busy} onClick={() => setConfirmClear(true)}>
                      Rimuovi
                    </Button>
                  )
                ) : null}
              </div>
            </form>
          </>
        ) : null}
      </div>
    </Panel>
  );
}
