'use client';

import {
  Badge,
  Balloon,
  buttonClass,
  EmptyState,
  type Light,
  PageTitle,
  Panel,
  PanelHeader,
  StatusLight,
} from '@hq/ui';
import { ArrowSquareOut, CaretDown, DownloadSimple } from '@phosphor-icons/react';
import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import { AuthorizeConnector, ChangeClaudeAccount, useAuthLinks } from '@/components/account-claude';
import { AutoRefreshOnOpen, RefreshConnectors, useRefreshConnectors } from '@/components/aggiorna-connettori';
import { PageRefresh } from '@/components/aggiorna-pagina';
import { CollegaCommand } from '@/components/collega-comando';
import { Boundary, SkeletonRows } from '@/components/common';
import { DriveSection } from '@/components/drive-section';
import { RefreshScope, useDataSource, useQuery, useRefreshBus } from '@/data/provider';
import { computerDownloadUrl } from '@/data/public-config';
import type { ConnectionsMatrix, ConnectionsPerson, SkillComputerView, WhoState } from '@/data/types';
import { claudeOfPerson } from '@/lib/account-claude';
import { useApp } from '@/lib/app-context';
import {
  agenciesByComputer,
  CLAUDE_CODE_DOCS_URL,
  CLAUDE_CONNECTORS_URL,
  type ClaudeLink,
  claudeConnectors,
  claudeLinkOf,
  installerLink,
  type MyAgentRow,
  myAgents,
} from '@/lib/collega-claude';
import { parseAgenziaSlug } from '@/lib/collega-comando';
import { offFor } from '@/lib/connections-matrix';
import { DRIVE_LOGIN_FOLDER, type DriveAgencyRow, driveAgencyRow } from '@/lib/drive-agenzia';
import { useNow } from '@/lib/hooks';
import { useConnectionsMatrix } from '@/lib/use-matrix';

const PLATFORM = { windows: 'Windows', macos: 'Mac', linux: 'Linux' } as const;

/** Come si raccontano le spie: la parola va sempre con il colore. */
const HEADLINE: Record<ClaudeLink['kind'], string> = {
  linked: 'Il tuo Claude è collegato. Gli agenti possono lavorare per te.',
  claude_issue: 'Il computer c\u2019è, ma Claude Code non risponde.',
  off: 'Il tuo computer è spento: gli agenti partono appena lo accendi.',
  none: 'Qui non c\u2019è ancora nessun computer collegato.',
  not_needed: 'Sei in sola lettura: non serve collegare Claude.',
};

/**
 * Pagina "Collega con Claude" (decisioni 350-357): stato della mia connessione, installer e passi. Tutto dentro
 * `RefreshScope`: il pulsante "Aggiorna" (decisione 439) rilegge ogni dato della pagina senza ricaricare il browser.
 */
export default function CollegaClaudePage() {
  return (
    <RefreshScope>
      <CollegaClaude />
    </RefreshScope>
  );
}

function CollegaClaude() {
  const { session, role } = useApp();
  const q = useConnectionsMatrix(null);
  return (
    <>
      <PageTitle
        title="Collega Claude"
        subtitle="Gli agenti lavorano con il tuo Claude Code, sul tuo computer: HQ non esegue Claude per te. Si collega una volta sola."
        color="#86bbea"
        actions={role === 'viewer' ? null : <PageRefresh />}
      />
      {role === 'viewer' ? (
        <EmptyState
          title="I Viewer guardano soltanto"
          description="Per far partire gli agenti serve un ruolo che può operare: se ti serve, chiedilo al Capo."
          action={
            <Link href="/caverna" className="text-sm text-text underline underline-offset-4">
              Torna alla Caverna
            </Link>
          }
        />
      ) : (
        <Boundary
          q={q}
          errorTitle="Non riesco a leggere lo stato del tuo computer"
          skeleton={<SkeletonRows n={3} h="h-32" />}
        >
          {(m) => <Body m={m} userId={session?.userId ?? ''} reload={q.reload} />}
        </Boundary>
      )}
    </>
  );
}

