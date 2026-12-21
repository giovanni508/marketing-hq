import {
  DEMO_USER_IDS,
  type Draft,
  type DriveLink,
  type EventBus,
  InMemoryEventBus,
  MemoryDriveClient,
  PILOT_CLIENT_ID,
  WORKSPACE_IDS,
} from '@hq/core';
import { driveFolders } from '@hq/core/fixtures';
import { createDraftOutcomeRepository } from '@hq/db';
import { PgGateway, PgliteDataStore } from '@hq/db/pglite';
import { driveOutputWriter } from '@hq/drive';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDraftOutcomeSync, draftSheetLink } from '../src/computer/draft-outcomes.ts';

/** Esiti delle bozze su Drive scritti dal computer di chi ha deciso (decisioni 448 e 450). */
const U = DEMO_USER_IDS;
const WS = WORKSPACE_IDS.salesProcess;
const ROOT_ID = '1DemoPilotRootFolderId000';

let root: PgliteDataStore;
let drive: MemoryDriveClient;
beforeAll(async () => {
  root = await PgliteDataStore.create();
  const capo = root.asUser(U.giovanni);
  await capo.clients.upsertDriveFolders(driveFolders.map(({ id: _id, createdAt: _c, ...f }) => f));
  await capo.clients.setAgentEnabled(PILOT_CLIENT_ID, 'clark-kent', true).catch(() => undefined);
  drive = new MemoryDriveClient();
  drive.createRoot('Palestra Demo Pilota', ROOT_ID);
}, 60_000);
afterAll(async () => {
  await root.close();
});

const sheet: DriveLink = {
  fileId: 'scheda-1',
  name: '2026-12-21_clark-kent_Bozza – Risposta a Chiara.md',
  url: 'https://drive.google.com/file/d/scheda-1/view',
  mimeType: 'text/markdown',
  logicalPath: '06_Report/2026-12',
};

async function decided(title: string, by: 'capo' | 'manager' = 'capo', links: DriveLink[] = [sheet]) {
  const d = await root.asUser(U.operatore).drafts.create({
    workspaceId: WS,
    runId: null,
    clientId: PILOT_CLIENT_ID,
    agentSlug: 'clark-kent',
    actionId: 'richiesta-recensione',
    level: 'action',
    isPublication: false,
    title,
    rationale: 'Cliente soddisfatta',
    estimatedImpact: null,
    estimatedCostEur: null,
    payload: { testo: 'Ciao Chiara, ci lasci una recensione?' },
    originalPayload: null,
    diff: null,
    createdBy: null,
    driveLinks: links,
  } as never);
  const who = by === 'capo' ? U.giovanni : U.socio;
  return root.asUser(who).drafts.decide(d.id, { status: 'rejected', reason: 'Troppo presto' });
}

function syncFor(
  uid: string,
  opts: { drive?: MemoryDriveClient | null; bus?: EventBus; role?: 'capo' | 'manager' | 'viewer' } = {},
) {
  const store = root.asUser(uid);
  const d = opts.drive === undefined ? drive : opts.drive;
  const logs: string[] = [];
  const sync = createDraftOutcomeSync({
    repo: createDraftOutcomeRepository(new PgGateway(root.db, uid)),
    store,
    agency: {
      workspaceId: WS,
      workspaceName: 'Sales Process',
      role: opts.role ?? 'capo',
      bus: opts.bus ?? new InMemoryEventBus(),
      drive: d,
    },
    agents: { get: () => undefined },
    writer: d ? driveOutputWriter({ drive: d, store: store.clients }) : null,
    onLog: (l) => logs.push(l),
  });
  return { sync, logs };
}

const reload = async (id: string): Promise<Draft> => (await root.asUser(U.giovanni).drafts.get(id)) as Draft;

