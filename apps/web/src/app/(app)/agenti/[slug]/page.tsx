'use client';

import type { JsonObject } from '@hq/core/browser';
import {
  AgentAvatar,
  Badge,
  Balloon,
  Button,
  Meter,
  Panel,
  PanelHeader,
  StatusLight,
  Toggle,
  toneStyle,
} from '@hq/ui';
import { ChatCircleDots, Lock, Play } from '@phosphor-icons/react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useState } from 'react';
import { stateLabel } from '@/components/cave/hud';
import { Boundary, LevelBadge, SkeletonRows } from '@/components/common';
import { LaunchSheet } from '@/components/launch-sheet';
import { AutomationsOff } from '@/components/lavori-automatici';
import { SchemaForm, validateOptions } from '@/components/schema-form';
import { useDock } from '@/components/shell/dock-context';
import { useToast } from '@/components/toast';
import { WorkOrb } from '@/components/work-orb';
import { automationsOf } from '@/data/agent-manifests';
import { useDataSource, useQuery } from '@/data/provider';
import type { AgentDetail } from '@/data/types';
import { useApp } from '@/lib/app-context';
import { dateTime, duration, eur, num, PHASE_LABEL, relTime, TIER_LABEL } from '@/lib/fmt';
import { useNow } from '@/lib/hooks';
import { inkOf } from '@/lib/ink';
import { saveSwitch, switchFailedText } from '@/lib/interruttori';
import { nextText, waitsForSwitch } from '@/lib/lavori-automatici';
import { ghlReadsText } from '@/lib/letture-ghl';
import { runStatusOf } from '@/lib/run-status';

export default function PostazionePage() {
  const { slug } = useParams<{ slug: string }>();
  const { workspaceId, clientId } = useApp();
  const q = useQuery(
    workspaceId,
    ['agents', 'runs', 'clients', 'connectors', 'drafts', 'settings'],
    (d) => d.getAgentDetail(workspaceId as string, slug, clientId),
    [workspaceId, slug, clientId],
  );
  return (
    <Boundary
      q={q}
      errorTitle="Non riesco ad aprire la postazione"
      skeleton={<SkeletonRows n={3} h="h-40" />}
    >
      {(d) => <Postazione d={d} refresh={q.refresh} />}
    </Boundary>
  );
}

