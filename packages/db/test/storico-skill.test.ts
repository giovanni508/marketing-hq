import {
  DEMO_USER_IDS,
  DeviceInventory,
  historyImportTag,
  sanitizeInventoryText,
  WORKSPACE_IDS,
} from '@hq/core';
import { devices } from '@hq/core/fixtures';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PgliteDataStore } from '../src/pglite.ts';
import { errorOf } from './helpers.ts';

/**
 * Import dello storico (migrazioni 20261220000500 e 20261220000600) e inventario dei computer per la sezione "Skill"
 * (20261220000700). docs/IMPORT-E-CONNETTORI.md §2 e §4.
 */
const U = DEMO_USER_IDS;
const SP = WORKSPACE_IDS.salesProcess;
const DRIVE_ROOT = '1StoricoRootFolder0000';
const PC_CAPO = devices.find((d) => d.userId === U.giovanni && d.workspaceId === SP)!.id;
const PC_SOCIO = devices.find((d) => d.userId === U.socio)!.id;
const sha = (n: number) => n.toString(16).padStart(64, '0');

let root: PgliteDataStore;
let clientId: string;
beforeAll(async () => {
  root = await PgliteDataStore.create();
  const c = await root.asUser(U.giovanni).clients.createNew({
    workspaceId: SP,
    name: 'Cliente Storico',
    accounts: [{ service: 'dropbox', kind: 'folder', externalId: '/clienti/storico' }],
    driveFolderUrl: `https://drive.google.com/drive/folders/${DRIVE_ROOT}`,
    assigneeUserIds: [U.socio, U.operatore],
  });
  clientId = c.id;
});
afterAll(async () => {
  await root.close();
});

const capo = () => root.asUser(U.giovanni);
const manager = () => root.asUser(U.socio);
const operatore = () => root.asUser(U.operatore);
const viewer = () => root.asUser(U.ospite);

