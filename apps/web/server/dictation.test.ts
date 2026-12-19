// biome-ignore-all lint/style/noNonNullAssertion: test: i dati di prova ci sono per costruzione, un errore qui deve far fallire il test

import type { VoiceTranscriber } from '@hq/core';
import { DEMO_USER_IDS, encodeFakeVoice, FakeVoiceTranscriber, WORKSPACE_IDS } from '@hq/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { DataError, DictationAvailability, DictationPoll, DictationStart } from '../src/data/types.ts';
import { createRuntime, pickTranscriber, type Runtime } from './runtime.ts';
import { BackendService } from './service.ts';

/**
 * Dettatura dall'app (decisioni 177-179) nella modalità simulata: stesso percorso dei vocali di Telegram (job
 * `transcription`, computer con la capacità `transcriber`). Nessun whisper vero: un trascrittore di prova che ascolta
 * ciò che dice il test.
 */
const WS = WORKSPACE_IDS.salesProcess;
const U = DEMO_USER_IDS;
const WEBM_HEAD = [0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x86, 0x81, 0x01];
const audio64 = (head = WEBM_HEAD, extra = 64) =>
  Buffer.from(new Uint8Array([...head, ...new Array(extra).fill(7)])).toString('base64');
const input = (over: Record<string, unknown> = {}) => ({
  audioBase64: audio64(),
  mimeType: 'audio/webm;codecs=opus',
  seconds: 7,
  ...over,
});

/** Trascrittore "di whisper" per le prove: restituisce ciò che gli si dice, o fallisce. */
class ListeningTranscriber implements VoiceTranscriber {
  readonly kind = 'whisper-cpp';
  said: string | Error = 'prepara il piano per gennaio';
  readonly heard: Array<{ mimeType: string; bytes: number }> = [];
  async available() {
    return true;
  }
  async transcribe(i: { audio: Uint8Array; mimeType: string; durationSeconds: number; language: 'it' }) {
    this.heard.push({ mimeType: i.mimeType, bytes: i.audio.byteLength });
    if (this.said instanceof Error) throw this.said;
    return { text: this.said, language: 'it', durationMs: 5 };
  }
}

let rt: Runtime;
const whisper = new ListeningTranscriber();
const as = (id: string) => new BackendService(rt, id);
const call = <T>(s: BackendService, m: string, ...a: unknown[]) => s.call(m, a) as Promise<T>;
const rejects = async (p: Promise<unknown>): Promise<DataError> => {
  try {
    await p;
  } catch (e) {
    return e as DataError;
  }
  throw new Error('attesa un’eccezione');
};
async function result(s: BackendService, id: string, ms = 8000): Promise<DictationPoll> {
  const t0 = Date.now();
  for (;;) {
    const r = await call<DictationPoll>(s, 'pollDictation', WS, id);
    if (r.status !== 'transcribing') return r;
    if (Date.now() - t0 > ms) throw new Error('la dettatura non è finita in tempo');
    await new Promise((r2) => setTimeout(r2, 40));
  }
}
const started = (r: DictationStart) => {
  if (r.kind !== 'started') throw new Error('attesa una dettatura vera');
  return r.dictationId;
};
const stored = (): number =>
  // oggetti ancora nello Storage in memoria del bot (solo l'audio delle dettature e dei vocali)
  (rt.telegram.audio as unknown as { objects: Map<string, unknown> }).objects.size;

beforeAll(async () => {
  rt = await createRuntime({
    dataDir: null,
    driveDir: null,
    stateFile: null,
    llmDelayMs: 0,
    pollMs: 30,
    transcriber: whisper,
    telegram: { drainMs: false, sweepMs: false },
  });
  // i computer dichiarano `transcriber` con il primo battito
  await new Promise((r) => setTimeout(r, 300));
}, 60_000);
afterAll(async () => {
  await rt.close();
});

describe('disponibilità del pulsante', () => {
  it('pronto per chi può dare ordini; un Viewer lo vede spento con il motivo', async () => {
    const a = await call<DictationAvailability>(as(U.giovanni), 'getDictationStatus', WS);
    expect(a).toMatchObject({ state: 'ready', reason: null, maxSeconds: 120 });
    const v = await call<DictationAvailability>(as(U.ospite), 'getDictationStatus', WS);
    expect(v).toMatchObject({ state: 'off', reason: expect.stringMatching(/Viewer/) });
  });

  it('un estraneo al workspace non lo usa', async () => {
    const e = await rejects(call(as('00000000-0000-4000-8000-0000000000ff'), 'getDictationStatus', WS));
    expect(e.code).toBe('forbidden');
  });

  it('pickTranscriber: fake = simulazione, off e whisper non configurato = spento', async () => {
    const warns: string[] = [];
    expect(pickTranscriber('fake', false)?.kind).toBe('fake');
    expect(pickTranscriber('off', false)).toBeNull();
    expect(pickTranscriber('whisper', false, {}, (l) => warns.push(l))).toBeNull();
    expect(warns.join()).toMatch(/HQ_WHISPER_BIN/);
  });
});

