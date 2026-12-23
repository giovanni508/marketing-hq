'use client';

import {
  AgentAvatar,
  Badge,
  Button,
  buttonClass,
  EmptyState,
  Field,
  LIGHT_LABEL,
  PageTitle,
  Panel,
  PanelHeader,
  PersonAvatar,
  Select,
  StatusLight,
  TabPanel,
  Tabs,
} from '@hq/ui';
import { ArrowSquareOut, CaretDown, Warning } from '@phosphor-icons/react';
import Link from 'next/link';
import { type ReactNode, useId, useMemo, useState } from 'react';
import { ChangeClaudeAccount, ClaudeAccountLine } from '@/components/account-claude';
import { AutoRefreshOnOpen, RefreshConnectors } from '@/components/aggiorna-connettori';
import { Boundary, SkeletonRows } from '@/components/common';
import { keepFocus } from '@/components/keep-focus';
import { passFocus } from '@/components/pass-focus';
import { useToast } from '@/components/toast';
import { type Query, useDataSource, useQuery } from '@/data/provider';
import type {
  ConnectionsAgentRow,
  ConnectionsMatrix,
  ConnectionsPerson,
  ConnectorView,
  Light,
  WhoCanRun,
  WhoState,
} from '@/data/types';
import { useApp } from '@/lib/app-context';
import {
  CLAUDE_CONNECTORS_URL,
  claudeLinkOf,
  claudeTeamSummary,
  computerLight,
  computerState,
} from '@/lib/collega-claude';
import { ROLE_LABEL, relTime } from '@/lib/fmt';
import { useNow } from '@/lib/hooks';
import { useConnectionsMatrix } from '@/lib/use-matrix';
import { fixPlace, type Mine, mineOf, splitServices, withMyClaude } from './stato';

const OWNER: Record<ConnectorView['ownership'], string> = {
  personal: 'Personale: entri con il tuo login, con i tuoi permessi e i tuoi crediti.',
  agency: 'Dell\u2019agenzia: un account per workspace, con il tetto di spesa deciso dal Capo.',
  app: 'Di HQ Lab: database condiviso e memoria.',
};

export default function ConnessioniPage() {
  const [tab, setTab] = useState('servizi');
  // controllo automatico all'apertura della pagina (qualunque scheda), se l'ultimo ha più di 10 minuti
  const { session } = useApp();
  const userId = session?.userId;
  const nowMs = useNow().getTime();
  const mx = useConnectionsMatrix(null);
  const me = mx.data?.people.find((p) => p.userId === userId) ?? null;
  const mine = useMemo(
    () => (mx.data && userId ? mineOf(mx.data, userId, nowMs) : null),
    [mx.data, userId, nowMs],
  );
  return (
    <>
      <AutoRefreshOnOpen me={me} reload={mx.refresh} />
      <PageTitle
        title="Connessioni"
        subtitle="Cosa funziona e cosa va sistemato. Da qui non passa mai nessuna password o chiave: ognuno collega i suoi servizi sul proprio computer."
      />
      <Tabs
        label="Sezioni delle connessioni"
        value={tab}
        onValueChange={setTab}
        tabs={[
          { value: 'servizi', label: 'Servizi' },
          { value: 'persone', label: 'Persone' },
          { value: 'eseguire', label: 'Chi esegue' },
        ]}
      >
        <TabPanel value="servizi" className="outline-none">
          <ServicesView mx={mx} mine={mine} />
        </TabPanel>
        <TabPanel value="persone" className="outline-none">
          <PeopleView />
        </TabPanel>
        <TabPanel value="eseguire" className="outline-none">
          <WhoView />
        </TabPanel>
      </Tabs>
    </>
  );
}

const LIST = 'divide-y divide-line overflow-hidden rounded-card border border-line bg-surface-3/15';

