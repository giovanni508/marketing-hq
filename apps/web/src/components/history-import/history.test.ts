import { DEMO_USER_IDS, PILOT_CLIENT_ID, WORKSPACE_IDS } from '@hq/core/browser';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FixtureDataSource } from '@/data/fixture-source';
import type { SkillsSnapshot } from '@/data/types';
import { checkImportFiles, storageSafeNames, uploadToImportBucket } from '@/lib/import-upload';
import { estimateImport, estimateText, progressOf, purgeWarning, reasonLabel } from './model';
import { agentsOf, cellText, skillRows } from './skill-model';

const SP = WORKSPACE_IDS.salesProcess;
const U = DEMO_USER_IDS;

describe('modello del pannello Storico', () => {
  it('stima: un pezzo da 60.000 caratteri a lettura, 12 letture all’ora', () => {
    expect(estimateImport(0)).toEqual({ reads: 0, hours: 0 });
    expect(estimateImport(100)).toEqual({ reads: 1, hours: 0.1 });
    expect(estimateImport(14 * 60_000)).toEqual({ reads: 14, hours: 1.2 });
    expect(estimateText(14 * 60_000)).toBe('circa 14 letture di Alfred, circa 1,2 ore');
    expect(estimateText(0)).toBeNull();
  });

  it('avanzamento e motivi leggibili; la cancellazione dice cosa resta su Drive e Dropbox', () => {
    expect(progressOf({ filesTotal: 10, filesDone: 4, filesSkipped: 2, filesFailed: 1 } as never)).toEqual({
      value: 7,
      max: 10,
    });
    expect(progressOf({ filesTotal: 0 } as never)).toBeNull();
    expect(reasonLabel('duplicate')).toBe('già importato');
    expect(reasonLabel(null)).toBeNull();
    const w = purgeWarning([{ kind: 'upload' }, { kind: 'dropbox', path: '/clienti/x' }]);
    expect(w).toMatch(/Restano dove sono/);
    expect(w).toMatch(/Drive in 01_Materiali cliente\/Storico/);
    expect(w).toMatch(/cartella Dropbox/);
    // il riepilogo scritto su Drive e la bozza in Approvazioni: la conferma lo dice chiaramente
    expect(w).toMatch(/bozza di riepilogo in Approvazioni/);
    expect(w).toMatch(/«_riepilogo…».*eliminalo da Drive/);
  });
});

describe('caricamento dei file', () => {
  it('limiti: file, byte per file e per import', () => {
    expect(checkImportFiles([])).toMatch(/almeno un file/);
    expect(checkImportFiles([{ name: 'grosso.zip', size: 51 * 1024 * 1024 }])).toMatch(/supera 50 MB/);
    expect(
      checkImportFiles(Array.from({ length: 7 }, (_, i) => ({ name: `f${i}`, size: 49 * 1024 * 1024 }))),
    ).toMatch(/300 MB/);
    expect(checkImportFiles([{ name: 'ok.txt', size: 1000 }])).toBeNull();
  });

  it('nomi adatti allo Storage, senza barre né doppioni', () => {
    expect(storageSafeNames(['a/b\\c.txt', 'chat.txt', 'Chat.txt', '..nascosto', 'è ok.pdf'])).toEqual([
      'a_b_c.txt',
      'chat.txt',
      'Chat (2).txt',
      '_nascosto',
      'è ok.pdf',
    ]);
  });

  it('scrive nel bucket privato con il token della persona (nessun client di autenticazione nel browser)', async () => {
    const f = vi.fn(async () => new Response('{}', { status: 200 }));
    await uploadToImportBucket(
      {
        supabaseUrl: 'https://x.supabase.co/',
        anonKey: 'sb_publishable_x',
        accessToken: 'jwt',
        workspaceId: 'ws',
        importId: 'imp',
      },
      { name: 'chat 1.txt', mimeType: 'text/plain', bytes: new Uint8Array([1]) },
      f as unknown as typeof fetch,
    );
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://x.supabase.co/storage/v1/object/hq-import/ws/imp/chat%201.txt');
    expect((init.headers as Record<string, string>).authorization).toBe('Bearer jwt');
    expect((init.headers as Record<string, string>)['x-upsert']).toBe('false');
    const bad = vi.fn(async () => new Response('policy', { status: 403 }));
    await expect(
      uploadToImportBucket(
        {
          supabaseUrl: 'https://x.supabase.co',
          anonKey: 'k',
          accessToken: 't',
          workspaceId: 'w',
          importId: 'i',
        },
        { name: 'a.txt', mimeType: '', bytes: new Uint8Array() },
        bad as unknown as typeof fetch,
      ),
    ).rejects.toThrow(/non riuscito \(403\)/);
  });
});

