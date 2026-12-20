import { DEMO_USER_IDS, FakeExecutor, type Job, type JobHandlerContext, WORKSPACE_IDS } from '@hq/core';
import { PgliteDataStore } from '@hq/db/pglite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  cleanupStaleImports,
  createHistoryImportHandler,
  FakeHistoryReader,
  FakeImportBucket,
  historyImportFactory,
} from '../src/history-import/index.ts';
import { createSupabaseImportBucket, type StorageBucketLike } from '../src/history-import/storage-bucket.ts';

const U = DEMO_USER_IDS;
const SP = WORKSPACE_IDS.salesProcess;
let root: PgliteDataStore;
let clientId: string;
beforeAll(async () => {
  root = await PgliteDataStore.create();
  clientId = (
    await root.asUser(U.giovanni).clients.createNew({
      workspaceId: SP,
      name: 'Cliente Pulizia',
      assigneeUserIds: [U.socio],
    })
  ).id;
});
afterAll(async () => {
  await root.close();
});
const manager = () => root.asUser(U.socio);
const job = (importId: string): Job =>
  ({ id: 'j', workspaceId: SP, clientId, kind: 'history_import', payload: { importId } }) as unknown as Job;
const ctx = (): JobHandlerContext => ({
  workspaceId: SP,
  deviceId: 'd',
  userId: U.socio,
  signal: new AbortController().signal,
});
const newImport = (title: string) =>
  manager().imports.create({ clientId, title, sources: [{ kind: 'upload' }] });

