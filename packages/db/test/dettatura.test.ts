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

/** Dettatura dall'app (decisioni 177-179 e 189-191, migrazione 20261219002400): RPC, permessi, RLS, audio, pulizia. */
const SP = WS.salesProcess;
let db: TestDb;
let n = 0;
const newId = () => `00000000-0000-4000-9000-${String(++n).padStart(12, '0')}`;
/** Come la persona (take, cancel, consegna) e come il server fidato (start, pulizia: ruolo di servizio). */
const repo = (userId: string) => createDictationRepository(new PgGateway(db, userId));
const svc = () => createDictationRepository(new PgGateway(db, null));
const path = (id: string, ext = 'webm') => `dictation/${SP}/${id}.${ext}`;
const args = (userId: string, id: string, over: Record<string, unknown> = {}) => ({
  userId,
  workspaceId: SP,
  dictationId: id,
  storagePath: path(id),
  mimeType: 'audio/webm',
  durationSeconds: 8,
  ...over,
});
const start = (userId: string, id: string, over: Record<string, unknown> = {}) =>
  svc().start(args(userId, id, over) as never);
const deviceOf = async (userId: string): Promise<string> =>
  (
    await db.pg.query<{ id: string }>(
      'select id from public.devices where user_id = $1 and workspace_id = $2',
      [userId, SP],
    )
  ).rows[0]!.id;
/** Tutti i computer dichiarano il trascrittore ed sono visti adesso. */
const enable = () =>
  db.pg.query(
    `update public.devices set capabilities = array['claude', 'transcriber'], last_seen_at = now()`,
  );
const jobStatus = async (id: string | null) =>
  (await db.pg.query<{ status: string }>('select status from public.job_queue where id = $1', [id])).rows[0]!
    .status;

beforeAll(async () => {
  db = await createTestDb();
}, 60_000);
beforeEach(async () => {
  await db.pg.query('delete from public.voice_dictations');
  await db.pg.query(`delete from public.job_queue where kind = 'transcription'`);
});
afterAll(async () => {
  await db.close();
});

