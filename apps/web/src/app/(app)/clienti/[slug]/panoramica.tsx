'use client';

import { automationsOf, isSocialAccount } from '@hq/core/browser';
import { AgentAvatar, Badge, Button, buttonClass, Panel, PanelHeader, Skeleton, StatusLight } from '@hq/ui';
import {
  ArrowSquareOut,
  CaretRight,
  FileDoc,
  File as FileGeneric,
  FileImage,
  FilePdf,
} from '@phosphor-icons/react';
import Link from 'next/link';
import { type ReactNode, useState } from 'react';
import { AccountDiscoveryPanel } from '@/components/account-discovery';
import { Boundary, SkeletonRows } from '@/components/common';
import { ClientResearchPanel, useClientResearch } from '@/components/ricerca-cliente';
import { SocialAccounts } from '@/components/social-accounts';
import { connectorName } from '@/data/connectors-meta';
import { useQuery } from '@/data/provider';
import type { ClientDetail, DraftView, RunView } from '@/data/types';
import { canDetectAccounts } from '@/lib/account-discovery';
import { useApp } from '@/lib/app-context';
import { relTime } from '@/lib/fmt';
import { useNow } from '@/lib/hooks';
import { isResearchUrgent } from '@/lib/ricerca-cliente';
import { isPostponed, runStatusOf } from '@/lib/run-status';
import { linkedSocial, socialSummary } from '@/lib/social-accounts';
import { Disclosure } from '../_ui';

const RUN_STATUS: Record<string, { label: string; color?: string }> = {
  queued: { label: 'In coda' },
  running: { label: 'In corso', color: 'var(--color-live)' },
  awaiting_approval: { label: 'Aspetta un ok', color: 'var(--color-signal)' },
  succeeded: { label: 'Completata', color: 'var(--color-ok)' },
  failed: { label: 'Fallita', color: 'var(--color-bad)' },
  cancelled: { label: 'Fermata' },
};

const SHOWN = 5;
const rowLink =
  '-mx-2 flex min-h-12 items-center gap-3 rounded-ctl px-2 py-2.5 text-sm transition-colors hover:bg-surface-3/40';

export function Panoramica({
  d,
  onTab,
  refresh,
}: {
  d: ClientDetail;
  onTab: (t: string) => void;
  refresh: () => Promise<boolean>;
}) {
  const { workspaceId, role } = useApp();
  // la chiede e la conferma chi gestisce il cliente; gli altri ne vedono il frutto in scheda e memoria
  const canResearch = canDetectAccounts(role) && d.canToggle;
  const research = useClientResearch(workspaceId, d.client, canResearch, refresh);
  // chi l'ha vista in cima la ritrova lì anche dopo aver confermato: spostandola sparirebbe la risposta
  const [onTop, setOnTop] = useState(false);
  const urgent = isResearchUrgent(research.research);
  if (urgent && !onTop) setOnTop(true);
  const panel =
    canResearch && research.ready ? <ClientResearchPanel name={d.client.name} state={research} /> : null;
  return (
    <div className="grid grid-cols-1 items-start gap-4 @3xl:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)]">
      {onTop && panel ? <div className="min-w-0 @3xl:col-span-2">{panel}</div> : null}
      <div className="flex min-w-0 flex-col gap-4">
        <Lavori d={d} />
        {onTop ? null : panel}
        {d.drive.root || d.drive.recentFiles.length ? <Materiali d={d} /> : null}
      </div>
      <div className="flex min-w-0 flex-col gap-4">
        <Collegamenti d={d} onTab={onTab} refresh={refresh} />
        <Stile d={d} onTab={onTab} />
        <AgentiAccesi d={d} onTab={onTab} />
      </div>
    </div>
  );
}