function Postazione({ d, refresh }: { d: AgentDetail; refresh: () => Promise<boolean> }) {
  const e = d.station.entry;
  const ghlReads = ghlReadsText(automationsOf(e.slug));
  const now = useNow();
  const dock = useDock();
  const { workspaceId, clientId } = useApp();
  const [launching, setLaunching] = useState(false);
  const clients = useQuery(workspaceId, ['clients'], (ds) => ds.listClients(workspaceId as string), [
    workspaceId,
  ]);
  const clientName = clients.data?.find((c) => c.client.id === clientId)?.client.name ?? null;
  const blocked = d.launchBlockers.length > 0;
  // cambiato cliente in alto, per un attimo si vede ancora quello di prima: intanto non si lancia e non si salva niente
  const changing = d.clientId !== clientId;
  const s = d.station;

  const state = !s.available ? 'In arrivo' : s.queued ? 'In coda' : stateLabel(s);

  return (
    <>
      <header className="mb-6 flex flex-col gap-4">
        <div className="flex flex-wrap items-center gap-x-5 gap-y-4">
          <AgentAvatar
            name={e.name}
            color={e.color}
            size={76}
            dim={!s.available}
            live={s.available && s.state === 'working'}
          />
          <div className="min-w-0 flex-1 basis-52">
            <h1 className="font-display text-[1.7rem] leading-[1.08] text-text sm:text-[2.1rem]">{e.name}</h1>
            <p className="mt-1.5 text-sm text-text-dim">
              {e.role}. In chat si chiama <span style={{ color: inkOf(e.color) }}>{e.hero.name}</span>.
            </p>
          </div>
          <div className="flex items-center gap-2 max-sm:w-full">
            <Button
              variant="agent"
              size="lg"
              className="max-sm:flex-1"
              style={{ background: blocked ? undefined : e.color }}
              disabled={blocked || changing}
              aria-describedby={blocked ? 'blocchi' : undefined}
              onClick={() => setLaunching(true)}
            >
              {blocked ? (
                <Lock size={18} weight="bold" aria-hidden />
              ) : (
                <Play size={18} weight="fill" aria-hidden />
              )}
              {blocked ? 'Lancia bloccato' : clientId ? 'Lancia sul cliente' : 'Lancia'}
            </Button>
            {s.available ? (
              <Button
                size="lg"
                aria-label={`Scrivi a ${e.hero.name} in chat`}
                onClick={() => dock.mention(`@${e.hero.name} `)}
              >
                <ChatCircleDots size={20} aria-hidden />
                Scrivi
              </Button>
            ) : null}
          </div>
        </div>

        {s.available ? (
          <div className="panel tone flex flex-col gap-3 p-4" style={toneStyle(e.color, 20)}>
            <div className="flex flex-wrap items-center gap-2.5 text-sm">
              <Badge color={s.state === 'error' ? 'var(--color-bad)' : e.color}>{state}</Badge>
              {s.pendingApprovals > 0 ? (
                <Link
                  href="/approvazioni"
                  className="font-semibold text-signal underline-offset-4 hover:underline"
                >
                  {s.pendingApprovals === 1
                    ? '1 consegna aspetta il tuo ok'
                    : `${s.pendingApprovals} consegne aspettano il tuo ok`}
                </Link>
              ) : null}
            </div>
            {/* quante consegne aspettano l'ok è già scritto qui sopra: la frase che lo ripete non serve */}
            {s.message && !(s.state === 'waiting' && s.pendingApprovals > 0 && !s.queued) ? (
              <Balloon className="max-w-xl" accent={e.color} tail={false}>
                {s.message}
              </Balloon>
            ) : (
              <p className="text-sm text-text-dim">
                {s.lastDelivery
                  ? `Ultima consegna: ${s.lastDelivery.title}, ${relTime(s.lastDelivery.at, now)}.`
                  : 'Non ha ancora consegnato niente. Lancialo, oppure scrivigli in chat cosa ti serve.'}
              </p>
            )}
            {s.state === 'working' && s.progress != null ? (
              <div className="flex items-center gap-3">
                <Meter value={s.progress} max={1} color={e.color} label={`Avanzamento di ${e.name}`} />
                <span className="num text-xs text-text-dim">{Math.round(s.progress * 100)}%</span>
              </div>
            ) : null}
          </div>
        ) : null}

        {blocked ? (
          <ul
            id="blocchi"
            className="flex flex-col gap-1.5 rounded-card border border-bad/50 bg-bad-surface p-4 text-sm text-bad-text"
            aria-label="Perché il lancio è bloccato"
          >
            {d.launchBlockers.map((b) => (
              <li key={b} className="flex gap-2">
                <Lock size={15} className="mt-0.5 shrink-0" aria-hidden />
                {b}
              </li>
            ))}
            {d.connectors.some((c) => c.required && c.light === 'grey') ? (
              <li>
                <Link href="/connessioni" className="font-semibold underline underline-offset-4">
                  Collega il connettore da Connessioni
                </Link>
              </li>
            ) : null}
          </ul>
        ) : null}
        <LaunchSheet
          d={d}
          clientName={clientName}
          open={launching && !blocked && !changing}
          onClose={() => setLaunching(false)}
        />
      </header>

      <div className="grid grid-cols-1 gap-4 @3xl:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]">
        <div className="flex min-w-0 flex-col gap-4">
          <AutomationsPanel key={d.clientId} d={d} changing={changing} refresh={refresh} />
          <RunsPanel d={d} />
        </div>
        <div className="flex min-w-0 flex-col gap-4">
          <Panel>
            <PanelHeader title="Cosa gli serve" />
            <ul className="flex flex-col divide-y divide-line px-4">
              {d.connectors.length === 0 ? (
                <li className="py-3 text-sm text-text-dim">Questo agente non usa servizi esterni.</li>
              ) : null}
              {d.connectors.map((c) => (
                <li key={c.id} className="flex items-center gap-3 py-2.5 text-sm">
                  <StatusLight light={c.light} />
                  <span className="min-w-0 flex-1">
                    <span className="font-medium">{c.name}</span>{' '}
                    <span className="text-xs text-text-faint">
                      {c.required ? 'obbligatorio' : 'facoltativo'}
                    </span>
                    {c.reason ? <span className="block text-xs text-text-dim">{c.reason}</span> : null}
                    {c.id === 'ghl' && ghlReads ? (
                      <span className="block text-xs text-text-dim">{ghlReads}</span>
                    ) : null}
                  </span>
                </li>
              ))}
            </ul>
          </Panel>
          <OptionsPanel key={`${e.slug} ${d.clientId}`} d={d} changing={changing} refresh={refresh} />
          <Panel>
            <PanelHeader title="Voto e consumo" />
            <div className="flex flex-col gap-4 p-4">
              <p className="flex items-baseline gap-2.5">
                <span className="num font-display text-4xl" style={{ color: inkOf(e.color) }}>
                  {d.score.average != null ? num(d.score.average, 1) : 'n.d.'}
                </span>
                <span className="text-sm text-text-dim">
                  {d.score.average != null
                    ? `su 5, media di ${d.score.count} ${d.score.count === 1 ? 'lavoro valutato' : 'lavori valutati'} da Alfred`
                    : 'nessun lavoro valutato'}
                </span>
              </p>
              <UsageTable d={d} />
              <p className="text-xs text-text-faint">
                Modelli scelti: bozza {TIER_LABEL[e.models.draft]}, autocritica{' '}
                {e.models.critique ? TIER_LABEL[e.models.critique] : 'nessuna'}, casi difficili{' '}
                {TIER_LABEL[e.models.escalation]}, compiti leggeri {TIER_LABEL[e.models.light]}.
              </p>
            </div>
          </Panel>
          <Panel>
            <PanelHeader title="Le sue istruzioni" aside={<span>versione {d.prompt.version}</span>} />
            <details className="group p-4">
              <summary className="cursor-pointer text-sm font-medium text-text-dim hover:text-text">
                Mostra il testo
              </summary>
              <pre className="mt-3 max-h-80 overflow-auto whitespace-pre-wrap rounded-ctl border border-line bg-cave-deep/70 p-3 font-sans text-[13px] leading-relaxed text-text-dim">
                {d.prompt.text}
              </pre>
            </details>
          </Panel>
        </div>
      </div>
    </>
  );
}

