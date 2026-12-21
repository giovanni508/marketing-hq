import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DEMO_USER_IDS, type DriveClient, FakeExecutor, MemoryDriveClient, WORKSPACE_IDS } from '@hq/core';
import { PgliteDataStore } from '@hq/db/pglite';
import type { StoredGoogleTokens, TokenStore } from '@hq/drive';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  type AgencyContext,
  Computer,
  ComputerConfigStore,
  createDriveResolver,
  findAgency,
  LEGACY_DRIVE_ACCOUNT,
} from '../src/computer/index.ts';
import {
  INVENTORY_SKILLS_MAX_BYTES,
  type InventorySnapshot,
  scopeInventory,
} from '../src/inventory/index.ts';

const U = DEMO_USER_IDS;
const A = WORKSPACE_IDS.salesProcess;
const B = WORKSPACE_IDS.giovanni;
let root: PgliteDataStore;

beforeAll(async () => {
  root = await PgliteDataStore.create();
});
afterAll(async () => {
  await root.close();
});

function build(enabled: string[], logs: string[], reported?: InventorySnapshot[]) {
  const seen: AgencyContext[] = [];
  const computer = new Computer({
    store: root.asUser(U.giovanni),
    userId: U.giovanni,
    machine: { machineId: 'm-abil', name: 'PC', platform: 'windows', appVersion: '0' },
    enabledAgencies: () => enabled,
    createRuntime: (agency) => {
      seen.push(agency);
      return { handlers: () => ({}), extraCapabilities: async () => [], executor: new FakeExecutor() };
    },
    collectInventory: async () => ({
      claudeVersion: '2.1.0',
      skills: [
        { name: 'ghl-builder', description: null, origin: 'project', enabled: true, inRuns: false },
        { name: 'cliente-rossi-srl', description: null, origin: 'user', enabled: true, inRuns: null },
      ],
      plugins: [{ name: 'plugin-privato', marketplace: null, version: null, enabled: true }],
      mcpServers: [
        { name: 'claude.ai CRM', connectorId: 'ghl', status: 'connected' },
        { name: 'dominio-cliente-altra-agenzia.it', connectorId: null, status: 'connected' },
      ],
    }),
    inventoryNeeds: () => ({ skills: ['ghl-builder'], connectors: ['ghl'] }),
    pollEveryMs: 60_000,
    onLog: (l) => logs.push(l),
  });
  void reported;
  return { computer, seen };
}