describe('percorso completo con il computer che trascrive', () => {
  it('registra → job transcription → testo solo a chi ha parlato → audio cancellato, nessun ordine lanciato', async () => {
    const before = stored();
    const jobsBefore = (
      await rt.root.db.pg.query<{ n: number }>(
        `select count(*)::int n from public.job_queue where kind = 'agent_run'`,
      )
    ).rows[0]!.n;
    whisper.said = '  prepara  il piano per gennaio ';
    const id = started(await call<DictationStart>(as(U.giovanni), 'startDictation', WS, input()));
    // un altro membro non legge né annulla la dettatura altrui
    expect(await call<DictationPoll>(as(U.operatore), 'pollDictation', WS, id)).toMatchObject({
      status: 'failed',
    });
    const done = await result(as(U.giovanni), id);
    expect(done).toEqual({ status: 'done', text: '  prepara  il piano per gennaio '.trim() });
    // il tipo MIME passato al convertitore è quello esplicito, senza parametri
    expect(whisper.heard.at(-1)).toMatchObject({ mimeType: 'audio/webm' });
    // l'audio non resta
    await rt.idle();
    expect(stored()).toBe(before);
    // niente ordine partito: il testo va solo nella casella
    const jobsAfter = (
      await rt.root.db.pg.query<{ n: number }>(
        `select count(*)::int n from public.job_queue where kind = 'agent_run'`,
      )
    ).rows[0]!.n;
    expect(jobsAfter).toBe(jobsBefore);
    // si legge una volta sola
    expect(await call<DictationPoll>(as(U.giovanni), 'pollDictation', WS, id)).toMatchObject({
      status: 'failed',
    });
  });

  it('formati: webm, mp4 e ogg passano; wav, tipo falso e contenuto che non corrisponde no', async () => {
    const mp4 = [0, 0, 0, 0x20, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d];
    const ogg = [0x4f, 0x67, 0x67, 0x53, 0, 2, 0, 0, 0, 0, 0, 0];
    for (const [head, mime] of [
      [WEBM_HEAD, 'audio/webm'],
      [mp4, 'audio/mp4'],
      [ogg, 'audio/ogg;codecs=opus'],
    ] as const) {
      const id = started(
        await call<DictationStart>(
          as(U.giovanni),
          'startDictation',
          WS,
          input({ audioBase64: audio64([...head]), mimeType: mime }),
        ),
      );
      expect((await result(as(U.giovanni), id)).status).toBe('done');
    }
    const bad: Array<Record<string, unknown>> = [
      { mimeType: 'audio/wav' },
      { mimeType: 'audio/mpeg' },
      { mimeType: 'video/webm' },
      { mimeType: 'audio/mp4' }, // contenuto webm dichiarato mp4
      { audioBase64: audio64([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x41, 0x56, 0x45]) }, // wav
    ];
    for (const b of bad) {
      const e = await rejects(call(as(U.giovanni), 'startDictation', WS, input(b)));
      expect(e.code, JSON.stringify(Object.keys(b))).toBe('invalid');
      expect(e.message).toMatch(/Formato audio/);
    }
  });

  it('limiti: oltre 120 s, oltre 2 MB, base64 malformato e campi in più sono rifiutati', async () => {
    expect((await rejects(call(as(U.giovanni), 'startDictation', WS, input({ seconds: 121 })))).code).toBe(
      'invalid',
    );
    const big = Buffer.from(new Uint8Array([...WEBM_HEAD, ...new Array(2_000_001).fill(1)])).toString(
      'base64',
    );
    const e = await rejects(call(as(U.giovanni), 'startDictation', WS, input({ audioBase64: big })));
    expect(e.code).toBe('invalid');
    expect(e.message).toMatch(/grande/);
    expect(
      (await rejects(call(as(U.giovanni), 'startDictation', WS, input({ audioBase64: 'non è base64!!' }))))
        .code,
    ).toBe('invalid');
    expect((await rejects(call(as(U.giovanni), 'startDictation', WS, input({ seconds: -1 })))).code).toBe(
      'invalid',
    );
  });

  it('un Viewer non detta (e nulla viene conservato)', async () => {
    const before = stored();
    const e = await rejects(call(as(U.ospite), 'startDictation', WS, input()));
    expect(e.code).toBe('forbidden');
    expect(stored()).toBe(before);
  });

  it('se il trascrittore fallisce, la persona lo vede e l’audio sparisce', async () => {
    const before = stored();
    whisper.said = new Error('trascrizione non riuscita');
    const id = started(await call<DictationStart>(as(U.giovanni), 'startDictation', WS, input()));
    const r = await result(as(U.giovanni), id);
    expect(r).toMatchObject({ status: 'failed', message: expect.stringMatching(/non riuscita/) });
    await rt.idle();
    expect(stored()).toBe(before);
    whisper.said = 'ok';
  });

  it('testo con caratteri nascosti: non si mostra', async () => {
    whisper.said = 'prepara\u202Eil piano';
    const id = started(await call<DictationStart>(as(U.giovanni), 'startDictation', WS, input()));
    const r = await result(as(U.giovanni), id);
    expect(r).toMatchObject({ status: 'failed', message: expect.stringMatching(/nascosti/) });
    expect(JSON.stringify(r)).not.toMatch(/piano/);
    whisper.said = 'ok';
  });

  it('annulla: nessun testo, audio cancellato', async () => {
    const before = stored();
    whisper.said = 'ok';
    const id = started(await call<DictationStart>(as(U.giovanni), 'startDictation', WS, input()));
    await call(as(U.giovanni), 'cancelDictation', WS, id);
    await rt.idle();
    expect(stored()).toBe(before);
    expect(await call<DictationPoll>(as(U.giovanni), 'pollDictation', WS, id)).toMatchObject({
      status: 'failed',
    });
  });

  it('nessun computer con il trascrittore acceso: spento con il motivo e nessun audio conservato', async () => {
    const before = stored();
    await rt.root.db.pg.query(`update public.devices set last_seen_at = now() - interval '10 minutes'`);
    const a = await call<DictationAvailability>(as(U.giovanni), 'getDictationStatus', WS);
    expect(a).toMatchObject({
      state: 'off',
      reason: 'Per dettare serve whisper.cpp sul computer: vedi la guida',
    });
    const e = await rejects(call(as(U.giovanni), 'startDictation', WS, input()));
    expect(e.code).toBe('blocked');
    expect(stored()).toBe(before);
  });
});

