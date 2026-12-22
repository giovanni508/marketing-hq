'use client';

import type { ClientAccount } from '@hq/core/browser';
import {
  type AccountDiscovery,
  DISCOVERY_ACCOUNT_KIND,
  DISCOVERY_ETA_TEXT,
  DISCOVERY_SERVICES,
  type DiscoveryCandidate,
  type DiscoveryService,
  type DiscoveryServiceResult,
} from '@hq/core/browser';
import { Button, Meter } from '@hq/ui';
import { CheckCircle, MagnifyingGlass, Warning } from '@phosphor-icons/react';
import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { WorkOrb } from '@/components/work-orb';
import { useDataSource } from '@/data/provider';
import {
  candidateOf,
  DISCOVERY_MAX_POLL_ERRORS,
  DISCOVERY_POLL_MS,
  DISCOVERY_STEPS,
  type DiscoveryView,
  elapsedText,
  explainLinkError,
  explainStartError,
  hasGhlLocation,
  hintsFor,
  isLinked,
  matchLabel,
  matchPercent,
  type Picks,
  phaseText,
  queueWarning,
  SERVICE_NONE_LABEL,
  SERVICE_TITLE,
  stepIndex,
  viewOf,
} from '@/lib/account-discovery';

const BUTTON_LABEL = 'Rileva account da GHL e Meta';
const CONNECTORS_URL = 'https://claude.ai/settings/connectors';

/** I tre passi dell'indicatore con quello corrente evidenziato. */
function Steps({ phase }: { phase: AccountDiscovery['phase'] }) {
  const at = stepIndex(phase);
  return (
    <ol
      className="flex flex-col gap-1 text-xs @md:flex-row @md:flex-wrap @md:gap-x-4"
      aria-label="Passi della ricerca"
    >
      {DISCOVERY_STEPS.map((s, i) => (
        <li
          key={s.phase}
          aria-current={i === at ? 'step' : undefined}
          // in coda nessuno sta ancora lavorando: l'acqua si accende quando la ricerca parte davvero
          className={
            i === at
              ? `font-semibold ${phase === 'in_coda' ? 'text-text' : 'text-live'}`
              : i < at
                ? 'text-ok'
                : 'text-text-faint'
          }
        >
          {i < at ? '✓ ' : i === at ? '● ' : '○ '}
          {s.label}
        </li>
      ))}
    </ol>
  );
}

/** L'indicatore di caricamento: fase corrente, tempo indicativo, passi, avviso se il computer è spento, Annulla. */
export function DiscoveryProgress({
  discovery,
  elapsedMs,
  onCancel,
  cancelling,
}: {
  discovery: AccountDiscovery;
  elapsedMs: number;
  onCancel: () => void;
  cancelling?: boolean;
}) {
  const warn = queueWarning(discovery.phase, elapsedMs);
  return (
    <div
      className="flex flex-col gap-3 rounded-ctl border border-line bg-cave-deep p-3"
      data-testid="discovery-progress"
    >
      <div role="status" aria-live="polite" className="flex items-start gap-3 text-sm">
        <WorkOrb size={20} state="searching" />
        <div className="min-w-0 flex-1">
          <p className="font-medium">{phaseText(discovery.phase)}</p>
          <p className="text-xs text-text-dim">
            Di solito ci vuole {DISCOVERY_ETA_TEXT}. Iniziata{' '}
            {elapsedMs < 5000 ? 'da pochi secondi' : elapsedText(elapsedMs)}.
          </p>
        </div>
      </div>
      <Steps phase={discovery.phase} />
      {warn ? (
        <p
          className="flex items-start gap-2 rounded-ctl border border-warn/50 bg-warn-surface p-2.5 text-xs"
          role="alert"
        >
          <Warning size={16} className="mt-0.5 shrink-0 text-warn" aria-hidden />
          <span>
            {warn}{' '}
            <Link href="/collega-claude" className="font-semibold text-signal underline underline-offset-4">
              Apri «Collega Claude»
            </Link>
          </span>
        </p>
      ) : null}
      <div>
        <Button
          type="button"
          variant="secondary"
          onClick={onCancel}
          disabled={cancelling}
          className="max-md:min-h-11"
        >
          {cancelling ? 'Annullo…' : 'Annulla la ricerca'}
        </Button>
      </div>
    </div>
  );
}

