import { fileURLToPath } from 'node:url';
import {
  AgentRegistry,
  DEMO_USER_IDS,
  type DriveClient,
  FakeExecutor,
  InMemoryEventBus,
  type Job,
  type MemberRole,
  MemoryDriveClient,
  WORKSPACE_IDS,
} from '@hq/core';
import { devices } from '@hq/core/fixtures';
import { PgliteDataStore } from '@hq/db/pglite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDriveSyncHandler } from '../src/computer/drive-sync.ts';
import type { ComputerHandlerContext } from '../src/computer/handler-context.ts';
import { createMaterialsSync } from '../src/computer/materials-sync.ts';
import { createLocalRuntime, createMaterialsRefresher, type MaterialsRefresh } from '../src/index.ts';

/**
 * I materiali che il cliente carica su Drive arrivano agli agenti (decisione 556): lettura prima di ogni run, giro orario
 * del computer, prima lettura appena si collega la cartella.
 */
const U = DEMO_USER_IDS;
const WS = WORKSPACE_IDS.salesProcess;
const AGENTS_DIR = fileURLToPath(new URL('../../core/test/fixtures/agents', import.meta.url));

let root: PgliteDataStore;
let drive: MemoryDriveClient;
beforeAll(async () => {
  root = await PgliteDataStore.create();
  drive = new MemoryDriveClient();
}, 60_000);
afterAll(async () => {
  await root.close();
});

