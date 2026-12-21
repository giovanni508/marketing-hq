import {
  type CollaborationRepository,
  type ConnectorLight,
  type ConnectorSpec,
  type ConnectorStatus,
  type EventBus,
  HEALTH_CHECK_INTERVAL_MINUTES,
} from '@hq/core';
import { ClaudeCliError, type ExecFn, runClaudeMcpList } from './claude-cli.ts';
import {
  type ConnectorObservation,
  type EvaluatedLight,
  type ExpectedAccount,
  evaluateConnector,
  type ProbeResult,
} from './lights.ts';
import { findServerFor } from './mapping.ts';
import { isClaudeAiServerName } from './mcp-auth.ts';
import { type McpServerEntry, parseMcpList } from './mcp-list.ts';
import { CONNECTOR_REGISTRY } from './registry.ts';

export interface HealthDeps {
  /** Contenuto di `claude mcp list`. Default: esegue il comando. */
  mcpList?: () => Promise<string>;
  /** Solo per `mcpList` di default: esecutore del processo. */
  exec?: ExecFn;
  /** Chiamata innocua di test per un connettore (Victor Stone, via Claude Code). Assente = nessun test oltre allo stato MCP. */
  probe?: (spec: ConnectorSpec) => Promise<ProbeResult | null>;
  /** Stato di Claude Code (porta `ClaudeExecutor.status()` del core). Senza, si deduce dall'esito di `claude mcp list`. */
  claudeStatus?: () => Promise<{
    installed: boolean;
    loggedIn: boolean;
    /** "email · piano · organizzazione" da `claude auth status` (solo campi pubblici): diventa l'`accountLabel` della spia. */
    accountLabel?: string | null;
  }>;
  /**
   * Dopo ogni lettura riuscita di `claude mcp list`: i connettori di claude.ai da autorizzare (stato "Needs authentication"),
   * con il connettore di HQ a cui corrispondono. Serve a preparare il pulsante "Autorizza" (indirizzo di autorizzazione).
   * Si chiama anche con l'elenco vuoto (così i vecchi indirizzi spariscono). Gli errori non fermano il controllo.
   */
  onNeedsAuth?: (
    servers: Array<{ serverName: string; connectorId: string | null }>,
    ctx: HealthContext,
  ) => Promise<void>;
  /** Prova locale del server della Memoria HQ (`probeMemoryServer`). Assente = spia "non ancora controllata". */
  memoryProbe?: () => Promise<ProbeResult>;
  /**
   * Stato dell'OAuth di Google Drive nell'app: `not_configured` = l'agenzia non ha il client Google (lo configura il Capo).
   */
  driveAuth?: () => Promise<'connected' | 'needs_auth' | 'missing' | 'not_configured'>;
  /** Raggiungibilità di Supabase (es. un `heartbeat` o una select minima). */
  supabasePing?: () => Promise<ProbeResult>;
  /** Account dell'agenzia attesi per il workspace (impostati dal Capo). Chiave = id connettore. */
  expectedAccounts?: () => Promise<Record<string, ExpectedAccount>> | Record<string, ExpectedAccount>;
  store?: Pick<CollaborationRepository, 'upsertConnectorStatus' | 'listConnectorStatus'>;
  bus?: Pick<EventBus, 'publish'>;
  registry?: readonly ConnectorSpec[];
  now?: () => Date;
  slowMs?: number;
}

export interface HealthContext {
  workspaceId: string;
  userId: string;
  deviceId: string | null;
}

export interface ConnectorHealth extends EvaluatedLight {
  connectorId: string;
  checkedAt: string;
  changedFrom: ConnectorLight | null | undefined;
}

export interface HealthReport {
  checkedAt: string;
  connectors: ConnectorHealth[];
  claudeInstalled: boolean;
  mcpListError: string | null;
}

/**
 * Health-check dei connettori: legge `claude mcp list`, abbina i server ai connettori del registro, esegue le
 * chiamate di test dove sono definite, calcola le spie, salva lo stato e annuncia i cambi (`connector.status_changed`).
 * Nessuna chiamata reale se non sono iniettate: i test usano funzioni finte.
 */
export class HealthChecker {
  private readonly deps: HealthDeps;
  private readonly registry: readonly ConnectorSpec[];
  private readonly last = new Map<string, ConnectorLight>();
  private inFlight: Promise<HealthReport> | null = null;
  private inFlightKey = '';

  constructor(deps: HealthDeps = {}) {
    this.deps = deps;
    this.registry = deps.registry ?? CONNECTOR_REGISTRY;
  }