function RunsPanel({ d }: { d: AgentDetail }) {
  const now = useNow();
  return (
    <Panel>
      <PanelHeader title="Ultimi lavori" />
      {d.runs.length === 0 ? (
        <p className="p-4 text-sm text-text-dim">
          Ancora nessun lavoro. Lancia l&rsquo;agente per vedere qui il primo risultato.
        </p>
      ) : (
        <ul className="flex flex-col divide-y divide-line px-4">
          {d.runs.map((r) => {
            const st = runStatusOf(r.run);
            return (
              <li key={r.run.id}>
                <Link
                  href={`/live/${r.run.id}`}
                  className="-mx-2 flex min-h-11 items-center gap-3 rounded-ctl px-2 py-2.5 text-sm transition-colors hover:bg-surface-3/40"
                >
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium text-text">
                      {r.client?.name ?? 'Tutta l’agenzia'}
                    </span>
                    <span className="block text-xs text-text-faint">
                      {relTime(r.run.createdAt, now)},{' '}
                      {r.run.launchedBy ? `chiesto da ${r.launcherName}` : 'partito da solo'}
                      {r.run.durationMs ? `, durato ${duration(r.run.durationMs)}` : ''}
                    </span>
                  </span>
                  {r.run.score ? (
                    <span className="num text-xs text-text-dim">{num(r.run.score, 1)} su 5</span>
                  ) : null}
                  <Badge color={st.color}>{st.label}</Badge>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </Panel>
  );
}

function OptionsPanel({
  d,
  changing,
  refresh,
}: {
  d: AgentDetail;
  changing: boolean;
  refresh: () => Promise<boolean>;
}) {
  const ds = useDataSource();
  const toast = useToast();
  const { workspaceId } = useApp();
  // ciò che si sta scrivendo resta anche se intanto la pagina si aggiorna da sola
  const [draft, setDraft] = useState<JsonObject | null>(null);
  const values = draft ?? d.optionValues;
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const dirty = draft !== null && JSON.stringify(draft) !== JSON.stringify(d.optionValues);

  async function save() {
    const errs = validateOptions(d.optionsSchema, values);
    setErrors(errs);
    if (Object.keys(errs).length || !workspaceId) return;
    setSaving(true);
    try {
      await ds.saveAgentOptions(workspaceId, d.station.entry.slug, values, d.clientId);
      await refresh();
      setDraft(null);
      toast('Opzioni salvate.', 'ok');
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Salvataggio non riuscito.', 'error');
    } finally {
      setSaving(false);
    }
  }
  return (
    <Panel>
      <PanelHeader title="Come lavora" aside={<span>vale per ogni lavoro</span>} />
      <form
        noValidate
        className="flex flex-col gap-4 p-4"
        onSubmit={(ev) => {
          ev.preventDefault();
          void save();
        }}
      >
        <SchemaForm
          schema={d.optionsSchema}
          values={values}
          onChange={setDraft}
          errors={errors}
          disabled={!d.canEditOptions || changing || saving}
          color={d.station.entry.color}
        />
        {Object.keys(errors).length ? (
          <p role="alert" className="text-sm text-bad">
            Correggi i campi segnalati e riprova.
          </p>
        ) : null}
        <div className="flex items-center gap-3">
          <Button
            type="submit"
            variant="primary"
            disabled={!d.canEditOptions || changing || saving || !dirty}
          >
            {saving ? <WorkOrb /> : null}
            {saving ? 'Salvo…' : 'Salva le opzioni'}
          </Button>
          {!d.canEditOptions ? (
            <span className="text-xs text-text-faint">Il ruolo Viewer è di sola lettura.</span>
          ) : dirty ? (
            <span className="text-xs text-warn">Modifiche non salvate</span>
          ) : null}
        </div>
      </form>
    </Panel>
  );
}

function AutomationsPanel({
  d,
  changing,
  refresh,
}: {
  d: AgentDetail;
  changing: boolean;
  refresh: () => Promise<boolean>;
}) {
  const ds = useDataSource();
  const toast = useToast();
  const now = useNow();
  const { workspaceId } = useApp();
  const e = d.station.entry;
  const clientId = d.clientId;
  const can = d.canToggle;
  return (
    <Panel>
      <PanelHeader
        title="Cosa sa fare"
        aside={
          <span className="text-right">
            {clientId
              ? 'accendi o spegni per il cliente scelto'
              : 'scegli un cliente per accendere o spegnere'}
          </span>
        }
      />
      {d.automationsOn || !d.automations.some(waitsForSwitch) ? null : (
        <AutomationsOff className="px-4 pt-3" />
      )}
      <ul className="flex flex-col divide-y divide-line px-4">
        {d.automations.map((a) => (
          <li key={a.automation.id} className="flex items-start gap-3 py-3">
            <div className="min-w-0 flex-1">
              <p className="text-sm font-medium">{a.automation.name}</p>
              <p className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-text-faint">
                {a.automation.when}
                <LevelBadge level={a.automation.level} />
                {a.automation.phase1 !== 'active' ? <Badge>In arrivo</Badge> : null}
              </p>
              <p className="mt-1 text-xs text-text-dim">
                Ultima volta:{' '}
                {a.lastRun
                  ? `${relTime(a.lastRun.createdAt, now)} (${runStatusOf(a.lastRun).label.toLowerCase()})`
                  : 'mai'}
                . Prossima:{' '}
                {nextText(a, { automations: d.automationsOn, clientPlans: d.clientPlansOn }, dateTime)}
              </p>
            </div>
            <Toggle
              label={`${a.automation.name}: ${a.enabledForClient ? 'accesa' : 'spenta'}${clientId ? '' : ' (seleziona un cliente)'}`}
              checked={!!a.enabledForClient}
              color={e.color}
              disabled={!clientId || changing || !can || a.automation.phase1 !== 'active'}
              onCheckedChange={(v) => {
                if (!workspaceId || !clientId) return false;
                return saveSwitch({
                  save: () => ds.setAutomationEnabled(workspaceId, clientId, e.slug, a.automation.id, v),
                  refresh,
                  onError: (err) =>
                    toast(
                      switchFailedText({ name: a.automation.name, wanted: v, feminine: true }, err),
                      'error',
                    ),
                });
              }}
            />
          </li>
        ))}
      </ul>
    </Panel>
  );
}

function UsageTable({ d }: { d: AgentDetail }) {
  if (d.usage.length === 0) return <p className="text-sm text-text-dim">Nessun consumo registrato.</p>;
  const total = d.usage.reduce((s, u) => s + u.inputTokens + u.outputTokens, 0) || 1;
  return (
    <div>
      <ul className="flex flex-col gap-3">
        {d.usage.map((u) => (
          <li key={u.tier}>
            <div className="mb-1 flex items-baseline justify-between text-sm">
              <span className="font-medium">
                {TIER_LABEL[u.tier]}{' '}
                <span className="text-xs font-normal text-text-faint">
                  {u.phases.map((p) => PHASE_LABEL[p as keyof typeof PHASE_LABEL] ?? p).join(', ')}
                </span>
              </span>
              <span className="num text-xs text-text-dim">
                {num((u.inputTokens + u.outputTokens) / 1000, 1)}k token, circa {eur(u.costEur)}
              </span>
            </div>
            <Meter
              value={u.inputTokens + u.outputTokens}
              max={total}
              label={`Quota di token ${TIER_LABEL[u.tier]}`}
              color={
                u.tier === 'opus'
                  ? 'var(--color-violet)'
                  : u.tier === 'sonnet'
                    ? 'var(--color-info)'
                    : 'var(--color-live)'
              }
            />
          </li>
        ))}
      </ul>
      <p className="mt-2 text-xs text-text-faint">
        Il costo è l&rsquo;equivalente a consumo API: gli agenti usano l&rsquo;abbonamento Claude di chi li
        lancia.
      </p>
    </div>
  );
}
