import { existsSync, mkdtempSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  encodeFakeVoice,
  FakeExecutor,
  FakeVoiceTranscriber,
  MemoryDriveClient,
  MemoryVoiceAudioStore,
} from '@hq/core';
import { PgliteDataStore } from '@hq/db/pglite';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  createLocalRuntime,
  type ExecFileFn,
  transcriberFromEnv,
  WhisperCppTranscriber,
} from '../src/index.ts';

/** Trascrizione locale dei vocali: nessun servizio a pagamento, nessun processo vero nei test. */

describe('trascrittore dalle variabili d’ambiente', () => {
  it('senza configurazione il computer non ha un trascrittore', () => {
    expect(transcriberFromEnv({})).toBeNull();
    expect(transcriberFromEnv({ HQ_TRANSCRIBER: 'off' })).toBeNull();
    expect(transcriberFromEnv({ HQ_TRANSCRIBER: 'whisper-cpp' })).toBeNull(); // mancano eseguibile e modello
    expect(transcriberFromEnv({ HQ_TRANSCRIBER: 'whisper-cpp', HQ_WHISPER_BIN: 'x' })).toBeNull();
    // un servizio in rete non esiste: qualunque altro valore è "spento"
    expect(transcriberFromEnv({ HQ_TRANSCRIBER: 'openai', OPENAI_API_KEY: 'sk-x' })).toBeNull();
  });

  it('fake per la simulazione; whisper-cpp con eseguibile e modello', () => {
    expect(transcriberFromEnv({ HQ_TRANSCRIBER: 'fake' })).toBeInstanceOf(FakeVoiceTranscriber);
    const t = transcriberFromEnv({
      HQ_TRANSCRIBER: 'whisper-cpp',
      HQ_WHISPER_BIN: 'C:/whisper/whisper-cli.exe',
      HQ_WHISPER_MODEL: 'C:/whisper/ggml-small.bin',
    });
    expect(t).toBeInstanceOf(WhisperCppTranscriber);
    expect(t?.kind).toBe('whisper-cpp');
  });
});