describe('percorso dell’audio e pulizia periodica', () => {
  it('(BLOCCANTE 5) l’audio sta sotto il prefisso proprio, mai accanto ai vocali di Telegram', async () => {
    const objects = (rt.telegram.audio as unknown as { objects: Map<string, unknown> }).objects;
    const seen: string[] = [];
    const orig = objects.set.bind(objects);
    objects.set = (k: string, v: unknown) => {
      seen.push(k);
      return orig(k, v);
    };
    try {
      await rt.root.db.pg.query(`update public.devices set last_seen_at = now()`);
      const id = started(await call<DictationStart>(as(U.giovanni), 'startDictation', WS, input()));
      expect(seen).toHaveLength(1);
      expect(seen[0]).toBe(`dictation/${WS}/${id}.webm`);
      await result(as(U.giovanni), id);
    } finally {
      objects.set = orig;
    }
  });

  it('(BLOCCANTE 6) le righe mai ritirate si puliscono: prima l’audio, poi la riga (anche dopo un crash)', async () => {
    await rt.root.db.pg.query(`update public.devices set last_seen_at = now()`);
    const objects = (rt.telegram.audio as unknown as { objects: Map<string, unknown> }).objects;
    // la dettatura parte ma il computer non la prende: si ferma il worker mettendo il job in una coda che nessuno legge
    whisper.said = 'segreto vecchio';
    const id = started(await call<DictationStart>(as(U.giovanni), 'startDictation', WS, input()));
    await rt.idle();
    // consegnata (riga "done" con il testo) ma il browser non l'ha mai ritirata, e l'audio di un'altra è rimasto
    const orphan = `dictation/${WS}/orphan.webm`;
    const row = (
      await rt.root.db.pg.query<{ storage_path: string }>(
        'select storage_path from public.voice_dictations where id = $1',
        [id],
      )
    ).rows[0]!;
    objects.set(row.storage_path, new Uint8Array([1]));
    objects.set(orphan, new Uint8Array([1]));
    await rt.root.db.pg.query(`update public.voice_dictations set created_at = now() - interval '2 days'`);
    expect(await rt.sweepDictations()).toBe(1);
    expect(objects.has(row.storage_path)).toBe(false);
    expect((await rt.root.db.pg.query('select 1 from public.voice_dictations')).rows).toHaveLength(0);
    objects.delete(orphan);
  });

  it('(BLOCCANTE 6) se l’audio non si cancella la riga resta e si riprova', async () => {
    await rt.root.db.pg.query(`update public.devices set last_seen_at = now()`);
    whisper.said = 'ok';
    const id = started(await call<DictationStart>(as(U.giovanni), 'startDictation', WS, input()));
    await rt.idle();
    await rt.root.db.pg.query(`update public.voice_dictations set created_at = now() - interval '1 hour'`);
    const { sweepDictations } = await import('./dictation.ts');
    const failing = { remove: async () => Promise.reject(new Error('storage giù')) };
    expect(await sweepDictations(rt.gateway, failing)).toBe(0);
    expect(
      (await rt.root.db.pg.query('select id from public.voice_dictations where id = $1', [id])).rows,
    ).toHaveLength(1);
    expect(await rt.sweepDictations()).toBe(1);
  });

  it('(BLOCCANTE 7) il tetto orario resiste ad annullamenti ripetuti', async () => {
    await rt.root.db.pg.query(`update public.devices set last_seen_at = now()`);
    whisper.said = 'ok';
    let refused = 0;
    for (let i = 0; i < 65; i++) {
      try {
        const id = started(await call<DictationStart>(as(U.operatore), 'startDictation', WS, input()));
        await call(as(U.operatore), 'cancelDictation', WS, id);
      } catch (e) {
        if ((e as DataError).code === 'blocked') refused++;
        else throw e;
      }
    }
    expect(refused).toBeGreaterThanOrEqual(1);
  }, 60_000);
});