function CandidateRow({
  service,
  c,
  checked,
  onChange,
  linkedNote,
}: {
  service: DiscoveryService;
  c: DiscoveryCandidate;
  checked: boolean;
  onChange: () => void;
  linkedNote: string | null;
}) {
  const pct = matchPercent(c.score);
  return (
    <label
      className={`flex min-h-11 cursor-pointer items-start gap-3 rounded-ctl border p-2.5 text-sm ${
        checked ? 'border-line-strong bg-surface-3/80' : 'border-line hover:border-line-strong'
      }`}
    >
      <input
        type="radio"
        name={`discovery-${service}`}
        value={c.externalId}
        checked={checked}
        onChange={onChange}
        className="mt-1"
      />
      <span className="flex min-w-0 flex-1 flex-col gap-1">
        <span className="flex flex-wrap items-baseline justify-between gap-x-3">
          <span className="min-w-0 break-words font-medium">{c.name}</span>
          <span className="num text-xs text-text-faint">{c.externalId}</span>
        </span>
        <span className="flex items-center gap-2">
          <Meter
            value={pct}
            color="var(--color-text-dim)"
            label={`Corrispondenza con il cliente: ${pct}% (${matchLabel(c.score)})`}
            className="flex-1"
          />
          <span className="num w-10 text-right text-xs text-text-dim">{pct}%</span>
        </span>
        <span className="text-xs text-text-dim">{c.reason}</span>
        {linkedNote ? <span className="text-xs font-medium text-ok">{linkedNote}</span> : null}
        {c.url ? <span className="num truncate text-xs text-text-faint">{c.url}</span> : null}
      </span>
    </label>
  );
}

/** Un servizio del risultato: messaggio e, se ci sono candidati, la scelta (radio) con "nessuno". */
export function ServiceChoice({
  service,
  result,
  pick,
  onPick,
  isLinkedId,
  action,
}: {
  service: DiscoveryService;
  result: DiscoveryServiceResult | null;
  pick: string | null | undefined;
  onPick: (id: string | null) => void;
  /** Scheda: l'ID è già agganciato al cliente. */
  isLinkedId?: (id: string) => boolean;
  /** Scheda: il pulsante «Collega» sotto la scelta. */
  action?: React.ReactNode;
}) {
  const title = SERVICE_TITLE[service];
  if (!result) return <p className="text-xs text-text-dim">{title}: nessun risultato.</p>;
  const problem = result.status !== 'ok';
  return (
    <fieldset className="flex flex-col gap-2" data-service={service}>
      <legend className="mb-1 text-sm font-semibold">{title}</legend>
      <p
        className={`flex items-start gap-2 text-xs ${problem ? 'text-warn' : 'text-text-dim'}`}
        role={problem ? 'alert' : undefined}
      >
        {problem ? <Warning size={14} className="mt-0.5 shrink-0" aria-hidden /> : null}
        <span>
          {result.message}
          {result.status === 'not_connected' || result.status === 'needs_auth' ? (
            <>
              {' '}
              <a
                href={CONNECTORS_URL}
                target="_blank"
                rel="noreferrer noopener"
                className="font-semibold text-signal underline underline-offset-4"
              >
                Apri i connettori di claude.ai
              </a>
            </>
          ) : null}
        </span>
      </p>
      {result.candidates.length > 0 ? (
        <>
          <div className="flex flex-col gap-2">
            {result.candidates.map((c) => (
              <CandidateRow
                key={c.externalId}
                service={service}
                c={c}
                checked={pick === c.externalId}
                onChange={() => onPick(c.externalId)}
                linkedNote={isLinkedId?.(c.externalId) ? 'Già collegato a questo cliente' : null}
              />
            ))}
            <label
              className={`flex min-h-11 cursor-pointer items-center gap-3 rounded-ctl border p-2.5 text-sm ${
                pick === null ? 'border-line-strong bg-surface-3/80' : 'border-line hover:border-line-strong'
              }`}
            >
              <input
                type="radio"
                name={`discovery-${service}`}
                value=""
                checked={pick === null}
                onChange={() => onPick(null)}
              />
              <span>{SERVICE_NONE_LABEL[service]}</span>
            </label>
          </div>
          {action}
        </>
      ) : null}
    </fieldset>
  );
}