/** Cosa può fare su un servizio chi guarda. */
interface Gestures {
  /** Collegarlo: tutti tranne chi è in sola lettura. */
  fix: boolean;
  /** Ricontrollarlo: lo fa il suo computer, quindi serve averne uno. */
  test: boolean;
  /** Il computer c'è ma è spento: la prova parte quando si riaccende. */
  computerOff: boolean;
  onDone: () => Promise<unknown>;
}

const NONE: ReadonlyMap<string, number> = new Map();

function ServicesView({ mx, mine }: { mx: Query<ConnectionsMatrix>; mine: Mine | null }) {
  const { workspaceId, role } = useApp();
  const q = useQuery(workspaceId, ['connectors'], (d) => d.listConnectors(workspaceId as string), [
    workspaceId,
  ]);
  // si disegna quando si sa anche cosa aspettano i miei agenti: prima si direbbe «niente da sistemare» senza saperlo
  const known = mine !== null || mx.error !== null;
  return (
    <Boundary
      q={{ ...q, data: known ? q.data : undefined }}
      errorTitle="Non riesco a controllare le connessioni"
      skeleton={<SkeletonRows n={6} h="h-14" />}
    >
      {(raw) => {
        const claude = mine?.claude ?? null;
        const viewer = role === 'viewer';
        const list = withMyClaude(raw, claude);
        const g: Gestures = {
          fix: !viewer,
          test: !viewer && claude?.kind !== 'none',
          computerOff: claude?.kind === 'off',
          onDone: q.refresh,
        };
        const row = (c: ConnectorView) => <Row key={c.id} c={c} g={g} />;
        if (viewer)
          return (
            <section aria-labelledby="servizi-agenzia">
              <h2 id="servizi-agenzia" className="font-display text-xl leading-tight">
                Tu non devi collegare niente
              </h2>
              <p className="mb-3 mt-1 max-w-[65ch] text-sm text-text-dim">
                Sei in sola lettura. Apri un servizio per vedere chi nella squadra lo ha collegato.
              </p>
              <ul className={LIST}>{list.map(row)}</ul>
            </section>
          );
        const needed = mine?.needed ?? NONE;
        const { toFix, ok, off } = splitServices(list, needed);
        return (
          <div className="flex flex-col gap-7">
            {mine ? null : (
              <div
                role="alert"
                className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-card border border-line px-4 py-3 text-sm"
              >
                <p className="min-w-0 flex-1 basis-60">
                  Non riesco a sapere quali servizi aspettano i tuoi agenti: qui sotto può mancare qualcosa.
                </p>
                <Button size="sm" className="max-md:h-11" onClick={mx.reload}>
                  Riprova
                </Button>
              </div>
            )}
            {claude?.kind === 'off' ? (
              <TopLine light="yellow" title="Il tuo computer è spento">
                Gli agenti partono appena lo accendi. Qui sotto vedi com&apos;erano i servizi all&apos;ultimo
                controllo.
              </TopLine>
            ) : claude?.kind === 'paused' ? (
              <TopLine light="yellow" title="Gli agenti sono in pausa">
                {claude.detail}
              </TopLine>
            ) : mine && toFix.length === 0 ? (
              <TopLine light="green" title="Niente da sistemare" />
            ) : null}
            {toFix.length ? (
              <section
                aria-labelledby="da-sistemare"
                className="overflow-hidden rounded-card border border-signal/45 bg-signal/[0.07]"
              >
                <h2 id="da-sistemare" className="px-4 pt-3.5 font-display text-xl leading-tight text-signal">
                  Da sistemare <span className="num">{toFix.length}</span>
                </h2>
                <ul className="divide-y divide-signal/20">
                  {toFix.map((c) => (
                    <FixRow key={c.id} c={c} agents={needed.get(c.id) ?? 0} g={g} />
                  ))}
                </ul>
              </section>
            ) : null}
            {ok.length ? (
              <section aria-labelledby="a-posto">
                <h2 id="a-posto" className="mb-2 font-display text-lg">
                  A posto
                </h2>
                <ul className={LIST}>{ok.map(row)}</ul>
              </section>
            ) : null}
            {off.length ? (
              <section aria-labelledby="non-collegati">
                <h2 id="non-collegati" className="font-display text-lg">
                  Non collegati
                </h2>
                {mine ? (
                  <p className="text-[13px] text-text-dim">
                    {claude?.kind === 'none'
                      ? 'Prima serve il computer: quando è collegato, qui vedi quali ti mancano davvero.'
                      : 'Oggi non servono a nessuno dei tuoi agenti: si collegano quando ti servono.'}
                  </p>
                ) : null}
                <ul className={`mt-2 ${LIST}`}>{off.map(row)}</ul>
              </section>
            ) : null}
            <p className="text-xs text-text-faint">
              Ogni servizio si controlla all&apos;avvio, ogni 15 minuti e prima di ogni lavoro.
            </p>
          </div>
        );
      }}
    </Boundary>
  );
}