describe('WhisperCppTranscriber (con un exec finto)', () => {
  const base = { bin: '/w/whisper-cli', model: '/w/ggml-small.bin' };
  const audio = new TextEncoder().encode('ogg finto');

  it('available solo con eseguibile e modello presenti', async () => {
    expect(await new WhisperCppTranscriber({ ...base, fileExists: () => true }).available()).toBe(true);
    expect(
      await new WhisperCppTranscriber({ ...base, fileExists: (p) => p !== base.model }).available(),
    ).toBe(false);
    expect(await new WhisperCppTranscriber({ ...base, fileExists: (p) => p !== base.bin }).available()).toBe(
      false,
    );
  });

  it('converte con ffmpeg, trascrive in locale con argomenti a elenco (mai una shell) e pulisce i file', async () => {
    const tmp = mkdtempSync(join(tmpdir(), 'hq-whisper-test-'));
    const calls: Array<{ file: string; args: string[] }> = [];
    const exec: ExecFileFn = async (file, args) => {
      calls.push({ file, args });
      if (file === base.bin)
        writeFileSync(`${args[args.indexOf('-of') + 1]}.txt`, '  prepara le risposte\n alle recensioni \n');
      return { stdout: '', stderr: '' };
    };
    const t = new WhisperCppTranscriber({ ...base, ffmpegBin: 'ffmpeg', exec, tmpDir: tmp });
    const out = await t.transcribe({ audio, mimeType: 'audio/ogg', durationSeconds: 9, language: 'it' });
    expect(out.text).toBe('prepara le risposte alle recensioni');
    expect(out.language).toBe('it');
    expect(calls.map((c) => c.file)).toEqual(['ffmpeg', base.bin]);
    expect(calls[0]!.args).toEqual(
      expect.arrayContaining([
        '-ar',
        '16000',
        '-ac',
        '1',
        '-f',
        'ogg',
        '-protocol_whitelist',
        'file',
        '-t',
        '120',
      ]),
    );
    // il formato d'ingresso viene prima del file: ffmpeg non lo indovina da un contenuto che arriva da fuori
    expect(calls[0]!.args.indexOf('-f')).toBeLessThan(calls[0]!.args.indexOf('-i'));
    expect(calls[1]!.args).toEqual(expect.arrayContaining(['-m', base.model, '-l', 'it', '-nt', '-otxt']));
    expect(readdirSync(tmp)).toEqual([]); // niente audio lasciato nel computer
  });

  it('errori senza percorsi né output del processo; Stop interrompe', async () => {
    const tmp = mkdtempSync(join(tmpdir(), 'hq-whisper-test-'));
    const fail = (code?: string, killed = false): ExecFileFn =>
      vi.fn(async () => {
        throw Object.assign(new Error('C:\\Users\\persona\\segreto\\whisper.exe: errore'), { code, killed });
      });
    const run = (exec: ExecFileFn, signal?: AbortSignal) =>
      new WhisperCppTranscriber({ ...base, exec, tmpDir: tmp }).transcribe(
        { audio, mimeType: 'audio/ogg', durationSeconds: 1, language: 'it' },
        signal,
      );
    const errOf = async (p: Promise<unknown>): Promise<string> => {
      try {
        await p;
      } catch (e) {
        return (e as Error).message;
      }
      return 'nessun errore';
    };
    const e1 = await errOf(run(fail('ENOENT')));
    expect(e1).toMatch(/non trovato/);
    expect(e1).not.toMatch(/persona|segreto/);
    expect(await errOf(run(fail(undefined, true)))).toMatch(/troppo lenta/);
    expect(await errOf(run(fail()))).toBe('trascrizione non riuscita');
    const ctrl = new AbortController();
    ctrl.abort();
    expect(await errOf(run(fail(), ctrl.signal))).toMatch(/interrotta/);
    expect(readdirSync(tmp)).toEqual([]);
    expect(existsSync(tmp)).toBe(true);
  });
});

describe("formati della dettatura dall'app (MediaRecorder)", () => {
  const base = { bin: '/w/whisper-cli', model: '/w/ggml-small.bin' };
  const run = async (mimeType: string) => {
    const tmp = mkdtempSync(join(tmpdir(), 'hq-whisper-fmt-'));
    const calls: string[][] = [];
    const exec: ExecFileFn = async (file, args) => {
      calls.push([file, ...args]);
      if (file === base.bin) writeFileSync(`${args[args.indexOf('-of') + 1]}.txt`, 'ok');
      return { stdout: '', stderr: '' };
    };
    const t = new WhisperCppTranscriber({ ...base, exec, tmpDir: tmp });
    const out = await t.transcribe({
      audio: new Uint8Array([1, 2, 3]),
      mimeType,
      durationSeconds: 5,
      language: 'it',
    });
    return { out, ffmpeg: calls[0]!, left: readdirSync(tmp) };
  };

  it.each([
    ['audio/webm', 'webm'],
    ['audio/webm;codecs=opus', 'webm'],
    ['audio/mp4', 'mov'],
    ['audio/ogg;codecs=opus', 'ogg'],
  ])(
    "%s: ffmpeg con formato d'ingresso esplicito (%s), solo file locali, al massimo 120 s",
    async (mime, fmt) => {
      const { out, ffmpeg, left } = await run(mime);
      expect(out.text).toBe('ok');
      const a = ffmpeg.slice(1);
      expect(a[a.indexOf('-f') + 1]).toBe(fmt);
      expect(a[a.indexOf('-protocol_whitelist') + 1]).toBe('file');
      expect(a.indexOf('-protocol_whitelist')).toBeLessThan(a.indexOf('-i'));
      expect(a.indexOf('-f')).toBeLessThan(a.indexOf('-i'));
      expect(a[a.indexOf('-t') + 1]).toBe('120');
      expect(left).toEqual([]);
    },
  );

  it('un formato non in elenco non arriva a ffmpeg', async () => {
    for (const mime of ['audio/aac', 'video/webm', 'application/octet-stream', ''])
      await expect(run(mime), mime).rejects.toThrow(/formato audio non supportato/);
  });
});

