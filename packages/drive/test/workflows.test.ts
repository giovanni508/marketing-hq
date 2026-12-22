import {
  DEFAULT_FOLDER_TEMPLATE,
  DriveFolderCreatedEvent,
  DriveNewFileEvent,
  folderTemplatePaths,
  PILOT_CLIENT_ID,
  WORKSPACE_IDS,
} from '@hq/core';
import { describe, expect, it } from 'vitest';
import {
  applySharingProposal,
  checkMembersAccess,
  ensureClientFolderStructure,
  indexClientMaterials,
  isMonthlyFolder,
  resolveClientRootFolder,
  type ShareableDriveClient,
  summarizeNewMaterials,
  writeAgentOutput,
} from '../src/index.ts';
import { makeDrive } from './helpers.ts';
import { CollectingBus, MemoryDriveStore } from './memory-store.ts';

const ws = WORKSPACE_IDS.salesProcess;
const client = PILOT_CLIENT_ID;

async function setup() {
  const drive = makeDrive();
  const root = await drive.createSharedRoot('Palestra Demo Pilota');
  const store = new MemoryDriveStore();
  const bus = new CollectingBus();
  const res = await ensureClientFolderStructure(
    { drive, store, bus },
    { workspaceId: ws, clientId: client, rootFolderId: root.id, template: DEFAULT_FOLDER_TEMPLATE },
  );
  return { drive, root, store, bus, res };
}

describe('struttura cartelle del cliente', () => {
  it('crea il template, registra le cartelle e pubblica drive.folder_created (validi per il contratto)', async () => {
    const { store, bus, res } = await setup();
    const paths = folderTemplatePaths(DEFAULT_FOLDER_TEMPLATE);
    expect(res.createdPaths).toEqual(paths);
    expect(store.folders).toHaveLength(paths.length + 1);
    expect(store.folders.filter((f) => f.isRoot)).toHaveLength(1);
    expect(bus.events).toHaveLength(paths.length);
    for (const e of bus.events) expect(DriveFolderCreatedEvent.safeParse(e).success).toBe(true);
  });

  it('seconda esecuzione: nessuna nuova cartella, nessun evento, nessun duplicato nello store', async () => {
    const { drive, root, store, bus } = await setup();
    const again = await ensureClientFolderStructure(
      { drive, store, bus },
      { workspaceId: ws, clientId: client, rootFolderId: root.id, template: DEFAULT_FOLDER_TEMPLATE },
    );
    expect(again.createdPaths).toEqual([]);
    expect(bus.events).toHaveLength(folderTemplatePaths(DEFAULT_FOLDER_TEMPLATE).length);
    expect(store.folders).toHaveLength(folderTemplatePaths(DEFAULT_FOLDER_TEMPLATE).length + 1);
  });

  it('un template modificato aggiunge solo le cartelle nuove', async () => {
    const { drive, root, store, bus } = await setup();
    const extended = {
      ...DEFAULT_FOLDER_TEMPLATE,
      version: 2,
      folders: [...DEFAULT_FOLDER_TEMPLATE.folders, { name: '09_Eventi' }],
    };
    const res = await ensureClientFolderStructure(
      { drive, store, bus },
      { workspaceId: ws, clientId: client, rootFolderId: root.id, template: extended },
    );
    expect(res.createdPaths).toEqual(['09_Eventi']);
  });

  it('resolveClientRootFolder accetta link e id, rifiuta il resto', async () => {
    const { drive, root } = await setup();
    expect((await resolveClientRootFolder(drive, root.url)).id).toBe(root.id);
    expect((await resolveClientRootFolder(drive, root.id)).id).toBe(root.id);
    await expect(resolveClientRootFolder(drive, 'https://example.com/pagina')).rejects.toMatchObject({
      code: 'invalid_input',
    });
    await expect(
      resolveClientRootFolder(drive, 'https://drive.google.com/drive/folders/1AbCdEfGhIjKlMnOp'),
    ).rejects.toMatchObject({ code: 'not_found' });
  });
});