  /** Controlla tutti i connettori o solo quelli indicati. Chiamate concorrenti con gli stessi parametri condividono lo stesso controllo. */
  check(ctx: HealthContext, only?: readonly string[]): Promise<HealthReport> {
    const key = `${ctx.workspaceId}|${ctx.userId}|${[...(only ?? [])].sort().join(',')}`;
    if (this.inFlight && this.inFlightKey === key) return this.inFlight;
    const p = this.run(ctx, only).finally(() => {
      if (this.inFlight === p) this.inFlight = null;
    });
    this.inFlight = p;
    this.inFlightKey = key;
    return p;
  }

  private async run(ctx: HealthContext, only?: readonly string[]): Promise<HealthReport> {
    const now = this.deps.now ?? (() => new Date());
    const specs = this.registry.filter((s) => !only || only.includes(s.id));
    const needsMcp = specs.some((s) => (s.mcp && s.id !== 'hq-memory') || s.id === 'google-drive');

    let servers: McpServerEntry[] = [];
    let claudeInstalled = true;
    let mcpListError: string | null = null;
    const ran = needsMcp || specs.some((s) => s.id === 'claude');
    if (ran) {
      try {
        const out = await (this.deps.mcpList ?? (() => runClaudeMcpList(this.deps.exec)))();
        servers = parseMcpList(out);
      } catch (e) {
        mcpListError = (e as Error).message;
        if (e instanceof ClaudeCliError && e.kind === 'not_installed') claudeInstalled = false;
      }
    }
    // senza una fonte esplicita, Claude è "pronto" se `claude mcp list` ha risposto
    let claude: { installed: boolean; loggedIn: boolean; accountLabel?: string | null } = {
      installed: claudeInstalled,
      loggedIn: claudeInstalled && mcpListError === null,
    };
    if (this.deps.claudeStatus && specs.some((s) => s.id === 'claude'))
      claude = await this.deps.claudeStatus();

    if (this.deps.onNeedsAuth && ran && mcpListError === null) {
      const needing = servers
        .filter((s) => s.state === 'needs_auth' && isClaudeAiServerName(s.name))
        .map((s) => ({
          serverName: s.name,
          connectorId: this.registry.find((spec) => findServerFor(spec, [s]) !== null)?.id ?? null,
        }));
      try {
        await this.deps.onNeedsAuth(needing, ctx);
      } catch {
        // il pulsante "Autorizza" ripiega sulle istruzioni: la spia non dipende da questo
      }
    }

    const expected = (await this.deps.expectedAccounts?.()) ?? {};
    const previous = new Map<string, ConnectorLight>(this.last);
    if (this.deps.store && previous.size === 0) {
      for (const s of await this.deps.store.listConnectorStatus(ctx.workspaceId, { userId: ctx.userId }))
        previous.set(s.connectorId, s.light);
    }

    const checkedAt = now().toISOString();
    const out: ConnectorHealth[] = [];
    for (const spec of specs) {
      const obs: ConnectorObservation = {};
      if (spec.id === 'claude') obs.claude = claude;
      else if (spec.id === 'google-drive') {
        obs.appAuth = (await this.deps.driveAuth?.()) ?? 'missing';
        obs.server = findServerFor(spec, servers);
      } else if (spec.id === 'supabase') obs.probe = (await this.deps.supabasePing?.()) ?? null;
      else if (spec.id === 'hq-memory') obs.probe = await this.safeMemoryProbe();
      else {
        obs.server = findServerFor(spec, servers);
        if (obs.server?.state === 'connected' && this.deps.probe) obs.probe = await this.safeProbe(spec);
      }
      const ev = evaluateConnector(spec, obs, {
        expectedAccount: expected[spec.id] ?? null,
        slowMs: this.deps.slowMs,
      });
      const before = previous.get(spec.id);
      out.push({
        ...ev,
        connectorId: spec.id,
        checkedAt,
        changedFrom: before !== ev.light ? (before ?? null) : undefined,
      });
      this.last.set(spec.id, ev.light);

      await this.deps.store?.upsertConnectorStatus({
        workspaceId: ctx.workspaceId,
        userId: ctx.userId,
        deviceId: ctx.deviceId,
        connectorId: spec.id,
        light: ev.light,
        accountLabel: ev.accountLabel,
        latencyMs: ev.latencyMs == null ? null : Math.round(ev.latencyMs),
        detail: ev.detail,
      } satisfies Omit<ConnectorStatus, 'lastCheckedAt'> & { light: ConnectorLight });
      if (before !== ev.light && this.deps.bus)
        await this.deps.bus.publish({
          id: crypto.randomUUID(),
          type: 'connector.status_changed',
          workspaceId: ctx.workspaceId,
          occurredAt: checkedAt,
          actor: { type: 'system' },
          payload: {
            connectorId: spec.id,
            userId: ctx.userId,
            deviceId: ctx.deviceId,
            from: before ?? null,
            to: ev.light,
            detail: ev.detail,
          },
        });
    }
    return { checkedAt, connectors: out, claudeInstalled, mcpListError };
  }