/** Prima quello che aspetta te, poi le ultime consegne. */
function Lavori({ d }: { d: ClientDetail }) {
  const { workspaceId, setClientId } = useApp();
  const now = useNow();
  const q = useQuery(
    workspaceId,
    ['runs', 'drafts'],
    async (ds) => {
      const [runs, drafts] = await Promise.all([
        ds.listRuns(workspaceId as string),
        ds.listDrafts(workspaceId as string),
      ]);
      return { runs, drafts };
    },
    [workspaceId],
  );
  return (
    <Panel>
      <PanelHeader title="Lavori e consegne" />
      <Boundary
        q={q}
        errorTitle="Non riesco a leggere i lavori"
        skeleton={
          <div className="p-4">
            <SkeletonRows n={3} h="h-14" />
          </div>
        }
      >
        {(data) => {
          const pending = data.drafts.filter(
            (v: DraftView) => v.draft.clientId === d.client.id && v.draft.status === 'pending',
          );
          const runs = data.runs
            .filter((r: RunView) => r.run.clientId === d.client.id)
            .sort((a, b) => b.run.createdAt.localeCompare(a.run.createdAt))
            .slice(0, SHOWN);
          // come nell'elenco: si contano le bozze che decide chi guarda; quelle che spettano al Capo si dicono sotto
          const mine = pending.filter((v) => v.canDecide);
          const shown = mine.length ? mine : pending;
          const others = pending.length - shown.length;
          // ambra solo sui lavori che aspettano proprio l'ok di chi guarda
          const myRuns = new Set(mine.map((v) => v.draft.runId));
          if (!pending.length && !runs.length)
            return (
              <p className="p-4 text-sm text-text-dim">
                Ancora nessun lavoro per questo cliente. Lancia un agente e il risultato compare qui.
              </p>
            );
          return (
            <div className="flex flex-col gap-3 p-4">
              {pending.length ? (
                <section
                  aria-label="Bozze in attesa"
                  className={`rounded-ctl border px-3 pb-1 pt-3 ${mine.length ? 'border-signal/40 bg-warn-surface' : 'border-line bg-surface-3/25'}`}
                >
                  <h3 className={`text-sm font-semibold ${mine.length ? 'text-signal' : 'text-text'}`}>
                    {shown.length === 1 ? '1 bozza' : `${shown.length} bozze`}{' '}
                    {mine.length
                      ? shown.length === 1
                        ? 'aspetta il tuo ok'
                        : 'aspettano il tuo ok'
                      : 'in attesa di approvazione'}
                  </h3>
                  <ul className="mt-1">
                    {shown.slice(0, 3).map((v) => (
                      <li key={v.draft.id}>
                        <Link
                          href={`/approvazioni?bozza=${encodeURIComponent(v.draft.id)}`}
                          onClick={() => setClientId(d.client.id)}
                          className={rowLink}
                        >
                          <AgentAvatar name={v.agent.name} color={v.agent.color} size={32} />
                          <span className="line-clamp-2 min-w-0 flex-1 font-medium text-text">
                            {v.draft.title}
                          </span>
                          <CaretRight size={14} className="shrink-0 text-text-dim" aria-hidden />
                        </Link>
                      </li>
                    ))}
                  </ul>
                  {others > 0 || shown.length > 3 ? (
                    <p className="flex flex-wrap items-center gap-x-3 text-[13px] text-text-dim">
                      {others > 0 ? (
                        <span>
                          {others === 1
                            ? 'Un\u2019altra la decide il Capo.'
                            : `Altre ${others} le decide il Capo.`}
                        </span>
                      ) : null}
                      <Link
                        href="/approvazioni"
                        onClick={() => setClientId(d.client.id)}
                        className="inline-flex min-h-9 items-center font-semibold text-text underline underline-offset-4 max-md:min-h-11"
                      >
                        Vedi tutte le {pending.length} bozze
                      </Link>
                    </p>
                  ) : null}
                </section>
              ) : null}
              {runs.length ? (
                <ul className="flex flex-col divide-y divide-line">
                  {runs.map((r) => {
                    const st = isPostponed(r.run)
                      ? runStatusOf(r.run)
                      : (RUN_STATUS[r.run.status] ?? { label: r.run.status });
                    const notMine = r.run.status === 'awaiting_approval' && !myRuns.has(r.run.id);
                    const what = automationsOf(r.agent.slug).find((a) => a.id === r.run.automationId)?.name;
                    return (
                      <li key={r.run.id}>
                        <Link href={`/live/${r.run.id}`} className={rowLink}>
                          <AgentAvatar name={r.agent.name} color={r.agent.color} size={32} />
                          <span className="min-w-0 flex-1">
                            <span className="line-clamp-2 font-medium text-text">{what ?? r.agent.name}</span>
                            <span className="block text-xs text-text-faint">
                              {what ? `${r.agent.name}, ` : ''}
                              {relTime(r.run.createdAt, now)},{' '}
                              {r.run.launchedBy ? `chiesto da ${r.launcherName}` : 'partito da solo'}
                            </span>
                          </span>
                          <Badge color={notMine ? undefined : st.color}>{st.label}</Badge>
                        </Link>
                      </li>
                    );
                  })}
                </ul>
              ) : null}
            </div>
          );
        }}
      </Boundary>
    </Panel>
  );
}