describe('abilitazione delle agenzie sul computer', () => {
  it("un'agenzia non abilitata non parte: nessuna riga devices, nessun Worker, avviso una sola volta", async () => {
    const logs: string[] = [];
    const { computer, seen } = build([A], logs);
    await computer.start({ startWorkers: false });
    await computer.sync({ startWorkers: false });
    try {
      expect(computer.workerOf(A)).toBeTruthy();
      expect(computer.workerOf(B)).toBeUndefined();
      expect(seen.map((s) => s.workspaceId)).toEqual([A]);
      expect(computer.servedCount).toBe(1);
      const rows = await root.db.pg.query(
        'select 1 from public.devices where workspace_id = $1 and machine_id = $2',
        [B, 'm-abil'],
      );
      expect(rows.rows).toHaveLength(0);
      expect(logs.filter((l) => /non è abilitata/.test(l))).toHaveLength(1);
      expect(logs.some((l) => /abilita /.test(l))).toBe(true);
      expect(logs.some((l) => /ATTENZIONE/.test(l))).toBe(false);
    } finally {
      computer.stop();
    }
  });

  it('nessuna agenzia abilitata: il computer non prende nulla', async () => {
    const { computer } = build([], []);
    await computer.start({ startWorkers: false });
    expect(computer.agencies).toEqual([]);
    computer.stop();
  });

  it('con due agenzie abilitate: avviso chiaro che Drive e GHL sono separati', async () => {
    const logs: string[] = [];
    const { computer } = build([A, B], logs);
    await computer.start({ startWorkers: false });
    computer.stop();
    const warn = logs.find((l) => /ATTENZIONE/.test(l));
    expect(warn).toMatch(/questo computer lavora per .+ e .+/);
    expect(warn).toMatch(/Drive e GHL sono separati per agenzia/);
  });

  it("abilitare dopo l'avvio con sync() fa partire solo quell'agenzia; disabilitare la ferma", async () => {
    let enabled: string[] = [A];
    const logs: string[] = [];
    const computer = new Computer({
      store: root.asUser(U.giovanni),
      userId: U.giovanni,
      machine: { machineId: 'm-abil2', name: 'PC', platform: 'windows', appVersion: '0' },
      enabledAgencies: () => enabled,
      createRuntime: () => ({
        handlers: () => ({}),
        extraCapabilities: async () => [],
        executor: new FakeExecutor(),
      }),
      pollEveryMs: 60_000,
      onLog: (l) => logs.push(l),
    });
    await computer.start({ startWorkers: false });
    expect(computer.agencies.map((a) => a.workspaceId)).toEqual([A]);
    enabled = [A, B];
    await computer.sync({ startWorkers: false });
    expect(computer.agencies.map((a) => a.workspaceId).sort()).toEqual([A, B].sort());
    enabled = [B];
    await computer.sync({ startWorkers: false });
    expect(computer.agencies.map((a) => a.workspaceId)).toEqual([B]);
    computer.stop();
  });

  it('inventario: ogni agenzia riceve tutte le skill (decisione 446); plugin e connettori solo dei manifest, più "altri N"', async () => {
    const logs: string[] = [];
    const { computer } = build([A], logs);
    await computer.start({ startWorkers: false });
    await new Promise((r) => setTimeout(r, 400));
    computer.stop();
    const r = await root.db.pg.query<{
      skills: Array<{ name: string }>;
      plugins: Array<{ name: string }>;
      mcp_servers: Array<{ name: string }>;
    }>(
      `select i.skills, i.plugins, i.mcp_servers from public.device_inventory i
       join public.devices d on d.id = i.device_id where d.machine_id = 'm-abil' and d.workspace_id = '${A}'`,
    );
    const json = JSON.stringify(r.rows);
    expect(r.rows[0]?.skills.map((s) => s.name).sort()).toEqual(['cliente-rossi-srl', 'ghl-builder']);
    expect(json).not.toContain('plugin-privato');
    expect(json).not.toContain('dominio-cliente-altra-agenzia');
    expect(json).not.toMatch(/altre \d/);
    expect(r.rows[0]?.plugins.map((s) => s.name)).toContain('altri 1');
    expect(r.rows[0]?.mcp_servers.map((s) => s.name)).toContain('altri 1');
  });
});

describe('scopeInventory', () => {
  const snap: InventorySnapshot = {
    claudeVersion: null,
    skills: [
      {
        name: 'brainstorming',
        description: null,
        origin: 'plugin',
        plugin: 'sp',
        enabled: true,
        inRuns: false,
      },
      { name: 'x', description: null, origin: 'user', enabled: true, inRuns: null },
    ],
    plugins: [
      { name: 'sp', marketplace: null, version: null, enabled: true },
      { name: 'altro', marketplace: null, version: null, enabled: true },
    ],
    mcpServers: [],
  };
  it('tutte le skill con il loro nome; il plugin solo se una skill richiesta viene da lui; senza bisogni plugin contati', () => {
    const a = scopeInventory(snap, { skills: ['Brainstorming'], connectors: [] });
    expect(a.skills.map((s) => s.name)).toEqual(['brainstorming', 'x']);
    expect(a.plugins.map((s) => s.name)).toEqual(['sp', 'altri 1']);
    const b = scopeInventory(snap, { skills: [], connectors: [] });
    expect(b.skills.map((s) => s.name)).toEqual(['brainstorming', 'x']);
    expect(b.plugins.map((s) => s.name)).toEqual(['altri 2']);
    expect(b.mcpServers).toEqual([]);
  });
  it('salta un nome che il database rifiuterebbe; con un inventario enorme toglie le descrizioni non usate dagli agenti', () => {
    const odd = scopeInventory(
      {
        ...snap,
        skills: [
          ...snap.skills,
          { name: 'mario@example.com', description: null, origin: 'user', enabled: true, inRuns: null },
        ],
      },
      { skills: [], connectors: [] },
    );
    expect(odd.skills.map((s) => s.name)).toEqual(['brainstorming', 'x']);
    const many = Array.from({ length: 900 }, (_, i) => ({
      name: `skill-${i}`,
      description: 'd'.repeat(200),
      origin: 'user' as const,
      enabled: true,
      inRuns: null,
    }));
    const big = scopeInventory({ ...snap, skills: [...many] }, { skills: ['skill-3'], connectors: [] });
    expect(big.skills).toHaveLength(900);
    expect(big.skills.find((s) => s.name === 'skill-3')?.description).toHaveLength(200);
    expect(big.skills.filter((s) => s.description !== null)).toHaveLength(1);
    expect(JSON.stringify(big.skills).length).toBeLessThan(INVENTORY_SKILLS_MAX_BYTES);
  });
});