describe('accesso dei membri', () => {
  const members = [
    { displayName: 'Giovanni', email: 'giovanni@example.com' },
    { displayName: 'Filippo', email: 'filippo@example.com' },
    { displayName: 'Michele', email: 'michele@example.com' },
  ];

  it('segnala chi non ha accesso e propone la condivisione, poi applicata', async () => {
    const { drive, root } = await setup();
    const report = await checkMembersAccess(drive, root.id, members);
    expect(report.ok).toBe(false);
    expect(report.withAccess.map((m) => m.displayName)).toEqual(['Giovanni']);
    expect(report.proposal?.emails).toEqual(['filippo@example.com', 'michele@example.com']);
    expect(report.proposal?.message).toBe(
      'Filippo e Michele non hanno accesso alla cartella del cliente: condividerla?',
    );
    await applySharingProposal(drive as ShareableDriveClient, report.proposal as never);
    const after = await checkMembersAccess(drive, root.id, members);
    expect(after.ok).toBe(true);
    expect(after.proposal).toBeNull();
  });

  it('messaggio al singolare', async () => {
    const { drive, root } = await setup();
    const r = await checkMembersAccess(drive, root.id, members.slice(0, 2));
    expect(r.proposal?.message).toBe('Filippo non ha accesso alla cartella del cliente: condividerla?');
  });
});

