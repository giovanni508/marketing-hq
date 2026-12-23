'use client';

import {
  AgentAvatar,
  Badge,
  Button,
  buttonClass,
  EmptyState,
  type Light,
  PageTitle,
  Panel,
  PanelHeader,
  StatusLight,
  toneStyle,
} from '@hq/ui';
import { ArrowSquareOut, CaretDown, Check, DownloadSimple } from '@phosphor-icons/react';
import Link from 'next/link';
import { useEffect, useMemo, useRef, useState } from 'react';
import { AuthorizeConnector, ChangeClaudeAccount, useAuthLinks } from '@/components/account-claude';
import { AutoRefreshOnOpen, RefreshConnectors, useRefreshConnectors } from '@/components/aggiorna-connettori';
import { PageRefresh } from '@/components/aggiorna-pagina';
import { CollegaCommand } from '@/components/collega-comando';
import { Boundary, SkeletonRows } from '@/components/common';
import { DriveSection } from '@/components/drive-section';
import { passFocus } from '@/components/pass-focus';
import { ResumeNow } from '@/components/riprova-adesso';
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
  computerLight,
  computerState,
  installerLink,
  type MyAgentRow,
  myAgents,
  toConnect,
} from '@/lib/collega-claude';
import { parseAgenziaSlug } from '@/lib/collega-comando';
import { DRIVE_LOGIN_FOLDER, type DriveAgencyRow, driveAgencyRow } from '@/lib/drive-agenzia';
import { useNow } from '@/lib/hooks';
import { useConnectionsMatrix } from '@/lib/use-matrix';

const PLATFORM = { windows: 'Windows', macos: 'Mac', linux: 'Linux' } as const;