describe('configurazione locale', () => {
  it('abilita, disabilita, senza duplicati; file mancante = nessuna agenzia', () => {
    const dir = mkdtempSync(join(tmpdir(), 'hq-cfg-'));
    const c = new ComputerConfigStore(join(dir, 'sotto', 'computer.json'));
    expect(c.enabled()).toEqual([]);
    expect(c.exists()).toBe(false);
    c.enable(A);
    c.enable(A);
    c.enable(B);
    expect(new ComputerConfigStore(join(dir, 'sotto', 'computer.json')).enabled()).toEqual([A, B]);
    c.disable(A);
    expect(c.enabled()).toEqual([B]);
  });
  it('findAgency per slug, nome o id', () => {
    const l = [{ id: A, slug: 'sales-process', name: 'Sales Process' }];
    expect(findAgency(l, 'SALES-process')?.id).toBe(A);
    expect(findAgency(l, 'sales process')?.id).toBe(A);
    expect(findAgency(l, A)?.id).toBe(A);
    expect(findAgency(l, 'altra')).toBeUndefined();
  });
});

describe('Drive per agenzia', () => {
  function tokens(initial: Record<string, StoredGoogleTokens> = {}) {
    const m = new Map(Object.entries(initial));
    const store: TokenStore = {
      load: async (a) => m.get(a) ?? null,
      save: async (a, t) => void m.set(a, t),
      clear: async (a) => void m.delete(a),
    };
    return { m, store };
  }
  const tok = (x: string) => ({ refresh_token: x }) as StoredGoogleTokens;
  function resolver(t: TokenStore, served: number) {
    const created: string[] = [];
    const logs: string[] = [];
    const r = createDriveResolver({
      tokens: t,
      create: (account) => {
        created.push(account);
        return new MemoryDriveClient() as DriveClient;
      },
      oauthConfigured: () => true,
      servedCount: () => served,
      onLog: (l) => logs.push(l),
    });
    return { ...r, created, logs };
  }

  it("il token si legge con account = id agenzia: un'agenzia senza token non usa quello di un'altra", async () => {
    const t = tokens({ [A]: tok('a') });
    const r = resolver(t.store, 2);
    expect(await r.driveFor(A)).not.toBeNull();
    expect(await r.driveFor(B)).toBeNull();
    expect(r.created).toEqual([A]);
  });
  it('il vecchio token "default" vale solo con una agenzia e viene migrato', async () => {
    const t = tokens({ [LEGACY_DRIVE_ACCOUNT]: tok('vecchio') });
    const r = resolver(t.store, 1);
    expect(await r.driveFor(A)).not.toBeNull();
    expect(t.m.get(A)?.refresh_token).toBe('vecchio');
    expect(t.m.has(LEGACY_DRIVE_ACCOUNT)).toBe(false);
    expect(await r.driveFor(B)).toBeNull();
  });
  it('con più agenzie il vecchio token non si usa e non si tocca', async () => {
    const t = tokens({ [LEGACY_DRIVE_ACCOUNT]: tok('vecchio') });
    const r = resolver(t.store, 2);
    expect(await r.driveFor(A)).toBeNull();
    expect(await r.driveFor(B)).toBeNull();
    expect(t.m.has(LEGACY_DRIVE_ACCOUNT)).toBe(true);
    expect(r.logs.join(' ')).toMatch(/drive login --agenzia/);
  });
  it('senza OAuth configurato niente Drive', async () => {
    const t = tokens({ [A]: tok('a') });
    const r = createDriveResolver({
      tokens: t.store,
      create: () => new MemoryDriveClient() as DriveClient,
      oauthConfigured: () => false,
      servedCount: () => 1,
    });
    expect(await r.driveFor(A)).toBeNull();
  });
});