/** Vista pura del pannello (provata con `renderToStaticMarkup`): niente dati, niente effetti. */
export function AccountDiscoveryView(props: {
  view: DiscoveryView;
  mode: 'form' | 'scheda';
  elapsedMs: number;
  busy: 'starting' | 'cancelling' | null;
  startError: string | null;
  /** Manca il nome del cliente: il pulsante resta spento e dice perché. */
  missingName: boolean;
  picks: Picks;
  linked: readonly ClientAccount[];
  linking: DiscoveryService | null;
  linkErrors: Partial<Record<DiscoveryService, string>>;
  linkedNow: Partial<Record<DiscoveryService, string>>;
  onStart: () => void;
  onCancel: () => void;
  onPick: (service: DiscoveryService, id: string | null) => void;
  onLink: (service: DiscoveryService) => void;
}) {
  const { view, mode } = props;
  const running = view.kind === 'running';
  return (
    <section
      aria-label="Rilevamento degli account"
      className="@container flex flex-col gap-3 rounded-ctl bg-cave-deep/45 p-3"
    >
      <div className="flex flex-col gap-2.5 @xl:flex-row @xl:items-center @xl:justify-between">
        <p className="min-w-0 text-[13px] leading-snug text-text-dim @xl:max-w-[48ch]">
          {mode === 'form'
            ? 'Trovo da solo i suoi account GoHighLevel e Meta, con i connettori del tuo Claude (solo lettura).'
            : 'Trovo i suoi account GoHighLevel e Meta con i connettori del tuo Claude (solo lettura).'}
        </p>
        <Button
          type="button"
          variant="secondary"
          onClick={props.onStart}
          disabled={running || props.busy !== null || props.missingName}
          aria-describedby={props.missingName ? 'discovery-missing' : undefined}
          className="shrink-0 max-md:min-h-11 max-@xl:w-full max-@xl:whitespace-normal"
        >
          <MagnifyingGlass size={16} aria-hidden />
          {props.busy === 'starting' ? 'Avvio…' : view.kind === 'idle' ? BUTTON_LABEL : 'Rileva di nuovo'}
        </Button>
      </div>
      {props.missingName ? (
        <p id="discovery-missing" className="text-xs text-text-faint">
          Scrivi prima il nome del cliente: mi serve per riconoscere i suoi account.
        </p>
      ) : null}
      {props.startError ? (
        <p role="alert" className="text-sm text-bad">
          {props.startError}
        </p>
      ) : null}

      {view.kind === 'running' ? (
        <DiscoveryProgress
          discovery={view.discovery}
          elapsedMs={props.elapsedMs}
          onCancel={props.onCancel}
          cancelling={props.busy === 'cancelling'}
        />
      ) : null}

      {view.kind === 'failed' ? (
        <p
          role="alert"
          className="flex items-start gap-2 rounded-ctl border border-bad/50 bg-bad-surface p-2.5 text-sm text-bad-text"
        >
          <Warning size={16} className="mt-0.5 shrink-0" aria-hidden />
          <span>
            {view.message} <span className="text-xs">Intanto puoi scrivere i codici a mano.</span>
          </span>
        </p>
      ) : null}

      {view.kind === 'done' ? (
        <div className="flex flex-col gap-4">
          <p className="flex items-center gap-2 text-sm font-medium text-ok" role="status">
            <CheckCircle size={16} aria-hidden /> Ricerca finita. Scegli l’account giusto per ogni servizio.
          </p>
          {DISCOVERY_SERVICES.map((service) => {
            const result = view.discovery[service];
            const chosen = props.picks[service];
            const alreadyGhl = mode === 'scheda' && service === 'ghl' && hasGhlLocation(props.linked);
            const justLinked = props.linkedNow[service];
            return (
              <div key={service} className="flex flex-col gap-2">
                <ServiceChoice
                  service={service}
                  result={result}
                  pick={chosen}
                  onPick={(id) => props.onPick(service, id)}
                  {...(mode === 'scheda'
                    ? { isLinkedId: (id: string) => isLinked(props.linked, service, id) }
                    : {})}
                  action={
                    mode === 'scheda' ? (
                      <div className="flex flex-col gap-1.5">
                        <div>
                          <Button
                            type="button"
                            variant="primary"
                            disabled={
                              !chosen ||
                              props.linking !== null ||
                              alreadyGhl ||
                              (chosen ? isLinked(props.linked, service, chosen) : false)
                            }
                            onClick={() => props.onLink(service)}
                            className="max-md:min-h-11 max-md:w-full"
                          >
                            {props.linking === service ? 'Collego…' : 'Collega'}
                          </Button>
                        </div>
                        {alreadyGhl && !justLinked ? (
                          <p className="text-xs text-text-dim">
                            Questo cliente ha già una Location GoHighLevel collegata: ne vale una sola.
                          </p>
                        ) : null}
                        {justLinked ? (
                          <p role="status" className="text-xs font-medium text-ok">
                            Collegato: {justLinked}.
                          </p>
                        ) : null}
                        {props.linkErrors[service] ? (
                          <p role="alert" className="text-xs text-bad">
                            {props.linkErrors[service]}
                          </p>
                        ) : null}
                      </div>
                    ) : chosen ? (
                      <p className="text-xs text-text-dim">
                        Ho messo il codice nel campo «
                        {service === 'ghl' ? 'Location GoHighLevel' : 'Ad account Meta'}» qui sotto: lo salvo
                        quando crei il cliente.
                      </p>
                    ) : null
                  }
                />
              </div>
            );
          })}
        </div>
      ) : null}
    </section>
  );
}