/** Lo stesso Drive con qualche metodo cambiato. */
const conDrive = (over: Partial<DriveClient>): MemoryDriveClient =>
  new Proxy(drive, {
    get(target, key) {
      const changed = over[key as keyof DriveClient];
      if (changed) return changed;
      const value = target[key as keyof MemoryDriveClient] as unknown;
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });

let n = 0;
/** Un cliente nuovo con la sua cartella radice su Drive; `struttura` crea e registra anche le sottocartelle. */
async function cliente(name: string, struttura = true) {
  const rootId = `1RadiceProvaMateriali${String(++n).padStart(4, '0')}`;
  drive.createRoot(name, rootId);
  const capo = root.asUser(U.giovanni);
  const c = await capo.clients.createNew({
    workspaceId: WS,
    name,
    driveFolderUrl: `https://drive.google.com/drive/folders/${rootId}`,
  });
  if (struttura) await sync(c.id);
  const cartella = async (path: string) =>
    (await capo.clients.listDriveFolders(c.id)).find((f) => f.logicalPath === path)?.driveFolderId as string;
  return { id: c.id, rootId, cartella };
}

const contesto = (): ComputerHandlerContext =>
  ({
    workspaceId: WS,
    userId: U.giovanni,
    deviceId: 'd',
    role: 'capo',
    store: root.asUser(U.giovanni),
    bus: new InMemoryEventBus(),
    drive,
    now: () => new Date(),
  }) as never;

/** Il job `drive_sync` come lo esegue il computer. */
const sync = (clientId: string, action = 'ensure_structure', ctx = contesto()) =>
  createDriveSyncHandler(ctx)({ payload: { action, clientId }, clientId } as unknown as Job, {} as never);

const feed = async (clientId: string) =>
  (
    await root.db.pg.query<{ summary: string }>(
      "select summary from activity_feed where client_id = $1 and type = 'drive.materials_added' order by created_at",
      [clientId],
    )
  ).rows.map((r) => r.summary);

const indice = async (clientId: string) =>
  (await root.asUser(U.giovanni).clients.listDriveFiles(clientId)).map((f) => f.name).sort();

describe('cartella appena collegata', () => {
  it('crea le sottocartelle e legge subito i materiali che c’erano già, con una riga sola nel feed', async () => {
    const c = await cliente('Forno Aurora', false);
    // il cliente aveva già la sua cartella dei materiali
    const { folder } = await drive.ensureFolder(c.rootId, '01_Materiali cliente');
    drive.addFile(folder.id, 'listino.txt', 'Pane 4 euro al chilo');
    drive.addFile(folder.id, 'vetrina.jpg', 'x', 'image/jpeg');
    const r = await sync(c.id);
    expect(r).toMatchObject({ action: 'ensure_structure', scanned: 2 });
    expect(await indice(c.id)).toEqual(['listino.txt', 'vetrina.jpg']);
    expect(await feed(c.id)).toEqual(['Prima lettura dei materiali su Drive: 2 file']);
  });

  it('se la lettura non riesce le cartelle restano create: i materiali li legge il giro dopo', async () => {
    const c = await cliente('Bar Sport', false);
    const ctx = contesto();
    ctx.drive = conDrive({
      listChildren: async () => {
        throw new Error('Drive non risponde');
      },
    });
    const r = await sync(c.id, 'ensure_structure', ctx);
    expect(r).toMatchObject({ action: 'ensure_structure', created: expect.any(Number) });
    expect(r).not.toHaveProperty('scanned');
  });
});

describe('lettura dei materiali', () => {
  const refresher = (over: { drive?: MemoryDriveClient; now?: () => Date } = {}) =>
    createMaterialsRefresher({
      drive: over.drive ?? drive,
      store: root.asUser(U.giovanni),
      ...(over.now ? { now: over.now } : {}),
    });

  it('trova i file nuovi; poi per dieci minuti non rilegge; dopo sì', async () => {
    const c = await cliente('Palestra Uno');
    let at = Date.parse('2026-12-22T09:00:00Z');
    const r = refresher({ now: () => new Date(at) });
    const cartella = await c.cartella('01_Materiali cliente');
    drive.addFile(cartella, 'primo.txt', '1');
    expect(await r.refresh({ workspaceId: WS, clientId: c.id })).toMatchObject({
      state: 'read',
      added: 1,
      firstRead: true,
    });
    drive.addFile(cartella, 'secondo.txt', '2');
    at += 9 * 60_000;
    expect(await r.refresh({ workspaceId: WS, clientId: c.id })).toEqual({ state: 'fresh' });
    at += 2 * 60_000;
    expect(await r.refresh({ workspaceId: WS, clientId: c.id })).toMatchObject({
      state: 'read',
      added: 1,
      firstRead: false,
    });
    expect(await indice(c.id)).toEqual(['primo.txt', 'secondo.txt']);
    expect(await feed(c.id)).toEqual([
      'Prima lettura dei materiali su Drive: 1 file',
      '1 nuovo materiale caricato da Simulato',
    ]);
  });

  it('due richieste insieme leggono una volta sola; un errore non si ritenta subito e non si lancia', async () => {
    const c = await cliente('Palestra Due');
    let letture = 0;
    let at = Date.parse('2026-12-22T09:00:00Z');
    const conta = conDrive({
      getFolder: async (id) => {
        letture++;
        if (letture > 2) throw new Error('quota finita');
        return drive.getFolder(id);
      },
    });
    const r = refresher({ drive: conta, now: () => new Date(at) });
    const chiedi = () => r.refresh({ workspaceId: WS, clientId: c.id });
    await Promise.all([chiedi(), chiedi(), chiedi()]);
    expect(letture).toBe(2); // le due cartelle, una volta
    at += 11 * 60_000;
    expect(await chiedi()).toEqual({ state: 'failed', error: 'quota finita' });
    const prima = letture;
    at += 60_000;
    expect(await chiedi()).toMatchObject({ state: 'failed' });
    expect(letture).toBe(prima);
    at += 5 * 60_000;
    await chiedi();
    expect(letture).toBeGreaterThan(prima);
  });

  it('cliente senza cartelle: niente errore, e appena si collega la cartella la si legge', async () => {
    const c = await cliente('Studio Tre', false);
    const r = refresher();
    expect(await r.refresh({ workspaceId: WS, clientId: c.id })).toEqual({ state: 'no_folder' });
    await sync(c.id);
    expect(await r.refresh({ workspaceId: WS, clientId: c.id })).toMatchObject({ state: 'read' });
  });

  it('account Google senza accesso: lo dice e non tocca l’elenco che c’è', async () => {
    const c = await cliente('Studio Quattro');
    drive.addFile(await c.cartella('02_Brand'), 'tono.txt', 'diretto');
    await sync(c.id, 'index');
    const altro = new MemoryDriveClient();
    expect(await refresher({ drive: altro }).refresh({ workspaceId: WS, clientId: c.id })).toEqual({
      state: 'unreachable',
    });
    const [f] = await root.asUser(U.giovanni).clients.listDriveFiles(c.id);
    expect(f).toMatchObject({ name: 'tono.txt', deletedAt: null });
  });
});

describe('giro orario del computer', () => {
  const giro = (
    role: MemberRole,
    userId: string,
    refresh: (clientId: string) => MaterialsRefresh,
    over: { drive?: MemoryDriveClient | null; firstAfterMs?: number } = {},
  ) => {
    const chiesti: string[] = [];
    const logs: string[] = [];
    const s = createMaterialsSync({
      refresher: {
        refresh: async ({ clientId }) => {
          chiesti.push(clientId);
          return refresh(clientId);
        },
      },
      store: root.asUser(userId),
      agency: {
        workspaceId: WS,
        workspaceName: 'Sales Process',
        role,
        drive: over.drive === undefined ? drive : over.drive,
      },
      userId,
      ...(over.firstAfterMs !== undefined ? { firstAfterMs: over.firstAfterMs } : {}),
      onLog: (l) => logs.push(l),
    });
    return { s, chiesti, logs };
  };
  const letto = (added: number, firstRead = false): MaterialsRefresh => ({
    state: 'read',
    scanned: added,
    added,
    updated: 0,
    deleted: 0,
    firstRead,
  });

  it('il Capo passa tutti i clienti attivi, gli altri solo i loro; in pausa e archiviati no', async () => {
    const capo = root.asUser(U.giovanni);
    const pausa = await cliente('In pausa');
    await capo.clients.update(pausa.id, { status: 'paused' });
    const { s, chiesti, logs } = giro('capo', U.giovanni, () => letto(2));
    const r = await s.sweep();
    const attivi = (await capo.clients.list(WS)).filter((c) => ['active', 'onboarding'].includes(c.status));
    expect(chiesti.sort()).toEqual(attivi.map((c) => c.id).sort());
    expect(chiesti).not.toContain(pausa.id);
    expect(r).toMatchObject({ read: attivi.length, added: attivi.length * 2 });
    expect(logs).toEqual([
      `agenzia Sales Process: ${attivi.length * 2} nuovi materiali dei clienti su Drive`,
    ]);

    const suoi = await root.asUser(U.operatore).clients.list(WS, { assignedTo: U.operatore });
    const op = giro('operatore', U.operatore, () => letto(0));
    await op.s.sweep();
    expect(op.chiesti.sort()).toEqual(
      suoi
        .filter((c) => ['active', 'onboarding'].includes(c.status))
        .map((c) => c.id)
        .sort(),
    );
    expect(op.chiesti.length).toBeLessThan(chiesti.length);
  });

  it('un cliente che non si legge non ferma gli altri, e lo stesso problema si scrive una volta sola', async () => {
    let primo = '';
    const { s, chiesti, logs } = giro('capo', U.giovanni, (id) => {
      primo ||= id;
      return id === primo ? { state: 'failed', error: 'permesso negato' } : letto(5, true);
    });
    const r = await s.sweep();
    expect(r.problems).toHaveLength(1);
    // le prime letture non sono "nuovi materiali"
    expect(r).toMatchObject({ read: chiesti.length - 1, added: 0 });
    await s.sweep();
    expect(logs.filter((l) => l.includes('permesso negato'))).toHaveLength(1);
  });

  it('parte da solo dopo l’avvio; senza Drive o con la sola lettura non parte', async () => {
    const aspetta = () => new Promise((r) => setTimeout(r, 150));
    const acceso = giro('capo', U.giovanni, () => letto(0), { firstAfterMs: 1 });
    const senza = giro('capo', U.giovanni, () => letto(0), { firstAfterMs: 1, drive: null });
    const ospite = giro('viewer', U.ospite, () => letto(0), { firstAfterMs: 1 });
    for (const g of [acceso, senza, ospite]) g.s.start();
    await aspetta();
    for (const g of [acceso, senza, ospite]) g.s.stop();
    expect(acceso.chiesti.length).toBeGreaterThan(0);
    expect(senza.chiesti).toEqual([]);
    expect(ospite.chiesti).toEqual([]);
  });
});

describe('dentro una run vera', () => {
  it('il listino caricato un attimo prima del lancio arriva all’agente senza che nessuno aggiorni l’elenco', async () => {
    const capo = root.asUser(U.giovanni);
    const registry = new AgentRegistry({ store: capo, agentsDir: AGENTS_DIR });
    await registry.sync(WS);
    const c = await cliente('Centro Danza');
    await capo.clients.setAgentEnabled(c.id, 'clark-kent', true);
    const executor = new FakeExecutor({ responder: () => 'Risposta simulata' });
    const rt = createLocalRuntime({
      store: capo,
      drive,
      agents: registry,
      executor,
      cleanupTempDirs: false,
      skipCliCheck: true,
      exec: async () => ({ stdout: '', stderr: '' }),
    });
    const { folder } = await drive.ensureFolder(await c.cartella('01_Materiali cliente'), 'Corsi 2027');
    drive.addFile(folder.id, 'listino.txt', 'Hip hop bambini: 45 euro al mese');
    for (let i = 0; i < 20; i++) drive.addFile(folder.id, `foto-${i}.jpg`, 'x', 'image/jpeg');
    await rt.runner.launch({
      workspaceId: WS,
      agentSlug: 'clark-kent',
      clientId: c.id,
      automationId: null,
      launchedBy: U.giovanni,
      deviceId: devices.find((d) => d.userId === U.giovanni)?.id ?? null,
    });
    const prompt = executor.calls[0]?.prompt ?? '';
    expect(prompt).toContain('Hip hop bambini: 45 euro al mese');
    expect(prompt).toContain('01_Materiali cliente/Corsi 2027/listino.txt, modificato il ');
    // le foto si elencano per nome, senza far uscire il listino
    expect(prompt).toContain('Foto, video e altri file (qui solo nome e link):');
    expect(prompt).toContain('Nelle stesse cartelle ci sono altri 8 file.');
  });
});
