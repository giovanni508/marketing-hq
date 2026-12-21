import {
  type ConnectorLight,
  type ConnectorStatus,
  ConnectorStatusChangedEvent,
  HEALTH_CHECK_INTERVAL_MINUTES,
  type HqEvent,
  DEMO_USER_IDS as U,
  WORKSPACE_IDS,
} from '@hq/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ClaudeCliError,
  type Clock,
  checkBeforeRun,
  type ExecFn,
  HealthChecker,
  HealthScheduler,
  runClaudeMcpList,
} from '../src/node.ts';

const ctx = { workspaceId: WORKSPACE_IDS.salesProcess, userId: U.giovanni, deviceId: null };

const LIST = `Checking MCP server health...

claude.ai CRM: https://x - ✔ Connected
claude.ai Meta Ads: https://x - ! Needs authentication
claude.ai hf: https://x - ✔ Connected
claude.ai ElevenLabs: https://x - ✔ Connected
hq-memory: node mcp.js - ✔ Connected
`;

function setup(overrides: Partial<ConstructorParameters<typeof HealthChecker>[0]> = {}) {
  const saved: Array<Omit<ConnectorStatus, 'lastCheckedAt'> & { light: ConnectorLight }> = [];
  const events: HqEvent[] = [];
  const calls = { mcpList: 0, probe: 0 };
  const checker = new HealthChecker({
    mcpList: async () => {
      calls.mcpList++;
      return LIST;
    },
    probe: async (spec) => {
      calls.probe++;
      return { ok: true, latencyMs: 120, account: spec.id === 'higgsfield' ? 'giovanni@gmail.com' : null };
    },
    driveAuth: async () => 'connected',
    supabasePing: async () => ({ ok: true, latencyMs: 40 }),
    claudeStatus: async () => ({ installed: true, loggedIn: true }),
    memoryProbe: async () => ({ ok: true, latencyMs: 30 }),
    expectedAccounts: () => ({ higgsfield: { label: 'Sales Process', email: 'agenzia@salesprocess.it' } }),
    store: {
      upsertConnectorStatus: async (s) => {
        saved.push(s);
        return { ...s, lastCheckedAt: new Date().toISOString() };
      },
      listConnectorStatus: async () => [],
    },
    bus: { publish: async (e) => void events.push(e) },
    ...overrides,
  });
  return { checker, saved, events, calls };
}