/**
 * Il pannello "Rileva account da GHL e Meta": avvia la ricerca (RPC), la segue con un polling leggero, mostra
 * l'indicatore di caricamento e poi la scelta. Nel modulo "Nuovo cliente" (`mode: form`) la scelta arriva a `onPick`
 * e finisce nei campi del modulo; nella scheda (`mode: scheda`) il pulsante «Collega» aggancia l'account.
 */
export function AccountDiscoveryPanel({
  workspaceId,
  mode,
  clientId,
  name,
  website,
  linked = [],
  onPick,
  onLinked,
}: {
  workspaceId: string;
  mode: 'form' | 'scheda';
  clientId: string | null;
  name: string;
  website?: string | null;
  linked?: readonly ClientAccount[];
  onPick?: (service: DiscoveryService, candidate: DiscoveryCandidate | null) => void;
  onLinked?: () => void;
}) {
  const ds = useDataSource();
  const [discovery, setDiscovery] = useState<AccountDiscovery | null>(null);
  const [busy, setBusy] = useState<'starting' | 'cancelling' | null>(null);
  const [startError, setStartError] = useState<string | null>(null);
  const [picks, setPicks] = useState<Picks>({});
  const [linking, setLinking] = useState<DiscoveryService | null>(null);
  const [linkErrors, setLinkErrors] = useState<Partial<Record<DiscoveryService, string>>>({});
  const [linkedNow, setLinkedNow] = useState<Partial<Record<DiscoveryService, string>>>({});
  const [startedAt, setStartedAt] = useState(0);
  const [tick, setTick] = useState(0);
  const alive = useRef(true);
  const runId = useRef(0);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      runId.current++;
    };
  }, []);

  // il tempo che passa, per "da 12 secondi" e per l'avviso del computer spento
  const active =
    discovery?.phase === 'in_coda' || discovery?.phase === 'cerco_ghl' || discovery?.phase === 'cerco_meta';
  useEffect(() => {
    if (!active) return;
    const t = setInterval(() => setTick((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, [active]);
  void tick;

  const follow = useCallback(
    async (id: string, my: number) => {
      let errors = 0;
      for (;;) {
        await new Promise((r) => setTimeout(r, DISCOVERY_POLL_MS));
        if (!alive.current || runId.current !== my) return;
        try {
          const d = await ds.getAccountDiscovery(workspaceId, id);
          if (!alive.current || runId.current !== my) return;
          errors = 0;
          setDiscovery(d);
          if (d.phase === 'fatto' || d.phase === 'errore' || d.phase === 'annullato') return;
        } catch {
          if (++errors >= DISCOVERY_MAX_POLL_ERRORS) {
            if (alive.current && runId.current === my)
              setDiscovery((cur) =>
                cur
                  ? {
                      ...cur,
                      phase: 'errore',
                      error: 'Non riesco più a controllare la ricerca: controlla la connessione e riprova.',
                    }
                  : cur,
              );
            return;
          }
        }
      }
    },
    [ds, workspaceId],
  );

  async function start() {
    const hints = hintsFor({ name, website: website ?? null });
    if (!hints || busy) return;
    setBusy('starting');
    setStartError(null);
    setPicks({});
    setLinkErrors({});
    setLinkedNow({});
    const my = ++runId.current;
    try {
      const d = await ds.startAccountDiscovery(workspaceId, { clientId, hints });
      if (!alive.current || runId.current !== my) return;
      setDiscovery(d);
      setStartedAt(Date.now());
      void follow(d.id, my);
    } catch (e) {
      if (alive.current) setStartError(explainStartError(e instanceof Error ? e.message : ''));
    } finally {
      if (alive.current) setBusy(null);
    }
  }

  async function cancel() {
    if (!discovery || busy) return;
    setBusy('cancelling');
    runId.current++;
    try {
      const d = await ds.cancelAccountDiscovery(workspaceId, discovery.id);
      if (alive.current) setDiscovery(d);
    } catch {
      if (alive.current) setDiscovery({ ...discovery, phase: 'annullato' });
    } finally {
      if (alive.current) setBusy(null);
    }
  }

  function pick(service: DiscoveryService, id: string | null) {
    setPicks((p) => ({ ...p, [service]: id }));
    if (discovery && onPick) onPick(service, candidateOf(discovery, service, id));
  }

  async function link(service: DiscoveryService) {
    if (!discovery || !clientId || linking) return;
    const c = candidateOf(discovery, service, picks[service]);
    if (!c) return;
    setLinking(service);
    setLinkErrors((e) => ({ ...e, [service]: undefined }));
    try {
      const k = DISCOVERY_ACCOUNT_KIND[service];
      await ds.linkClientAccount(workspaceId, clientId, {
        service: k.service,
        kind: k.kind,
        externalId: c.externalId,
        label: c.name,
      });
      if (!alive.current) return;
      setLinkedNow((l) => ({ ...l, [service]: c.name }));
      onLinked?.();
    } catch (e) {
      if (alive.current)
        setLinkErrors((x) => ({ ...x, [service]: explainLinkError(e instanceof Error ? e.message : '') }));
    } finally {
      if (alive.current) setLinking(null);
    }
  }

  return (
    <AccountDiscoveryView
      view={viewOf(discovery)}
      mode={mode}
      elapsedMs={active ? Date.now() - startedAt : 0}
      busy={busy}
      startError={startError}
      missingName={!hintsFor({ name })}
      picks={picks}
      linked={linked}
      linking={linking}
      linkErrors={linkErrors}
      linkedNow={linkedNow}
      onStart={() => void start()}
      onCancel={() => void cancel()}
      onPick={pick}
      onLink={(s) => void link(s)}
    />
  );
}