describe('indice dei materiali', () => {
  it('baseline: indicizza senza annunciare; poi rileva solo i nuovi, con chi li ha caricati', async () => {
    const { drive, store, bus } = await setup();
    const mat = (
      await drive.listChildren(
        (await store.listDriveFolders(client)).find((f) => f.isRoot)?.driveFolderId as string,
      )
    ).find((f) => f.name === '01_Materiali cliente');
    const brand = (
      await drive.listChildren(
        (await store.listDriveFolders(client)).find((f) => f.isRoot)?.driveFolderId as string,
      )
    ).find((f) => f.name === '02_Brand');
    await drive.simulateUpload({
      parentId: mat?.id as string,
      name: 'logo.png',
      content: 'x',
      uploadedBy: 'Cliente',
    });
    bus.events.length = 0;

    const first = await indexClientMaterials(
      { drive, store, bus },
      { workspaceId: ws, clientId: client, baseline: true },
    );
    expect(first).toMatchObject({ scanned: 1, newFiles: [], summaries: [] });
    expect(store.files).toHaveLength(1);
    expect(bus.events).toHaveLength(0);

    for (const n of ['a.jpg', 'b.jpg'])
      await drive.simulateUpload({ parentId: mat?.id as string, name: n, content: n, uploadedBy: 'Filippo' });
    await drive.simulateUpload({
      parentId: brand?.id as string,
      name: 'brandbook.pdf',
      content: 'p',
      uploadedBy: 'Michele',
    });
    const second = await indexClientMaterials({ drive, store, bus }, { workspaceId: ws, clientId: client });
    expect(second.scanned).toBe(4);
    expect(second.newFiles.map((f) => f.name).sort()).toEqual(['a.jpg', 'b.jpg', 'brandbook.pdf']);
    expect(second.summaries.sort()).toEqual([
      '1 nuovo materiale caricato da Michele',
      '2 nuovi materiali caricati da Filippo',
    ]);
    expect(bus.events).toHaveLength(3);
    for (const e of bus.events) expect(DriveNewFileEvent.safeParse(e).success).toBe(true);
    expect(store.files.find((f) => f.name === 'brandbook.pdf')).toMatchObject({
      logicalPath: '02_Brand',
      uploadedByName: 'Michele',
    });

    const third = await indexClientMaterials({ drive, store, bus }, { workspaceId: ws, clientId: client });
    expect(third.newFiles).toEqual([]);
    expect(bus.events).toHaveLength(3);
  });

  it("l'indice segna i file cancellati su Drive (e li toglie se ricompaiono)", async () => {
    const { drive, store } = await setup();
    const rootId = (await store.listDriveFolders(client)).find((f) => f.isRoot)?.driveFolderId as string;
    const mat = (await drive.listChildren(rootId)).find((f) => f.name === '01_Materiali cliente');
    const keep = await drive.simulateUpload({
      parentId: mat?.id as string,
      name: 'k.pdf',
      content: 'k',
      uploadedBy: 'A',
    });
    const gone = await drive.simulateUpload({
      parentId: mat?.id as string,
      name: 'g.pdf',
      content: 'g',
      uploadedBy: 'A',
    });
    await indexClientMaterials({ drive, store }, { workspaceId: ws, clientId: client, baseline: true });
    await drive.simulateDelete(gone.id);
    const r = await indexClientMaterials({ drive, store }, { workspaceId: ws, clientId: client });
    expect(r.deleted).toBe(1);
    expect(store.files.find((f) => f.driveFileId === gone.id)?.deletedAt).toBeTruthy();
    expect(store.files.find((f) => f.driveFileId === keep.id)?.deletedAt ?? null).toBeNull();
    // una seconda sincronizzazione non lo conta di nuovo
    expect(
      (await indexClientMaterials({ drive, store }, { workspaceId: ws, clientId: client })).deleted,
    ).toBe(0);
  });

  it('scende nelle sottocartelle e conserva run/bozza dei file già indicizzati', async () => {
    const { drive, store } = await setup();
    const rootId = (await store.listDriveFolders(client)).find((f) => f.isRoot)?.driveFolderId as string;
    const mat = (await drive.listChildren(rootId)).find((f) => f.name === '01_Materiali cliente');
    const { folder: sub } = await drive.ensureFolder(mat?.id as string, 'Foto 2026');
    await drive.simulateUpload({ parentId: sub.id, name: 'f1.jpg', content: '1', uploadedBy: 'Anna' });
    await indexClientMaterials({ drive, store }, { workspaceId: ws, clientId: client });
    const entry = store.files[0];
    expect(entry?.logicalPath).toBe('01_Materiali cliente/Foto 2026');
    if (entry) entry.runId = '00000000-0000-4000-8000-0000000000f1';
    // il file viene modificato: l'indice si aggiorna ma non è "nuovo" e mantiene runId
    await drive.simulateUpload({ parentId: sub.id, name: 'f2.jpg', content: '2', uploadedBy: 'Anna' });
    const res = await indexClientMaterials({ drive, store }, { workspaceId: ws, clientId: client });
    expect(res.newFiles.map((f) => f.name)).toEqual(['f2.jpg']);
    expect(store.files.find((f) => f.name === 'f1.jpg')?.runId).toBe('00000000-0000-4000-8000-0000000000f1');
  });

  it("ignora i file fuori da Materiali e Brand e registra l'attività", async () => {
    const { drive, store } = await setup();
    const rootId = (await store.listDriveFolders(client)).find((f) => f.isRoot)?.driveFolderId as string;
    const report = (await drive.listChildren(rootId)).find((f) => f.name === '06_Report');
    await drive.simulateUpload({
      parentId: report?.id as string,
      name: 'r.md',
      content: 'r',
      uploadedBy: 'Alfred',
    });
    const logged: unknown[] = [];
    const res = await indexClientMaterials(
      {
        drive,
        store,
        activity: {
          logActivity: async (a) => {
            logged.push(a);
            return { ...a, id: 'x', createdAt: '' } as never;
          },
        },
      },
      { workspaceId: ws, clientId: client },
    );
    expect(res.scanned).toBe(0);
    expect(logged).toEqual([]);
  });

  it('activity: una riga per persona con la frase pronta', async () => {
    const { drive, store } = await setup();
    const rootId = (await store.listDriveFolders(client)).find((f) => f.isRoot)?.driveFolderId as string;
    const mat = (await drive.listChildren(rootId)).find((f) => f.name === '01_Materiali cliente');
    for (const n of ['1', '2', '3'])
      await drive.simulateUpload({
        parentId: mat?.id as string,
        name: `${n}.jpg`,
        content: n,
        uploadedBy: 'Filippo',
      });
    const logged: Array<{ summary: string; type: string }> = [];
    await indexClientMaterials(
      {
        drive,
        store,
        activity: {
          logActivity: async (a) => {
            logged.push(a);
            return a as never;
          },
        },
      },
      { workspaceId: ws, clientId: client },
    );
    expect(logged).toMatchObject([
      { type: 'drive.materials_added', summary: '3 nuovi materiali caricati da Filippo' },
    ]);
  });

  /** Id della cartella «01_Materiali cliente» del cliente di prova. */
  const materialsFolder = (store: MemoryDriveStore): string =>
    store.folders.find((f) => f.logicalPath === '01_Materiali cliente')?.driveFolderId as string;

  it('prima lettura: una riga sola nel feed e nessun evento per file; dalla seconda si annunciano i nuovi (556)', async () => {
    const { drive, store, bus } = await setup();
    const parentId = materialsFolder(store);
    for (const n of ['a.jpg', 'b.jpg', 'c.pdf'])
      await drive.simulateUpload({ parentId, name: n, content: n, uploadedBy: 'Filippo' });
    // un file scritto da un agente in 02_Brand non vuol dire che i materiali siano già stati letti
    store.files.push({
      driveFileId: 'agente-1',
      logicalPath: '02_Brand',
      name: 'guida.md',
      runId: 'r1',
      deletedAt: null,
      modifiedAt: '2026-12-01T00:00:00.000Z',
    } as never);
    bus.events.length = 0;
    const logged: Array<{ summary: string; payload: unknown }> = [];
    const activity = {
      logActivity: async (a: { summary: string; payload: unknown }) => {
        logged.push(a);
        return a as never;
      },
    };
    const input = { workspaceId: ws, clientId: client, summarizeFirstRead: true };
    const first = await indexClientMaterials({ drive, store, bus, activity } as never, input);
    expect(first).toMatchObject({ firstRead: true, scanned: 3, folders: 2, unreachable: [] });
    expect(bus.events).toHaveLength(0);
    expect(logged).toMatchObject([
      {
        summary: 'Prima lettura dei materiali su Drive: 3 file',
        payload: { count: 3, firstRead: true },
      },
    ]);

    await drive.simulateUpload({ parentId, name: 'd.pdf', content: 'd', uploadedBy: 'Filippo' });
    const second = await indexClientMaterials({ drive, store, bus, activity } as never, input);
    expect(second).toMatchObject({ firstRead: false });
    expect(second.newFiles.map((f) => f.name)).toEqual(['d.pdf']);
    expect(bus.events).toHaveLength(1);
    expect(logged.at(-1)?.summary).toBe('1 nuovo materiale caricato da Filippo');
  });

  it('una cartella vuota non riempie il feed; tanti file insieme: una riga, nessuna valanga di eventi', async () => {
    const { drive, store, bus } = await setup();
    bus.events.length = 0;
    const logged: Array<{ summary: string }> = [];
    const deps = {
      drive,
      store,
      bus,
      activity: {
        logActivity: async (a: { summary: string }) => {
          logged.push(a);
          return a as never;
        },
      },
    } as never;
    const input = { workspaceId: ws, clientId: client, summarizeFirstRead: true };
    await indexClientMaterials(deps, input);
    expect(logged).toEqual([]);
    const parentId = materialsFolder(store);
    await drive.simulateUpload({ parentId, name: 'primo.pdf', content: '0', uploadedBy: 'Anna' });
    await indexClientMaterials(deps, input);
    for (let i = 0; i < 25; i++)
      await drive.simulateUpload({ parentId, name: `foto-${i}.jpg`, content: `${i}`, uploadedBy: 'Anna' });
    await indexClientMaterials(deps, input);
    expect(logged.map((l) => l.summary)).toEqual([
      'Prima lettura dei materiali su Drive: 1 file',
      '25 nuovi materiali caricati da Anna',
    ]);
    expect(bus.events).toHaveLength(0);
  });

  it('chi non può aprire la cartella non segna come cancellati i file che c’erano', async () => {
    const { drive, store } = await setup();
    await drive.simulateUpload({
      parentId: materialsFolder(store),
      name: 'listino.pdf',
      content: 'x',
      uploadedBy: 'Cliente',
    });
    const input = { workspaceId: ws, clientId: client };
    await indexClientMaterials({ drive, store }, input);
    const closed = Object.create(drive) as typeof drive;
    closed.getFolder = async () => null;
    closed.listChildren = async () => [];
    const r = await indexClientMaterials({ drive: closed, store }, input);
    expect(r).toMatchObject({ folders: 0, deleted: 0, unreachable: ['01_Materiali cliente', '02_Brand'] });
    expect(store.files[0]?.deletedAt ?? null).toBeNull();
  });

  it('summarizeNewMaterials gestisce autore sconosciuto', () => {
    expect(summarizeNewMaterials([{ uploadedByName: null }, { uploadedByName: null }])).toEqual([
      '2 nuovi materiali caricati',
    ]);
  });
});