describe('start_dictation: solo il server, permessi, formati, limiti', () => {
  it('(BLOCCANTE 5) un membro non può chiamarla: id e percorso li sceglie solo il server', async () => {
    await enable();
    const id = newId();
    const a = args(U.operatore, id);
    const sql = `select public.start_dictation('${U.operatore}', '${SP}', '${id}', '${a.storagePath}', 'audio/webm', 8)`;
    expect(await errorOf(db.asUser(U.operatore, (tx) => tx.query(sql)))).toMatch(/permission denied/);
    expect(await errorOf(db.asUser(U.giovanni, (tx) => tx.query(sql)))).toMatch(/permission denied/);
    expect(await errorOf(db.asAnon((tx) => tx.query(sql)))).toMatch(/permission denied/);
    for (const fn of ['dictation_stale()', "dictation_purge('{}')"])
      expect(await errorOf(db.asUser(U.giovanni, (tx) => tx.query(`select public.${fn}`)))).toMatch(
        /permission denied/,
      );
  });

  it('(BLOCCANTE 5) il percorso deve avere il prefisso proprio: un id e un percorso di un vocale Telegram non passano', async () => {
    await enable();
    const proposalId = newId();
    for (const bad of [
      `${SP}/${proposalId}.oga`, // percorso dei vocali di Telegram
      `${SP}/${proposalId}.webm`,
      `telegram/${SP}/${proposalId}.webm`,
      `dictation/${WS.giovanni}/${proposalId}.webm`, // altro workspace
      `dictation/${SP}/../${proposalId}.webm`,
      `dictation/${SP}/${newId()}.webm`, // id diverso
    ])
      expect(await errorOf(start(U.operatore, proposalId, { storagePath: bad })), bad).toMatch(/percorso/);
    expect((await start(U.operatore, proposalId)).status).toBe('ok');
  });

  it('senza un computer della PERSONA con il trascrittore non crea nulla (no_transcriber)', async () => {
    await db.pg.query(`update public.devices set capabilities = array['claude']`);
    const id = newId();
    expect(await start(U.giovanni, id)).toEqual({ status: 'no_transcriber', jobId: null });
    expect(
      (await db.pg.query('select 1 from public.voice_dictations where id = $1', [id])).rows,
    ).toHaveLength(0);
    // computer visto da più di 2 minuti: non conta
    await enable();
    await db.pg.query(`update public.devices set last_seen_at = now() - interval '5 minutes'`);
    expect((await start(U.giovanni, newId())).status).toBe('no_transcriber');
  });

  it('(BLOCCANTE 8) il computer di un altro non basta: il Capo non viene trascritto su quello dell’Operatore', async () => {
    await db.pg.query(`update public.devices set capabilities = array['claude']`);
    await db.pg.query(
      `update public.devices set capabilities = array['claude', 'transcriber'], last_seen_at = now() where id = $1`,
      [await deviceOf(U.operatore)],
    );
    expect((await start(U.giovanni, newId())).status).toBe('no_transcriber');
    expect((await start(U.operatore, newId())).status).toBe('ok');
  });

  it('(BLOCCANTE 8) il job è della persona (target_user_id): solo un suo computer lo prende', async () => {
    await enable();
    const id = newId();
    const r = await start(U.giovanni, id);
    const job = (
      await db.pg.query<{ target_user_id: string; created_by: string; client_id: string | null }>(
        'select target_user_id, created_by, client_id from public.job_queue where id = $1',
        [r.jobId],
      )
    ).rows[0]!;
    expect(job).toMatchObject({ target_user_id: U.giovanni, created_by: U.giovanni });
  });

  it('un Viewer non detta; un estraneo al workspace nemmeno', async () => {
    await enable();
    expect(await errorOf(start(U.ospite, newId()))).toMatch(/Viewer/);
    expect(await errorOf(start(U.giovanni, newId(), { workspaceId: WS.giovanni }))).toBeTruthy();
    expect(await errorOf(start('00000000-0000-4000-8000-0000000000ff', newId()))).toMatch(/Viewer/);
  });

  it('formati ammessi solo webm, mp4, ogg; durata 1-120; estensione coerente', async () => {
    await enable();
    const ok = async (mime: string, ext: string) => {
      const id = newId();
      return (await start(U.operatore, id, { mimeType: mime, storagePath: path(id, ext) })).status;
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
      expect(await errorOf(start(U.operatore, id, { mimeType: mime, storagePath: path(id, ext) }))).toMatch(
        /formato audio non ammesso|percorso/,
      );
    }
    for (const d of [0, 121, -3])
      expect(await errorOf(start(U.operatore, newId(), { durationSeconds: d }))).toMatch(/durata/);
    const id = newId();
    expect(await errorOf(start(U.operatore, id, { storagePath: path(id, 'exe') }))).toMatch(/percorso/);
  });

  it('accoda un job `transcription` con la capacità transcriber e un payload senza audio', async () => {
    await enable();
    const id = newId();
    const r = await start(U.giovanni, id);
    expect(r.status).toBe('ok');
    const job = (
      await db.pg.query<{ kind: string; payload: Record<string, unknown>; required_capabilities: string[] }>(
        'select kind, payload, required_capabilities from public.job_queue where id = $1',
        [r.jobId],
      )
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

describe('(BLOCCANTE 7) tetto orario: conta i job, non le righe', () => {
  it('70 dettature annullate: dalla 61ª in poi sono rifiutate', async () => {
    await enable();
    const out: string[] = [];
    for (let i = 0; i < 70; i++) {
      const id = newId();
      const r = await start(U.operatore, id);
      out.push(r.status);
      if (r.status === 'ok') await repo(U.operatore).cancel(id);
    }
    expect(out.filter((s) => s === 'ok')).toHaveLength(60);
    expect(out.slice(60)).toEqual(Array(10).fill('rate_limited'));
    // un'altra persona non è toccata
    expect((await start(U.giovanni, newId())).status).toBe('ok');
  }, 60_000);
});

describe('RLS: solo chi ha dettato', () => {
  it('un altro membro non vede la riga, né la ritira, né la annulla; nessuna scrittura diretta', async () => {
    await enable();
    const id = newId();
    await start(U.giovanni, id);
    const sees = async (u: string) =>
      (await db.asUser(u, (tx) => tx.query('select id from public.voice_dictations where id = $1', [id])))
        .rows.length;
    expect(await sees(U.giovanni)).toBe(1);
    expect(await sees(U.operatore)).toBe(0);
    expect(await repo(U.operatore).take(id)).toBeNull();
    expect(await repo(U.operatore).cancel(id)).toBeNull();
    expect(await sees(U.giovanni)).toBe(1);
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
  const run = async (userId: string, transcriber: FakeVoiceTranscriber, audio: MemoryVoiceAudioStore) => {
    const device = await deviceOf(userId);
    const store = new PgliteDataStore(db, userId);
    const worker = new Worker({
      queue: new JobQueue({ jobs: store.jobs }),
      workspaceId: SP,
      deviceId: device,
      userId,
      capabilities: async () => ['claude', 'transcriber'],
      handlers: {
        transcription: createTranscriptionHandler({
          repo: { submitTranscript: () => Promise.reject(new Error('non è Telegram')) },
          audio,
          transcriber,
          dictation: repo(userId),
        }),
      },
    });
    await worker.tick();
  };

  it('consegna il testo, il job si chiude, l’audio si cancella, la riga si legge una sola volta', async () => {
    await enable();
    const audio = new MemoryVoiceAudioStore();
    const id = newId();
    const { path: p } = await audio.put({
      workspaceId: `dictation/${SP}`,
      proposalId: id,
      audio: encodeFakeVoice('prepara il piano per gennaio'),
      mimeType: 'audio/webm',
    });
    expect(p).toBe(path(id));
    const s = await start(U.giovanni, id);
    expect(await repo(U.giovanni).take(id)).toMatchObject({ status: 'transcribing', text: null });
    const t = new FakeVoiceTranscriber();
    await run(U.giovanni, t, audio);
    expect(t.calls).toHaveLength(1);
    expect(audio.has(p)).toBe(false);
    expect(await jobStatus(s.jobId)).toBe('succeeded');
    expect(await repo(U.operatore).take(id)).toBeNull();
    expect(await repo(U.giovanni).take(id)).toMatchObject({
      status: 'done',
      text: 'prepara il piano per gennaio',
      storagePath: p,
    });
    expect(await repo(U.giovanni).take(id)).toBeNull();
  });

  it('il computer di un altro non prende il job (il Capo non finisce sul computer dell’Operatore)', async () => {
    await enable();
    const audio = new MemoryVoiceAudioStore();
    const id = newId();
    await audio.put({
      workspaceId: `dictation/${SP}`,
      proposalId: id,
      audio: encodeFakeVoice('segreto del capo'),
      mimeType: 'audio/webm',
    });
    await start(U.giovanni, id);
    const t = new FakeVoiceTranscriber();
    await run(U.operatore, t, audio);
    expect(t.calls).toHaveLength(0);
    expect(await repo(U.giovanni).take(id)).toMatchObject({ status: 'transcribing' });
  });

  it('un errore del trascrittore (anche il finto con audio vero) fallisce la dettatura, senza testo inventato', async () => {
    await enable();
    const audio = new MemoryVoiceAudioStore();
    const id = newId();
    const real = new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
    const { path: p } = await audio.put({
      workspaceId: `dictation/${SP}`,
      proposalId: id,
      audio: real,
      mimeType: 'audio/webm',
    });
    await start(U.giovanni, id);
    await run(U.giovanni, new FakeVoiceTranscriber(), audio);
    const s = await repo(U.giovanni).take(id);
    expect(s).toMatchObject({ status: 'failed', text: null });
    expect(s?.error).toMatch(/non riconosciuto/);
    expect(audio.has(p)).toBe(false);
  });

  it('testo con caratteri nascosti o vuoto o troppo lungo: nessun testo mostrato', async () => {
    await enable();
    for (const [text, re] of [
      ['ordine\u202Enascosto', /nascosti/],
      ['ordine\u200Bnascosto', /nascosti/],
      ['   ', /nulla/],
      ['a'.repeat(4001), /lungo/],
    ] as const) {
      const id = newId();
      const s = await start(U.giovanni, id);
      await db.pg.query(
        `update public.job_queue set status = 'claimed', claimed_by = $2, lease_until = now() + interval '1 minute' where id = $1`,
        [s.jobId, await deviceOf(U.giovanni)],
      );
      await repo(U.giovanni).submitTranscript(
        s.jobId!,
        await deviceOf(U.giovanni),
        text.trim() ? { ok: true, text } : ({ ok: false, error: 'vuota' } as never),
      );
      const r = await repo(U.giovanni).take(id);
      expect(r?.status, text.slice(0, 8)).toBe('failed');
      expect(r?.text).toBeNull();
      if (text.trim()) expect(r?.error).toMatch(re);
    }
  });

  it('solo il computer che tiene il job consegna', async () => {
    await enable();
    const id = newId();
    const s = await start(U.giovanni, id);
    expect(
      await errorOf(
        repo(U.operatore).submitTranscript(s.jobId!, await deviceOf(U.operatore), { ok: true, text: 'ciao' }),
      ),
    ).toMatch(/non è in carico/);
    await repo(U.giovanni).cancel(id);
  });
});

describe('annullamento e scadenze', () => {
  it('annulla: la riga sparisce e il job non partirà', async () => {
    await enable();
    const id = newId();
    const s = await start(U.giovanni, id);
    expect(await repo(U.giovanni).cancel(id)).toMatchObject({ storagePath: path(id) });
    expect(await jobStatus(s.jobId)).toBe('cancelled');
    expect(await repo(U.giovanni).take(id)).toBeNull();
  });

  it('mai presa in 3 minuti: fallita, job annullato, riga tolta; un job fallito dal worker fallisce la dettatura', async () => {
    await enable();
    const id = newId();
    const s = await start(U.giovanni, id);
    await db.pg.query(
      `update public.voice_dictations set created_at = now() - interval '4 minutes' where id = $1`,
      [id],
    );
    expect(await repo(U.giovanni).take(id)).toMatchObject({ status: 'failed' });
    expect(await jobStatus(s.jobId)).toBe('cancelled');
    expect(await repo(U.giovanni).take(id)).toBeNull();
    const id2 = newId();
    const s2 = await start(U.giovanni, id2);
    await db.pg.query(`update public.job_queue set status = 'failed', last_error = 'boom' where id = $1`, [
      s2.jobId,
    ]);
    expect(await repo(U.giovanni).take(id2)).toMatchObject({ status: 'failed' });
  });
});

describe('(BLOCCANTE 6) pulizia periodica: prima l’audio, poi la riga', () => {
  const ageAll = (min: number) =>
    db.pg.query(`update public.voice_dictations set created_at = now() - make_interval(mins => $1)`, [min]);

  it('righe vecchie (anche di 2 giorni, con il testo) restituite al server; la riga resta finché l’audio non è cancellato', async () => {
    await enable();
    const [a, b, fresh] = [newId(), newId(), newId()];
    await start(U.giovanni, a);
    await start(U.operatore, b);
    // una consegnata e mai ritirata, vecchia di 2 giorni: il testo non deve restare
    const s = await db.pg.query<{ job_id: string }>(
      'select job_id from public.voice_dictations where id = $1',
      [a],
    );
    await db.pg.query(
      `update public.job_queue set status = 'claimed', claimed_by = $2, lease_until = now() + interval '1 minute' where id = $1`,
      [s.rows[0]!.job_id, await deviceOf(U.giovanni)],
    );
    await repo(U.giovanni).submitTranscript(s.rows[0]!.job_id, await deviceOf(U.giovanni), {
      ok: true,
      text: 'segreto',
    });
    await ageAll(2 * 24 * 60);
    await start(U.giovanni, fresh);
    const stale = await svc().stale();
    expect(stale.map((r) => r.id).sort()).toEqual([a, b].sort());
    expect(stale.find((r) => r.id === a)?.storagePath).toBe(path(a));
    // prima dell'audio: le righe ci sono ancora
    expect((await db.pg.query('select 1 from public.voice_dictations')).rows).toHaveLength(3);
    // l'audio di `b` non si riesce a cancellare: si purga solo `a`
    expect(await svc().purge([a])).toBe(1);
    const left = (
      await db.pg.query<{ id: string; text: string | null }>('select id, text from public.voice_dictations')
    ).rows;
    expect(left.map((r) => r.id).sort()).toEqual([b, fresh].sort());
    // il job aperto di `b` è annullato
    expect((await svc().stale()).map((r) => r.id)).toEqual([b]);
    expect(await svc().purge([b, fresh])).toBe(1); // `fresh` è recente: mai toccata
    expect((await db.pg.query('select id from public.voice_dictations')).rows).toEqual([{ id: fresh }]);
  });

  it('non la chiama un membro', async () => {
    expect(await errorOf(createDictationRepository(new PgGateway(db, U.giovanni)).stale())).toMatch(
      /permission denied/,
    );
  });

  it('start non cancella più righe altrui né proprie (la pulizia è solo del server)', async () => {
    await enable();
    const old = newId();
    await start(U.giovanni, old);
    await ageAll(11);
    await start(U.giovanni, newId());
    expect(
      (await db.pg.query('select 1 from public.voice_dictations where id = $1', [old])).rows,
    ).toHaveLength(1);
  });
});