describe('esiti su Drive dal computer di chi ha deciso', () => {
  it('scrive «Esito – titolo» accanto alla scheda e lo registra nella bozza', async () => {
    const d = await decided('Risposta a Chiara');
    const { sync } = syncFor(U.giovanni);
    const r = await sync.sweep();
    expect(r.written).toBeGreaterThanOrEqual(1);
    const after = await reload(d.id);
    expect(after.outcomeFileAt).not.toBeNull();
    const esito = after.driveLinks.find((l) => l.name.includes('Esito – Risposta a Chiara'));
    expect(esito?.logicalPath).toBe('06_Report/2026-12');
    const text = drive.contentOf(esito?.fileId ?? '') ?? '';
    expect(text).toContain('- Decisione: Rifiutata');
    expect(text).toContain('- Chi ha deciso: ');
    expect(text).toContain('- Motivo: Troppo presto');
    expect(text).toContain('- Cliente: Palestra Demo Pilota');
    expect(text).toContain(sheet.url);
    // un secondo giro non riscrive nulla
    expect((await sync.sweep()).written).toBe(0);
  });

  it('senza Drive salta e lo dice una volta; il Viewer non fa giri', async () => {
    const d = await decided('Senza Drive');
    const { sync, logs } = syncFor(U.giovanni, { drive: null });
    const r = await sync.sweep();
    expect(r.skipped).toBeGreaterThanOrEqual(1);
    await sync.sweep();
    expect(logs.filter((l) => l.includes('Drive non è collegato'))).toHaveLength(1);
    expect((await reload(d.id)).outcomeFileAt).toBeNull();
    // poi, con Drive, lo scrive
    await syncFor(U.giovanni).sync.sweep();
    expect((await reload(d.id)).outcomeFileAt).not.toBeNull();
    const viewer = syncFor(U.ospite, { role: 'viewer' }).sync;
    viewer.start();
    viewer.stop();
  });

  it('senza scheda va nella cartella degli output; deciso dal Manager lo scrive il suo computer', async () => {
    const d = await decided('Del Manager', 'manager', []);
    expect((await syncFor(U.giovanni).sync.sweep()).written).toBe(0);
    await syncFor(U.socio).sync.sweep();
    const after = await reload(d.id);
    expect(after.outcomeFileAt).not.toBeNull();
    expect(after.driveLinks[0]?.logicalPath).toMatch(/^06_Report\/\d{4}-\d{2}$/);
  });

  it('errore di Drive: la bozza resta da scrivere e si riprova più tardi', async () => {
    const d = await decided('Drive rotto');
    const store = root.asUser(U.giovanni);
    const logs: string[] = [];
    let t = Date.parse('2026-12-21T10:00:00Z');
    let fail = true;
    const sync = createDraftOutcomeSync({
      repo: createDraftOutcomeRepository(new PgGateway(root.db, U.giovanni)),
      store,
      agency: {
        workspaceId: WS,
        workspaceName: 'Sales Process',
        role: 'capo',
        bus: new InMemoryEventBus(),
        drive,
      },
      agents: { get: () => undefined },
      writer: {
        write: (input) =>
          fail
            ? Promise.reject(new Error('quota superata'))
            : driveOutputWriter({ drive, store: store.clients }).write(input),
      },
      now: () => new Date(t),
      onLog: (l) => logs.push(l),
    });
    const first = await sync.sweep();
    expect(first.failed).toBeGreaterThanOrEqual(1);
    expect(logs.some((l) => l.includes('quota superata'))).toBe(true);
    fail = false;
    await sync.sweep();
    expect((await reload(d.id)).outcomeFileAt).toBeNull(); // troppo presto per riprovare
    t += 16 * 60_000;
    await sync.sweep();
    expect((await reload(d.id)).outcomeFileAt).not.toBeNull();
  });

  it('la scheda si riconosce dal nome, altrimenti il primo link', () => {
    const other: DriveLink = { ...sheet, fileId: 'x', name: '2026-12-21_clark-kent_Allegato.md' };
    expect(draftSheetLink({ driveLinks: [other, sheet] })?.fileId).toBe('scheda-1');
    expect(draftSheetLink({ driveLinks: [other] })?.fileId).toBe('x');
    expect(draftSheetLink({ driveLinks: [] })).toBeNull();
  });
});