describe('HealthChecker', () => {
  it("scrive l'account di Claude come accountLabel e dice rosso se non è collegato", async () => {
    const a = setup({
      claudeStatus: async () => ({
        installed: true,
        loggedIn: true,
        accountLabel: 'ada@x.example · Pro · Studio Ada',
      }),
    });
    await a.checker.check(ctx, ['claude']);
    expect(a.saved.find((s) => s.connectorId === 'claude')).toMatchObject({
      light: 'green',
      accountLabel: 'ada@x.example · Pro · Studio Ada',
    });
    const b = setup({ claudeStatus: async () => ({ installed: true, loggedIn: false }) });
    await b.checker.check(ctx, ['claude']);
    expect(b.saved.find((s) => s.connectorId === 'claude')).toMatchObject({
      light: 'red',
      accountLabel: null,
      detail: 'Claude Code non è collegato a nessun account',
    });
  });

  it('Memoria HQ: verde/rossa dalla prova locale, senza leggere claude mcp list', async () => {
    const down = setup({
      mcpList: async () => 'Checking...\n',
      memoryProbe: async () => ({
        ok: false,
        latencyMs: null,
        error: 'il server della memoria non parte: EPERM',
      }),
    });
    const r = await down.checker.check(ctx, ['hq-memory']);
    expect(r.connectors[0]).toMatchObject({
      light: 'red',
      detail: 'Memoria HQ: il server della memoria non parte: EPERM',
    });
    expect(down.calls.mcpList).toBe(0);
    const up = setup({ mcpList: async () => 'Checking...\n' });
    expect((await up.checker.check(ctx, ['hq-memory'])).connectors[0]?.light).toBe('green');
    const none = setup({ memoryProbe: undefined as never });
    expect((await none.checker.check(ctx, ['hq-memory'])).connectors[0]).toMatchObject({ light: 'grey' });
  });

  it('segnala i connettori claude.ai da autorizzare (anche vuoto) solo se claude mcp list ha risposto', async () => {
    const seen: Array<Array<{ serverName: string; connectorId: string | null }>> = [];
    const a = setup({ onNeedsAuth: async (s) => void seen.push(s) });
    await a.checker.check(ctx);
    expect(seen[0]).toEqual([{ serverName: 'claude.ai Meta Ads', connectorId: 'meta-ads' }]);
    const b = setup({
      mcpList: async () => 'claude.ai CRM: https://x - ✔ Connected\n',
      onNeedsAuth: async (s) => void seen.push(s),
    });
    await b.checker.check(ctx);
    expect(seen[1]).toEqual([]);
    const c = setup({
      mcpList: async () => {
        throw new Error('timeout');
      },
      onNeedsAuth: async (s) => void seen.push(s),
    });
    await c.checker.check(ctx);
    expect(seen).toHaveLength(2);
    // un errore nel gancio non ferma il controllo
    const d = setup({
      onNeedsAuth: async () => {
        throw new Error('db giù');
      },
    });
    expect((await d.checker.check(ctx)).connectors.length).toBeGreaterThan(5);
  });

  it('controlla tutti i connettori del registro e calcola le spie', async () => {
    const { checker } = setup();
    const r = await checker.check(ctx);
    const light = (id: string) => r.connectors.find((c) => c.connectorId === id);
    expect(light('claude')?.light).toBe('green');
    expect(light('supabase')?.light).toBe('green');
    expect(light('google-drive')?.light).toBe('green');
    expect(light('hq-memory')?.light).toBe('green');
    expect(light('ghl')?.light).toBe('green');
    expect(light('meta-ads')).toMatchObject({ light: 'yellow', reason: 'needs_auth' });
    // Higgsfield è personale (decisione 410): l'account di chi lo collega va bene anche se c'è un "atteso" vecchio
    expect(light('higgsfield')).toMatchObject({
      light: 'green',
      reason: 'ok',
      accountLabel: 'giovanni@gmail.com',
    });
    expect(light('elevenlabs')?.light).toBe('green');
    expect(light('muapi')).toMatchObject({ light: 'grey', reason: 'missing' });
  });

  it('salva lo stato di ogni connettore per persona e computer, e annuncia solo i cambi', async () => {
    const { checker, saved, events } = setup();
    const first = await checker.check(ctx);
    expect(saved).toHaveLength(first.connectors.length);
    expect(saved[0]).toMatchObject({ workspaceId: ctx.workspaceId, userId: ctx.userId, deviceId: null });
    expect(events).toHaveLength(first.connectors.length); // prima volta: tutti "da null a ..."
    for (const e of events) expect(ConnectorStatusChangedEvent.safeParse(e).success).toBe(true);
    events.length = 0;
    await checker.check(ctx);
    expect(events).toHaveLength(0); // nessun cambio, nessun evento
  });

  it('un cambio di spia produce un evento con da/a', async () => {
    let list = LIST;
    const { checker, events } = setup({ mcpList: async () => list });
    await checker.check(ctx);
    events.length = 0;
    list = LIST.replace(
      'claude.ai CRM: https://x - ✔ Connected',
      'claude.ai CRM: https://x - ✗ Failed to connect',
    );
    const r = await checker.check(ctx);
    expect(r.connectors.find((c) => c.connectorId === 'ghl')?.changedFrom).toBe('green');
    expect(events).toHaveLength(1);
    expect(ConnectorStatusChangedEvent.parse(events[0]).payload).toMatchObject({
      connectorId: 'ghl',
      from: 'green',
      to: 'red',
    });
  });

  it("riparte dallo stato salvato (nessun evento spurio al riavvio dell'app)", async () => {
    const { checker, events } = setup({
      store: {
        upsertConnectorStatus: async (s) => ({ ...s, lastCheckedAt: '' }),
        listConnectorStatus: async () => [{ connectorId: 'ghl', light: 'green' } as ConnectorStatus],
      },
    });
    await checker.check(ctx, ['ghl']);
    expect(events).toHaveLength(0);
  });

  it('il test (probe) si esegue solo per i server collegati; un errore del test diventa rosso', async () => {
    const { checker, calls } = setup({
      probe: async () => {
        throw new Error('rete giù');
      },
    });
    const r = await checker.check(ctx, ['ghl', 'meta-ads']);
    expect(r.connectors.find((c) => c.connectorId === 'ghl')).toMatchObject({ light: 'red' });
    expect(r.connectors.find((c) => c.connectorId === 'ghl')?.detail).toContain('rete giù');
    expect(r.connectors.find((c) => c.connectorId === 'meta-ads')?.reason).toBe('needs_auth');
    expect(calls.mcpList).toBe(1);
  });

  it('solo i connettori richiesti', async () => {
    const { checker, saved } = setup();
    const r = await checker.check(ctx, ['ghl', 'muapi']);
    expect(r.connectors.map((c) => c.connectorId)).toEqual(['ghl', 'muapi']);
    expect(saved).toHaveLength(2);
  });

  it('chiamate concorrenti con gli stessi parametri condividono un solo controllo', async () => {
    const { checker, calls } = setup();
    await Promise.all([checker.check(ctx), checker.check(ctx), checker.check(ctx)]);
    expect(calls.mcpList).toBe(1);
    await checker.check(ctx);
    expect(calls.mcpList).toBe(2);
  });

  it('Claude Code non installato: tutto grigio, errore riportato, nessun crash', async () => {
    const { checker } = setup({
      mcpList: async () => {
        throw new ClaudeCliError('not_installed', 'Claude Code non è installato');
      },
      claudeStatus: undefined,
    });
    const r = await checker.check(ctx);
    expect(r.claudeInstalled).toBe(false);
    expect(r.mcpListError).toMatch(/non è installato/);
    expect(r.connectors.find((c) => c.connectorId === 'claude')?.light).toBe('grey');
    expect(r.connectors.find((c) => c.connectorId === 'ghl')?.light).toBe('grey');
  });

  it('senza dipendenze iniettate non esegue nulla di reale per i connettori non MCP', async () => {
    const checker = new HealthChecker({ mcpList: async () => '', registry: [] });
    expect((await checker.check(ctx)).connectors).toEqual([]);
  });
});