function Body({ m, userId, reload }: { m: ConnectionsMatrix; userId: string; reload: () => void }) {
  const now = useNow();
  const me = m.people.find((p) => p.userId === userId) ?? null;
  const link = me ? claudeLinkOf(me, now.getTime()) : null;
  const agents = useMemo(() => myAgents(m, userId), [m, userId]);
  const { workspaceId, workspace } = useApp();
  // l'inventario di Claude Code dei miei computer: versione e connettori veri (il proprietario lo vede per intero)
  const skills = useQuery(workspaceId, ['skills'], (d) => d.listSkills(workspaceId as string), [workspaceId]);
  const mine = (skills.data?.computers ?? []).filter((c) => c.userId === userId);
  const { agenciesOf, driveRows } = useMyAgencies(me, workspace?.name ?? null);
  const done = link?.kind === 'linked';
  // via principale: l'installer se è pubblicato, altrimenti il comando da incollare in PowerShell (decisione 359)
  const installer = installerLink(computerDownloadUrl());
  const agenzia = parseAgenziaSlug(workspace?.slug);
  return (
    <div className="flex flex-col gap-4">
      <AutoRefreshOnOpen me={me} reload={reload} />
      {link ? <StatusPanel link={link} /> : null}
      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
        <div className={`flex flex-col gap-4 ${done ? 'max-lg:order-2' : ''}`}>
          {installer ? (
            <>
              <Installer href={installer.href} />
              <details className="group">
                <summary className="flex min-h-11 cursor-pointer select-none items-center gap-2 text-sm text-text-dim hover:text-text">
                  <CaretDown size={14} aria-hidden className="transition-transform group-open:rotate-180" />
                  Oppure da PowerShell, con un comando solo
                </summary>
                <div className="mt-2">
                  <CollegaCommand agenzia={agenzia} title="Il comando, da incollare in PowerShell" />
                </div>
              </details>
            </>
          ) : (
            <CollegaCommand agenzia={agenzia} />
          )}
          <Steps
            done={done}
            mode={installer ? 'installer' : 'comando'}
            agencyName={workspace?.name ?? 'la tua agenzia'}
            agenzia={agenzia}
          />
        </div>
        <div className="flex flex-col gap-4">
          {me && me.devices.length > 0 ? (
            <Panel>
              <PanelHeader title="Account Claude di questo PC" aside="Quello che usano gli agenti" />
              <div className="p-4">
                <ChangeClaudeAccount me={me} reload={reload} />
              </div>
            </Panel>
          ) : null}
          <Computers me={me} mine={mine} agenciesOf={agenciesOf} nowMs={now.getTime()} />
          <DriveSection rows={driveRows} />
          <Connectors me={me} mine={mine} link={link} reload={reload} />
          <Agents agents={agents} hasDevice={(me?.devices.length ?? 0) > 0} />
        </div>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ stato

function StatusPanel({ link }: { link: ClaudeLink }) {
  return (
    <Panel tone className="relative overflow-hidden">
      <div className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:gap-5 sm:p-5">
        <div className="flex items-center gap-3 sm:w-52 sm:shrink-0">
          <StatusLight light={link.light} size={20} pulse={link.kind === 'linked'} />
          <p className="font-display text-xl leading-tight">{link.label}</p>
        </div>
        <Balloon tail={false} className="min-w-0 flex-1">
          <p role="status" className="text-sm">
            {HEADLINE[link.kind]}
          </p>
          <p className="mt-1 text-xs text-text-dim">{link.detail}</p>
        </Balloon>
      </div>
    </Panel>
  );
}

// ------------------------------------------------------------------ installer e passi

function Installer({ href }: { href: string }) {
  return (
    <Panel>
      <PanelHeader title="Installer per Windows" />
      <div className="flex flex-col items-start gap-2.5 p-4">
        <a href={href} className={buttonClass('primary', 'lg', 'max-sm:w-full')} rel="noopener">
          <DownloadSimple size={20} weight="bold" aria-hidden />
          Scarica l&apos;installer per Windows
        </a>
        <p className="max-w-[60ch] text-xs text-text-dim">
          Per ora c&apos;è solo la versione per Windows. Su Mac o Linux chiedi a chi gestisce HQ Lab.
        </p>
      </div>
    </Panel>
  );
}

function Steps({
  done,
  mode,
  agencyName,
  agenzia,
}: {
  done: boolean;
  mode: 'installer' | 'comando';
  agencyName: string;
  agenzia: string | null;
}) {
  const items = mode === 'installer' ? installerSteps(agencyName) : commandSteps(agencyName, agenzia);
  return (
    <Panel>
      <StepsList done={done} items={items} />
    </Panel>
  );
}

type StepItem = { title: string; body: React.ReactNode; optional?: boolean };

const Code = ({ children }: { children: React.ReactNode }) => (
  <code className="rounded-sm bg-surface-3 px-1 py-0.5 font-mono text-xs text-text">{children}</code>
);

function commandSteps(agencyName: string, agenzia: string | null): StepItem[] {
  return [
    {
      title: 'Installa Claude Code e collegalo al tuo piano',
      body: (
        <>
          Serve un piano Claude tuo: gli agenti usano le tue quote.{' '}
          <ExternalLink href={CLAUDE_CODE_DOCS_URL}>Guida ufficiale di Claude Code</ExternalLink>
        </>
      ),
    },
    {
      title: 'Apri PowerShell normale',
      body: 'Dal menu Start scrivi PowerShell e premi Invio. Non serve «Esegui come amministratore»: in quella finestra il comando si ferma.',
    },
    {
      title: 'Incolla il comando e premi Invio',
      body: 'Controlla Claude Code, scarica HQ Lab nella cartella hq-lab del tuo utente e lo prepara. Se manca Node.js, Git o pnpm ti scrive il comando da lanciare: poi incolli di nuovo lo stesso comando. Alla fine HQ Lab resta acceso con una piccola icona in basso a destra (se non la vedi, clicca la freccia accanto all\u2019orologio): con clic destro lo fermi («Ferma il computer»), lo riaccendi («Avvia il computer»), lo riavvii («Riavvia») o chiudi tutto («Esci»).',
    },
    {
      title: 'Entra con Google',
      body: 'Si apre il browser: usa lo stesso account con cui entri in HQ Lab, così il computer sa che sei tu.',
    },
    {
      title: `Il computer lavora per ${agencyName}`,
      body: 'Un computer lavora solo per le agenzie che abiliti tu: il comando abilita questa. Per un\u2019altra, apri PowerShell nella cartella hq-lab e scrivi pnpm hq:computer agenzie.',
    },
    {
      title: 'Collega Google Drive',
      optional: true,
      body: (
        <>
          Serve per le cartelle dei clienti. Il client Google lo configura il Capo dell&apos;agenzia in
          Impostazioni: il comando unico ti chiede alla fine se collegarlo. Oppure dopo, da PowerShell nella
          cartella <Code>{DRIVE_LOGIN_FOLDER}</Code>:{' '}
          <Code>pnpm hq:computer drive login --agenzia {agenzia ?? '<agenzia>'}</Code>.
        </>
      ),
    },
    connectorsStep,
  ];
}

const connectorsStep: StepItem = {
  title: 'Collega i connettori nel tuo account Claude',
  body: (
    <>
      GHL, Gmail, Meta, Dropbox e gli altri si collegano una volta sola su claude.ai: il computer li legge da
      solo, senza password in HQ Lab.{' '}
      <ExternalLink href={CLAUDE_CONNECTORS_URL}>Apri i connettori di Claude</ExternalLink>
    </>
  ),
};

function installerSteps(agencyName: string): StepItem[] {
  const items: StepItem[] = [
    {
      title: 'Installa Claude Code e collegalo al tuo piano',
      body: (
        <>
          Serve un piano Claude tuo: gli agenti usano le tue quote.{' '}
          <ExternalLink href={CLAUDE_CODE_DOCS_URL}>Guida ufficiale di Claude Code</ExternalLink>
        </>
      ),
    },
    {
      title: 'Scarica e apri l\u2019installer',
      body: (
        <>
          Se Windows mostra «Windows ha protetto il PC» (SmartScreen), scegli{' '}
          <strong className="font-semibold text-text">Ulteriori informazioni → Esegui comunque</strong>.
        </>
      ),
    },
    {
      title: 'Entra con Google',
      body: 'Usa lo stesso account con cui entri in HQ Lab: così il computer sa che sei tu.',
    },
    {
      title: `Abilita l\u2019agenzia ${agencyName}`,
      body: 'Un computer lavora solo per le agenzie che abiliti tu. Un invito nuovo non ne abilita nessuna da solo.',
    },
    {
      title: 'Collega Google Drive',
      optional: true,
      body: 'Serve per le cartelle dei clienti. Si fa dall’installer, quando ti serve.',
    },
    connectorsStep,
  ];
  return items;
}

function StepsList({ done, items }: { done: boolean; items: StepItem[] }) {
  return (
    <details open={!done} className="group">
      <summary className="flex min-h-11 cursor-pointer select-none items-center justify-between gap-3 border-b-2 border-transparent px-4 py-2.5 group-open:border-ink">
        <h2 className="text-sm font-semibold tracking-tight">I passi, in ordine</h2>
        <span className="flex items-center gap-1.5 text-xs text-text-dim">
          <span className="group-open:hidden">{done ? 'Già fatti: apri se ti servono' : 'Apri'}</span>
          <CaretDown size={14} aria-hidden className="transition-transform group-open:rotate-180" />
        </span>
      </summary>
      <ol className="flex flex-col divide-y divide-line">
        {items.map((it, i) => (
          <li key={it.title} className="flex gap-3 px-4 py-3.5">
            <span
              aria-hidden
              className="num grid h-7 w-7 shrink-0 place-items-center rounded-full border-2 border-ink bg-surface-3 text-xs font-bold"
            >
              {i + 1}
            </span>
            <div className="min-w-0">
              <h3 className="flex flex-wrap items-center gap-2 text-sm font-semibold">
                {it.title}
                {it.optional ? <Badge>Facoltativo</Badge> : null}
              </h3>
              <p className="mt-1 max-w-[62ch] text-sm leading-relaxed text-text-dim">{it.body}</p>
            </div>
          </li>
        ))}
      </ol>
    </details>
  );
}

function ExternalLink({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className="inline-flex items-center gap-1 text-text underline underline-offset-4"
    >
      {children}
      <ArrowSquareOut size={13} aria-hidden />
      <span className="sr-only">(si apre in una nuova scheda)</span>
    </a>
  );
}

// ------------------------------------------------------------------ i miei computer

/**
 * Le mie agenzie, lette una volta sola da ciascuna: per ogni mio computer le agenzie dove ha una riga `devices` (il
 * computer ne dichiara una per agenzia abilitata, decisione 326: la cerco per nome del computer) e, per ognuna, lo stato di
 * Google Drive (client configurato dal Capo + la mia spia `google-drive`). Se una non risponde, resta quella corrente.
 */
function useMyAgencies(me: ConnectionsPerson | null, currentName: string | null) {
  const ds = useDataSource();
  const { memberships, workspaceId, session } = useApp();
  const [out, setOut] = useState<Record<string, string[]>>({});
  const [driveRows, setDriveRows] = useState<DriveAgencyRow[]>([]);
  const userId = session?.userId;
  const key = `${workspaceId}|${memberships.map((x) => `${x.workspace.id}:${x.role}`).join(',')}`;
  const bus = useRefreshBus();
  // si rilegge all'apertura e con "Aggiorna" (decisione 439): prima Drive restava com'era fino al ricaricamento
  // biome-ignore lint/correctness/useExhaustiveDependencies: `key` riassume le agenzie; `me` cambia a ogni battito
  useEffect(() => {
    let alive = true;
    const load = async () => {
      const results = await Promise.allSettled(
        memberships.map(async (m) => {
          const [mx, drive] = await Promise.allSettled([
            ds.getConnectionsMatrix(m.workspace.id, null),
            m.role === 'viewer' ? Promise.resolve(null) : ds.getDriveClient(m.workspace.id),
          ]);
          const p = mx.status === 'fulfilled' ? mx.value.people.find((x) => x.userId === userId) : undefined;
          const row =
            m.role === 'viewer'
              ? null
              : driveAgencyRow({
                  workspaceId: m.workspace.id,
                  name: m.workspace.name,
                  slug: m.workspace.slug,
                  configured: drive.status === 'fulfilled' && drive.value ? drive.value.configured : null,
                  light: p?.connectors.find((c) => c.id === 'google-drive')?.light ?? null,
                });
          return { agencyName: m.workspace.name, deviceNames: (p?.devices ?? []).map((d) => d.name), row };
        }),
      );
      if (!alive) return;
      const ok = results.flatMap((r) => (r.status === 'fulfilled' ? [r.value] : []));
      if (results.length > 0 && ok.length === 0) throw new Error('agenzie non lette');
      setOut(agenciesByComputer(ok));
      setDriveRows(ok.flatMap((r) => (r.row ? [r.row] : [])));
    };
    void load().catch(() => {});
    const off = bus?.add(load);
    return () => {
      alive = false;
      off?.();
    };
  }, [ds, key, userId, bus]);
  const agenciesOf = (deviceName: string): string[] => {
    const found = out[deviceName];
    if (found?.length) return found;
    return me?.devices.some((d) => d.name === deviceName) && currentName ? [currentName] : [];
  };
  return { agenciesOf, driveRows };
}

function Computers({
  me,
  mine,
  agenciesOf,
  nowMs,
}: {
  me: ConnectionsPerson | null;
  mine: SkillComputerView[];
  agenciesOf: (deviceName: string) => string[];
  nowMs: number;
}) {
  const devices = me?.devices ?? [];
  return (
    <Panel>
      <PanelHeader title="I tuoi computer" aside={<span className="num">{devices.length}</span>} />
      {devices.length === 0 ? (
        <p className="p-4 text-sm text-text-dim">
          Nessun computer collegato in questa agenzia. Quando avrai fatto i passi qui accanto, comparirà da
          solo entro un minuto.
        </p>
      ) : (
        <ul className="flex flex-col divide-y divide-line">
          {devices.map((d) => {
            const inv = mine.find((c) => c.deviceId === d.id)?.inventory ?? null;
            const agencies = agenciesOf(d.name);
            return (
              <li key={d.id} className="flex flex-col gap-1 px-4 py-3">
                <p className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-sm">
                  <StatusLight light={d.online ? 'green' : 'grey'} size={10} />
                  <span className="font-semibold">{d.name}</span>
                  <span className="text-xs text-text-faint">{PLATFORM[d.platform]}</span>
                  <span className="text-xs text-text-dim">
                    {d.online ? 'Acceso' : `Spento da ${offFor(d.lastSeenAt, nowMs)}`}
                  </span>
                </p>
                <p className="text-xs text-text-dim">
                  {inv?.claudeVersion
                    ? `Claude Code ${inv.claudeVersion}`
                    : 'Versione di Claude Code non ancora riportata'}
                </p>
                {agencies.length ? (
                  <p className="text-xs text-text-dim">
                    Abilitato per: <span className="text-text">{agencies.join(', ')}</span>
                  </p>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
    </Panel>
  );
}

// ------------------------------------------------------------------ connettori e agenti

function Connectors({
  me,
  mine,
  link,
  reload,
}: {
  me: ConnectionsPerson | null;
  mine: SkillComputerView[];
  link: ClaudeLink | null;
  reload: () => void;
}) {
  // il computer di cui parliamo: quello che conta per lo stato, altrimenti il primo con un inventario
  const best = me?.devices.find((d) => d.name === link?.deviceName);
  const inv =
    mine.find((c) => c.deviceId === best?.id)?.inventory ?? mine.find((c) => c.inventory)?.inventory ?? null;
  const { source, rows } = claudeConnectors(inv, me);
  const links = useAuthLinks();
  const refresh = useRefreshConnectors(me, reload);
  const email = claudeOfPerson(me).email;
  const recheck = () => {
    links.reload();
    void refresh.run();
  };
  return (
    <Panel>
      <PanelHeader
        title="Connettori nel tuo Claude"
        aside={source === 'inventory' ? 'Letti dal tuo computer' : undefined}
      />
      <div className="border-b border-line px-4 py-3">
        <RefreshConnectors me={me} reload={reload} />
      </div>
      {rows.length === 0 ? (
        <p className="p-4 text-sm text-text-dim">
          Ancora nessun connettore. Si collegano su claude.ai e compaiono qui dopo il prossimo controllo del
          computer.
        </p>
      ) : (
        <ul className="grid gap-x-6 gap-y-2 p-4 sm:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2">
          {rows.map((r) => (
            <li key={r.key} className="flex flex-wrap items-center gap-2 text-sm">
              <StatusLight light={r.light} size={10} />
              <span className="min-w-0 truncate">{r.name}</span>
              <span className="ml-auto shrink-0 text-xs text-text-dim">{r.label}</span>
              {r.needsAuth ? (
                <AuthorizeConnector
                  name={r.name}
                  serverName={r.serverName}
                  connectorId={r.connectorId}
                  email={email}
                  links={links.data ?? []}
                  onRecheck={recheck}
                />
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

const WAITING_LIGHT: Record<Exclude<WhoState, 'ready'>, Light> = {
  device_off: 'yellow',
  missing_connectors: 'red',
  no_device: 'grey',
  not_assigned: 'grey',
  cannot_operate: 'grey',
};

function Agents({ agents, hasDevice }: { agents: ReturnType<typeof myAgents>; hasDevice: boolean }) {
  const total = agents.ready.length + agents.waiting.length;
  if (total === 0) return null;
  return (
    <Panel>
      <PanelHeader
        title="Agenti che puoi far partire"
        aside={
          <span className="num">
            {agents.ready.length}/{total}
          </span>
        }
      />
      <div className="flex flex-col gap-3 p-4">
        {agents.ready.length ? (
          <ul className="flex flex-wrap gap-1.5" aria-label="Pronti">
            {agents.ready.map((a) => (
              <li key={a.slug}>
                <Badge color={a.color} title={a.agentName}>
                  {a.heroName}
                </Badge>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-text-dim">
            {hasDevice
              ? 'Per ora nessun agente può partire dal tuo computer.'
              : 'Prima serve il computer collegato.'}
          </p>
        )}
        {agents.missingConnectors.length ? (
          <p className="text-sm">
            <span className="text-text-dim">Ti manca:</span> {agents.missingConnectors.join(', ')}.{' '}
            <span className="text-text-dim">Si collegano nel tuo account Claude, su claude.ai.</span>
          </p>
        ) : null}
        {agents.waiting.length ? (
          <details className="group">
            <summary className="flex min-h-11 cursor-pointer select-none items-center gap-2 text-sm text-text-dim hover:text-text">
              <CaretDown size={14} aria-hidden className="transition-transform group-open:rotate-180" />
              {agents.waiting.length === 1
                ? 'Un altro agente: cosa aspetta'
                : `Gli altri ${agents.waiting.length} agenti: cosa aspettano`}
            </summary>
            <ul className="mt-1 flex flex-col gap-2.5">
              {agents.waiting.map((a) => (
                <WaitingRow key={a.slug} a={a} />
              ))}
            </ul>
          </details>
        ) : null}
      </div>
    </Panel>
  );
}

function WaitingRow({ a }: { a: MyAgentRow }) {
  return (
    <li className="flex items-start gap-2.5">
      <span className="mt-1">
        <StatusLight light={WAITING_LIGHT[a.state as Exclude<WhoState, 'ready'>]} size={10} />
      </span>
      <div className="min-w-0">
        <p className="text-sm font-semibold" style={{ color: a.color }}>
          {a.heroName} <span className="font-normal text-text-dim">{a.agentName}</span>
        </p>
        <p className="text-xs leading-relaxed text-text-dim">{a.message}</p>
      </div>
    </li>
  );
}