describe('trascrittore finto e spento', () => {
  it('con `fake` è una simulazione dichiarata: testo d’esempio marcato, nessun ascolto, nessun job', async () => {
    const sim = await createRuntime({
      dataDir: null,
      driveDir: null,
      stateFile: null,
      llmDelayMs: 0,
      pollMs: 30,
      transcriber: 'fake',
      telegram: { drainMs: false, sweepMs: false },
    });
    try {
      const s = new BackendService(sim, U.giovanni);
      const a = (await s.call('getDictationStatus', [WS])) as DictationAvailability;
      expect(a.state).toBe('simulated');
      expect(a.reason).toMatch(/Simulazione/);
      expect(a.reason).toMatch(/nella casella non compare nulla/);
      const r = (await s.call('startDictation', [WS, input()])) as DictationStart;
      expect(r).toMatchObject({
        kind: 'simulated',
        text: expect.stringMatching(/^\[trascrizione simulata\]/),
      });
      const jobs = await sim.root.db.pg.query(`select 1 from public.job_queue where kind = 'transcription'`);
      expect(jobs.rows).toHaveLength(0);
      expect((sim.telegram.audio as unknown as { objects: Map<string, unknown> }).objects.size).toBe(0);
      // anche in simulazione si controllano formato e limiti
      await expect(s.call('startDictation', [WS, input({ mimeType: 'audio/wav' })])).rejects.toMatchObject({
        code: 'invalid',
      });
    } finally {
      await sim.close();
    }
  }, 60_000);

  it('il trascrittore finto non trascrive mai un audio vero (non inventa testo)', async () => {
    const fake = new FakeVoiceTranscriber();
    await expect(
      fake.transcribe({
        audio: new Uint8Array([...WEBM_HEAD, 1, 2, 3]),
        mimeType: 'audio/webm',
        durationSeconds: 3,
        language: 'it',
      }),
    ).rejects.toThrow(/non riconosciuto/);
    // solo il vocale finto codificato dal telefono simulato ha un testo
    expect(
      (
        await fake.transcribe({
          audio: encodeFakeVoice('ciao'),
          mimeType: 'audio/ogg',
          durationSeconds: 1,
          language: 'it',
        })
      ).text,
    ).toBe('ciao');
  });

  it('con `off` il pulsante è spento e rimanda alla guida; la richiesta è rifiutata', async () => {
    const off = await createRuntime({
      dataDir: null,
      driveDir: null,
      stateFile: null,
      llmDelayMs: 0,
      pollMs: 30,
      transcriber: 'off',
      telegram: { drainMs: false, sweepMs: false },
    });
    try {
      const s = new BackendService(off, U.giovanni);
      expect(await s.call('getDictationStatus', [WS])).toMatchObject({
        state: 'off',
        reason: 'Per dettare serve whisper.cpp sul computer: vedi la guida',
      });
      await expect(s.call('startDictation', [WS, input()])).rejects.toMatchObject({ code: 'blocked' });
    } finally {
      await off.close();
    }
  }, 60_000);
});