describe('modello della pagina Skill', () => {
  const snap: SkillsSnapshot = {
    computers: [
      {
        deviceId: 'd1',
        deviceName: 'PC ufficio',
        userId: 'u1',
        userName: 'Giovanni',
        online: true,
        inventory: {
          deviceId: 'd1',
          workspaceId: 'w',
          userId: 'u1',
          claudeVersion: '2.1.301',
          skills: [
            { name: 'ghl-builder', description: 'GHL', origin: 'project', enabled: true, inRuns: null },
            { name: 'pdf', description: 'PDF', origin: 'user', enabled: false, inRuns: true },
          ],
          plugins: [],
          mcpServers: [],
          reportedAt: '2026-12-20T10:00:00.000Z',
        },
      },
      {
        deviceId: 'd2',
        deviceName: 'Portatile',
        userId: 'u2',
        userName: 'Socio',
        online: false,
        inventory: null,
      },
    ],
    usedBy: { 'ghl-builder': ['Bruno'], 'skill-fantasma': ['Kai'] },
    missing: [],
  };

  it('tabella skill × computer con "usata da", filtri e skill dichiarate ma assenti', () => {
    const all = skillRows(snap, { origin: '', agent: '', text: '' });
    expect(all.map((r) => r.name)).toEqual(['ghl-builder', 'pdf', 'skill-fantasma']);
    expect(skillRows(snap, { origin: 'user', agent: '', text: '' }).map((r) => r.name)).toEqual(['pdf']);
    expect(skillRows(snap, { origin: '', agent: 'Bruno', text: '' }).map((r) => r.name)).toEqual([
      'ghl-builder',
    ]);
    expect(skillRows(snap, { origin: '', agent: '', text: 'fantasma' })).toHaveLength(1);
    expect(agentsOf(snap)).toEqual(['Bruno', 'Kai']);
  });

  it('non dice mai "disponibile agli agenti" senza averlo verificato', () => {
    const [ghl, pdf, ghost] = skillRows(snap, { origin: '', agent: '', text: '' });
    expect(cellText(ghl?.perComputer.d1 ?? null)).toBe('attiva · negli agenti non verificato');
    expect(cellText(pdf?.perComputer.d1 ?? null)).toBe('presente, spenta');
    expect(cellText(ghost?.perComputer.d1 ?? null)).toBe('manca');
    expect(cellText({ enabled: true, inRuns: true })).toMatch(/vista nelle run/);
    expect(cellText({ enabled: true, inRuns: false })).toMatch(/non negli agenti/);
  });
});

describe('dati dimostrativi (FixtureDataSource)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  async function as(email: string) {
    const ds = new FixtureDataSource();
    const p = ds.signIn({ method: 'google', email });
    await vi.advanceTimersByTimeAsync(800);
    await p;
    return ds;
  }
  const settle = async (ms: number) => vi.advanceTimersByTimeAsync(ms);
  const later = async <T>(p: Promise<T>): Promise<T> => {
    await settle(500);
    return p;
  };

  it('import completo: avanza da solo, scrive memoria taggata e la cancellazione la toglie', async () => {
    const ds = await as('giovanni@example.com');
    const me = (await ds.getSession())?.userId;
    expect(me).toBe(U.giovanni);
    const created = ds.createImport(SP, PILOT_CLIENT_ID, { title: 'Demo', sources: [{ kind: 'upload' }] });
    await settle(300);
    const imp = await created;
    expect(imp.status).toBe('uploading');
    const up = ds.uploadImportFiles(SP, imp.id, [
      { name: 'chat.txt', mimeType: 'text/plain', size: 100, bytes: new Uint8Array(100) },
    ]);
    await settle(1000);
    expect((await up).status).toBe('queued');
    await settle(15_000);
    const done = (await later(ds.getClientHistory(SP, PILOT_CLIENT_ID))).imports[0];
    expect(done?.import.status).toBe('done');
    expect(done?.items?.[0]?.name).toBe('chat.txt');
    expect(done?.canPurge).toBe(true);
    const purge = ds.purgeImport(SP, imp.id);
    await settle(400);
    expect((await purge).status).toBe('purged');
    const after = await later(ds.getClientHistory(SP, PILOT_CLIENT_ID));
    expect(after.imports[0]?.items).toBeNull();
  });

  it('un solo import aperto per cliente; l’annullamento ferma l’avanzamento', async () => {
    const ds = await as('giovanni@example.com');
    const c1 = ds.createImport(SP, PILOT_CLIENT_ID, { title: 'Uno', sources: [{ kind: 'upload' }] });
    await settle(300);
    const imp = await c1;
    const c2 = ds.createImport(SP, PILOT_CLIENT_ID, { title: 'Due', sources: [{ kind: 'upload' }] });
    const err = c2.catch((e: Error) => e);
    await settle(300);
    expect(((await err) as Error).message).toMatch(/già un import in corso/);
    const cancel = ds.cancelImport(SP, imp.id);
    await settle(300);
    expect((await cancel).status).toBe('cancelled');
  });
});
