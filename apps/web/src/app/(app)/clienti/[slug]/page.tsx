'use client';

import { CLASSIFICATION_AUTO_APPLY_THRESHOLD } from '@hq/core/browser';
import {
  AgentAvatar,
  Badge,
  Button,
  EmptyState,
  Field,
  Input,
  PageTitle,
  Panel,
  PanelHeader,
  PersonAvatar,
  StatusLight,
  TabPanel,
  Tabs,
  Tip,
  Toggle,
} from '@hq/ui';
import {
  ArrowSquareOut,
  CaretDown,
  FileDoc,
  File as FileGeneric,
  FileImage,
  FilePdf,
  Warning,
} from '@phosphor-icons/react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useState } from 'react';
import { AccountDiscoveryPanel } from '@/components/account-discovery';
import { ClientActivityPanel } from '@/components/client-activity';
import { CreatedNotice } from '@/components/client-form';
import { ClientStyleSection } from '@/components/client-style';
import { Boundary, LevelBadge, SkeletonRows } from '@/components/common';
import { HistoryPanel } from '@/components/history-import/history-panel';
import { MemoryList } from '@/components/memory-list';
import { ClientTelegram } from '@/components/telegram/client-telegram';
import { useToast } from '@/components/toast';
import { WorkOrb } from '@/components/work-orb';
import { connectorName } from '@/data/connectors-meta';
import { useDataSource, useQuery } from '@/data/provider';
import type { ClientAgentRow, ClientDetail } from '@/data/types';
import { canDetectAccounts } from '@/lib/account-discovery';
import { useApp } from '@/lib/app-context';
import { dateShort, eur, relTime } from '@/lib/fmt';
import { useNow } from '@/lib/hooks';
import {
  type BulkSwitch,
  bulkBusy,
  bulkDone,
  bulkShown,
  saveSwitch,
  startBulk,
  switchFailedText,
} from '@/lib/interruttori';

export default function ClienteDetail() {
  const { slug } = useParams<{ slug: string }>();
  const { workspaceId } = useApp();
  const [tab, setTab] = useState('panoramica');
  const q = useQuery(
    workspaceId,
    ['clients', 'agents', 'connectors', 'presence'],
    (d) => d.getClientDetail(workspaceId as string, slug),
    [workspaceId, slug],
  );
  return (
    <Boundary
      q={q}
      errorTitle="Non riesco ad aprire la scheda cliente"
      skeleton={<SkeletonRows n={4} h="h-28" />}
    >
      {(d) => (
        <>
          <PageTitle
            title={d.client.name}
            subtitle={d.client.description ?? undefined}
            color="#86bbea"
            actions={
              d.client.website ? (
                <a
                  href={d.client.website}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1.5 text-sm text-text-dim underline-offset-4 max-md:min-h-11 hover:text-text hover:underline"
                >
                  Sito del cliente <ArrowSquareOut size={14} aria-hidden />
                </a>
              ) : undefined
            }
          />
          <p className="-mt-3 mb-5 flex flex-wrap items-center gap-2 text-xs">
            {d.client.status === 'onboarding' ? (
              <Badge color="#f1b855">In onboarding</Badge>
            ) : (
              <Badge color="#5fd38d">Attivo</Badge>
            )}
            <Badge>
              {d.client.monthlySpendCapEur == null
                ? 'Nessun sotto-tetto di spesa: vale quello del workspace'
                : `Sotto-tetto di spesa ${eur(d.client.monthlySpendCapEur)} al mese`}
            </Badge>
            {d.sectors.map((s) => (
              <Badge key={s.sector.id} color={s.isPrimary ? '#86eadb' : undefined}>
                {s.sector.name} · {Math.round(s.confidence * 100)}%
                {s.confidence < CLASSIFICATION_AUTO_APPLY_THRESHOLD || !s.confirmed ? ' · da confermare' : ''}
              </Badge>
            ))}
          </p>
          <CreatedNotice d={d} />
          <ClientActivityPanel workspaceId={workspaceId} clientId={d.client.id} />
          <Tabs
            label="Sezioni della scheda"
            value={tab}
            onValueChange={setTab}
            tabs={[
              { value: 'panoramica', label: 'Panoramica' },
              { value: 'agenti', label: 'Agenti', count: d.agents.filter((a) => a.enabled).length },
              { value: 'memoria', label: 'Memoria', count: d.memory.length },
              { value: 'stile', label: 'Stile' },
              { value: 'storico', label: 'Storico' },
            ]}
          >
            <TabPanel value="panoramica" className="outline-none">
              <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
                <DrivePanel d={d} onChange={q.reload} />
                <div className="flex flex-col gap-4">
                  <AccountsPanel d={d} />
                  <PeoplePanel d={d} />
                  <ClientTelegram clientId={d.client.id} canManage={d.canToggle} />
                </div>
              </div>
            </TabPanel>
            <TabPanel value="agenti" className="outline-none">
              <AgentsSection d={d} refresh={q.refresh} />
            </TabPanel>
            <TabPanel value="memoria" className="outline-none">
              <MemoryList
                entries={d.memory}
                empty="Ancora nessuna voce per questo cliente. Compariranno dopo le prime run."
              />
            </TabPanel>
            <TabPanel value="stile" className="outline-none">
              <ClientStyleSection clientId={d.client.id} clientName={d.client.name} />
            </TabPanel>
            <TabPanel value="storico" className="outline-none">
              <HistoryPanel clientId={d.client.id} clientName={d.client.name} />
            </TabPanel>
          </Tabs>
        </>
      )}
    </Boundary>
  );
}

