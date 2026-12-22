'use client';

import { Badge, Button, Field, Input, Panel, PanelHeader, PersonAvatar, StatusLight } from '@hq/ui';
import { ArrowSquareOut, Warning } from '@phosphor-icons/react';
import Link from 'next/link';
import { useState } from 'react';
import { ClientTelegram } from '@/components/telegram/client-telegram';
import { useToast } from '@/components/toast';
import { WorkOrb } from '@/components/work-orb';
import { useDataSource } from '@/data/provider';
import type { ClientDetail } from '@/data/types';
import { useApp } from '@/lib/app-context';
import { eur, ROLE_LABEL } from '@/lib/fmt';

/** Le cose che si toccano di rado: cartella Drive, persone, gruppo Telegram, tetto di spesa. */
export function Impostazioni({ d, onChange }: { d: ClientDetail; onChange: () => void }) {
  return (
    <div className="flex flex-col gap-4">
      {/* «Modifica» porta qui: chi cerca nome o sito deve saperlo subito, non dopo averli cercati */}
      {d.canEdit ? (
        <p className="max-w-[70ch] text-sm text-text-dim">
          Qui trovi cartella Drive, persone e gruppo Telegram. Nome, settore, sito e note per ora si scrivono
          solo quando crei il cliente.
        </p>
      ) : null}
      <div className="grid grid-cols-1 items-start gap-4 @3xl:grid-cols-2">
        <DrivePanel d={d} onChange={onChange} />
        <div className="flex min-w-0 flex-col gap-4">
          <PeoplePanel d={d} />
          <ClientTelegram clientId={d.client.id} canManage={d.canToggle} />
          <p className="px-1 text-[13px] text-text-dim">
            {d.client.monthlySpendCapEur == null
              ? 'Questo cliente non ha un tetto di spesa suo: vale quello del workspace.'
              : `Tetto di spesa per questo cliente: ${eur(d.client.monthlySpendCapEur)} al mese.`}
          </p>
        </div>
      </div>
    </div>
  );
}