/** Come si raccontano le spie, a chi le legge: la parola va sempre con il colore. */
const HEADLINE: Record<Exclude<ClaudeLink['kind'], 'paused'>, string> = {
  linked: 'Il tuo Claude è collegato. Gli agenti possono lavorare per te.',
  claude_issue: 'Il tuo computer è acceso, ma Claude Code non risponde.',
  off: 'Il tuo computer è spento: gli agenti partono appena lo accendi.',
  none: 'Qui non c\u2019è ancora nessun computer collegato: senza, gli agenti non possono partire.',
  not_needed: 'Sei in sola lettura: non serve collegare Claude.',
};
/** Cosa fare, quando la prima frase non basta. */
const NEXT: Partial<Record<ClaudeLink['kind'], string>> = {
  paused:
    'Non devi fare niente: i lavori in coda ripartono da soli. «Riprova adesso» serve se hai cambiato piano o se il limite è già tornato.',
  claude_issue:
    'Premi «Cambia account Claude»: sul PC si apre claude.ai, entri e gli agenti ripartono. Oppure riapri Claude Code sul PC ed entra da lì.',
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
        subtitle="Gli agenti lavorano con il tuo Claude, sul tuo computer. Si collega una volta sola."
        actions={role === 'viewer' ? null : <PageRefresh />}
      />
      {role === 'viewer' ? (
        <EmptyState
          title="I Viewer guardano soltanto"
          description="Per far partire gli agenti serve un ruolo che può operare: se ti serve, chiedilo al Capo."
          action={
            <Link href="/caverna" className={buttonClass('secondary', 'md', 'max-md:h-11')}>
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
          {(m) => <Body m={m} userId={session?.userId ?? ''} reload={q.refresh} />}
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
  // il computer c'è già (anche spento, decisione 353, o con Claude da riaprire): i passi non sono il gesto di adesso
  const known = link !== null && link.kind !== 'none';
  const done = known && link.kind !== 'claude_issue';
  // via principale: l'installer se è pubblicato, altrimenti il comando da incollare in PowerShell (decisione 359)
  const installer = installerLink(computerDownloadUrl());
  const agenzia = parseAgenziaSlug(workspace?.slug);
  const how = (
    <>
      {installer ? (
        <>
          <Installer href={installer.href} />
          <details className="group">
            <summary className="flex min-h-11 cursor-pointer select-none items-center gap-2 text-sm text-text-dim hover:text-text">
              <Caret />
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
    </>
  );
  return (
    <div className="flex flex-col gap-4">
      <AutoRefreshOnOpen me={me} reload={reload} />
      {link ? (
        <StatusPanel link={link}>
          {link.kind === 'paused' ? (
            <div className="border-t border-line px-4 py-3 @xl:px-5">
              <ResumeNow reload={reload} />
            </div>
          ) : null}
          {me && me.devices.length > 0 ? (
            <div className="border-t border-line px-4 py-3 @xl:px-5">
              <ChangeClaudeAccount me={me} reload={reload} primary={link.kind === 'claude_issue'} />
            </div>
          ) : null}
          <Computers me={me} mine={mine} agenciesOf={agenciesOf} nowMs={now.getTime()} />
        </StatusPanel>
      ) : null}
      {known ? null : how}
      <div className="grid grid-cols-1 items-start gap-4 @3xl:grid-cols-2">
        <Connectors me={me} mine={mine} link={link} reload={reload} />
        <div className="flex flex-col gap-4">
          <DriveSection rows={driveRows} currentId={workspaceId} />
          <Agents agents={agents} hasDevice={(me?.devices.length ?? 0) > 0} />
        </div>
      </div>
      {known ? (
        <details className="group">
          <summary className="flex min-h-11 cursor-pointer select-none items-center gap-2 text-sm text-text-dim hover:text-text">
            <Caret />
            Collega un altro computer, o aggiorna questo
          </summary>
          <div className="mt-2 flex flex-col gap-4">{how}</div>
        </details>
      ) : null}
    </div>
  );
}

function Caret() {
  return (
    <CaretDown
      size={14}
      aria-hidden
      className="shrink-0 transition-transform group-open:rotate-180 motion-reduce:transition-none"
    />
  );
}

// ------------------------------------------------------------------ stato

function StatusPanel({ link, children }: { link: ClaudeLink; children: React.ReactNode }) {
  return (
    <Panel tone className="overflow-hidden" style={toneStyle(TONE[link.light], 14)}>
      <div className="flex items-start gap-4 p-4 @xl:p-5">
        <StatusLight light={link.light} size={22} className="mt-1.5" />
        <div className="min-w-0">
          <h2 className="font-display text-2xl leading-tight">{link.label}</h2>
          <p role="status" className="mt-1 text-sm">
            {link.kind === 'paused' ? link.detail : HEADLINE[link.kind]}
          </p>
          {link.kind === 'linked' || NEXT[link.kind] ? (
            <p className="mt-0.5 max-w-[65ch] text-[13px] text-text-dim">{NEXT[link.kind] ?? link.detail}</p>
          ) : null}
        </div>
      </div>
      {children}
    </Panel>
  );
}

const TONE: Record<Light, string> = {
  green: 'var(--color-ok)',
  yellow: 'var(--color-warn)',
  red: 'var(--color-bad)',
  grey: 'var(--color-off)',
};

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
      {/* quando il computer risulta collegato la sequenza riparte chiusa */}
      <StepsList key={String(done)} done={done} items={items} />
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
          Serve per le cartelle dei clienti. Il Capo dell&apos;agenzia lo prepara una volta sola, dalla pagina
          Team: il comando unico ti chiede alla fine se collegarlo. Oppure dopo, da PowerShell nella cartella{' '}
          <Code>{DRIVE_LOGIN_FOLDER}</Code>:{' '}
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

/**
 * I passi sono una sequenza: ne è aperto uno solo. «Fatto» lo chiude e apre il successivo (il fuoco ci va con lui);
 * con il computer già collegato risultano tutti fatti.
 */
function StepsList({ done, items }: { done: boolean; items: StepItem[] }) {
  const [at, setAt] = useState(0);
  const [open, setOpen] = useState<number | null>(done ? null : 0);
  const heads = useRef<(HTMLButtonElement | null)[]>([]);
  const end = useRef<HTMLParagraphElement>(null);
  const doneUpTo = done ? items.length : at;
  function next(i: number) {
    const last = i + 1 >= items.length;
    setAt(i + 1);
    setOpen(last ? null : i + 1);
    passFocus(() => (last ? end.current : heads.current[i + 1]));
  }
  return (
    <>
      <h2 className="border-b border-line px-4 py-3 text-[15px] font-semibold tracking-tight">
        I passi, in ordine
      </h2>
      <ol className="flex flex-col divide-y divide-line">
        {items.map((it, i) => {
          const isDone = i < doneUpTo;
          const isOpen = open === i;
          return (
            <li key={it.title}>
              <h3>
                <button
                  ref={(el) => {
                    heads.current[i] = el;
                  }}
                  type="button"
                  aria-expanded={isOpen}
                  aria-controls={`passo-${i}`}
                  onClick={() => setOpen(isOpen ? null : i)}
                  className="flex min-h-12 w-full items-center gap-3 px-4 py-2 text-left transition-colors hover:bg-surface-3/40 focus-visible:-outline-offset-2"
                >
                  <span
                    className={`num grid h-7 w-7 shrink-0 place-items-center rounded-full border text-xs font-bold ${
                      isDone
                        ? 'border-ok/50 bg-ok-surface text-ok-text'
                        : i === doneUpTo
                          ? 'border-text bg-text text-cave'
                          : 'border-line-strong text-text-dim'
                    }`}
                  >
                    {isDone ? <Check size={13} weight="bold" aria-hidden /> : i + 1}
                  </span>
                  <span className={`min-w-0 flex-1 text-sm font-semibold ${isDone ? 'text-text-dim' : ''}`}>
                    {it.title}
                    {isDone ? <span className="sr-only"> (fatto)</span> : null}
                  </span>
                  {it.optional ? <Badge>Facoltativo</Badge> : null}
                </button>
              </h3>
              <div id={`passo-${i}`} hidden={!isOpen} className="pb-4 pl-14 pr-4">
                <p className="max-w-[62ch] text-sm leading-relaxed text-text-dim">{it.body}</p>
                {!done && i === at ? (
                  <Button size="sm" className="mt-3 max-md:h-11" onClick={() => next(i)}>
                    {i + 1 === items.length ? 'Fatto' : it.optional ? 'Avanti' : 'Fatto, avanti'}
                  </Button>
                ) : null}
              </div>
            </li>
          );
        })}
      </ol>
      {!done && at >= items.length ? (
        <p
          ref={end}
          tabIndex={-1}
          role="status"
          className="border-t border-line px-4 py-3 text-sm focus-visible:-outline-offset-2"
        >
          Hai finito. Il computer compare in cima a questa pagina da solo, entro un minuto.
        </p>
      ) : null}
    </>
  );
}

function ExternalLink({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className="inline-flex min-h-6 items-center gap-1 text-text underline underline-offset-4 max-md:min-h-11"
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
                  capo: m.role === 'capo',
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
  if (devices.length === 0)
    return (
      <p className="border-t border-line px-4 py-3 text-sm text-text-dim @xl:px-5">
        Quando avrai fatto i passi qui sotto, il computer comparirà qui da solo entro un minuto.
      </p>
    );
  return (
    <ul aria-label="I tuoi computer" className="divide-y divide-line border-t border-line">
      {devices.map((d) => {
        const inv = mine.find((c) => c.deviceId === d.id)?.inventory ?? null;
        const agencies = agenciesOf(d.name);
        return (
          <li key={d.id} className="flex flex-col gap-0.5 px-4 py-3 @xl:px-5">
            <p className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-sm">
              <StatusLight light={computerLight(d, nowMs)} size={10} />
              <span className="min-w-0 font-semibold [overflow-wrap:anywhere]">{d.name}</span>
              <span>{computerState(d, nowMs)}</span>
              <span className="text-xs text-text-faint">{PLATFORM[d.platform]}</span>
            </p>
            <p className="text-xs text-text-dim [overflow-wrap:anywhere]">
              {inv?.claudeVersion
                ? `Claude Code ${inv.claudeVersion}`
                : 'Versione di Claude Code non ancora riportata'}
              {agencies.length ? `, abilitato per ${agencies.join(', ')}` : ''}
            </p>
          </li>
        );
      })}
    </ul>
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
      {/* senza un computer non c'è chi possa ricontrollare */}
      {me?.devices.length ? (
        <div className="border-b border-line px-4 py-3">
          <RefreshConnectors me={me} reload={reload} />
        </div>
      ) : null}
      {rows.length === 0 ? (
        <p className="p-4 text-sm text-text-dim">
          {me?.devices.length
            ? 'Ancora nessun connettore. Si collegano su claude.ai e compaiono qui dopo il prossimo controllo del computer.'
            : 'Si collegano su claude.ai. Compaiono qui quando il tuo computer è collegato.'}
        </p>
      ) : (
        <ul className="divide-y divide-line">
          {/* prima quelli che aspettano un gesto */}
          {[...rows]
            .sort((a, b) => Number(b.needsAuth) - Number(a.needsAuth))
            .map((r) => (
              <li
                key={r.key}
                className="flex min-h-10 flex-wrap items-center gap-x-3 gap-y-2 px-4 py-1.5 text-sm"
              >
                <StatusLight light={r.light} size={10} />
                <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{r.name}</span>
                <span className="shrink-0 text-xs text-text-dim">{r.label}</span>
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
  paused: 'yellow',
  missing_connectors: 'red',
  no_device: 'grey',
  not_assigned: 'grey',
  cannot_operate: 'grey',
};

function Agents({ agents, hasDevice }: { agents: ReturnType<typeof myAgents>; hasDevice: boolean }) {
  const total = agents.ready.length + agents.waiting.length;
  if (total === 0) return null;
  const { onClaude, drive } = toConnect(agents);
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
          <ul
            className="grid grid-cols-[repeat(auto-fill,minmax(9.25rem,1fr))] gap-x-4 gap-y-2.5"
            aria-label="Pronti"
          >
            {agents.ready.map((a) => (
              <li key={a.slug} className="flex items-center gap-2 text-sm">
                <span aria-hidden className="flex">
                  <AgentAvatar name={a.agentName} color={a.color} size={28} />
                </span>
                {a.agentName}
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
        {onClaude.length ? (
          <p className="text-sm text-text-dim">
            {onClaude.length === 1 ? 'Ti manca' : 'Ti mancano'}{' '}
            <span className="text-text">{onClaude.join(', ')}</span>:{' '}
            <ExternalLink href={CLAUDE_CONNECTORS_URL}>
              {onClaude.length === 1 ? 'collegalo su claude.ai' : 'collegali su claude.ai'}
            </ExternalLink>
          </p>
        ) : null}
        {drive ? (
          <p className="text-sm text-text-dim">
            Ti manca <span className="text-text">Google Drive</span>: si collega dal suo riquadro, qui sopra.
          </p>
        ) : null}
        {/* senza computer la frase sarebbe la stessa per tutti, ed è già scritta sopra */}
        {hasDevice && agents.waiting.length ? (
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
      <span aria-hidden className="flex">
        <AgentAvatar name={a.agentName} color={a.color} size={28} dim />
      </span>
      <div className="min-w-0">
        <p className="flex items-center gap-2 text-sm font-semibold">
          {a.agentName}
          <StatusLight light={WAITING_LIGHT[a.state as Exclude<WhoState, 'ready'>]} size={9} />
        </p>
        <p className="text-xs leading-relaxed text-text-dim">{a.message}</p>
      </div>
    </li>
  );
}