describe('createLocalRuntime e la trascrizione', () => {
  let store: PgliteDataStore;
  beforeAll(async () => {
    store = await PgliteDataStore.create();
  });
  afterAll(async () => {
    await store.close();
  });
  const build = (transcription?: Parameters<typeof createLocalRuntime>[0]['transcription']) =>
    createLocalRuntime({
      store,
      drive: new MemoryDriveClient(),
      agents: { get: () => undefined },
      executor: new FakeExecutor({ responder: () => 'ok' }),
      skipCliCheck: true,
      cleanupTempDirs: false,
      chatReplies: false,
      chatNarrator: false,
      ...(transcription ? { transcription } : {}),
    });
  const deps = (transcriber: FakeVoiceTranscriber) => ({
    transcriber,
    audio: new MemoryVoiceAudioStore(),
    telegram: { submitTranscript: vi.fn(async () => ({}) as never) },
    dictation: { submitTranscript: vi.fn(async () => undefined) },
  });

  it('senza trascrittore: nessuna capacità e nessun gestore', async () => {
    const rt = build();
    expect(await rt.extraCapabilities()).toEqual([]);
    expect(rt.handlers().transcription).toBeUndefined();
  });

  it('con un trascrittore pronto: dichiara `transcriber` e gestisce il job; non pronto: non lo dichiara', async () => {
    const t = new FakeVoiceTranscriber();
    const d = deps(t);
    const rt = build(d);
    expect(await rt.extraCapabilities()).toEqual(['transcriber']);
    expect(rt.handlers().transcription).toBeTypeOf('function');
    t.setAvailable(false);
    expect(await rt.extraCapabilities()).toEqual([]);
    // il gestore consegna con la sessione di chi esegue e il job lo chiude la consegna
    t.setAvailable(true);
    const path = '00000000-0000-4000-8000-000000000002/11111111-1111-4111-8111-111111111111.oga';
    await (d.audio as MemoryVoiceAudioStore).put({
      workspaceId: '00000000-0000-4000-8000-000000000002',
      proposalId: '11111111-1111-4111-8111-111111111111',
      audio: encodeFakeVoice('dai che parte'),
      mimeType: 'audio/ogg',
    });
    const handler = rt.handlers().transcription!;
    const job = {
      id: '22222222-2222-4222-8222-222222222222',
      kind: 'transcription',
      payload: {
        proposalId: '11111111-1111-4111-8111-111111111111',
        storagePath: path,
        mimeType: 'audio/ogg',
        durationSeconds: 3,
        language: 'it',
      },
    };
    await expect(
      handler(job as never, {
        workspaceId: 'w',
        deviceId: 'd',
        userId: 'u',
        signal: new AbortController().signal,
      }),
    ).rejects.toThrow(/consegnata/);
    expect(d.telegram.submitTranscript).toHaveBeenCalledWith(job.id, 'd', {
      ok: true,
      text: 'dai che parte',
    });
  });
});

describe('WhisperCppTranscriber: ffmpeg con un audio che viene da fuori', () => {
  it('rifiuta un formato sconosciuto senza lanciare nulla né lasciare file', async () => {
    const tmp = mkdtempSync(join(tmpdir(), 'hq-whisper-test-'));
    const exec = vi.fn();
    const t = new WhisperCppTranscriber({
      bin: '/w/x',
      model: '/w/m',
      exec: exec as unknown as ExecFileFn,
      tmpDir: tmp,
    });
    await expect(
      t.transcribe({
        audio: new Uint8Array([1]),
        mimeType: 'video/x-strano',
        durationSeconds: 1,
        language: 'it',
      }),
    ).rejects.toThrow(/non supportato/);
    expect(exec).not.toHaveBeenCalled();
    expect(readdirSync(tmp)).toEqual([]);
  });
});