  private async safeMemoryProbe(): Promise<ProbeResult | null> {
    if (!this.deps.memoryProbe) return null;
    try {
      return await this.deps.memoryProbe();
    } catch (e) {
      return { ok: false, latencyMs: null, error: (e as Error).message };
    }
  }

  private async safeProbe(spec: ConnectorSpec): Promise<ProbeResult | null> {
    try {
      return (await this.deps.probe?.(spec)) ?? null;
    } catch (e) {
      return { ok: false, latencyMs: null, error: (e as Error).message };
    }
  }
}

export interface PreRunVerdict {
  ok: boolean;
  /** Connettori obbligatori che impediscono il Lancia (grigi, rossi o da riautenticare). */
  blocking: ConnectorHealth[];
  /** Spie gialle non bloccanti (lento, account diverso) sui connettori richiesti, obbligatori o facoltativi. */
  warnings: ConnectorHealth[];
  /** Messaggi in italiano pronti per la UI. */
  messages: string[];
}

/** Controllo prima di ogni run: ricontrolla i connettori dell'agente e decide se si può lanciare. */
export async function checkBeforeRun(
  checker: HealthChecker,
  ctx: HealthContext,
  connectors: { required: readonly string[]; optional?: readonly string[] },
): Promise<PreRunVerdict> {
  const ids = [...connectors.required, ...(connectors.optional ?? [])];
  if (ids.length === 0) return { ok: true, blocking: [], warnings: [], messages: [] };
  const report = await checker.check(ctx, ids);
  const byId = new Map(report.connectors.map((c) => [c.connectorId, c]));
  const blocking = connectors.required.flatMap((id) => {
    const c = byId.get(id);
    return c?.blocksRuns ? [c] : [];
  });
  const warnings = ids.flatMap((id) => {
    const c = byId.get(id);
    return c && !c.blocksRuns && c.light === 'yellow' ? [c] : [];
  });
  return {
    ok: blocking.length === 0,
    blocking,
    warnings,
    messages: [...blocking.map((b) => b.detail), ...warnings.map((w) => w.detail)],
  };
}

export interface Clock {
  setInterval(fn: () => void, ms: number): unknown;
  clearInterval(handle: unknown): void;
}

const realClock: Clock = {
  setInterval: (fn, ms) => globalThis.setInterval(fn, ms),
  clearInterval: (h) => globalThis.clearInterval(h as ReturnType<typeof setInterval>),
};

export interface HealthSchedulerOptions {
  intervalMinutes?: number;
  /** Controllo immediato all'avvio (default sì). */
  onStart?: boolean;
  clock?: Clock;
  onReport?: (report: HealthReport) => void;
  onError?: (error: unknown) => void;
}

/** Pianificazione: all'avvio e poi ogni 15 minuti. Un controllo ancora in corso non si sovrappone al successivo. */
export class HealthScheduler {
  private handle: unknown = null;
  private readonly checker: HealthChecker;
  private readonly ctx: HealthContext;
  private readonly opts: HealthSchedulerOptions;

  constructor(checker: HealthChecker, ctx: HealthContext, options: HealthSchedulerOptions = {}) {
    this.checker = checker;
    this.ctx = ctx;
    this.opts = options;
  }

  get running(): boolean {
    return this.handle !== null;
  }

  start(): void {
    if (this.handle !== null) return;
    const clock = this.opts.clock ?? realClock;
    const tick = () => {
      this.checker.check(this.ctx).then(
        (r) => this.opts.onReport?.(r),
        (e) => this.opts.onError?.(e),
      );
    };
    if (this.opts.onStart !== false) tick();
    this.handle = clock.setInterval(
      tick,
      (this.opts.intervalMinutes ?? HEALTH_CHECK_INTERVAL_MINUTES) * 60_000,
    );
  }

  stop(): void {
    if (this.handle === null) return;
    (this.opts.clock ?? realClock).clearInterval(this.handle);
    this.handle = null;
  }
}