describe('scrittura degli output', () => {
  it('nome AAAA-MM-GG_agente_titolo nella cartella dichiarata, registrato con run e bozza', async () => {
    const { drive, root, store } = await setup();
    const out = await writeAgentOutput(
      { drive, store },
      {
        workspaceId: ws,
        clientId: client,
        rootFolderId: root.id,
        agentSlug: 'tony-stark',
        title: 'Copy campagna: estate/2027',
        content: '# Copy',
        folder: '03_Marketing/Ads Meta',
        date: new Date('2026-12-19T10:00:00Z'),
        runId: '00000000-0000-4000-8000-0000000000f1',
        draftId: '00000000-0000-4000-8000-0000000000f2',
      },
    );
    expect(out.link.name).toBe('2026-12-19_tony-stark_Copy campagna- estate-2027.md');
    expect(out.logicalPath).toBe('03_Marketing/Ads Meta');
    expect(await drive.readText(out.link.fileId)).toBe('# Copy');
    expect(store.files.at(-1)).toMatchObject({
      runId: '00000000-0000-4000-8000-0000000000f1',
      draftId: '00000000-0000-4000-8000-0000000000f2',
      logicalPath: '03_Marketing/Ads Meta',
    });
  });

  it('sottocartelle AAAA-MM dove previsto (briefing, piani editoriali, report)', async () => {
    const { drive, root } = await setup();
    const date = new Date('2026-12-19T10:00:00Z');
    const base = {
      workspaceId: ws,
      clientId: client,
      rootFolderId: root.id,
      agentSlug: 'charles-xavier',
      content: 'x',
      date,
    };
    const briefing = await writeAgentOutput(
      { drive },
      { ...base, title: 'Briefing', folder: '06_Report/Briefing' },
    );
    const plan = await writeAgentOutput(
      { drive },
      { ...base, title: 'Piano', folder: '04_Social/Piani editoriali' },
    );
    const ads = await writeAgentOutput({ drive }, { ...base, title: 'Ads', folder: '03_Marketing/Ads Meta' });
    expect(briefing.logicalPath).toBe('06_Report/Briefing/2026-12');
    expect(plan.logicalPath).toBe('04_Social/Piani editoriali/2026-12');
    expect(ads.logicalPath).toBe('03_Marketing/Ads Meta');
    // una seconda scrittura nello stesso mese riusa la cartella AAAA-MM
    const again = await writeAgentOutput(
      { drive },
      { ...base, title: 'Briefing 2', folder: '06_Report/Briefing' },
    );
    expect(again.folder.id).toBe(briefing.folder.id);
    expect(isMonthlyFolder('06_report/briefing/')).toBe(true);
    expect(isMonthlyFolder('05_Sito e SEO')).toBe(false);
  });

  it('usa il fuso del workspace per la data (mezzanotte a Roma)', async () => {
    const { drive, root } = await setup();
    const out = await writeAgentOutput(
      { drive },
      {
        workspaceId: ws,
        clientId: client,
        rootFolderId: root.id,
        agentSlug: 'charles-xavier',
        title: 'Briefing',
        content: 'x',
        folder: '06_Report/Briefing',
        date: new Date('2026-12-31T23:30:00Z'),
      },
    );
    expect(out.link.name.startsWith('2027-01-01_')).toBe(true);
    expect(out.logicalPath).toBe('06_Report/Briefing/2027-01');
  });

  it('errori: cartella non dichiarata o radice inesistente', async () => {
    const { drive, root } = await setup();
    const base = { workspaceId: ws, clientId: client, agentSlug: 'a-b', title: 't', content: 'x' };
    await expect(
      writeAgentOutput({ drive }, { ...base, rootFolderId: root.id, folder: '' }),
    ).rejects.toMatchObject({ code: 'invalid_input' });
    await expect(
      writeAgentOutput({ drive }, { ...base, rootFolderId: 'simdrive_zzzzzzzz', folder: '06_Report' }),
    ).rejects.toMatchObject({ code: 'not_found' });
  });
});