// ------------------------------------------------------------ Drive
function fileIcon(mime: string) {
  if (mime.startsWith('image/')) return <FileImage size={20} aria-hidden />;
  if (mime === 'application/pdf') return <FilePdf size={20} aria-hidden />;
  if (mime.includes('document')) return <FileDoc size={20} aria-hidden />;
  return <FileGeneric size={20} aria-hidden />;
}

function DrivePanel({ d, onChange }: { d: ClientDetail; onChange: () => void }) {
  const ds = useDataSource();
  const { workspaceId } = useApp();
  const toast = useToast();
  const now = useNow();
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
      toast('Struttura delle cartelle completata.', 'ok');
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
                className="inline-flex h-9 items-center gap-2 rounded-ink border-2 border-ink bg-signal max-md:h-11 px-3 text-sm font-semibold text-signal-ink shadow-ink-sm hover:bg-[#f6c973]"
              >
                Apri in Drive <ArrowSquareOut size={15} aria-hidden />
              </a>
            </div>
            {d.drive.missingFolders.length > 0 ? (
              <div className="rounded-ink border border-warn/50 bg-[#2a2210] p-3 text-sm">
                <p className="flex items-center gap-2 font-medium text-warn">
                  <Warning size={16} aria-hidden /> Mancano {d.drive.missingFolders.length} cartelle
                </p>
                <p className="mt-1 max-w-[62ch] text-xs text-text-dim">
                  {d.drive.missingFolders.join(' · ')}
                </p>
                {can ? (
                  <Button size="sm" className="mt-2.5" onClick={tree} disabled={busy != null}>
                    {busy === 'tree' ? <WorkOrb /> : null}
                    {busy === 'tree' ? 'Creo le cartelle…' : 'Crea le cartelle mancanti'}
                  </Button>
                ) : null}
              </div>
            ) : null}
            {noAccess.length > 0 ? (
              <div className="rounded-ink border border-line bg-surface-2 p-3 text-sm">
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
            <div>
              <h3 className="mb-2 text-sm font-semibold">Ultimi materiali</h3>
              {d.drive.recentFiles.length === 0 ? (
                <p className="rounded-ink border border-dashed border-line p-4 text-sm text-text-dim">
                  Ancora nessun file indicizzato. Carica logo, foto e documenti in «01_Materiali cliente»: gli
                  agenti li leggeranno dall&rsquo;indice orario.
                </p>
              ) : (
                <ul className="flex flex-col divide-y divide-line">
                  {d.drive.recentFiles.map((f) => (
                    <li key={f.id}>
                      <a
                        href={f.url}
                        target="_blank"
                        rel="noreferrer"
                        className="flex items-center gap-3 py-2.5 text-sm hover:text-signal"
                      >
                        <span className="text-text-dim">{fileIcon(f.mimeType)}</span>
                        <span className="min-w-0 flex-1">
                          <span className="block break-words font-medium [overflow-wrap:anywhere]">
                            {f.name}
                          </span>
                          <span className="block break-words text-xs text-text-faint [overflow-wrap:anywhere]">
                            {f.logicalPath} ·{' '}
                            {f.uploadedByName ? `caricato da ${f.uploadedByName}` : 'prodotto da un agente'} ·{' '}
                            {relTime(f.modifiedAt, now)}
                          </span>
                        </span>
                        <ArrowSquareOut size={14} className="shrink-0 text-text-faint" aria-hidden />
                      </a>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </>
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
              Incolla il link della cartella condivisa del cliente. Verifico l&rsquo;accesso del team e creo
              le sottocartelle dal template, senza toccare quelle già esistenti.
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
                  disabled={!can}
                />
              )}
            </Field>
            <div>
              <Button type="submit" variant="primary" disabled={!can || busy != null || !url.trim()}>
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

function AccountsPanel({ d }: { d: ClientDetail }) {
  const { workspaceId, role } = useApp();
  const canDetect = canDetectAccounts(role) && d.canToggle && workspaceId != null;
  const names: Record<string, string> = { ghl: 'GoHighLevel', 'meta-ads': 'Meta Ads', web: 'Sito web' };
  const kinds: Record<string, string> = {
    location: 'Location',
    ad_account: 'Ad account',
    page: 'Pagina',
    instagram: 'Instagram',
    folder: 'Cartella',
    domain: 'Dominio',
  };
  return (
    <Panel>
      <PanelHeader title="Account agganciati" />
      <div className="p-4">
        {d.accounts.length === 0 ? (
          <EmptyState
            title="Nessun account agganciato"
            description="Senza account Meta o GHL gli agenti che li usano restano con la spia gialla."
            action={
              <Link
                href="/connessioni"
                className="text-sm font-semibold text-signal underline underline-offset-4"
              >
                Vai a Connessioni
              </Link>
            }
          />
        ) : (
          <ul className="flex flex-col gap-2.5">
            {d.accounts.map((a) => (
              <li key={a.id} className="flex items-center gap-3 text-sm">
                <StatusLight light={a.light} />
                <span className="min-w-0 flex-1">
                  <span className="block font-medium">{names[a.service] ?? connectorName(a.service)}</span>
                  <span className="block truncate text-xs text-text-dim">
                    {kinds[a.kind] ?? a.kind}: {a.label ?? a.externalId}
                  </span>
                </span>
                <span className="num text-xs text-text-faint">{a.externalId}</span>
              </li>
            ))}
          </ul>
        )}
        {canDetect && workspaceId ? (
          <div className="mt-4">
            <AccountDiscoveryPanel
              workspaceId={workspaceId}
              mode="scheda"
              clientId={d.client.id}
              name={d.client.name}
              website={d.client.website}
              linked={d.accounts}
            />
          </div>
        ) : null}
      </div>
    </Panel>
  );
}

function PeoplePanel({ d }: { d: ClientDetail }) {
  return (
    <Panel>
      <PanelHeader
        title="Persone assegnate"
        aside={
          <Link
            href="/team"
            className="inline-flex items-center underline underline-offset-4 hover:text-text max-md:min-h-11 max-md:min-w-11 max-md:justify-end"
          >
            Gestisci
          </Link>
        }
      />
      <div className="p-4">
        {d.assignees.length === 0 ? (
          <p className="text-sm text-text-dim">
            Nessuno segue questo cliente. Solo il Capo può operare finché non lo assegni.
          </p>
        ) : (
          <ul className="flex flex-col gap-2.5">
            {d.assignees.map((p) => (
              <li key={p.id} className="flex items-center gap-2.5 text-sm">
                <PersonAvatar name={p.displayName} color={p.avatarColor} size={30} />
                <span className="flex-1">{p.displayName}</span>
                <Badge>{p.role}</Badge>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Panel>
  );
}

// ------------------------------------------------------------ Agenti
function AgentsSection({ d, refresh }: { d: ClientDetail; refresh: () => Promise<boolean> }) {
  const ds = useDataSource();
  const { workspaceId } = useApp();
  const toast = useToast();
  const [open, setOpen] = useState<string | null>(null);
  const [bulk, setBulk] = useState<BulkSwitch | null>(null);
  const allOn = d.agents.every((r) => r.enabled);
  const allOff = d.agents.every((r) => !r.enabled);

  /**
   * Accende o spegne in un clic tutti gli agenti di questo cliente (solo quelli da cambiare, uno dopo l'altro). Gli
   * interruttori si spostano subito e girano finché il loro salvataggio non finisce (decisione 443).
   */
  async function setAll(enabled: boolean) {
    if (!workspaceId || bulk) return;
    const todo = d.agents.filter((r) => r.enabled !== enabled);
    if (todo.length === 0) return;
    setBulk(
      startBulk(
        enabled,
        todo.map((r) => r.entry.slug),
      ),
    );
    let failed = 0;
    for (const row of todo) {
      let ok = true;
      try {
        await ds.setClientAgent(workspaceId, d.client.id, row.entry.slug, enabled);
      } catch {
        ok = false;
        failed++;
      }
      setBulk((b) => (b ? bulkDone(b, row.entry.slug, ok) : b));
    }
    if (failed > 0) toast(`${failed} agenti su ${todo.length} non sono cambiati: riprova.`, 'error');
    else
      toast(
        enabled
          ? `Accesi tutti gli agenti per ${d.client.name}.`
          : `Spenti tutti gli agenti per ${d.client.name}.`,
        'ok',
      );
    await refresh();
    setBulk(null);
  }

  function toggleAgent(row: ClientAgentRow, enabled: boolean): Promise<boolean> {
    const ws = workspaceId;
    if (!ws) return Promise.resolve(false);
    return saveSwitch({
      save: () => ds.setClientAgent(ws, d.client.id, row.entry.slug, enabled),
      refresh,
      onSaved: () =>
        toast(`${row.entry.hero.name} ${enabled ? 'acceso' : 'spento'} per ${d.client.name}.`, 'ok'),
      onError: (e) =>
        toast(
          switchFailedText({ name: row.entry.hero.name, wanted: enabled, forWhom: d.client.name }, e),
          'error',
        ),
    });
  }
  function toggleAuto(row: ClientAgentRow, name: string, id: string, enabled: boolean): Promise<boolean> {
    const ws = workspaceId;
    if (!ws) return Promise.resolve(false);
    return saveSwitch({
      save: () => ds.setClientAutomation(ws, d.client.id, row.entry.slug, id, enabled),
      refresh,
      onError: (e) => toast(switchFailedText({ name, wanted: enabled, feminine: true }, e), 'error'),
    });
  }

  return (
    <div className="flex flex-col gap-3">
      <p className="max-w-[70ch] text-sm text-text-dim">
        Un agente spento non lancia nessuna automazione su questo cliente e Zeno (Nick Fury) non lo usa nelle
        catene.{' '}
        {d.canToggle
          ? 'Puoi accendere e spegnere con un clic.'
          : 'Solo il Capo e i Manager assegnati al cliente possono cambiare gli interruttori.'}
      </p>
      {d.canToggle ? (
        <div className="flex flex-wrap items-center gap-2">
          <Button
            size="sm"
            variant="primary"
            onClick={() => void setAll(true)}
            disabled={bulk != null || allOn}
          >
            Accendi tutti
          </Button>
          <Button size="sm" onClick={() => void setAll(false)} disabled={bulk != null || allOff}>
            Spegni tutti
          </Button>
          {bulk ? (
            <span className="inline-flex items-center gap-2 text-xs text-text-dim" role="status">
              <WorkOrb />
              {bulk.enabled ? 'Accendo gli agenti…' : 'Spengo gli agenti…'}
            </span>
          ) : null}
        </div>
      ) : null}
      <ul className="flex flex-col gap-2">
        {d.agents.map((row) => {
          const e = row.entry;
          const expanded = open === e.slug;
          const soon = e.phase1 !== 'active';
          return (
            <li key={e.slug} className="ink-panel-flat">
              <div className="flex items-center gap-3 p-3">
                <AgentAvatar name={e.name} color={e.color} size={38} dim={!row.enabled} />
                <div className="min-w-0 flex-1">
                  <p
                    className="flex flex-wrap items-center gap-2 text-sm font-semibold"
                    style={row.enabled ? { color: e.color } : undefined}
                  >
                    {e.name}
                    <span className="text-xs font-normal text-text-dim">{e.hero.name}</span>
                    {soon ? <Badge>In arrivo</Badge> : null}
                    {row.enabled && row.warnings.length > 0 ? (
                      <Tip content={`${row.warnings.join(' ')} Colleghi da Connessioni.`}>
                        <Link
                          href="/connessioni"
                          aria-label={`Attenzione per ${e.name}: ${row.warnings.join(' ')}`}
                          className="inline-flex items-center gap-1 rounded-ink border border-warn/60 bg-[#2a2210] px-1.5 py-0.5 text-[11px] font-medium text-warn"
                        >
                          <StatusLight light="yellow" size={8} /> Manca un collegamento
                        </Link>
                      </Tip>
                    ) : null}
                  </p>
                  <p className="truncate text-xs text-text-dim">
                    {e.role}
                    {row.updatedByName ? ` · cambiato da ${row.updatedByName}` : ''}
                  </p>
                </div>
                <Tip
                  content={
                    d.canToggle
                      ? row.enabled
                        ? 'Spegni per questo cliente'
                        : 'Accendi per questo cliente'
                      : 'Solo Capo e Manager assegnati possono cambiarlo'
                  }
                >
                  <span>
                    <Toggle
                      label={`${e.name}: ${row.enabled ? 'acceso' : 'spento'} per ${d.client.name}`}
                      checked={bulkShown(bulk, e.slug, row.enabled)}
                      busy={bulkBusy(bulk, e.slug)}
                      disabled={!d.canToggle}
                      color={e.color}
                      onCheckedChange={(v) => toggleAgent(row, v)}
                    />
                  </span>
                </Tip>
                <button
                  type="button"
                  aria-expanded={expanded}
                  aria-controls={`auto-${e.slug}`}
                  aria-label={`Automazioni di ${e.name}`}
                  onClick={() => setOpen(expanded ? null : e.slug)}
                  className="grid h-9 w-9 place-items-center rounded-ink border-2 border-ink bg-surface-2 text-text-dim hover:text-text max-md:h-11 max-md:w-11"
                >
                  <CaretDown
                    size={16}
                    className={`transition-transform duration-200 ${expanded ? 'rotate-180' : ''}`}
                    aria-hidden
                  />
                </button>
              </div>
              {expanded ? (
                <div
                  id={`auto-${e.slug}`}
                  className="border-t-2 border-ink bg-cave-deep/60 p-3 pl-3 sm:pl-[62px]"
                >
                  <ul className="flex flex-col divide-y divide-line">
                    {row.automations.map((a) => (
                      <li key={a.automation.id} className="flex items-center gap-3 py-2">
                        <div className="min-w-0 flex-1">
                          <p className="text-sm">{a.automation.name}</p>
                          <p className="flex flex-wrap items-center gap-1.5 text-xs text-text-faint">
                            {a.automation.when}
                            <LevelBadge level={a.automation.level} />
                            {a.automation.phase1 !== 'active' ? <span>· in arrivo</span> : null}
                          </p>
                        </div>
                        <Toggle
                          label={`${a.automation.name}: ${a.enabled && row.enabled ? 'accesa' : 'spenta'}`}
                          checked={a.enabled && row.enabled}
                          disabled={!d.canToggle || !row.enabled || a.automation.phase1 !== 'active'}
                          color={e.color}
                          onCheckedChange={(v) => toggleAuto(row, a.automation.name, a.automation.id, v)}
                        />
                      </li>
                    ))}
                  </ul>
                  <p className="mt-2 text-xs text-text-faint">
                    {!row.enabled ? 'Accendi l\u2019agente per attivare le sue automazioni.' : null}{' '}
                    <Link
                      href={`/agenti/${e.slug}`}
                      className="font-semibold text-text underline underline-offset-4"
                    >
                      Apri la postazione
                    </Link>
                  </p>
                </div>
              ) : null}
            </li>
          );
        })}
      </ul>
      <p className="text-xs text-text-faint">
        Aggiornato {dateShort(d.client.updatedAt)}. Ogni cambio finisce nel feed attività.
      </p>
    </div>
  );
}
