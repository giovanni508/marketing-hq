import {
  createTranscriptionHandler,
  encodeFakeVoice,
  FakeVoiceTranscriber,
  JobQueue,
  MemoryVoiceAudioStore,
  Worker,
} from '@hq/core';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createDictationRepository } from '../src/store/dictation.ts';
import { PgGateway } from '../src/store/pg-gateway.ts';
import { PgliteDataStore } from '../src/store/pglite-store.ts';
import { createTestDb, type TestDb } from '../src/testing/index.ts';
import { errorOf, U, WS } from './helpers.ts';

/** Dettatura dall'app (decisioni 177-179, migrazione 20261219002400): RPC, permessi, RLS, cancellazione dell'audio. */
const SP = WS.salesProcess;
const DEVICE_OPERATORE = '373f7256-8e94-4bf3-8728-c629073ef53a';
let db: TestDb;
let n = 0;
const newId = () => `00000000-0000-4000-9000-${String(++n).padStart(12, '0')}`;
const repo = (userId: string) => createDictationRepository(new PgGateway(db, userId));
const path = (id: string, ext = 'webm') => `${SP}/${id}.${ext}`;
const startArgs = (id: string, over: Record<string, unknown> = {}) => ({
  workspaceId: SP,
  dictationId: id,
  storagePath: path(id),
  mimeType: 'audio/webm',
  durationSeconds: 8,
  ...over,
});
const enable = () =>
  db.pg.query(
    `update public.devices set capabilities = array['claude', 'transcriber'], last_seen_at = now() where id = $1`,
    [DEVICE_OPERATORE],
  );

beforeAll(async () => {
  db = await createTestDb();
}, 60_000);
beforeEach(async () => {
  await db.pg.query(`delete from public.voice_dictations`);
  await db.pg.query(`delete from public.job_queue where kind = 'transcription'`);
});
afterAll(async () => {
  await db.close();
});