describe('import dello storico', () => {
  it('chi può importare: Capo e Manager assegnato; Operatore e Viewer no; sorgenti solo del cliente', async () => {
    expect(
      await errorOf(operatore().imports.create({ clientId, title: 'x', sources: [{ kind: 'upload' }] })),
    ).toMatch(/solo il Capo o il Manager/);
    expect(
      await errorOf(viewer().imports.create({ clientId, title: 'x', sources: [{ kind: 'upload' }] })),
    ).toMatch(/solo il Capo o il Manager/);
    for (const sources of [
      [{ kind: 'drive' as const, folderId: '1AltraCartellaNonDelCliente' }],
      [{ kind: 'dropbox' as const, path: '/clienti/altro' }],
      [{ kind: 'dropbox' as const, path: '/clienti/storicox' }],
    ])
      expect(await errorOf(capo().imports.create({ clientId, title: 'x', sources }))).toMatch(
        /sorgenti non valide/,
      );
  });

  it('Drive/Dropbox partono subito: job per il solo computer di chi ha chiesto, con le capacità giuste', async () => {
    const imp = await manager().imports.create({
      clientId,
      title: 'Chat e documenti 2023',
      sources: [
        { kind: 'drive', folderId: DRIVE_ROOT },
        { kind: 'dropbox', path: '/clienti/storico/chat whatsapp' },
      ],
    });
    expect(imp.status).toBe('queued');
    const job = await root.db.pg.query<{
      kind: string;
      target_user_id: string;
      required_capabilities: string[];
    }>(`select kind, target_user_id, required_capabilities from public.job_queue where id = $1`, [imp.jobId]);
    expect(job.rows[0]).toEqual({
      kind: 'history_import',
      target_user_id: U.socio,
      required_capabilities: ['claude', 'google-drive', 'dropbox'],
    });
    // un solo import aperto per cliente
    expect(
      await errorOf(capo().imports.create({ clientId, title: 'altro', sources: [{ kind: 'upload' }] })),
    ).toMatch(/già un import in corso/);
    // il computer del Capo non lo prende (non è di chi l'ha chiesto); quello del Manager sì
    const byCapo = await capo().jobs.claim(PC_CAPO, ['claude', 'google-drive', 'dropbox']);
    expect(byCapo?.id).not.toBe(imp.jobId);
    const bySocio = await manager().jobs.claim(PC_SOCIO, ['claude', 'google-drive', 'dropbox']);
    expect(bySocio?.id).toBe(imp.jobId);

    // il computer di chi ha chiesto avanza: file, doppioni, esiti, chiusura
    await manager().imports.report(imp.id, { status: 'running', phase: 'collecting' });
    expect(await errorOf(capo().imports.report(imp.id, { status: 'running', phase: 'reading' }))).toMatch(
      /solo il computer di chi l'ha chiesto/,
    );
    const a = await manager().imports.registerItem({
      importId: imp.id,
      source: 'drive',
      name: 'Chat WhatsApp con Mario.txt',
      sha256: sha(1),
      bytes: 1200,
      kind: 'whatsapp',
    });
    expect(a.status).toBe('pending');
    const dup = await manager().imports.registerItem({
      importId: imp.id,
      source: 'dropbox',
      name: 'copia.txt',
      sha256: sha(1),
      bytes: 1200,
    });
    expect(dup).toMatchObject({ status: 'skipped', reason: 'duplicate', id: a.id });
    await manager().imports.finishItem(a.id, { status: 'done', chunks: 2, memoryWritten: 3 });
    await root.db.pg.query(
      `insert into public.memory_entries (workspace_id, scope, client_id, title, body, author_type, author_agent_slug, tags)
       values ($1, 'client', $2, 'Tono', 'Il cliente preferisce il tu.', 'agent', 'alfred', $3)`,
      [SP, clientId, [historyImportTag(imp.id), 'origine:storico']],
    );
    await manager().imports.report(imp.id, { status: 'running', phase: 'reading', chunksTotal: 2 });
    const done = await manager().imports.report(imp.id, { status: 'done' });
    expect(done).toMatchObject({
      status: 'done',
      filesTotal: 2,
      filesDone: 1,
      filesSkipped: 1,
      chunksDone: 2,
      memoryWritten: 3,
      phase: null,
    });
    expect(done.finishedAt).not.toBeNull();

    // nomi dei file: Capo e Manager assegnato sì, Operatore e Viewer no (l'avanzamento lo vedono tutti)
    expect(await capo().imports.listItems(imp.id)).toHaveLength(1);
    expect(await operatore().imports.listItems(imp.id)).toEqual([]);
    expect(await viewer().imports.listItems(imp.id)).toEqual([]);
    expect((await viewer().imports.list(SP, { clientId }))[0]?.id).toBe(imp.id);

    // cancellazione: via la memoria taggata e i nomi dei file; poi lo stesso file si può reimportare
    expect(await errorOf(operatore().imports.purge(imp.id))).toMatch(/solo il Capo o il Manager/);
    const purged = await capo().imports.purge(imp.id);
    expect(purged.status).toBe('purged');
    const mem = await root.db.pg.query<{ n: number }>(
      `select count(*)::int as n from public.memory_entries where $1 = any (tags)`,
      [historyImportTag(imp.id)],
    );
    expect(mem.rows[0]?.n).toBe(0);
    expect(await capo().imports.listItems(imp.id)).toEqual([]);
  });

  it("caricamento dall'app: resta in attesa finché chi l'ha chiesto non lo avvia; annullare in coda chiude anche il job", async () => {
    const imp = await capo().imports.create({
      clientId,
      title: 'Esportazione Telegram',
      sources: [{ kind: 'upload' }],
    });
    expect(imp.status).toBe('uploading');
    expect(imp.jobId).toBeNull();
    expect(await errorOf(manager().imports.start(imp.id))).toMatch(/solo chi l'ha chiesto/);
    const started = await capo().imports.start(imp.id);
    expect(started.status).toBe('queued');
    const cancelled = await manager().imports.cancel(imp.id);
    expect(cancelled.status).toBe('cancelled');
    const job = await root.db.pg.query<{ status: string }>(
      `select status from public.job_queue where id = $1`,
      [started.jobId],
    );
    expect(job.rows[0]?.status).toBe('cancelled');
  });

  it('annullare un import in corso: il computer lo legge e può solo chiudere come annullato', async () => {
    const imp = await capo().imports.create({
      clientId,
      title: 'Documenti',
      sources: [{ kind: 'drive', folderId: DRIVE_ROOT }],
    });
    // il computer ha preso il job (lease valido): l'import è davvero in corso
    expect((await capo().jobs.claim(PC_CAPO, ['claude', 'google-drive']))?.id).toBe(imp.jobId);
    await capo().imports.report(imp.id, { status: 'running', phase: 'collecting' });
    const asked = await manager().imports.cancel(imp.id);
    expect(asked.status).toBe('running');
    expect(asked.cancelRequestedBy).toBe(U.socio);
    expect(
      await errorOf(
        capo().imports.registerItem({
          importId: imp.id,
          source: 'drive',
          name: 'a.pdf',
          sha256: sha(9),
          bytes: 10,
        }),
      ),
    ).toMatch(/import non in corso/);
    expect(await errorOf(capo().imports.report(imp.id, { status: 'done' }))).toMatch(/chiudi come cancelled/);
    expect((await capo().imports.report(imp.id, { status: 'cancelled' })).status).toBe('cancelled');
  });

  it("nessuna scrittura diretta sulle tabelle dell'import", async () => {
    expect(
      await errorOf(
        root.db.asUser(U.giovanni, (tx) =>
          tx.query(
            `insert into public.client_imports (workspace_id, client_id, title, sources, created_by) values ($1, $2, 'x', '[{"kind":"upload"}]', $3)`,
            [SP, clientId, U.giovanni],
          ),
        ),
      ),
    ).toMatch(/permission denied/);
  });
});

describe('inventario dei computer (sezione Skill)', () => {
  const inventory = {
    deviceId: PC_SOCIO,
    claudeVersion: '2.1.332',
    skills: [
      {
        name: 'ghl-builder',
        description: 'Costruisce in GHL',
        origin: 'project' as const,
        enabled: true,
        inRuns: null,
      },
      {
        name: 'brainstorming',
        description: 'Progetta',
        origin: 'plugin' as const,
        plugin: 'superpowers',
        enabled: true,
        inRuns: false,
      },
    ],
    plugins: [
      { name: 'superpowers', marketplace: 'claude-plugins-official', version: '5.0.0', enabled: true },
    ],
    mcpServers: [{ name: 'claude.ai Dropbox', connectorId: 'dropbox', status: 'connected' as const }],
  };

  it('ognuno riporta il proprio computer; lo legge intero solo lui e il Capo', async () => {
    const saved = await manager().inventory.report(inventory);
    expect(saved).toMatchObject({ deviceId: PC_SOCIO, userId: U.socio, workspaceId: SP });
    expect(DeviceInventory.parse(saved).skills).toHaveLength(2);
    // la riga completa la leggono il proprietario e il Capo (decisione 319); Viewer e colleghi no
    expect((await manager().inventory.list(SP)).map((i) => i.deviceId)).toContain(PC_SOCIO);
    expect((await capo().inventory.list(SP)).map((i) => i.deviceId)).toContain(PC_SOCIO);
    expect(await viewer().inventory.list(SP)).toEqual([]);
    expect(await operatore().inventory.list(SP)).toEqual([]);
    expect(await errorOf(capo().inventory.report({ ...inventory }))).toMatch(
      /solo il proprio computer|row-level/,
    );
  });

  it('il DB rifiuta percorsi ed email anche se il runner sbaglia; la ripulitura del contratto li toglie', async () => {
    for (const description of [
      'vedi C:\\Users\\giovanni\\x',
      'in /home/giovanni/.claude',
      'scrivi a mario@esempio.it',
    ]) {
      expect(
        await errorOf(
          root.db.asUser(U.socio, (tx) =>
            tx.query(`update public.device_inventory set skills = $1::jsonb where device_id = $2`, [
              JSON.stringify([{ name: 'x', description, origin: 'user', enabled: true, inRuns: null }]),
              PC_SOCIO,
            ]),
          ),
        ),
      ).toMatch(/check constraint/);
    }
    expect(sanitizeInventoryText('Legge C:\\Users\\g\\file.md e scrive a mario@esempio.it')).toBe(
      'Legge … e scrive a …',
    );
    expect(sanitizeInventoryText('   ')).toBeNull();
  });
});
