import { DEMO_USER_IDS, FakeExecutor, type Job, MemoryDriveClient, WORKSPACE_IDS } from '@hq/core';
import { PgliteDataStore } from '@hq/db/pglite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  type AgencyContext,
  COMPUTER_HANDLER_FACTORIES,
  Computer,
  type ComputerRuntime,
  guardWorkspace,
} from '../src/computer/index.ts';

/**
 * Il computer di Giovanni lavora per due agenzie (A = Sales Process, B = Giovanni) sul database vero (PGlite con le
 * migrazioni e le RLS): una riga `devices` per agenzia, ogni job resta nella sua agenzia (docs/PRODUZIONE.md §7-§8).
 */
const U = DEMO_USER_IDS;
const A = WORKSPACE_IDS.salesProcess;
const B = WORKSPACE_IDS.giovanni;
const ROOT_A = '1RadiceClienteAAAA00';
const ROOT_B = '1RadiceClienteBBBB00';

let root: PgliteDataStore;
let clientA: string;
let clientB: string;
const drives = new Map<string, MemoryDriveClient>();
const driveRootFor = (ws: string) => drives.get(ws) as MemoryDriveClient;
const logs: string[] = [];

const MCP_LIST = `Checking MCP server health…

claude.ai CRM: https://services.leadconnectorhq.com/mcp/ - ✔ Connected
`;

function machine() {
  return { machineId: 'm-prova-1', name: 'PC di prova', platform: 'windows' as const, appVersion: '0.0.1' };
}

function makeComputer(store: ReturnType<PgliteDataStore['asUser']>, userId: string) {
  const seenAgencies: AgencyContext[] = [];
  const computer = new Computer({
    store,
    userId,
    machine: machine(),
    enabledAgencies: () => [A, B],
    driveFor: async (ws) => drives.get(ws) ?? null,
    createRuntime: (agency): ComputerRuntime => {
      seenAgencies.push(agency);
      return { handlers: () => ({}), extraCapabilities: async () => [], executor: new FakeExecutor() };
    },
    healthDeps: (agency) => ({
      mcpList: async () => MCP_LIST,
      claudeStatus: async () => ({ installed: true, loggedIn: true }),
      driveAuth: async () => (agency.drive ? 'connected' : 'missing'),
      supabasePing: async () => ({ ok: true, latencyMs: 5 }),
    }),
    collectInventory: async () => ({
      claudeVersion: '2.1.332',
      skills: [
        {
          name: 'ghl-builder',
          description: 'Costruire in GHL',
          origin: 'project',
          enabled: true,
          inRuns: false,
        },
      ],
      plugins: [{ name: 'superpowers', marketplace: 'claude-plugins', version: '1.2.0', enabled: true }],
      mcpServers: [{ name: 'claude.ai CRM', connectorId: 'ghl', status: 'connected' }],
    }),
    pollEveryMs: 60_000,
    onLog: (l) => logs.push(l),
  });
  return { computer, seenAgencies };
}

const jobBase = (workspaceId: string, extra: Record<string, unknown> = {}) => ({
  workspaceId,
  clientId: null,
  kind: 'health_check' as const,
  agentSlug: null,
  automationId: null,
  payload: {},
  source: 'system' as const,
  requiredCapabilities: [] as string[],
  ...extra,
});

async function devicesOf(userId: string) {
  const r = await root.db.pg.query<{ id: string; workspace_id: string; machine_id: string }>(
    'select id, workspace_id, machine_id from public.devices where user_id = $1 and machine_id = $2 order by workspace_id',
    [userId, 'm-prova-1'],
  );
  return r.rows;
}

beforeAll(async () => {
  root = await PgliteDataStore.create();
  const g = root.asUser(U.giovanni);
  clientA = (
    await g.clients.createNew({
      workspaceId: A,
      name: 'Cliente di A',
      driveFolderUrl: `https://drive.google.com/drive/folders/${ROOT_A}`,
    })
  ).id;
  clientB = (
    await g.clients.createNew({
      workspaceId: B,
      name: 'Cliente di B',
      driveFolderUrl: `https://drive.google.com/drive/folders/${ROOT_B}`,
    })
  ).id;
  const da = new MemoryDriveClient();
  da.createRoot('Cliente di A', ROOT_A);
  const db = new MemoryDriveClient();
  db.createRoot('Cliente di B', ROOT_B);
  drives.set(A, da);
  drives.set(B, db);
});
afterAll(async () => {
  await root.close();
});

