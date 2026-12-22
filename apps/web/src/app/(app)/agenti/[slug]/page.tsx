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
import { useParams, useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { STATE_LABEL } from '@/components/cave/hud';
import { Boundary, LevelBadge, SkeletonRows } from '@/components/common';
import { SchemaForm, validateOptions } from '@/components/schema-form';
import { useDock } from '@/components/shell/dock-context';
import { useToast } from '@/components/toast';
import { WorkOrb } from '@/components/work-orb';
import { useDataSource, useQuery } from '@/data/provider';
import { type AgentDetail, liveIdOf } from '@/data/types';
import { useApp } from '@/lib/app-context';
import { dateTime, duration, eur, num, PHASE_LABEL, relTime, TIER_LABEL } from '@/lib/fmt';
import { useNow } from '@/lib/hooks';
import { saveSwitch, switchFailedText } from '@/lib/interruttori';

const RUN_STATUS: Record<string, { label: string; color: string }> = {
  queued: { label: 'In coda', color: 'var(--color-text-dim)' },
  running: { label: 'In corso', color: 'var(--color-ok)' },
  awaiting_approval: { label: 'Attende approvazione', color: 'var(--color-signal)' },
  succeeded: { label: 'Completata', color: 'var(--color-ok)' },
  failed: { label: 'Fallita', color: 'var(--color-bad)' },
  cancelled: { label: 'Fermata', color: 'var(--color-text-dim)' },
};

export default function PostazionePage() {
  const { slug } = useParams<{ slug: string }>();
  const { workspaceId, clientId } = useApp();
  const q = useQuery(
    workspaceId,
    ['agents', 'runs', 'clients', 'connectors', 'drafts'],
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
  const ds = useDataSource();
  const router = useRouter();
  const toast = useToast();
  const now = useNow();
  const dock = useDock();
  const { workspaceId, clientId } = useApp();
  const [launching, setLaunching] = useState(false);
  const blocked = d.launchBlockers.length > 0;
  const s = d.station;

  async function launch() {
    if (!workspaceId) return;
    setLaunching(true);
    try {
      const launch = await ds.launchAgent(workspaceId, { agentSlug: e.slug, clientId });
      toast(
        launch.state === 'queued'
          ? `${e.name} è in coda: parte appena un computer con i connettori giusti lo prende.`
          : `${e.name} è partito.`,
        'ok',
      );
      router.push(`/live/${liveIdOf(launch)}`);
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Non riesco a lanciare l\u2019agente.', 'error');
      setLaunching(false);
    }
  }

  const state = !s.available ? 'In arrivo' : s.queued ? 'In coda' : STATE_LABEL[s.state];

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
              {e.role}. In chat si chiama <span style={{ color: e.color }}>{e.hero.name}</span>.
            </p>
          </div>
          <div className="flex items-center gap-2 max-sm:w-full">
            <Button
              variant="agent"
              size="lg"
              className="max-sm:flex-1"
              style={{ background: blocked ? undefined : e.color }}
              disabled={blocked || launching}
              aria-describedby={blocked ? 'blocchi' : undefined}
              onClick={launch}
            >
              {launching ? (
                <WorkOrb color="#0a0c1c" />
              ) : blocked ? (
                <Lock size={18} weight="bold" aria-hidden />
              ) : (
                <Play size={18} weight="fill" aria-hidden />
              )}
              {launching
                ? 'Lancio…'
                : blocked
                  ? 'Lancia bloccato'
                  : clientId
                    ? 'Lancia sul cliente'
                    : 'Lancia'}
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
            {s.message ? (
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
      </header>

      <div className="grid grid-cols-1 gap-4 @3xl:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]">
        <div className="flex min-w-0 flex-col gap-4">
          <AutomationsPanel d={d} refresh={refresh} />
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
                  </span>
                </li>
              ))}
            </ul>
          </Panel>
          <OptionsPanel d={d} />
          <Panel>
            <PanelHeader title="Voto e consumo" />
            <div className="flex flex-col gap-4 p-4">
              <p className="flex items-baseline gap-2.5">
                <span className="num font-display text-4xl" style={{ color: e.color }}>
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
            const st = RUN_STATUS[r.run.status] ?? { label: r.run.status, color: 'var(--color-text-dim)' };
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
                      {relTime(r.run.createdAt, now)}, chiesto da {r.launcherName}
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

function OptionsPanel({ d }: { d: AgentDetail }) {
  const ds = useDataSource();
  const toast = useToast();
  const { workspaceId } = useApp();
  const [values, setValues] = useState<JsonObject>(d.optionValues);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const dirty = JSON.stringify(values) !== JSON.stringify(d.optionValues);
  useEffect(() => setValues(d.optionValues), [d.optionValues]);

  async function save() {
    const errs = validateOptions(d.optionsSchema, values);
    setErrors(errs);
    if (Object.keys(errs).length || !workspaceId) return;
    setSaving(true);
    try {
      await ds.saveAgentOptions(workspaceId, d.station.entry.slug, values);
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
          onChange={setValues}
          errors={errors}
          disabled={!d.canEditOptions}
          color={d.station.entry.color}
        />
        {Object.keys(errors).length ? (
          <p role="alert" className="text-sm text-bad">
            Correggi i campi segnalati e riprova.
          </p>
        ) : null}
        <div className="flex items-center gap-3">
          <Button type="submit" variant="primary" disabled={!d.canEditOptions || saving || !dirty}>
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

function AutomationsPanel({ d, refresh }: { d: AgentDetail; refresh: () => Promise<boolean> }) {
  const ds = useDataSource();
  const toast = useToast();
  const now = useNow();
  const { workspaceId, clientId } = useApp();
  const e = d.station.entry;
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
                  ? `${relTime(a.lastRun.createdAt, now)} (${RUN_STATUS[a.lastRun.status]?.label.toLowerCase() ?? a.lastRun.status})`
                  : 'mai'}
                . Prossima:{' '}
                {a.nextRunAt
                  ? dateTime(a.nextRunAt)
                  : a.automation.trigger.type === 'schedule'
                    ? 'non pianificata'
                    : a.automation.trigger.type === 'event'
                      ? 'su evento'
                      : 'a richiesta'}
              </p>
            </div>
            <Toggle
              label={`${a.automation.name}: ${a.enabledForClient ? 'accesa' : 'spenta'}${clientId ? '' : ' (seleziona un cliente)'}`}
              checked={!!a.enabledForClient}
              color={e.color}
              disabled={!clientId || !can || a.automation.phase1 !== 'active' || !d.automations.length}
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
