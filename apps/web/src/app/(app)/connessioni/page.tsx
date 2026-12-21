'use client';

import {
  Badge,
  Button,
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
import { CaretDown, Warning } from '@phosphor-icons/react';
import Link from 'next/link';
import { useState } from 'react';
import { ChangeClaudeAccount, ClaudeAccountLine } from '@/components/account-claude';
import { AutoRefreshOnOpen, RefreshConnectors } from '@/components/aggiorna-connettori';
import { Boundary, SkeletonRows } from '@/components/common';
import { useToast } from '@/components/toast';
import { WorkOrb } from '@/components/work-orb';
import { useDataSource, useQuery } from '@/data/provider';
import type {
  ConnectionsAgentRow,
  ConnectionsPerson,
  ConnectorView,
  Light,
  WhoCanRun,
  WhoState,
} from '@/data/types';
import { useApp } from '@/lib/app-context';
import { claudeLinkOf, claudeTeamSummary } from '@/lib/collega-claude';
import { offFor } from '@/lib/connections-matrix';
import { ROLE_LABEL, relTime } from '@/lib/fmt';
import { useNow } from '@/lib/hooks';
import { useConnectionsMatrix } from '@/lib/use-matrix';

const GROUPS: { key: ConnectorView['ownership']; title: string; text: string }[] = [
  {
    key: 'personal',
    title: 'Personali',
    text: 'Ognuno entra con il proprio login e usa i propri crediti: valgono i permessi che hai già in Claude, Drive, Meta Business Manager e GHL, e il tuo account di ElevenLabs, MuAPI e Higgsfield.',
  },
  {
    key: 'agency',
    title: 'Dell\u2019agenzia',
    text: 'Un unico account per workspace: crediti in un solo posto, tetto di spesa deciso dal Capo.',
  },
  { key: 'app', title: 'Dell\u2019app', text: 'Infrastruttura di HQ Lab: database condiviso e memoria.' },
];

export default function ConnessioniPage() {
  const [tab, setTab] = useState('servizi');
  // controllo automatico all'apertura della pagina (qualunque scheda), se l'ultimo ha più di 10 minuti
  const { session } = useApp();
  const mx = useConnectionsMatrix(null);
  const me = mx.data?.people.find((p) => p.userId === session?.userId) ?? null;
  return (
    <>
      <AutoRefreshOnOpen me={me} reload={mx.reload} />
      <PageTitle
        title="Connessioni"
        subtitle="Cosa è collegato da ognuno e chi può far partire ogni agente. Da qui non passa mai nessuna password o chiave: ognuno collega i suoi servizi sul proprio computer."
        color="#86eadb"
      />
      <Tabs
        label="Sezioni delle connessioni"
        value={tab}
        onValueChange={setTab}
        tabs={[
          { value: 'servizi', label: 'Servizi' },
          { value: 'persone', label: 'Persone e computer' },
          { value: 'eseguire', label: 'Chi può eseguire cosa' },
        ]}
      >
        <TabPanel value="servizi" className="outline-none">
          <ServicesView />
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

function ServicesView() {
  const { workspaceId } = useApp();
  const q = useQuery(workspaceId, ['connectors'], (d) => d.listConnectors(workspaceId as string), [
    workspaceId,
  ]);
  return (
    <Boundary
      q={q}
      errorTitle="Non riesco a controllare le connessioni"
      skeleton={<SkeletonRows n={6} h="h-16" />}
    >
      {(list) => (
        <div className="flex flex-col gap-6">
          <p className="max-w-[70ch] text-sm text-text-dim">
            Lo stato di ogni servizio, controllato all&apos;avvio, ogni 15 minuti e prima di ogni run.
          </p>
          {/* un gruppo senza servizi non si mostra (oggi nessun servizio è dell'agenzia: decisione 410) */}
          {GROUPS.filter((g) => list.some((c) => c.ownership === g.key)).map((g) => (
            <section key={g.key} aria-labelledby={`g-${g.key}`}>
              <h2 id={`g-${g.key}`} className="font-display text-xl">
                {g.title}
              </h2>
              <p className="mb-2.5 mt-1 max-w-[70ch] text-sm text-text-dim">{g.text}</p>
              <Panel>
                <ul className="flex flex-col divide-y divide-line">
                  {list
                    .filter((c) => c.ownership === g.key)
                    .map((c) => (
                      <Row key={c.id} c={c} onDone={q.reload} />
                    ))}
                </ul>
              </Panel>
            </section>
          ))}
        </div>
      )}
    </Boundary>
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
                reload={q.reload}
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
        <Link href="/collega-claude" className="text-text underline underline-offset-4">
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
  reload,
}: {
  p: ConnectionsPerson;
  nowMs: number;
  mine: boolean;
  reload: () => void;
}) {
  const linked = p.connectors.filter((c) => c.light !== 'grey');
  const missing = p.connectors.filter((c) => c.light === 'grey');
  const claude = claudeLinkOf(p, nowMs);
  return (
    <li className="grid gap-x-6 gap-y-3 py-4 lg:grid-cols-[minmax(0,15rem)_minmax(0,1fr)]">
      <div className="flex items-start gap-3">
        <PersonAvatar name={p.name} color={p.avatarColor} size={36} />
        <div className="min-w-0">
          <p className="truncate text-sm font-semibold">{p.name}</p>
          <p className="text-xs text-text-dim">{ROLE_LABEL[p.role]}</p>
          <p className="mt-1.5 flex items-center gap-1.5 text-xs" title={claude.detail}>
            <StatusLight light={claude.light} size={9} />
            <span className="text-text-dim">Claude:</span>
            <span className="font-semibold">{claude.label}</span>
          </p>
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
                  <StatusLight light={d.online ? 'green' : 'grey'} size={10} />
                  <span>{d.name}</span>
                  <span className="text-xs text-text-faint">{PLATFORM[d.platform]}</span>
                  <span className="text-xs text-text-dim">
                    {d.online ? 'Acceso' : `Spento da ${offFor(d.lastSeenAt, nowMs)}`}
                  </span>
                </li>
              ))}
            </ul>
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
        {mine ? <RefreshConnectors me={p} reload={reload} /> : null}
        {mine && p.devices.length ? <ChangeClaudeAccount me={p} reload={reload} showLine={false} /> : null}
        <div>
          <p className="mb-1 text-xs font-semibold text-text-dim">Collegato</p>
          {linked.length ? (
            <ul className="flex flex-wrap gap-x-4 gap-y-1.5">
              {linked.map((c) => (
                <li key={c.id} className="flex items-center gap-1.5 text-sm">
                  <StatusLight light={c.light} size={9} />
                  {c.name}
                  {c.accountLabel ? <span className="text-xs text-text-faint">{c.accountLabel}</span> : null}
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
              <Link href="/clienti" className="text-sm text-text underline underline-offset-4">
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
            <WhoMatrix clientId={current} />
          </div>
        )
      }
    </Boundary>
  );
}

/** Stati che non dipendono dall'agente: si dicono una volta sola, non su ogni riga. */
const BLOCKING: WhoState[] = ['cannot_operate', 'not_assigned'];

function WhoMatrix({ clientId }: { clientId: string }) {
  const q = useConnectionsMatrix(clientId);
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
                  . Le assegnazioni si cambiano da Team.
                </p>
              ) : null}
              {on.length ? (
                <ul className="flex flex-col divide-y divide-line">
                  {on.map((a) => (
                    <AgentWho key={a.agentSlug} a={a} />
                  ))}
                </ul>
              ) : (
                <p className="px-4 py-6 text-sm text-text-dim">
                  Nessun agente è acceso per {client}: si accendono dalla scheda del cliente, sezione Agenti.
                </p>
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
        <StatusLight light={tone} size={12} />
        <h3 className="font-display text-lg leading-tight" style={{ color: a.color }}>
          {a.heroName}
        </h3>
        <span className="text-sm text-text-dim">{a.agentName}</span>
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
        <ul className="mt-3 grid gap-x-6 gap-y-2.5 md:grid-cols-2">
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
        {w.state === 'ready' ? null : <p className="text-xs leading-relaxed text-text-dim">{w.message}</p>}
      </div>
    </li>
  );
}

function Row({ c, onDone }: { c: ConnectorView; onDone: () => void }) {
  const ds = useDataSource();
  const toast = useToast();
  const now = useNow();
  const { workspaceId } = useApp();
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);

  async function test() {
    if (!workspaceId) return;
    setBusy(true);
    try {
      const r = await ds.testConnector(workspaceId, c.id);
      toast(`${c.name}: ${LIGHT_LABEL[r.light].toLowerCase()}.`, r.light === 'green' ? 'ok' : 'info');
      onDone();
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Test non riuscito.', 'error');
    } finally {
      setBusy(false);
    }
  }
  const expandable = c.people.length > 0 || c.reach.length > 0;
  return (
    <li className="px-4 py-3">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <StatusLight light={c.light} size={12} />
        <div className="min-w-0 flex-1 basis-48">
          <p className="text-sm font-semibold">
            {c.name} <span className="font-normal text-text-faint">{c.service}</span>
          </p>
          <p className="text-xs text-text-dim">
            {LIGHT_LABEL[c.light]}
            {c.accountLabel ? ` · ${c.accountLabel}` : ''}
            {c.latencyMs != null ? ` · ${c.latencyMs} ms` : ''}
            {c.lastCheckedAt ? ` · testato ${relTime(c.lastCheckedAt, now)}` : ''}
          </p>
          {c.detail ? (
            <p className={`mt-0.5 text-xs ${c.accountMismatch ? 'text-warn' : 'text-text-faint'}`}>
              {c.accountMismatch ? <Warning size={12} className="mr-1 inline" aria-hidden /> : null}
              {c.detail}
            </p>
          ) : null}
        </div>
        {c.expectedAccount ? <Badge>Atteso: {c.expectedAccount}</Badge> : null}
        <Button size="sm" onClick={test} disabled={busy}>
          {busy ? <WorkOrb /> : null}
          {busy ? 'Controllo…' : 'Testa'}
        </Button>
        {expandable ? (
          <button
            type="button"
            aria-expanded={open}
            aria-label={`Dettagli di ${c.name}`}
            onClick={() => setOpen((o) => !o)}
            className="grid h-8 w-8 place-items-center rounded-ink text-text-dim hover:bg-surface-2 hover:text-text max-md:h-11 max-md:w-11"
          >
            <CaretDown size={14} className={`transition-transform ${open ? 'rotate-180' : ''}`} aria-hidden />
          </button>
        ) : null}
      </div>
      {open ? (
        <div className="mt-3 grid gap-4 rounded-ink border border-line bg-cave-deep p-3 text-sm sm:grid-cols-2">
          <div>
            <p className="mb-1.5 text-xs font-semibold text-text-dim">Persone</p>
            <ul className="flex flex-col gap-1.5">
              {c.people.map((p) => (
                <li key={p.name} className="flex items-center gap-2 text-xs">
                  <StatusLight light={p.light} size={9} />
                  {p.name}
                  <span className="text-text-faint">{p.accountLabel ?? 'non collegato'}</span>
                </li>
              ))}
            </ul>
          </div>
          {c.reach.length ? (
            <div>
              <p className="mb-1.5 text-xs font-semibold text-text-dim">Accesso</p>
              <ul className="flex flex-col gap-1 text-xs text-text-dim">
                {c.reach.map((r) => (
                  <li key={r}>{r}</li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>
      ) : null}
    </li>
  );
}