/** La prima riga della scheda: come va, in tre parole. */
function TopLine({ light, title, children }: { light: Light; title: string; children?: ReactNode }) {
  return (
    <div role="status" className="flex items-start gap-3">
      <StatusLight light={light} size={14} className="mt-[5px]" />
      <div className="min-w-0">
        <p className="font-display text-xl leading-tight">{title}</p>
        {children ? <p className="mt-1 max-w-[65ch] text-sm text-text-dim">{children}</p> : null}
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ persone e computer (decisione 229, 278)

const PLATFORM = { windows: 'Windows', macos: 'Mac', linux: 'Linux' } as const;

function PeopleView() {
  const q = useConnectionsMatrix(null);
  const now = useNow();
  const { role, session } = useApp();
  return (
    <Boundary
      q={q}
      errorTitle="Non riesco a leggere le connessioni della squadra"
      skeleton={<SkeletonRows n={4} h="h-28" />}
    >
      {(m) => (
        <Panel>
          <PanelHeader title="Persone e computer" aside={<span className="num">{m.people.length}</span>} />
          {role === 'capo' ? <ClaudeSummary people={m.people} nowMs={now.getTime()} /> : null}
          <ul className="flex flex-col divide-y divide-line px-4">
            {m.people.map((p) => (
              <PersonRow
                key={p.userId}
                p={p}
                nowMs={now.getTime()}
                mine={p.userId === session?.userId}
                viewer={role === 'viewer'}
                reload={q.refresh}
              />
            ))}
          </ul>
        </Panel>
      )}
    </Boundary>
  );
}

/** Per il Capo: quante persone hanno collegato Claude e a chi mandare il link della pagina "Collega Claude". */
function ClaudeSummary({ people, nowMs }: { people: ConnectionsPerson[]; nowMs: number }) {
  const s = claudeTeamSummary(people, nowMs);
  return (
    <p
      className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-line px-4 py-2.5 text-sm text-text-dim"
      data-testid="claude-riepilogo"
    >
      <span className={s.toDo.length ? 'text-text' : undefined}>{s.text}</span>
      {s.toDo.length ? (
        <Link
          href="/collega-claude"
          className="inline-flex min-h-6 items-center text-text underline underline-offset-4 max-md:min-h-11"
        >
          Apri la pagina Collega Claude
        </Link>
      ) : null}
    </p>
  );
}

function PersonRow({
  p,
  nowMs,
  mine,
  viewer,
  reload,
}: {
  p: ConnectionsPerson;
  nowMs: number;
  mine: boolean;
  /** Chi guarda è in sola lettura: la pagina Collega Claude non gli serve. */
  viewer: boolean;
  reload: () => void;
}) {
  const linked = p.connectors.filter((c) => c.light !== 'grey');
  const missing = p.connectors.filter((c) => c.light === 'grey');
  const claude = claudeLinkOf(p, nowMs);
  return (
    <li className="grid grid-cols-[minmax(0,1fr)] gap-x-6 gap-y-3 py-4 @2xl:grid-cols-[minmax(0,17rem)_minmax(0,1fr)]">
      <div className="flex items-start gap-3">
        <PersonAvatar name={p.name} color={p.avatarColor} size={36} />
        <div className="min-w-0">
          <p className="text-sm font-semibold [overflow-wrap:anywhere]">{p.name}</p>
          <p className="text-xs text-text-dim">{ROLE_LABEL[p.role]}</p>
          <p className="mt-1.5 flex items-center gap-1.5 text-xs">
            <StatusLight light={claude.light} size={9} />
            <span className="text-text-dim">Claude:</span>
            <span className="font-semibold">{claude.label}</span>
          </p>
          {claude.kind === 'claude_issue' || claude.kind === 'paused' ? (
            <p className="mt-1 text-xs leading-relaxed text-text-dim">{claude.detail}</p>
          ) : null}
          {p.role !== 'viewer' && p.devices.length ? (
            <div className="mt-1">
              <ClaudeAccountLine person={p} compact />
            </div>
          ) : null}
        </div>
      </div>
      <div className="flex min-w-0 flex-col gap-3">
        <div>
          <p className="mb-1 text-xs font-semibold text-text-dim">Computer</p>
          {p.devices.length ? (
            <ul className="flex flex-col gap-1">
              {p.devices.map((d) => (
                <li key={d.id} className="flex flex-wrap items-center gap-x-2 text-sm">
                  <StatusLight light={computerLight(d, nowMs)} size={10} />
                  <span className="min-w-0 [overflow-wrap:anywhere]">{d.name}</span>
                  <span className="text-xs text-text-faint">{PLATFORM[d.platform]}</span>
                  <span className="text-xs text-text-dim">{computerState(d, nowMs)}</span>
                </li>
              ))}
            </ul>
          ) : p.role === 'viewer' ? (
            <p className="text-sm text-text-dim">Non serve: in sola lettura non si fanno partire agenti.</p>
          ) : viewer ? (
            <p className="text-sm text-text-dim">Nessun computer collegato a HQ.</p>
          ) : (
            <p className="text-sm text-text-dim">
              Nessun computer collegato a HQ: va collegato con un comando solo (la pagina{' '}
              <Link href="/collega-claude" className="text-text underline underline-offset-4">
                Collega Claude
              </Link>{' '}
              spiega come).
            </p>
          )}
        </div>
        {/* senza un computer non c'è niente da ricontrollare: la riga qui sopra dice già cosa fare */}
        {mine && p.devices.length ? (
          <>
            <RefreshConnectors me={p} reload={reload} />
            <ChangeClaudeAccount me={p} reload={reload} showLine={false} />
          </>
        ) : null}
        <div>
          <p className="mb-1 text-xs font-semibold text-text-dim">Servizi</p>
          {linked.length ? (
            <ul className="flex flex-wrap gap-x-4 gap-y-1.5">
              {linked.map((c) => (
                <li key={c.id} className="flex min-w-0 flex-wrap items-center gap-1.5 text-sm">
                  <StatusLight light={c.light} size={9} />
                  {c.name}
                  {c.light === 'red' ? <span className="text-xs text-bad">non funziona</span> : null}
                  {c.light === 'yellow' ? <span className="text-xs text-warn">da controllare</span> : null}
                  {c.accountLabel ? (
                    <span className="min-w-0 break-all text-xs text-text-faint">{c.accountLabel}</span>
                  ) : null}
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-text-dim">Ancora niente.</p>
          )}
          {missing.length ? (
            <p className="mt-1.5 max-w-[70ch] text-xs text-text-faint">
              Non collegati: {missing.map((c) => c.name).join(', ')}.
            </p>
          ) : null}
        </div>
      </div>
    </li>
  );
}

// ------------------------------------------------------------------ chi può eseguire cosa

const WHO_UI: Record<WhoState, { light: Light; label: string }> = {
  ready: { light: 'green', label: 'Può partire adesso' },
  device_off: { light: 'yellow', label: 'Computer spento' },
  paused: { light: 'yellow', label: 'In pausa' },
  missing_connectors: { light: 'red', label: 'Manca un connettore' },
  no_device: { light: 'grey', label: 'Nessun computer' },
  not_assigned: { light: 'grey', label: 'Non assegnato' },
  cannot_operate: { light: 'grey', label: 'Sola lettura' },
};

function WhoView() {
  const { workspaceId, clientId: appClientId } = useApp();
  const clients = useQuery(workspaceId, ['clients'], (d) => d.listClients(workspaceId as string), [
    workspaceId,
  ]);
  const [picked, setPicked] = useState<string | null>(null);
  const list = clients.data ?? [];
  const current =
    list.find((c) => c.client.id === picked)?.client.id ??
    list.find((c) => c.client.id === appClientId)?.client.id ??
    list[0]?.client.id ??
    null;
  return (
    <Boundary
      q={clients}
      errorTitle="Non riesco a caricare i clienti"
      skeleton={<SkeletonRows n={4} h="h-24" />}
    >
      {() =>
        current == null ? (
          <EmptyState
            title="Nessun cliente in questo workspace"
            description="Qui si vede chi può far partire ogni agente su un cliente: crea prima un cliente."
            action={
              <Link href="/clienti" className={buttonClass('secondary', 'md', 'max-md:h-11')}>
                Vai ai clienti
              </Link>
            }
          />
        ) : (
          <div className="flex flex-col gap-4">
            <div className="max-w-sm">
              <Field label="Cliente" htmlFor="who-cliente">
                {({ id }) => (
                  <Select id={id} value={current} onChange={(e) => setPicked(e.target.value)}>
                    {list.map((c) => (
                      <option key={c.client.id} value={c.client.id}>
                        {c.client.name}
                      </option>
                    ))}
                  </Select>
                )}
              </Field>
            </div>
            <WhoMatrix clientId={current} slug={list.find((c) => c.client.id === current)?.client.slug} />
          </div>
        )
      }
    </Boundary>
  );
}

/** Stati che non dipendono dall'agente: si dicono una volta sola, non su ogni riga. */
const BLOCKING: WhoState[] = ['cannot_operate', 'not_assigned'];

function WhoMatrix({ clientId, slug }: { clientId: string; slug: string | undefined }) {
  const q = useConnectionsMatrix(clientId);
  const { role } = useApp();
  return (
    <Boundary
      q={q}
      errorTitle="Non riesco a calcolare chi può eseguire cosa"
      skeleton={<SkeletonRows n={5} h="h-24" />}
    >
      {(m) => {
        const on = m.agents.filter((a) => a.enabled);
        const off = m.agents.filter((a) => !a.enabled);
        const blocked = (m.agents[0]?.people ?? []).filter((w) => BLOCKING.includes(w.state));
        const client = m.client?.name ?? 'questo cliente';
        return (
          <div className="flex flex-col gap-4">
            <Panel>
              <PanelHeader
                title={`Agenti accesi su ${client}`}
                aside="Parte da un computer acceso, di una persona assegnata, con i connettori richiesti"
              />
              {blocked.length ? (
                <p className="border-b border-line px-4 py-2.5 text-sm text-text-dim">
                  <span className="text-text">Non possono lanciare agenti su {client}:</span>{' '}
                  {blocked
                    .map(
                      (w) => `${w.name} (${w.state === 'cannot_operate' ? 'sola lettura' : 'non assegnato'})`,
                    )
                    .join(', ')}
                  .{' '}
                  {role === 'capo' ? (
                    <>
                      Le assegnazioni si cambiano da{' '}
                      <Link href="/team" className="text-text underline underline-offset-4">
                        Team
                      </Link>
                      .
                    </>
                  ) : (
                    'Le assegnazioni le cambia il Capo.'
                  )}
                </p>
              ) : null}
              {on.length ? (
                <ul className="flex flex-col divide-y divide-line">
                  {on.map((a) => (
                    <AgentWho key={a.agentSlug} a={a} />
                  ))}
                </ul>
              ) : (
                <div className="flex flex-col items-start gap-2 px-4 py-6 text-sm text-text-dim">
                  <p>
                    Nessun agente è acceso per {client}: si accendono dalla scheda del cliente, sezione
                    Agenti.
                  </p>
                  {slug ? (
                    <Link href={`/clienti/${slug}`} className={buttonClass('secondary', 'sm', 'max-md:h-11')}>
                      Apri la scheda
                    </Link>
                  ) : null}
                </div>
              )}
            </Panel>
            {off.length ? (
              <details className="group">
                <summary className="flex min-h-11 cursor-pointer select-none items-center gap-2 text-sm text-text-dim hover:text-text">
                  <CaretDown size={14} className="transition-transform group-open:rotate-180" aria-hidden />
                  Agenti spenti per questo cliente ({off.length})
                </summary>
                <Panel className="mt-2">
                  <ul className="flex flex-col divide-y divide-line">
                    {off.map((a) => (
                      <AgentWho key={a.agentSlug} a={a} />
                    ))}
                  </ul>
                </Panel>
              </details>
            ) : null}
          </div>
        );
      }}
    </Boundary>
  );
}

function AgentWho({ a }: { a: ConnectionsAgentRow }) {
  const tone: Light = !a.enabled ? 'grey' : a.readyCount > 0 ? 'green' : 'yellow';
  const people = a.people.filter((w) => !BLOCKING.includes(w.state));
  return (
    <li className={`px-4 py-4 ${a.enabled ? '' : 'opacity-75'}`}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
        <AgentAvatar name={a.agentName} color={a.color} size={40} dim={!a.enabled} />
        <h3 className="font-display text-lg leading-tight">{a.agentName}</h3>
        <span className="text-sm text-text-dim">{a.heroName}</span>
        <StatusLight light={tone} size={11} />
        {a.required.map((r) => (
          <Badge key={r.id}>{r.name}</Badge>
        ))}
      </div>
      <p className="mt-1.5 max-w-[75ch] text-sm">{a.summary}</p>
      {a.clientIssues.map((x) => (
        <p key={x} className="mt-1 flex max-w-[75ch] items-start gap-1.5 text-sm text-warn">
          <Warning size={14} className="mt-0.5 shrink-0" aria-hidden />
          {x}
        </p>
      ))}
      {people.length ? (
        <ul className="mt-3 grid gap-x-6 gap-y-2.5 @2xl:grid-cols-2">
          {people.map((w) => (
            <WhoRow key={w.userId} w={w} />
          ))}
        </ul>
      ) : null}
    </li>
  );
}

function WhoRow({ w }: { w: WhoCanRun }) {
  const ui = WHO_UI[w.state];
  return (
    <li className="flex items-start gap-2.5">
      <span className="mt-1">
        <StatusLight light={ui.light} size={10} />
      </span>
      <div className="min-w-0">
        <p className="text-sm">
          <span className="font-semibold">{w.name}</span>
          <span className="text-text-dim">: {ui.label}</span>
        </p>
        {w.state === 'ready' ? null : (
          <p className="text-xs leading-relaxed text-text-dim">
            {/* la frase comune cita il comando del terminale: qui si dice dove si fa */}
            {w.state === 'no_device' ? 'Deve ancora collegarlo dalla pagina Collega Claude.' : w.message}
          </p>
        )}
      </div>
    </li>
  );
}

function useTest(c: ConnectorView, g: Gestures) {
  const ds = useDataSource();
  const toast = useToast();
  const { workspaceId } = useApp();
  const [busy, setBusy] = useState(false);
  async function test() {
    if (!workspaceId) return;
    const refocus = keepFocus();
    setBusy(true);
    try {
      const r = await ds.testConnector(workspaceId, c.id);
      // la prova vera la fa il computer: se la spia è ancora quella di prima non c'è un esito da annunciare
      if (r.lastCheckedAt !== c.lastCheckedAt || r.light !== c.light)
        toast(`${c.name}: ${LIGHT_LABEL[r.light].toLowerCase()}.`, r.light === 'green' ? 'ok' : 'info');
      else
        toast(
          g.computerOff
            ? `${c.name}: lo ricontrolla il tuo computer appena lo accendi.`
            : `${c.name}: lo sta ricontrollando il tuo computer. La spia cambia da sola.`,
          'info',
        );
      await g.onDone();
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Non sono riuscito a ricontrollarlo: riprova.', 'error');
    } finally {
      setBusy(false);
      refocus();
      // da «Da sistemare» può passare ad «A posto»: il fuoco segue il servizio nella riga nuova
      passFocus(() => document.querySelector<HTMLElement>(`[data-servizio="${CSS.escape(c.id)}"]`));
    }
  }
  return { busy, test };
}

/** Il pulsante che porta dove il servizio si sistema; `null` se basta ricontrollarlo. */
function FixLink({ c, primary }: { c: ConnectorView; primary?: boolean }) {
  const place = fixPlace(c);
  if (!place) return null;
  const cls = buttonClass(primary ? 'primary' : 'secondary', 'sm', 'max-md:h-11');
  return place === 'collega' ? (
    <Link href={c.id === 'google-drive' ? '/collega-claude#google-drive' : '/collega-claude'} className={cls}>
      Apri Collega Claude
    </Link>
  ) : (
    <a href={CLAUDE_CONNECTORS_URL} target="_blank" rel="noopener noreferrer" className={cls}>
      Collega su claude.ai
      <ArrowSquareOut size={13} aria-hidden />
      <span className="sr-only">(si apre in una nuova scheda)</span>
    </a>
  );
}

function TestButton({
  c,
  g,
  variant,
}: {
  c: ConnectorView;
  g: Gestures;
  variant: 'primary' | 'secondary' | 'ghost';
}) {
  const { busy, test } = useTest(c, g);
  return (
    <Button
      size="sm"
      variant={variant}
      className="max-md:h-11"
      onClick={test}
      busy={busy}
      aria-label={`Ricontrolla ${c.name}`}
    >
      {busy ? 'Controllo…' : 'Ricontrolla'}
    </Button>
  );
}

function FixRow({ c, agents, g }: { c: ConnectorView; agents: number; g: Gestures }) {
  const [open, setOpen] = useState(false);
  const panel = useId();
  const why = c.accountMismatch
    ? (c.detail ?? 'È collegato un account diverso da quello atteso.')
    : c.light === 'grey' && c.id !== 'claude'
      ? `Non collegato: ${agents === 1 ? 'un agente lo aspetta' : `${agents} agenti lo aspettano`}.`
      : (c.detail ?? LIGHT_LABEL[c.light]);
  const linked = fixPlace(c) != null;
  return (
    <li className="px-4 py-3">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2.5">
        <StatusLight light={c.light} size={12} />
        <div className="min-w-0 flex-1 basis-52">
          <h3 className="text-[15px] font-semibold">{c.name}</h3>
          <p className="text-[13px] text-text-dim [overflow-wrap:anywhere]">{why}</p>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <FixLink c={c} primary />
          {g.test ? <TestButton c={c} g={g} variant={linked ? 'ghost' : 'primary'} /> : null}
          <button
            type="button"
            aria-expanded={open}
            aria-controls={panel}
            aria-label={`Dettagli di ${c.name}`}
            data-servizio={c.id}
            onClick={() => setOpen((o) => !o)}
            className="grid h-8 w-8 place-items-center rounded-ctl text-text-dim hover:bg-surface-3/50 hover:text-text max-md:h-11 max-md:w-11"
          >
            <CaretDown
              size={14}
              aria-hidden
              className={`transition-transform duration-200 motion-reduce:transition-none ${open ? 'rotate-180' : ''}`}
            />
          </button>
        </div>
      </div>
      {open ? <Detail id={panel} c={c} said={why} /> : null}
    </li>
  );
}

function Row({ c, g }: { c: ConnectorView; g: Gestures }) {
  const [open, setOpen] = useState(false);
  const panel = useId();
  return (
    <li>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={panel}
        data-servizio={c.id}
        onClick={() => setOpen((o) => !o)}
        className="flex min-h-12 w-full items-center gap-3 px-4 py-2 text-left transition-colors hover:bg-surface-3/40 focus-visible:-outline-offset-2"
      >
        <StatusLight light={c.light} size={11} />
        <span className="shrink-0 text-sm font-semibold">{c.name}</span>
        <span className="min-w-0 flex-1 truncate text-right text-xs text-text-dim">{c.accountLabel}</span>
        <CaretDown
          size={14}
          aria-hidden
          className={`shrink-0 text-text-dim transition-transform duration-200 motion-reduce:transition-none ${open ? 'rotate-180' : ''}`}
        />
      </button>
      {open ? (
        <div className="px-4 pb-4">
          <Detail id={panel} c={c} />
          <div className="mt-3 flex flex-wrap gap-2 empty:hidden">
            {g.fix && c.light === 'grey' ? <FixLink c={c} /> : null}
            {g.test ? <TestButton c={c} g={g} variant={c.light === 'grey' ? 'ghost' : 'secondary'} /> : null}
          </div>
        </div>
      ) : null}
    </li>
  );
}

/** `said`: la frase già scritta nella riga, che qui non si ripete. */
function Detail({ id, c, said }: { id: string; c: ConnectorView; said?: string }) {
  const now = useNow();
  const people = useId();
  const reach = useId();
  const state = LIGHT_LABEL[c.light];
  const detail = c.detail && c.detail !== said && c.detail !== state ? c.detail : null;
  return (
    <div id={id} className="mt-2 grid gap-4 text-[13px] @xl:grid-cols-2">
      <div className="flex min-w-0 flex-col gap-1 text-text-dim">
        <p className="text-text">
          {c.service}, {state.toLowerCase()}
        </p>
        {detail ? (
          <p className={c.accountMismatch ? 'text-warn' : undefined}>
            {c.accountMismatch ? <Warning size={13} className="mr-1 inline" aria-hidden /> : null}
            {detail}
          </p>
        ) : null}
        {c.accountLabel ? <p className="break-words">{c.accountLabel}</p> : null}
        {c.expectedAccount ? <p>Atteso: {c.expectedAccount}</p> : null}
        {c.lastCheckedAt ? (
          <p className="num">
            Controllato {relTime(c.lastCheckedAt, now)}
            {c.latencyMs != null ? `, ha risposto in ${c.latencyMs} ms` : ''}
          </p>
        ) : null}
        <p>{OWNER[c.ownership]}</p>
      </div>
      {c.people.length || c.reach.length ? (
        <div className="flex min-w-0 flex-col gap-3">
          {c.people.length ? (
            <div>
              <p id={people} className="mb-1 text-xs font-semibold text-text-dim">
                Persone
              </p>
              <ul aria-labelledby={people} className="flex flex-col gap-1">
                {c.people.map((p) => (
                  <li key={p.name} className="flex flex-wrap items-center gap-x-2">
                    <StatusLight light={p.light} size={9} />
                    <span className="min-w-0 [overflow-wrap:anywhere]">{p.name}</span>
                    <span className="min-w-0 text-xs text-text-faint [overflow-wrap:anywhere]">
                      {p.accountLabel ?? 'non collegato'}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          {c.reach.length ? (
            <div>
              <p id={reach} className="mb-1 text-xs font-semibold text-text-dim">
                Accesso
              </p>
              <ul aria-labelledby={reach} className="flex flex-col gap-0.5 text-text-dim">
                {c.reach.map((r) => (
                  <li key={r}>{r}</li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
