import { describe, expect, it, vi } from 'vitest';
import {
  createTranscriptionHandler,
  encodeFakeVoice,
  FakeVoiceTranscriber,
  type Job,
  JobClosedByHandler,
  JobQueue,
  MemoryVoiceAudioStore,
  Worker,
} from '../src/index.ts';
import { PROPOSAL_ID, WS } from './telegram-stubs.ts';

const DEVICE = '77777777-7777-4777-8777-777777777777';
const USER = '00000000-0000-4000-8000-0000000000a3';
const PATH = `${WS}/${PROPOSAL_ID}.oga`;

const jobOf = (payload: unknown): Job =>
  ({
    id: '88888888-8888-4888-8888-888888888888',
    workspaceId: WS,
    kind: 'transcription',
    payload,
  }) as unknown as Job;
const goodPayload = {
  proposalId: PROPOSAL_ID,
  storagePath: PATH,
  mimeType: 'audio/ogg',
  durationSeconds: 12,
  language: 'it',
};
const ctx = (signal = new AbortController().signal) => ({
  workspaceId: WS,
  deviceId: DEVICE,
  userId: USER,
  signal,
});

async function setup(transcript: string | null) {
  const audio = new MemoryVoiceAudioStore();
  if (transcript !== null) {
    const { path } = await audio.put({
      workspaceId: WS,
      proposalId: PROPOSAL_ID,
      audio: encodeFakeVoice(transcript),
      mimeType: 'audio/ogg',
    });
    expect(path).toBe(PATH);
  }
  const repo = { submitTranscript: vi.fn(async () => ({}) as never) };
  const transcriber = new FakeVoiceTranscriber();
  return {
    audio,
    repo,
    transcriber,
    handler: createTranscriptionHandler({
      repo,
      audio,
      transcriber,
      dictation: { submitTranscript: vi.fn() },
    }),
  };
}

describe('gestore del job transcription', () => {
  it('scarica l’audio, trascrive in locale e consegna il testo; il job lo chiude il DB', async () => {
    const t = await setup('prepara le risposte alle recensioni');
    await expect(t.handler(jobOf(goodPayload), ctx())).rejects.toBeInstanceOf(JobClosedByHandler);
    expect(t.repo.submitTranscript).toHaveBeenCalledWith(expect.any(String), DEVICE, {
      ok: true,
      text: 'prepara le risposte alle recensioni',
    });
    expect(t.transcriber.calls).toEqual([
      { bytes: expect.any(Number), mimeType: 'audio/ogg', durationSeconds: 12 },
    ]);
  });

  it('audio non riconosciuto o trascrittore spento: consegna il fallimento (senza dettagli sensibili)', async () => {
    const bad = await setup(null);
    await bad.audio.put({
      workspaceId: WS,
      proposalId: PROPOSAL_ID,
      audio: new Uint8Array([1, 2]),
      mimeType: 'audio/ogg',
    });
    await expect(bad.handler(jobOf(goodPayload), ctx())).rejects.toBeInstanceOf(JobClosedByHandler);
    expect(bad.repo.submitTranscript).toHaveBeenCalledWith(expect.any(String), DEVICE, {
      ok: false,
      error: expect.stringMatching(/non riconosciuto/),
    });

    const off = await setup('x');
    off.transcriber.setAvailable(false);
    await expect(off.handler(jobOf(goodPayload), ctx())).rejects.toBeInstanceOf(JobClosedByHandler);
    expect(off.repo.submitTranscript).toHaveBeenCalledWith(expect.any(String), DEVICE, {
      ok: false,
      error: expect.stringMatching(/non disponibile/),
    });

    const gone = await setup(null); // audio non nello Storage
    await expect(gone.handler(jobOf(goodPayload), ctx())).rejects.toBeInstanceOf(JobClosedByHandler);
    expect(gone.repo.submitTranscript).toHaveBeenCalledWith(expect.any(String), DEVICE, {
      ok: false,
      error: expect.stringMatching(/non trovato/),
    });
  });

  it('un job malformato si chiude come fallito; uno interrotto (Stop, lease perso) non consegna nulla', async () => {
    const t = await setup('x');
    await expect(t.handler(jobOf({ proposalId: 'no' }), ctx())).rejects.toBeInstanceOf(JobClosedByHandler);
    expect(t.repo.submitTranscript).toHaveBeenCalledWith(expect.any(String), DEVICE, {
      ok: false,
      error: expect.stringMatching(/malformato/),
    });
    const stopped = await setup('x');
    const ctrl = new AbortController();
    ctrl.abort();
    await expect(stopped.handler(jobOf(goodPayload), ctx(ctrl.signal))).rejects.not.toBeInstanceOf(
      JobClosedByHandler,
    );
    expect(stopped.repo.submitTranscript).not.toHaveBeenCalled();
  });

  it('un testo vuoto lo decide il DB come fallimento; il token non entra mai nel gestore', async () => {
    const t = await setup('   ');
    await expect(t.handler(jobOf(goodPayload), ctx())).rejects.toBeInstanceOf(JobClosedByHandler);
    expect(t.repo.submitTranscript).toHaveBeenCalledWith(expect.any(String), DEVICE, {
      ok: false,
      error: 'vuota',
    });
    expect(createTranscriptionHandler.length).toBe(1); // dipendenze: repo, audio, trascrittore — nient'altro
  });
});

describe('Worker e job già chiuso dal gestore', () => {
  it('non lo completa né lo fallisce una seconda volta', async () => {
    const job = { ...jobOf(goodPayload), kind: 'transcription' } as Job;
    const jobs = {
      claim: vi.fn().mockResolvedValueOnce(job).mockResolvedValue(null),
      start: vi.fn(async () => job),
      complete: vi.fn(),
      fail: vi.fn(),
      heartbeat: vi.fn(async () => 0),
      heartbeatJobs: vi.fn(async () => [job.id]),
    };
    const worker = new Worker({
      queue: new JobQueue({ jobs: jobs as never }),
      workspaceId: WS,
      deviceId: DEVICE,
      userId: USER,
      capabilities: () => ['transcriber'],
      handlers: {
        transcription: async () => {
          throw new JobClosedByHandler();
        },
      },
      onError: (e) => {
        throw e;
      },
    });
    expect(await worker.tick()).toEqual([]);
    expect(jobs.complete).not.toHaveBeenCalled();
    expect(jobs.fail).not.toHaveBeenCalled();
    expect(jobs.claim).toHaveBeenCalledWith(DEVICE, ['transcriber'], expect.any(Number));
  });
});