describe('controllo prima di ogni run', () => {
  it('blocca se manca un connettore obbligatorio o va riautenticato; avvisa sui gialli non bloccanti', async () => {
    // Higgsfield lento = giallo non bloccante (prima era l'account diverso, ma ora è personale: decisione 410)
    const { checker } = setup({
      probe: async (spec) => ({
        ok: true,
        latencyMs: spec.id === 'higgsfield' ? 60_000 : 120,
        account: null,
      }),
    });
    const v = await checkBeforeRun(checker, ctx, {
      required: ['ghl', 'meta-ads'],
      optional: ['higgsfield', 'muapi'],
    });
    expect(v.ok).toBe(false);
    expect(v.blocking.map((b) => b.connectorId)).toEqual(['meta-ads']);
    expect(v.warnings.map((w) => w.connectorId)).toEqual(['higgsfield']);
    expect(v.messages[0]).toContain('Meta Ads');
    // muapi facoltativo e assente: non blocca, non avvisa
    expect(v.messages.join(' ')).not.toContain('MuAPI');
  });

  it('via libera se i richiesti sono verdi o gialli non bloccanti; nessun connettore = ok senza controllare', async () => {
    const { checker, calls } = setup();
    expect((await checkBeforeRun(checker, ctx, { required: ['ghl', 'hq-memory'] })).ok).toBe(true);
    expect((await checkBeforeRun(checker, ctx, { required: ['higgsfield'] })).ok).toBe(true);
    const before = calls.mcpList;
    expect(await checkBeforeRun(checker, ctx, { required: [] })).toMatchObject({ ok: true, blocking: [] });
    expect(calls.mcpList).toBe(before);
  });
});