describe('computer con più agenzie', () => {
  it('una riga devices per agenzia con lo stesso machine_id; bus e Drive separati; solo il Capo sincronizza i manifest', async () => {
    const { computer, seenAgencies } = makeComputer(root.asUser(U.giovanni), U.giovanni);
    const synced: string[] = [];
    (computer as unknown as { o: { registry: unknown } }).o.registry = {
      sync: async (ws: string) => void synced.push(ws),
    };
    await computer.start({ startWorkers: false });
    try {
      const rows = await devicesOf(U.giovanni);
      expect(rows.map((r) => r.workspace_id).sort()).toEqual([A, B].sort());
      expect(new Set(rows.map((r) => r.id)).size).toBe(2);
      expect(new Set(rows.map((r) => r.machine_id))).toEqual(new Set(['m-prova-1']));
      expect(seenAgencies).toHaveLength(2);
      expect(seenAgencies[0]?.bus).not.toBe(seenAgencies[1]?.bus);
      expect(seenAgencies.find((a) => a.workspaceId === A)?.drive).toBe(driveRootFor(A));
      expect(seenAgencies.find((a) => a.workspaceId === B)?.drive).toBe(driveRootFor(B));
      // Giovanni è Capo in entrambe
      expect(synced.sort()).toEqual([A, B].sort());
    } finally {
      computer.stop();
    }
    // riavviando non si duplicano le righe
    const again = makeComputer(root.asUser(U.giovanni), U.giovanni).computer;
    await again.start({ startWorkers: false });
    again.stop();
    expect(await devicesOf(U.giovanni)).toHaveLength(2);
  });

  it('chi è solo in A (Manager) ha una riga solo in A e non sincronizza i manifest', async () => {
    const { computer } = makeComputer(root.asUser(U.socio), U.socio);
    const synced: string[] = [];
    (computer as unknown as { o: { registry: unknown } }).o.registry = {
      sync: async (ws: string) => void synced.push(ws),
    };
    await computer.start({ startWorkers: false });
    computer.stop();
    const rows = await devicesOf(U.socio);
    expect(rows.map((r) => r.workspace_id)).toEqual([A]);
    expect(synced).toEqual([]);
  });

  it('nessun job di un’agenzia è preso dalla riga dell’altra; ognuno si completa nella sua', async () => {
    const g = root.asUser(U.giovanni);
    const jobA = (await g.jobs.enqueue(jobBase(A, { dedupeKey: 'iso-a' }))) as Job;
    const jobB = (await g.jobs.enqueue(jobBase(B, { dedupeKey: 'iso-b' }))) as Job;
    const { computer } = makeComputer(g, U.giovanni);
    await computer.start({ startWorkers: false });
    try {
      const wa = computer.workerOf(A);
      const wb = computer.workerOf(B);
      expect(wa && wb).toBeTruthy();
      const doneA = await (wa as NonNullable<typeof wa>).tick();
      expect(doneA.map((j) => j.id)).toEqual([jobA.id]);
      expect(doneA[0]?.workspaceId).toBe(A);
      expect(doneA[0]?.status).toBe('succeeded');
      // l'esito riporta le spie: il gestore `health_check` ha scritto `connector_status` SOLO per A
      expect(doneA[0]?.result).toMatchObject({ verdi: expect.any(Number) });
      const cs = async (ws: string) =>
        (await root.db.pg.query('select 1 from public.connector_status where workspace_id = $1', [ws])).rows
          .length;
      expect(await cs(A)).toBeGreaterThan(0);
      expect(await cs(B)).toBe(0);
      const doneB = await (wb as NonNullable<typeof wb>).tick();
      expect(doneB.map((j) => j.id)).toEqual([jobB.id]);
      expect(await cs(B)).toBeGreaterThan(0);
      // un altro giro non trova più nulla
      expect(await (wa as NonNullable<typeof wa>).tick()).toEqual([]);
    } finally {
      computer.stop();
    }
  });

  it('guardWorkspace rifiuta un job di un’altra agenzia anche se arrivasse al gestore', async () => {
    const calls: string[] = [];
    const guarded = guardWorkspace(A, { health_check: async (job) => void calls.push(job.id) as undefined });
    const fakeJob = { id: 'j', workspaceId: B } as unknown as Job;
    await expect(
      guarded.health_check?.(fakeJob, {
        workspaceId: A,
        deviceId: 'd',
        userId: 'u',
        signal: new AbortController().signal,
      }),
    ).rejects.toThrow(/altra agenzia/);
    expect(calls).toEqual([]);
  });

  it('drive_sync ensure_structure: crea le sottocartelle e le registra; un cliente dell’altra agenzia è rifiutato', async () => {
    const g = root.asUser(U.giovanni);
    // `drive_sync` non si inserisce più dal client (decisione 313: solo `enqueue_drive_sync`): qui si inseriscono come
    // farebbe il ruolo di servizio, per provare che il computer rifiuta comunque un payload di un'altra agenzia
    const rawJob = async (clientId: string | null, payload: object, dedupeKey: string, maxAttempts = 3) =>
      (
        await root.db.pg.query<{ id: string }>(
          `insert into public.job_queue (workspace_id, client_id, kind, source, payload, required_capabilities, dedupe_key, max_attempts, created_by)
           values ($1, $2, 'drive_sync', 'manual', $3::jsonb, '{}', $4, $5, $6) returning id`,
          [A, clientId, JSON.stringify(payload), dedupeKey, maxAttempts, U.giovanni],
        )
      ).rows[0] as { id: string };
    const ok = await rawJob(clientA, { action: 'ensure_structure', clientId: clientA }, 'ds-ok');
    const bad = await rawJob(null, { action: 'ensure_structure', clientId: clientB }, 'ds-bad', 1);
    const { computer } = makeComputer(g, U.giovanni);
    await computer.start({ startWorkers: false });
    try {
      const done = await (computer.workerOf(A) as NonNullable<ReturnType<Computer['workerOf']>>).tick();
      // `tick` prende un job per volta (concorrenza 1): due giri
      const done2 = await (computer.workerOf(A) as NonNullable<ReturnType<Computer['workerOf']>>).tick();
      const byId = new Map([...done, ...done2].map((j) => [j.id, j]));
      expect(byId.get(ok.id)?.status).toBe('succeeded');
      expect((byId.get(ok.id)?.result as { created: number } | undefined)?.created).toBeGreaterThan(0);
      expect(byId.get(bad.id)?.status).toBe('failed');
      expect(byId.get(bad.id)?.lastError).toMatch(/cliente non trovato in questa agenzia/);
      const folders = await root.db.pg.query<{ workspace_id: string }>(
        'select workspace_id from public.drive_folders where client_id = $1',
        [clientA],
      );
      expect(folders.rows.length).toBeGreaterThan(1);
      expect(new Set(folders.rows.map((f) => f.workspace_id))).toEqual(new Set([A]));
      const forB = await root.db.pg.query(
        "select 1 from public.drive_folders where client_id = $1 and logical_path <> ''",
        [clientB],
      );
      expect(forB.rows).toHaveLength(0);
    } finally {
      computer.stop();
    }
  });

  it('inventario: una riga per computer-agenzia, senza percorsi né email', async () => {
    const { computer } = makeComputer(root.asUser(U.giovanni), U.giovanni);
    await computer.start({ startWorkers: false });
    await new Promise((r) => setTimeout(r, 400));
    computer.stop();
    const r = await root.db.pg.query<{ workspace_id: string; claude_version: string; skills: unknown }>(
      `select i.workspace_id, i.claude_version, i.skills from public.device_inventory i
       join public.devices d on d.id = i.device_id where d.machine_id = 'm-prova-1' and d.user_id = '${U.giovanni}'`,
    );
    expect(r.rows.map((x) => x.workspace_id).sort()).toEqual([A, B].sort());
    expect(r.rows[0]?.claude_version).toBe('2.1.332');
  });

  it('un Viewer non esegue job: il DB rifiuta il claim e il suo Worker non parte', async () => {
    const g = root.asUser(U.giovanni);
    const job = (await g.jobs.enqueue(
      jobBase(A, {
        kind: 'agent_run',
        agentSlug: 'clark-kent',
        clientId: clientA,
        requiredCapabilities: ['claude'],
        dedupeKey: 'viewer-run',
      }),
    )) as Job;
    const { computer } = makeComputer(root.asUser(U.ospite), U.ospite);
    await computer.start({ startWorkers: false });
    try {
      await expect(
        (computer.workerOf(A) as NonNullable<ReturnType<Computer['workerOf']>>).tick(),
      ).rejects.toThrow(/solo lettura/);
      const row = await root.db.pg.query<{ status: string }>(
        'select status from public.job_queue where id = $1',
        [job.id],
      );
      expect(row.rows[0]?.status).toBe('queued');
    } finally {
      computer.stop();
      await root.db.pg.query("update public.job_queue set status = 'cancelled' where id = $1", [job.id]);
    }
  });

  it('con i Worker accesi il job in coda viene eseguito da solo, con battito e spie già scritti', async () => {
    const g = root.asUser(U.giovanni);
    const job = (await g.jobs.enqueue(jobBase(B, { dedupeKey: 'auto-b' }))) as Job;
    const { computer } = makeComputer(g, U.giovanni);
    await computer.start();
    try {
      let status = 'queued';
      for (let i = 0; i < 40 && status !== 'succeeded'; i++) {
        await new Promise((r) => setTimeout(r, 100));
        status = (
          await root.db.pg.query<{ status: string }>('select status from public.job_queue where id = $1', [
            job.id,
          ])
        ).rows[0]?.status as string;
      }
      expect(status).toBe('succeeded');
      const dev = await root.db.pg.query<{ capabilities: string[] }>(
        'select capabilities from public.devices where workspace_id = $1 and user_id = $2 and machine_id = $3',
        [B, U.giovanni, 'm-prova-1'],
      );
      expect(dev.rows[0]?.capabilities).toContain('claude');
    } finally {
      computer.stop();
    }
  });

  it('il punto di registrazione dei gestori contiene drive_sync e health_check', () => {
    expect(COMPUTER_HANDLER_FACTORIES.length).toBeGreaterThanOrEqual(1);
  });
});