function fileIcon(mime: string) {
  if (mime.startsWith('image/')) return <FileImage size={20} aria-hidden />;
  if (mime === 'application/pdf') return <FilePdf size={20} aria-hidden />;
  if (mime.includes('document')) return <FileDoc size={20} aria-hidden />;
  return <FileGeneric size={20} aria-hidden />;
}

function Materiali({ d }: { d: ClientDetail }) {
  const now = useNow();
  return (
    <Panel>
      <PanelHeader title="Ultimi file in Drive" />
      {d.drive.recentFiles.length === 0 ? (
        <p className="p-4 text-sm text-text-dim">
          Ancora nessun file. Carica logo, foto e documenti in «01_Materiali cliente»: gli agenti li leggono
          dall&rsquo;indice, che si aggiorna ogni ora.
        </p>
      ) : null}
      <ul className="flex flex-col divide-y divide-line px-4 py-1 empty:hidden">
        {d.drive.recentFiles.map((f) => (
          <li key={f.id}>
            <a href={f.url} target="_blank" rel="noreferrer" className={rowLink}>
              <span className="text-text-dim">{fileIcon(f.mimeType)}</span>
              <span className="min-w-0 flex-1">
                <span className="block font-medium [overflow-wrap:anywhere]">{f.name}</span>
                <span className="block text-xs text-text-faint [overflow-wrap:anywhere]">
                  {f.uploadedByName ? `Caricato da ${f.uploadedByName}` : 'Prodotto da un agente'},{' '}
                  {relTime(f.modifiedAt, now)}, in {f.logicalPath}
                </span>
              </span>
              <ArrowSquareOut size={14} className="shrink-0 text-text-faint" aria-hidden />
            </a>
          </li>
        ))}
      </ul>
    </Panel>
  );
}

const SERVICE: Record<string, string> = { ghl: 'GoHighLevel', 'meta-ads': 'Meta Ads', web: 'Sito web' };
const KIND: Record<string, string> = {
  location: 'Location',
  ad_account: 'Ad account',
  page: 'Pagina',
  instagram: 'Instagram',
  folder: 'Cartella',
  domain: 'Dominio',
};

/** La spia di un account dice come va il servizio sul computer di chi guarda: a parole, il segno da solo non basta. */
const MINE: Record<ClientDetail['accounts'][number]['light'], string | null> = {
  green: null,
  yellow: 'Sul tuo computer va controllato.',
  red: 'Sul tuo computer dà errore.',
  grey: 'Sul tuo computer non è collegato.',
};

function Line({
  light,
  title,
  note,
  action,
}: {
  light: 'green' | 'yellow' | 'red' | 'grey';
  title: string;
  note: ReactNode;
  action?: ReactNode;
}) {
  return (
    <li className="flex items-center gap-3 py-2.5 text-sm">
      <span className="grid w-2.5 shrink-0 place-items-center">
        <StatusLight light={light} />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block font-medium">{title}</span>
        <span className="block text-xs text-text-dim [overflow-wrap:anywhere]">{note}</span>
      </span>
      {action}
    </li>
  );
}