describe('start_dictation: permessi, formati, limiti', () => {
  it('senza un computer con il trascrittore non crea nulla (no_transcriber)', async () => {
    await db.pg.query(`update public.devices set capabilities = array['claude']`);
    const id = newId();
    expect(await repo(U.giovanni).start(startArgs(id))).toEqual({ status: 'no_transcriber', jobId: null });
    expect(
      (await db.pg.query('select 1 from public.voice_dictations where id = $1', [id])).rows,
    ).toHaveLength(0);
    // un computer visto da più di 2 minuti non conta
    await enable();
    await db.pg.query(`update public.devices set last_seen_at = now() - interval '5 minutes' where id = $1`, [
      DEVICE_OPERATORE,
    ]);
    expect((await repo(U.giovanni).start(startArgs(newId()))).status).toBe('no_transcriber');
  });

  it('un Viewer non detta; un estraneo al workspace nemmeno; senza sessione no', async () => {
    await enable();
    expect(await errorOf(repo(U.ospite).start(startArgs(newId())))).toMatch(/Viewer/);
    expect(
      await errorOf(repo(U.giovanni).start(startArgs(newId(), { workspaceId: WS.giovanni }))),
    ).toBeTruthy();
    expect(
      await errorOf(createDictationRepository(new PgGateway(db, null)).start(startArgs(newId()))),
    ).toMatch(/sessione/);
  });

  it('formati ammessi solo webm, mp4, ogg; durata 1-120; percorso atteso', async () => {
    await enable();
    const ok = async (mime: string, ext: string) => {
      const id = newId();
      return (await repo(U.operatore).start(startArgs(id, { mimeType: mime, storagePath: path(id, ext) })))
        .status;
    };
    expect(await ok('audio/webm;codecs=opus', 'webm')).toBe('ok');
    expect(await ok('audio/mp4', 'm4a')).toBe('ok');
    expect(await ok('audio/ogg', 'oga')).toBe('ok');
    for (const [mime, ext] of [
      ['audio/wav', 'wav'],
      ['audio/mpeg', 'mp3'],
      ['video/mp4', 'm4a'],
      ['application/octet-stream', 'webm'],
    ] as const) {
      const id = newId();
      expect(
        await errorOf(repo(U.operatore).start(startArgs(id, { mimeType: mime, storagePath: path(id, ext) }))),
      ).toMatch(/formato audio non ammesso/);
    }
    for (const d of [0, 121, -3]) {
      expect(await errorOf(repo(U.operatore).start(startArgs(newId(), { durationSeconds: d })))).toMatch(
        /durata/,
      );
    }
    const id = newId();
    for (const bad of [
      `${SP}/../x.webm`,
      `${SP}/${newId()}.webm`,
      `${SP}/${id}.exe`,
      `${WS.giovanni}/${id}.webm`,
      `${id}.webm`,
    ])
      expect(await errorOf(repo(U.operatore).start(startArgs(id, { storagePath: bad })))).toMatch(/percorso/);
  });

  it('accoda un job `transcription` con la capacità transcriber e un payload senza audio', async () => {
    await enable();
    const id = newId();
    const r = await repo(U.giovanni).start(startArgs(id));
    expect(r.status).toBe('ok');
    const job = (
      await db.pg.query<{
        kind: string;
        payload: Record<string, unknown>;
        required_capabilities: string[];
        client_id: string | null;
      }>('select kind, payload, required_capabilities, client_id from public.job_queue where id = $1', [
        r.jobId,
      ])
    ).rows[0]!;
    expect(job.kind).toBe('transcription');
    expect(job.required_capabilities).toEqual(['transcriber']);
    expect(job.payload).toMatchObject({
      dictationId: id,
      storagePath: path(id),
      mimeType: 'audio/webm',
      language: 'it',
    });
    expect(JSON.stringify(job.payload)).not.toMatch(/base64|audio":/);
  });
});

describe('RLS: solo chi ha dettato', () => {
  it('un altro membro non vede la riga, né la ritira, né la annulla', async () => {
    await enable();
    const id = newId();
    await repo(U.giovanni).start(startArgs(id));
    const sees = async (u: string) =>
      (await db.asUser(u, (tx) => tx.query('select id from public.voice_dictations where id = $1', [id])))
        .rows.length;
    expect(await sees(U.giovanni)).toBe(1);
    expect(await sees(U.operatore)).toBe(0);
    expect(await repo(U.operatore).take(id)).toBeNull();
    expect(await repo(U.operatore).cancel(id)).toBeNull();
    expect(await sees(U.giovanni)).toBe(1);
    // nessuno scrive direttamente nella tabella
    expect(
      await errorOf(
        db.asUser(U.giovanni, (tx) =>
          tx.query(`update public.voice_dictations set text = 'ordine' where id = $1`, [id]),
        ),
      ),
    ).toMatch(/permission denied/);
    await repo(U.giovanni).cancel(id);
  });
});

describe('percorso completo con il worker del computer e il trascrittore', () => {
  const run = async (transcriber: FakeVoiceTranscriber, audio: MemoryVoiceAudioStore) => {
    const store = new PgliteDataStore(db, U.operatore);
    const worker = new Worker({
      queue: new JobQueue({ jobs: store.jobs }),
      workspaceId: SP,
      deviceId: DEVICE_OPERATORE,
      userId: U.operatore,
      capabilities: async () => ['claude', 'transcriber'],
      handlers: {
        transcription: createTranscriptionHandler({
          repo: { submitTranscript: () => Promise.reject(new Error('non è Telegram')) },
          audio,
          transcriber,
          dictation: repo(U.operatore),
        }),
      },
    });
    await worker.tick();
  };

  it('consegna il testo, il job si chiude, l\u2019audio si cancella, la riga si legge una sola volta', async () => {
    await enable();
    const audio = new MemoryVoiceAudioStore();
    const id = newId();
    const bytes = encodeFakeVoice('prepara il piano per gennaio');
    const { path: p } = await audio.put({
      workspaceId: SP,
      proposalId: id,
      audio: bytes,
      mimeType: 'audio/webm',
    });
    expect(p).toBe(path(id));
    const start = await repo(U.giovanni).start(startArgs(id));
    expect(await repo(U.giovanni).take(id)).toMatchObject({ status: 'transcribing', text: null });
    const t = new FakeVoiceTranscriber();
    await run(t, audio);
    expect(t.calls).toHaveLength(1);
    expect(audio.has(p)).toBe(false);
    const job = (
      await db.pg.query<{ status: string }>('select status from public.job_queue where id = $1', [
        start.jobId,
      ])
    ).rows[0]!;
    expect(job.status).toBe('succeeded');
    // il testo lo vede solo lui, una volta; la riga sparisce
    expect(await repo(U.operatore).take(id)).toBeNull();
    expect(await repo(U.giovanni).take(id)).toMatchObject({
      status: 'done',
      text: 'prepara il piano per gennaio',
      storagePath: p,
    });
    expect(await repo(U.giovanni).take(id)).toBeNull();
  });

  it('un errore del trascrittore (anche il finto con audio vero) fallisce la dettatura, senza testo inventato', async () => {
    await enable();
    const audio = new MemoryVoiceAudioStore();
    const id = newId();
    // audio "vero": non è un vocale finto
    const real = new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
    const { path: p } = await audio.put({
      workspaceId: SP,
      proposalId: id,
      audio: real,
      mimeType: 'audio/webm',
    });
    await repo(U.giovanni).start(startArgs(id));
    await run(new FakeVoiceTranscriber(), audio);
    const s = await repo(U.giovanni).take(id);
    expect(s).toMatchObject({ status: 'failed', text: null });
    expect(s?.error).toMatch(/non riconosciuto/);
    expect(audio.has(p)).toBe(false);
  });

  it('testo con caratteri nascosti o vuoto o troppo lungo: nessun testo mostrato', async () => {
    await enable();
    const gw = repo(U.operatore);
    for (const [text, re] of [
      ['ordine\u202Enascosto', /nascosti/],
      ['ordine\u200Bnascosto', /nascosti/],
      ['   ', /nulla/],
      ['a'.repeat(4001), /lungo/],
    ] as const) {
      const id = newId();
      const start = await repo(U.giovanni).start(startArgs(id));
      // il job lo prende il computer dell'operatore
      await db.pg.query(
        `update public.job_queue set status = 'claimed', claimed_by = $2, lease_until = now() + interval '1 minute' where id = $1`,
        [start.jobId, DEVICE_OPERATORE],
      );
      await gw.submitTranscript(
        start.jobId!,
        DEVICE_OPERATORE,
        text.trim() ? { ok: true, text } : ({ ok: false, error: 'vuota' } as never),
      );
      const s = await repo(U.giovanni).take(id);
      expect(s?.status, text.slice(0, 8)).toBe('failed');
      expect(s?.text).toBeNull();
      if (text.trim()) expect(s?.error).toMatch(re);
    }
  });

  it('solo il computer che tiene il job consegna; una consegna non vale per un job di Telegram', async () => {
    await enable();
    const id = newId();
    const start = await repo(U.giovanni).start(startArgs(id));
    // non ancora preso: nessuno può consegnare
    expect(
      await errorOf(
        repo(U.operatore).submitTranscript(start.jobId!, DEVICE_OPERATORE, { ok: true, text: 'ciao' }),
      ),
    ).toMatch(/non è in carico/);
    expect(
      await errorOf(
        repo(U.giovanni).submitTranscript(start.jobId!, DEVICE_OPERATORE, { ok: true, text: 'ciao' }),
      ),
    ).toBeTruthy();
    await repo(U.giovanni).cancel(id);
  });
});

describe('annullamento e scadenze', () => {
  it('annulla: la riga sparisce e il job non partirà', async () => {
    await enable();
    const id = newId();
    const start = await repo(U.giovanni).start(startArgs(id));
    expect(await repo(U.giovanni).cancel(id)).toMatchObject({ storagePath: path(id) });
    const job = (
      await db.pg.query<{ status: string }>('select status from public.job_queue where id = $1', [
        start.jobId,
      ])
    ).rows[0]!;
    expect(job.status).toBe('cancelled');
    expect(await repo(U.giovanni).take(id)).toBeNull();
  });

  it('mai presa in 3 minuti: fallita, job annullato, riga tolta; un job fallito dal worker fallisce la dettatura', async () => {
    await enable();
    const id = newId();
    const start = await repo(U.giovanni).start(startArgs(id));
    await db.pg.query(
      `update public.voice_dictations set created_at = now() - interval '4 minutes' where id = $1`,
      [id],
    );
    expect(await repo(U.giovanni).take(id)).toMatchObject({ status: 'failed' });
    expect(
      (
        await db.pg.query<{ status: string }>('select status from public.job_queue where id = $1', [
          start.jobId,
        ])
      ).rows[0]!.status,
    ).toBe('cancelled');
    expect(await repo(U.giovanni).take(id)).toBeNull();

    const id2 = newId();
    const s2 = await repo(U.giovanni).start(startArgs(id2));
    await db.pg.query(`update public.job_queue set status = 'failed', last_error = 'boom' where id = $1`, [
      s2.jobId,
    ]);
    expect(await repo(U.giovanni).take(id2)).toMatchObject({ status: 'failed' });
  });

  it('le righe mai ritirate da più di 10 minuti si tolgono alla dettatura successiva', async () => {
    await enable();
    const old = newId();
    await repo(U.giovanni).start(startArgs(old));
    await db.pg.query(
      `update public.voice_dictations set created_at = now() - interval '11 minutes' where id = $1`,
      [old],
    );
    await repo(U.giovanni).start(startArgs(newId()));
    expect(
      (await db.pg.query('select 1 from public.voice_dictations where id = $1', [old])).rows,
    ).toHaveLength(0);
  });
});