describe('pulizia del bucket hq-import', () => {
  it('settle cancella tutta la cartella: file oltre il limite e file arrivati durante la lettura compresi', async () => {
    const imp = await newImport('Avanzi');
    await manager().imports.start(imp.id);
    const bucket = new FakeImportBucket();
    bucket.put(SP, imp.id, 'nota.txt', 'Il prezzo del corso è 100 euro');
    bucket.put(SP, imp.id, 'enorme.bin', new Uint8Array(51 * 1024 * 1024));
    const reader = new FakeHistoryReader(async () => {
      bucket.put(SP, imp.id, 'tardivo.txt', 'arrivato durante la lettura'); // mai elencato dall'import
      return { memories: [], summary: '', suspicious: false };
    });
    await createHistoryImportHandler({ store: manager(), reader, bucket })(job(imp.id), ctx());
    expect(bucket.remaining(SP, imp.id)).toEqual([]);
  });

  it('un annullamento durante la raccolta non lascia file: nemmeno quelli non ancora elencati', async () => {
    const imp = await newImport('Annullato in raccolta');
    await manager().imports.start(imp.id);
    await root.asUser(U.giovanni).imports.cancel(imp.id);
    const bucket = new FakeImportBucket();
    for (let i = 0; i < 3; i++) bucket.put(SP, imp.id, `f${i}.txt`, `prezzo ${i}`);
    await expect(
      createHistoryImportHandler({ store: manager(), reader: new FakeHistoryReader(), bucket })(
        job(imp.id),
        ctx(),
      ),
    ).rejects.toThrow(/già cancelled/);
    expect(bucket.remaining(SP, imp.id)).toEqual([]);
  });

  it('JobSkipped (import già chiuso, o non trovato): la cartella si ripulisce comunque', async () => {
    const imp = await newImport('Chiuso');
    await manager().imports.cancel(imp.id);
    const bucket = new FakeImportBucket();
    bucket.put(SP, imp.id, 'resto.txt', 'x');
    const h = createHistoryImportHandler({ store: manager(), reader: new FakeHistoryReader(), bucket });
    await expect(h(job(imp.id), ctx())).rejects.toThrow(/già/);
    expect(bucket.remaining(SP, imp.id)).toEqual([]);
    const ghost = '99999999-9999-4999-8999-999999999999';
    bucket.put(SP, ghost, 'resto.txt', 'x');
    await expect(h(job(ghost), ctx())).rejects.toThrow(/non trovato/);
    expect(bucket.remaining(SP, ghost)).toEqual([]);
  });

  it('un import di un altro computer non si tocca', async () => {
    const imp = await newImport('Altrui');
    const bucket = new FakeImportBucket();
    bucket.put(SP, imp.id, 'suo.txt', 'x');
    const h = createHistoryImportHandler({
      store: root.asUser(U.giovanni),
      reader: new FakeHistoryReader(),
      bucket,
    });
    await expect(h(job(imp.id), { ...ctx(), userId: U.giovanni })).rejects.toThrow(/solo il computer/);
    expect(bucket.remaining(SP, imp.id)).toEqual(['suo.txt']);
    await manager().imports.cancel(imp.id);
  });

  it("all'avvio si ripuliscono gli import chiusi o abbandonati di questa persona, non quelli in coda né degli altri", async () => {
    const closed = await newImport('Chiuso da crash');
    await manager().imports.cancel(closed.id);
    const queued = await newImport('In coda');
    await manager().imports.start(queued.id);
    const bucket = new FakeImportBucket();
    bucket.put(SP, closed.id, 'a.txt', 'x');
    bucket.put(SP, queued.id, 'b.txt', 'x');
    const n = await cleanupStaleImports({ store: manager(), bucket, workspaceId: SP, userId: U.socio });
    expect(n).toBe(1);
    expect(bucket.remaining(SP, closed.id)).toEqual([]);
    expect(bucket.remaining(SP, queued.id)).toEqual(['b.txt']);
    // un import "running" fermo da giorni è abbandonato
    await root.db.pg.query(
      "update public.client_imports set status = 'running', updated_at = now() - interval '5 days' where id = $1",
      [queued.id],
    );
    expect(await cleanupStaleImports({ store: manager(), bucket, workspaceId: SP, userId: U.socio })).toBe(1);
    expect(bucket.remaining(SP, queued.id)).toEqual([]);
    // la persona sbagliata non cancella nulla
    bucket.put(SP, closed.id, 'c.txt', 'x');
    expect(await cleanupStaleImports({ store: manager(), bucket, workspaceId: SP, userId: U.giovanni })).toBe(
      0,
    );
    expect(bucket.remaining(SP, closed.id)).toEqual(['c.txt']);
    await root.db.pg.query("update public.client_imports set status = 'cancelled' where id = $1", [
      queued.id,
    ]);
  });

  it("la fabbrica dei gestori lancia la pulizia all'avvio del computer", async () => {
    const closed = await newImport('Chiuso 2');
    await manager().imports.cancel(closed.id);
    const bucket = new FakeImportBucket();
    bucket.put(SP, closed.id, 'avanzo.txt', 'x');
    historyImportFactory({ bucket: () => bucket })({
      store: manager() as never,
      drive: null,
      executor: new FakeExecutor(),
      now: () => new Date(),
      workspaceId: SP,
      userId: U.socio,
    });
    for (let i = 0; i < 50 && bucket.remaining(SP, closed.id).length > 0; i++)
      await new Promise((r) => setTimeout(r, 20));
    expect(bucket.remaining(SP, closed.id)).toEqual([]);
  });

  it('bucket Supabase: removeAll elenca e cancella tutta la cartella, sottocartelle comprese', async () => {
    const tree = new Map<string, Array<{ name: string; metadata: object | null }>>([
      [
        `${SP}/imp`,
        [
          { name: 'a.txt', metadata: {} },
          { name: 'sotto', metadata: null },
        ],
      ],
      [`${SP}/imp/sotto`, [{ name: 'b.txt', metadata: {} }]],
    ]);
    const removed: string[] = [];
    const like: StorageBucketLike = {
      async list(path) {
        return { data: tree.get(path) ?? [], error: null };
      },
      async download() {
        return { data: null, error: { message: 'no' } };
      },
      async remove(paths) {
        for (const p of paths) {
          removed.push(p);
          const dir = p.slice(0, p.lastIndexOf('/'));
          const name = p.slice(p.lastIndexOf('/') + 1);
          tree.set(
            dir,
            (tree.get(dir) ?? []).filter((e) => e.name !== name),
          );
        }
        return { data: null, error: null };
      },
    };
    const n = await createSupabaseImportBucket(like).removeAll(SP, 'imp');
    expect(n).toBe(2);
    expect(removed.sort()).toEqual([`${SP}/imp/a.txt`, `${SP}/imp/sotto/b.txt`]);
  });
});

describe('messaggi senza nomi di file', () => {
  it('errore e chat generici: il nome del file non esce dal computer', async () => {
    const imp = await newImport('Errore con nome');
    await manager().imports.start(imp.id);
    const bucket = new FakeImportBucket();
    bucket.put(SP, imp.id, 'contratto-rossi-srl.pdf', 'testo');
    bucket.download = async (_w, _i, name) => {
      throw new Error(`impossibile aprire ${name}`);
    };
    const chat: string[] = [];
    const logs: string[] = [];
    await createHistoryImportHandler({
      store: manager(),
      reader: new FakeHistoryReader(),
      bucket,
      chat: { postSystem: async (m: { text: string }) => void chat.push(m.text) } as never,
      log: (l) => logs.push(l),
    })(job(imp.id), ctx());
    const after = (await manager().imports.get(imp.id))!;
    expect(after.status).toBe('failed');
    expect(after.error).toMatch(/un file non si è potuto leggere/);
    expect(`${after.error} ${chat.join(' ')}`).not.toContain('contratto-rossi');
    expect(chat.join(' ')).toMatch(/non riuscito/);
  });
});
