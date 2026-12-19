import { describe, expect, it, vi } from 'vitest';
import {
  checkDictationAudio,
  cleanDictatedText,
  createTranscriptionHandler,
  DICTATION_MAX_BYTES,
  DICTATION_SIMULATED_MARK,
  DICTATION_SIMULATED_TEXT,
  encodeFakeVoice,
  FakeVoiceTranscriber,
  type Job,
  JobClosedByHandler,
  MemoryVoiceAudioStore,
  sniffDictationFormat,
} from '../src/index.ts';
import { PROPOSAL_ID, WS } from './telegram-stubs.ts';

const DEVICE = '77777777-7777-4777-8777-777777777777';
const ID = '99999999-9999-4999-8999-999999999999';
const WEBM = Uint8Array.from([0x1a, 0x45, 0xdf, 0xa3, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
const MP4 = Uint8Array.from([0, 0, 0, 0x20, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d, 0, 0]);
const OGG = Uint8Array.from([0x4f, 0x67, 0x67, 0x53, 0, 2, 0, 0, 0, 0, 0, 0, 0]);
const WAV = new TextEncoder().encode('RIFF....WAVEfmt ');

describe('formati della dettatura', () => {
  it('riconosce webm, mp4 e ogg dai byte e rifiuta il resto (wav, mp3, testo)', () => {
    expect(sniffDictationFormat(WEBM)).toBe('webm');
    expect(sniffDictationFormat(MP4)).toBe('mp4');
    expect(sniffDictationFormat(OGG)).toBe('ogg');
    expect(sniffDictationFormat(WAV)).toBeNull();
    expect(sniffDictationFormat(new TextEncoder().encode('ID3 non è un vocale'))).toBeNull();
    expect(sniffDictationFormat(new Uint8Array(3))).toBeNull();
  });

  it('il tipo dichiarato deve coincidere con il contenuto; durata e dimensione hanno un tetto', () => {
    const ok = (audio: Uint8Array, mimeType: string, durationSeconds = 10) =>
      checkDictationAudio({ audio, mimeType, durationSeconds });
    expect(ok(WEBM, 'audio/webm;codecs=opus')).toEqual({ ok: true, format: 'webm', mimeType: 'audio/webm' });
    expect(ok(MP4, 'audio/mp4')).toMatchObject({ ok: true, format: 'mp4' });
    expect(ok(OGG, 'audio/ogg;codecs=opus')).toMatchObject({ ok: true, format: 'ogg' });
    // contenuto mp4 dichiarato webm, wav, tipo inventato
    expect(ok(MP4, 'audio/webm')).toMatchObject({ ok: false });
    expect(ok(WAV, 'audio/wav')).toMatchObject({ ok: false });
    expect(ok(WEBM, 'video/webm')).toMatchObject({ ok: false });
    expect(ok(WEBM, 'audio/webm', 121)).toMatchObject({ ok: false, message: expect.stringMatching(/120/) });
    expect(ok(WEBM, 'audio/webm', 120)).toMatchObject({ ok: true });
    expect(ok(WEBM, 'audio/webm', 0)).toMatchObject({ ok: false });
    expect(ok(WEBM, 'audio/webm', Number.NaN)).toMatchObject({ ok: false });
    const big = new Uint8Array(DICTATION_MAX_BYTES + 1);
    big.set(WEBM);
    expect(ok(big, 'audio/webm')).toMatchObject({ ok: false, message: expect.stringMatching(/grande/) });
    expect(ok(new Uint8Array(0), 'audio/webm')).toMatchObject({ ok: false });
  });
});

describe('testo dettato = dato', () => {
  it('stesso controllo dei caratteri nascosti degli ordini di Telegram', () => {
    expect(cleanDictatedText('  prepara il piano\r\nper gennaio  ')).toEqual({
      ok: true,
      text: 'prepara il piano\nper gennaio',
    });
    for (const bad of ['a\u202Eb', 'a\u200Bb', 'a\u0000b', 'a\u{E0041}b', 'a\uFEFFb', 'a\u200Db'])
      expect(cleanDictatedText(bad), JSON.stringify(bad)).toMatchObject({ ok: false });
    expect(cleanDictatedText('   ')).toMatchObject({ ok: false });
    expect(cleanDictatedText('a'.repeat(4001))).toMatchObject({ ok: false });
  });

  it('il testo della simulazione si dichiara simulato', () => {
    expect(DICTATION_SIMULATED_TEXT.startsWith(DICTATION_SIMULATED_MARK)).toBe(true);
    expect(cleanDictatedText(DICTATION_SIMULATED_TEXT).ok).toBe(true);
  });
});

describe('gestore del job transcription: dettatura', () => {
  const jobOf = (payload: unknown): Job =>
    ({
      id: '88888888-8888-4888-8888-888888888888',
      workspaceId: WS,
      kind: 'transcription',
      payload,
    }) as unknown as Job;
  const path = `${WS}/${ID}.webm`;
  const payload = {
    dictationId: ID,
    storagePath: path,
    mimeType: 'audio/webm',
    durationSeconds: 5,
    language: 'it',
  };
  const ctx = (signal = new AbortController().signal) => ({
    workspaceId: WS,
    deviceId: DEVICE,
    userId: 'u',
    signal,
  });

  async function setup(audioBytes: Uint8Array | null) {
    const audio = new MemoryVoiceAudioStore();
    if (audioBytes)
      await audio.put({ workspaceId: WS, proposalId: ID, audio: audioBytes, mimeType: 'audio/webm' });
    const telegram = { submitTranscript: vi.fn(async () => ({}) as never) };
    const dictation = { submitTranscript: vi.fn(async () => undefined) };
    const transcriber = new FakeVoiceTranscriber();
    const handler = createTranscriptionHandler({ repo: telegram, audio, transcriber, dictation });
    return { audio, telegram, dictation, transcriber, handler };
  }

  it('trascrive e consegna alla dettatura (non a Telegram), poi cancella l’audio', async () => {
    const t = await setup(encodeFakeVoice('prepara gli annunci'));
    await expect(t.handler(jobOf(payload), ctx())).rejects.toBeInstanceOf(JobClosedByHandler);
    expect(t.dictation.submitTranscript).toHaveBeenCalledWith(expect.any(String), DEVICE, {
      ok: true,
      text: 'prepara gli annunci',
    });
    expect(t.telegram.submitTranscript).not.toHaveBeenCalled();
    expect(t.audio.has(path)).toBe(false);
  });

  it('il trascrittore finto con un audio vero fallisce: mai testo inventato; audio cancellato', async () => {
    const t = await setup(WEBM);
    await expect(t.handler(jobOf(payload), ctx())).rejects.toBeInstanceOf(JobClosedByHandler);
    expect(t.dictation.submitTranscript).toHaveBeenCalledWith(
      expect.any(String),
      DEVICE,
      expect.objectContaining({ ok: false }),
    );
    expect(t.audio.has(path)).toBe(false);
  });

  it('audio sparito o testo vuoto: consegna un errore', async () => {
    const gone = await setup(null);
    await expect(gone.handler(jobOf(payload), ctx())).rejects.toBeInstanceOf(JobClosedByHandler);
    expect(gone.dictation.submitTranscript).toHaveBeenCalledWith(
      expect.any(String),
      DEVICE,
      expect.objectContaining({ ok: false }),
    );
    const empty = await setup(encodeFakeVoice('   '));
    await expect(empty.handler(jobOf(payload), ctx())).rejects.toBeInstanceOf(JobClosedByHandler);
    expect(empty.dictation.submitTranscript).toHaveBeenCalledWith(expect.any(String), DEVICE, {
      ok: false,
      error: 'vuota',
    });
  });

  it('Stop o lease perso: niente consegna, il job torna in coda', async () => {
    const t = await setup(encodeFakeVoice('ciao'));
    const ctrl = new AbortController();
    ctrl.abort();
    await expect(t.handler(jobOf(payload), ctx(ctrl.signal))).rejects.not.toBeInstanceOf(JobClosedByHandler);
    expect(t.dictation.submitTranscript).not.toHaveBeenCalled();
  });

  it('i vocali di Telegram funzionano come prima (la dettatura non li tocca)', async () => {
    const audio = new MemoryVoiceAudioStore();
    const repo = { submitTranscript: vi.fn(async () => ({}) as never) };
    const dictation = { submitTranscript: vi.fn(async () => undefined) };
    const h = createTranscriptionHandler({ repo, audio, transcriber: new FakeVoiceTranscriber(), dictation });
    const tgPath = `${WS}/${PROPOSAL_ID}.oga`;
    await audio.put({
      workspaceId: WS,
      proposalId: PROPOSAL_ID,
      audio: encodeFakeVoice('ordine'),
      mimeType: 'audio/ogg',
    });
    await expect(
      h(
        jobOf({
          proposalId: PROPOSAL_ID,
          storagePath: tgPath,
          mimeType: 'audio/ogg',
          durationSeconds: 3,
          language: 'it',
        }),
        ctx(),
      ),
    ).rejects.toBeInstanceOf(JobClosedByHandler);
    expect(repo.submitTranscript).toHaveBeenCalledWith(expect.any(String), DEVICE, {
      ok: true,
      text: 'ordine',
    });
    expect(dictation.submitTranscript).not.toHaveBeenCalled();
  });
});

describe('payload della dettatura', () => {
  it('ammette solo i tre tipi di MediaRecorder', async () => {
    const { DictationJobPayload } = await import('../src/index.ts');
    const base = { dictationId: ID, storagePath: 'dictation/x/y.webm', durationSeconds: 5, language: 'it' };
    for (const m of ['audio/webm', 'audio/mp4', 'audio/ogg'])
      expect(DictationJobPayload.safeParse({ ...base, mimeType: m }).success).toBe(true);
    for (const m of ['audio/wav', 'audio/mpeg', 'audio/webm;codecs=opus', 'video/mp4', ''])
      expect(DictationJobPayload.safeParse({ ...base, mimeType: m }).success, m).toBe(false);
  });
});