describe("pianificazione: all'avvio e ogni 15 minuti", () => {
  let timers: Array<{ fn: () => void; ms: number; cleared: boolean }>;
  const clock: Clock = {
    setInterval: (fn, ms) => {
      const t = { fn, ms, cleared: false };
      timers.push(t);
      return t;
    },
    clearInterval: (h) => {
      (h as { cleared: boolean }).cleared = true;
    },
  };
  beforeEach(() => {
    timers = [];
  });
  afterEach(() => vi.restoreAllMocks());

  it('controlla subito, poi a ogni intervallo; stop ferma tutto', async () => {
    const { checker, calls } = setup();
    const reports: unknown[] = [];
    const s = new HealthScheduler(checker, ctx, { clock, onReport: (r) => reports.push(r) });
    s.start();
    s.start(); // idempotente
    expect(timers).toHaveLength(1);
    expect(timers[0]?.ms).toBe(HEALTH_CHECK_INTERVAL_MINUTES * 60_000);
    await vi.waitFor(() => expect(reports).toHaveLength(1));
    timers[0]?.fn();
    await vi.waitFor(() => expect(reports).toHaveLength(2));
    expect(calls.mcpList).toBe(2);
    s.stop();
    expect(timers[0]?.cleared).toBe(true);
    expect(s.running).toBe(false);
  });

  it('onStart false: nessun controllo immediato; gli errori vanno a onError', async () => {
    const failing = new HealthChecker({
      mcpList: async () => '',
      registry: [],
      expectedAccounts: () => {
        throw new Error('boom');
      },
    });
    const errors: unknown[] = [];
    const s = new HealthScheduler(failing, ctx, { clock, onStart: false, onError: (e) => errors.push(e) });
    s.start();
    expect(errors).toHaveLength(0);
    timers[0]?.fn();
    await vi.waitFor(() => expect(errors).toHaveLength(1));
  });
});

describe('claude mcp list (senza chiamate reali)', () => {
  const exec = (impl: ExecFn) => impl;
  it("esegue `claude mcp list` e restituisce l'output", async () => {
    const seen: unknown[] = [];
    const out = await runClaudeMcpList(
      exec(async (file, args, o) => {
        seen.push([file, args, o.timeoutMs]);
        return { stdout: LIST, stderr: '' };
      }),
    );
    expect(out).toBe(LIST);
    expect(seen[0]).toEqual(['claude', ['mcp', 'list'], 90_000]);
  });
  it("non installato, timeout, fallimento; ma se c'è output lo usa comunque", async () => {
    await expect(
      runClaudeMcpList(
        exec(async () => {
          throw Object.assign(new Error('spawn'), { code: 'ENOENT' });
        }),
      ),
    ).rejects.toMatchObject({ kind: 'not_installed' });
    await expect(
      runClaudeMcpList(
        exec(async () => {
          throw Object.assign(new Error('t'), { killed: true });
        }),
      ),
    ).rejects.toMatchObject({ kind: 'timeout' });
    await expect(
      runClaudeMcpList(
        exec(async () => {
          throw new Error('x');
        }),
      ),
    ).rejects.toMatchObject({ kind: 'failed' });
    expect(
      await runClaudeMcpList(
        exec(async () => {
          throw Object.assign(new Error('exit 1'), { stdout: LIST });
        }),
      ),
    ).toBe(LIST);
  });
});