/** Cosa è collegato, cosa manca e come metterlo a posto. */
function Collegamenti({
  d,
  onTab,
  refresh,
}: {
  d: ClientDetail;
  onTab: (t: string) => void;
  refresh: () => Promise<boolean>;
}) {
  const { workspaceId, role } = useApp();
  const canDetect = canDetectAccounts(role) && d.canToggle && workspaceId != null;
  const accounts = d.accounts.filter((a) => !isSocialAccount(a));
  const has = (service: string) => accounts.some((a) => a.service === service);
  const missing = [
    has('ghl') ? null : { name: 'GoHighLevel', effect: 'Email, CRM e funnel restano fermi.' },
    has('meta-ads') ? null : { name: 'Meta Ads', effect: 'Annunci e risultati restano fermi.' },
  ].filter((x) => x !== null);
  // la ricerca resta dov'è anche quando l'ultimo account mancante si collega: spostandola sparirebbe la conferma
  const [searchInView] = useState(missing.length > 0);
  const drive = d.drive;
  const driveIssue = !drive.root
    ? 'Manca la cartella: gli agenti non hanno materiali da leggere.'
    : drive.missingFolders.length
      ? `Mancano ${drive.missingFolders.length} cartelle.`
      : drive.access.some((a) => !a.hasAccess)
        ? `Senza accesso: ${drive.access
            .filter((a) => !a.hasAccess)
            .map((a) => a.member.displayName)
            .join(', ')}. Condividi la cartella da Drive.`
        : null;
  const small = buttonClass('secondary', 'sm', 'max-md:h-11');
  const panel =
    canDetect && workspaceId ? (
      <AccountDiscoveryPanel
        workspaceId={workspaceId}
        mode="scheda"
        clientId={d.client.id}
        name={d.client.name}
        website={d.client.website}
        linked={d.accounts}
        onLinked={() => void refresh()}
      />
    ) : null;
  return (
    <Panel>
      <PanelHeader title="Collegamenti" />
      <div className="px-4 pb-4 pt-1">
        <ul className="flex flex-col divide-y divide-line">
          <Line
            light={!drive.root ? 'grey' : driveIssue ? 'yellow' : 'green'}
            title="Google Drive"
            note={driveIssue ?? 'Cartella collegata.'}
            action={
              d.canEdit && (!drive.root || drive.missingFolders.length) ? (
                <Button size="sm" className="max-md:h-11" onClick={() => onTab('impostazioni')}>
                  {drive.root ? 'Sistema' : 'Collega'}
                </Button>
              ) : drive.root ? (
                <a href={drive.root.url} target="_blank" rel="noreferrer" className={small}>
                  Apri in Drive
                </a>
              ) : null
            }
          />
          {accounts.map((a) => {
            const title = SERVICE[a.service] ?? connectorName(a.service);
            const mine = MINE[a.light];
            const fix = mine !== null && d.canEdit;
            return (
              <Line
                key={a.id}
                light={a.light}
                title={title}
                note={
                  <>
                    {KIND[a.kind] ?? a.kind}: {a.label ?? a.externalId}
                    {fix && a.label ? `, ${a.externalId}` : ''}
                    {mine ? <span className="block">{mine}</span> : null}
                  </>
                }
                action={
                  fix ? (
                    <Link
                      href="/connessioni"
                      aria-label={`Sistema ${title} in Connessioni`}
                      className={small}
                    >
                      Sistema
                    </Link>
                  ) : // senza un nome il codice è già scritto sotto al titolo
                  a.label ? (
                    <span className="num max-w-[45%] text-right text-xs text-text-faint [overflow-wrap:anywhere]">
                      {a.externalId}
                    </span>
                  ) : null
                }
              />
            );
          })}
          {missing.map((m) => (
            <Line key={m.name} light="grey" title={m.name} note={`Non collegato. ${m.effect}`} />
          ))}
          {workspaceId ? (
            <li className="py-2.5">
              <SocialAccounts
                workspaceId={workspaceId}
                clientId={d.client.id}
                accounts={d.accounts}
                canManage={canDetect}
                onChange={() => void refresh()}
              />
            </li>
          ) : null}
        </ul>
        {/* se mancano solo gli account social lo dice già la loro riga */}
        {!panel &&
        missing.length &&
        (!has('ghl') || socialSummary(linkedSocial(d.accounts)).light === 'green') ? (
          <p className="mt-1 text-[13px] text-text-dim">
            Gli account li collega il Capo, o il Manager che segue questo cliente.
          </p>
        ) : null}
        {panel ? (
          searchInView ? (
            <div className="mt-2">{panel}</div>
          ) : (
            <Disclosure summary="Cerca altri account" className="mt-1">
              {panel}
            </Disclosure>
          )
        ) : null}
      </div>
    </Panel>
  );
}