function DrivePanel({ d, onChange }: { d: ClientDetail; onChange: () => void }) {
  const ds = useDataSource();
  const { workspaceId, session } = useApp();
  const toast = useToast();
  const [url, setUrl] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<null | 'link' | 'tree'>(null);
  const can = d.canEdit;
  const { root, access } = d.drive;
  const noAccess = access.filter((a) => !a.hasAccess);

  async function link() {
    if (!workspaceId) return;
    setBusy('link');
    setError(null);
    try {
      await ds.linkDriveFolder(workspaceId, d.client.id, url);
      toast('Cartella Drive collegata.', 'ok');
      setUrl('');
      onChange();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Collegamento non riuscito.');
    } finally {
      setBusy(null);
    }
  }
  async function tree() {
    if (!workspaceId) return;
    setBusy('tree');
    try {
      await ds.createDriveStructure(workspaceId, d.client.id);
      // con i dati veri è un lavoro in coda: lo fa un computer con Drive collegato, non è già finito
      toast(
        session?.simulated
          ? 'Cartelle create.'
          : 'Richiesta inviata: le cartelle le crea un computer con Drive collegato, appena ce n\u2019è uno acceso.',
        'ok',
      );
      onChange();
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Non sono riuscito a creare le cartelle.', 'error');
    } finally {
      setBusy(null);
    }
  }

  return (
    <Panel>
      <PanelHeader
        title="Cartella Drive"
        aside={
          <span className="flex items-center gap-1.5">
            <StatusLight light={root ? 'green' : 'grey'} size={9} />
            {root ? 'Collegata' : 'Non collegata'}
          </span>
        }
      />
      <div className="flex flex-col gap-4 p-4">
        {root ? (
          <>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-sm text-text-dim">
                Struttura: <span className="num font-semibold text-text">{d.drive.presentFolders}</span> di{' '}
                <span className="num">{d.drive.expectedFolders}</span> cartelle del template
              </p>
              <a
                href={root.url}
                target="_blank"
                rel="noreferrer"
                className="inline-flex h-10 items-center gap-2 rounded-ctl bg-surface-3/70 border border-line max-md:h-11 px-3 text-sm font-semibold text-text hover:border-line-strong hover:bg-surface-3"
              >
                Apri in Drive <ArrowSquareOut size={15} aria-hidden />
              </a>
            </div>
            {d.drive.missingFolders.length > 0 ? (
              <div className="rounded-ctl border border-warn/50 bg-warn-surface p-3 text-sm">
                <p className="flex items-center gap-2 font-medium text-warn">
                  <Warning size={16} aria-hidden /> Mancano {d.drive.missingFolders.length} cartelle
                </p>
                <p className="mt-1 max-w-[62ch] text-xs text-text-dim">{d.drive.missingFolders.join(', ')}</p>
                {can ? (
                  <Button size="sm" className="mt-2.5 max-md:h-11" onClick={tree} disabled={busy != null}>
                    {busy === 'tree' ? <WorkOrb /> : null}
                    {busy === 'tree' ? 'Creo le cartelle…' : 'Crea le cartelle mancanti'}
                  </Button>
                ) : null}
              </div>
            ) : null}
            {noAccess.length > 0 ? (
              <div className="rounded-ctl border border-line bg-surface-2 p-3 text-sm">
                <p className="font-medium">Accesso mancante</p>
                <ul className="mt-1.5 flex flex-wrap gap-2">
                  {noAccess.map((a) => (
                    <li key={a.member.id} className="flex items-center gap-1.5 text-xs text-text-dim">
                      <PersonAvatar name={a.member.displayName} color={a.member.avatarColor} size={20} />
                      {a.member.displayName}
                    </li>
                  ))}
                </ul>
                <p className="mt-2 text-xs text-text-faint">
                  Condividi la cartella da Drive con queste persone: qui lo stato si aggiorna all&rsquo;indice
                  orario.
                </p>
              </div>
            ) : (
              <p className="text-xs text-text-faint">Tutto il team assegnato ha accesso alla cartella.</p>
            )}
          </>
        ) : !can ? (
          <p className="max-w-[60ch] text-sm text-text-dim">
            La cartella non è ancora collegata: gli agenti non hanno materiali da leggere. La collega il Capo,
            o chi segue questo cliente.
          </p>
        ) : (
          <form
            noValidate
            className="flex flex-col gap-3"
            onSubmit={(e) => {
              e.preventDefault();
              void link();
            }}
          >
            <p className="max-w-[60ch] text-sm text-text-dim">
              Incolla il link della cartella condivisa del cliente. Appena è collegata puoi creare con un
              pulsante le sottocartelle che mancano: quelle che ci sono già non si toccano.
            </p>
            <Field
              label="Link della cartella Drive"
              error={error}
              hint="Esempio: https://drive.google.com/drive/folders/1AbC…"
            >
              {({ id, describedBy, invalid }) => (
                <Input
                  id={id}
                  value={url}
                  onChange={(e) => setUrl(e.target.value)}
                  placeholder="https://drive.google.com/drive/folders/…"
                  aria-describedby={describedBy}
                  aria-invalid={invalid}
                />
              )}
            </Field>
            <div>
              <Button
                type="submit"
                variant="primary"
                className="max-md:h-11"
                disabled={busy != null || !url.trim()}
              >
                {busy === 'link' ? <WorkOrb /> : null}
                {busy === 'link' ? 'Controllo la cartella…' : 'Collega la cartella'}
              </Button>
            </div>
          </form>
        )}
      </div>
    </Panel>
  );
}

function PeoplePanel({ d }: { d: ClientDetail }) {
  const { role } = useApp();
  return (
    <Panel>
      <PanelHeader
        title="Persone assegnate"
        aside={
          <Link
            href="/team"
            className="inline-flex items-center underline underline-offset-4 hover:text-text max-md:min-h-11 max-md:min-w-11 max-md:justify-end"
          >
            {role === 'capo' ? 'Gestisci' : 'Vedi il team'}
          </Link>
        }
      />
      <div className="p-4">
        {d.assignees.length === 0 ? (
          <p className="text-sm text-text-dim">
            {role === 'capo'
              ? 'Nessuno segue questo cliente. Solo il Capo può operare finché non lo assegni.'
              : 'Nessuno segue questo cliente: per ora ci lavora solo il Capo.'}
          </p>
        ) : (
          <ul className="flex flex-col gap-2.5">
            {d.assignees.map((p) => (
              <li key={p.id} className="flex items-center gap-2.5 text-sm">
                <PersonAvatar name={p.displayName} color={p.avatarColor} size={30} />
                <span className="flex-1">{p.displayName}</span>
                <Badge>{ROLE_LABEL[p.role]}</Badge>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Panel>
  );
}