function Stile({ d, onTab }: { d: ClientDetail; onTab: (t: string) => void }) {
  const { workspaceId } = useApp();
  const q = useQuery(workspaceId, ['style'], (ds) => ds.getClientStyle(workspaceId as string, d.client.id), [
    workspaceId,
    d.client.id,
  ]);
  const p = q.data;
  const examples = p?.examples.length ?? 0;
  const text =
    d.client.brandVoice ??
    (!p
      ? null
      : p.guide
        ? 'La guida di stile è pronta: gli agenti scrivono seguendo il cliente.'
        : examples
          ? `${examples === 1 ? 'C\u2019è 1 esempio' : `Ci sono ${examples} esempi`}: manca la guida di stile.`
          : p.canAdd || p.canManage
            ? 'Gli agenti non sanno ancora come parla questo cliente. Aggiungi un lavoro già fatto.'
            : 'Esempi e guida di stile li vedono il Capo e chi segue questo cliente.');
  return (
    <Panel>
      <PanelHeader title="Stile e tono" />
      <div className="flex flex-col items-start gap-3 p-4 text-sm">
        {text ? (
          <p className="line-clamp-3 text-text-dim">{text}</p>
        ) : q.error ? (
          <p className="text-text-dim">Non riesco a leggere lo stile del cliente.</p>
        ) : (
          <Skeleton className="h-10 w-full" />
        )}
        <Button size="sm" className="max-md:h-11" onClick={() => onTab('profilo')}>
          Apri il profilo
        </Button>
      </div>
    </Panel>
  );
}

function AgentiAccesi({ d, onTab }: { d: ClientDetail; onTab: (t: string) => void }) {
  const on = d.agents.filter((a) => a.enabled);
  const warn = on.filter((a) => a.warnings.length > 0).length;
  return (
    <Panel>
      <PanelHeader title="Agenti accesi" aside={<span className="num">{on.length}</span>} />
      <div className="flex flex-col items-start gap-3 p-4 text-sm">
        {on.length ? (
          <ul className="flex flex-wrap gap-2">
            {on.map(({ entry: e }) => (
              <li key={e.slug}>
                <Link href={`/agenti/${e.slug}`} title={e.name} className="block rounded-full">
                  <AgentAvatar name={e.name} color={e.color} size={44} />
                  <span className="sr-only">{e.name}</span>
                </Link>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-text-dim">Nessun agente acceso: per questo cliente non parte niente.</p>
        )}
        {warn ? (
          <p className="text-[13px] text-warn">
            {warn === 1 ? '1 agente aspetta un collegamento.' : `${warn} agenti aspettano un collegamento.`}
          </p>
        ) : null}
        <Button size="sm" className="max-md:h-11" onClick={() => onTab('agenti')}>
          {d.canToggle ? 'Scegli gli agenti' : 'Vedi gli agenti'}
        </Button>
      </div>
    </Panel>
  );
}
