import { describe, expect, it, vi } from 'vitest';
import type { DictationPoll, DictationStart } from '@/data/types';
import {
  boxAfterSend,
  bytesToBase64,
  canSendOrder,
  DictationController,
  type DictationDeps,
  formatClock,
  MAX_SECONDS,
  micErrorMessage,
  pickMimeType,
  type RecorderCtor,
  type RecorderLike,
} from './dictation';

/** Il controller della dettatura con un microfono, un MediaRecorder e un orologio finti. */
function setup(
  opts: {
    supported?: string[];
    getUserMedia?: () => Promise<{ getTracks(): Array<{ stop(): void }> }>;
    start?: DictationStart;
    polls?: DictationPoll[];
    startError?: Error;
    simulated?: boolean;
  } = {},
) {
  let t = 0;
  const tracks = { stop: vi.fn() };
  const recorders: Array<RecorderLike & { mime?: string }> = [];
  class FakeRecorder implements RecorderLike {
    static isTypeSupported = (m: string) => (opts.supported ?? ['audio/webm;codecs=opus']).includes(m);
    state = 'inactive';
    ondataavailable: RecorderLike['ondataavailable'] = null;
    onstop: RecorderLike['onstop'] = null;
    onerror: RecorderLike['onerror'] = null;
    mime?: string;
    constructor(_s: unknown, o?: { mimeType?: string }) {
      this.mime = o?.mimeType;
      recorders.push(this);
    }
    start() {
      this.state = 'recording';
    }
    stop() {
      this.state = 'inactive';
      this.ondataavailable?.({ data: { size: 100 } });
      queueMicrotask(() => this.onstop?.());
    }
  }
  const getUserMedia = vi.fn(opts.getUserMedia ?? (async () => ({ getTracks: () => [tracks] })));
  const polls = [...(opts.polls ?? [{ status: 'done', text: 'prepara il piano' } as DictationPoll])];
  const ds = {
    startDictation: vi.fn(async (_ws: string, _i: unknown) => {
      if (opts.startError) throw opts.startError;
      return opts.start ?? ({ kind: 'started', dictationId: 'd1' } as DictationStart);
    }),
    pollDictation: vi.fn(async () => polls.shift() ?? ({ status: 'transcribing' } as DictationPoll)),
    cancelDictation: vi.fn(async () => undefined),
  };
  const onText = vi.fn();
  const onSimulated = vi.fn();
  const timers: Array<() => void> = [];
  const deps: DictationDeps = {
    mediaDevices: { getUserMedia },
    Recorder: FakeRecorder as unknown as RecorderCtor,
    toBytes: async () => new Uint8Array([0x1a, 0x45, 0xdf, 0xa3]),
    ds,
    workspaceId: 'ws',
    onText,
    simulated: opts.simulated ?? false,
    onSimulated,
    now: () => t,
    setInterval: (fn) => {
      timers.push(fn);
      return timers.length;
    },
    clearInterval: () => undefined,
    setTimeout: (fn) => {
      queueMicrotask(fn);
      return 0;
    },
  };
  const c = new DictationController(deps);
  const advance = (ms: number) => {
    t += ms;
    for (const fn of timers) fn();
  };
  const settle = async () => {
    for (let i = 0; i < 20; i++) await Promise.resolve();
  };
  return { c, ds, onText, onSimulated, getUserMedia, tracks, recorders, advance, settle };
}

describe('dettatura: registrazione', () => {
  it('il permesso si chiede solo quando si comincia, non prima', async () => {
    const s = setup();
    expect(s.getUserMedia).not.toHaveBeenCalled();
    await s.c.start();
    expect(s.getUserMedia).toHaveBeenCalledTimes(1);
    expect(s.c.state).toEqual({ phase: 'recording', seconds: 0 });
  });

  it('il tempo scorre; si ferma da sola a 120 s; il microfono si spegne', async () => {
    const s = setup();
    await s.c.start();
    s.advance(12_400);
    expect(s.c.state).toEqual({ phase: 'recording', seconds: 12.4 });
    s.advance((MAX_SECONDS - 12.4) * 1000 + 10);
    await s.settle();
    expect(s.c.state.phase).not.toBe('recording');
    expect(s.tracks.stop).toHaveBeenCalled();
    const sent = s.ds.startDictation.mock.calls[0]?.[1] as { seconds: number; mimeType: string };
    expect(sent.seconds).toBe(MAX_SECONDS);
    expect(sent.mimeType).toBe('audio/webm');
  });

  it('stop → trascrive → il testo arriva a onText (e non c’è altro effetto)', async () => {
    const s = setup();
    await s.c.start();
    s.advance(5000);
    s.c.stop();
    await s.settle();
    expect(s.ds.startDictation).toHaveBeenCalledWith(
      'ws',
      expect.objectContaining({
        audioBase64: bytesToBase64(new Uint8Array([0x1a, 0x45, 0xdf, 0xa3])),
        seconds: 5,
      }),
    );
    expect(s.onText).toHaveBeenCalledWith('prepara il piano');
    expect(s.c.state).toEqual({ phase: 'idle' });
    expect(s.tracks.stop).toHaveBeenCalled();
  });

  it('annulla durante la registrazione: niente viene inviato', async () => {
    const s = setup();
    await s.c.start();
    s.advance(4000);
    s.c.cancel();
    await s.settle();
    expect(s.ds.startDictation).not.toHaveBeenCalled();
    expect(s.onText).not.toHaveBeenCalled();
    expect(s.c.state).toEqual({ phase: 'idle' });
    expect(s.tracks.stop).toHaveBeenCalled();
  });

  it('annulla durante la trascrizione: il server cancella l’audio e il testo non arriva', async () => {
    const s = setup({ polls: [{ status: 'transcribing' }, { status: 'transcribing' }] });
    await s.c.start();
    s.advance(3000);
    s.c.stop();
    await s.settle();
    expect(s.c.state.phase).toBe('transcribing');
    s.c.cancel();
    await s.settle();
    expect(s.ds.cancelDictation).toHaveBeenCalledWith('ws', 'd1');
    expect(s.onText).not.toHaveBeenCalled();
    expect(s.c.state).toEqual({ phase: 'idle' });
  });

  it('un vocale sotto il secondo è "troppo breve" e non parte', async () => {
    const s = setup();
    await s.c.start();
    s.advance(300);
    s.c.stop();
    await s.settle();
    expect(s.c.state).toMatchObject({ phase: 'error', message: expect.stringMatching(/breve/) });
    expect(s.ds.startDictation).not.toHaveBeenCalled();
  });

  it('(9) simulazione: l’audio NON viene mandato, nessun testo nella casella, solo la nota', async () => {
    const s = setup({ simulated: true });
    await s.c.start();
    s.advance(2000);
    s.c.stop();
    await s.settle();
    expect(s.ds.startDictation).not.toHaveBeenCalled();
    expect(s.ds.pollDictation).not.toHaveBeenCalled();
    expect(s.onText).not.toHaveBeenCalled();
    expect(s.onSimulated).toHaveBeenCalledTimes(1);
    expect(s.c.state).toEqual({ phase: 'idle' });
    expect(s.tracks.stop).toHaveBeenCalled();
  });

  it('(9) se il server risponde "simulato" comunque, il testo d’esempio non finisce nella casella', async () => {
    const s = setup({ start: { kind: 'simulated', text: '[trascrizione simulata] ciao', note: 'x' } });
    await s.c.start();
    s.advance(2000);
    s.c.stop();
    await s.settle();
    expect(s.onText).not.toHaveBeenCalled();
    expect(s.onSimulated).toHaveBeenCalledTimes(1);
  });

  it('errori del server e della trascrizione si mostrano, senza testo', async () => {
    const a = setup({ polls: [{ status: 'failed', message: 'Non ho sentito nulla' }] });
    await a.c.start();
    a.advance(2000);
    a.c.stop();
    await a.settle();
    expect(a.c.state).toEqual({ phase: 'error', message: 'Non ho sentito nulla' });
    expect(a.onText).not.toHaveBeenCalled();
    const b = setup({ startError: new Error('Nessun computer con whisper.cpp è acceso') });
    await b.c.start();
    b.advance(2000);
    b.c.stop();
    await b.settle();
    expect(b.c.state).toMatchObject({ phase: 'error', message: expect.stringMatching(/Nessun computer/) });
  });
});

describe('dettatura: permesso e browser', () => {
  const denied = () => Promise.reject(Object.assign(new Error('x'), { name: 'NotAllowedError' }));

  it('permesso negato: messaggio chiaro e nessuna registrazione', async () => {
    const s = setup({ getUserMedia: denied });
    await s.c.start();
    expect(s.c.state).toMatchObject({
      phase: 'error',
      message: expect.stringMatching(/bloccato.*Consentilo/),
    });
    expect(s.recorders).toHaveLength(0);
    s.c.cancel();
    expect(s.c.state).toEqual({ phase: 'idle' });
  });

  it('messaggi per microfono assente, occupato, altro', () => {
    expect(micErrorMessage({ name: 'NotFoundError' })).toMatch(/nessun microfono/);
    expect(micErrorMessage({ name: 'NotReadableError' })).toMatch(/occupato/);
    expect(micErrorMessage(new Error('boh'))).toMatch(/Non riesco/);
  });

  it('senza mediaDevices (http non protetto) o senza MediaRecorder: spiegazione, niente crash', async () => {
    const s = setup();
    const noDevices = new DictationController({
      ...(s.c as never as { d: DictationDeps }).d,
      mediaDevices: undefined,
    });
    await noDevices.start();
    expect(noDevices.state).toMatchObject({ phase: 'error', message: expect.stringMatching(/https/) });
    const none = setup({ supported: [] });
    await none.c.start();
    expect(none.c.state).toMatchObject({
      phase: 'error',
      message: expect.stringMatching(/non sa registrare/),
    });
    expect(none.getUserMedia).not.toHaveBeenCalled();
  });

  it('sceglie il formato del browser: webm/opus su Chrome, mp4 su Safari, ogg su Firefox', () => {
    const recorderOf = (ok: string[]) => ({ isTypeSupported: (m: string) => ok.includes(m) }) as RecorderCtor;
    expect(pickMimeType(recorderOf(['audio/webm;codecs=opus', 'audio/webm']))).toBe('audio/webm;codecs=opus');
    expect(pickMimeType(recorderOf(['audio/mp4']))).toBe('audio/mp4');
    expect(pickMimeType(recorderOf(['audio/ogg;codecs=opus']))).toBe('audio/ogg;codecs=opus');
    expect(pickMimeType(recorderOf(['video/webm']))).toBeNull();
    expect(pickMimeType(undefined)).toBeNull();
  });

  it('un secondo avvio mentre registra non apre un secondo microfono', async () => {
    const s = setup();
    await Promise.all([s.c.start(), s.c.start()]);
    await s.c.start();
    expect(s.getUserMedia).toHaveBeenCalledTimes(1);
  });

  it('smontaggio: spegne il microfono e non consegna nulla', async () => {
    const s = setup();
    await s.c.start();
    s.advance(3000);
    s.c.dispose();
    await s.settle();
    expect(s.tracks.stop).toHaveBeenCalled();
    expect(s.ds.startDictation).not.toHaveBeenCalled();
    expect(s.onText).not.toHaveBeenCalled();
  });
});

describe('formato del tempo', () => {
  it('m:ss', () => {
    expect(formatClock(0)).toBe('0:00');
    expect(formatClock(9.9)).toBe('0:09');
    expect(formatClock(75)).toBe('1:15');
    expect(formatClock(120)).toBe('2:00');
  });
});

describe('invio dalla casella (minori)', () => {
  it('Invio non invia mentre si registra o si trascrive, né una casella vuota', () => {
    expect(canSendOrder('fai X', { phase: 'idle' })).toBe(true);
    expect(canSendOrder('fai X', { phase: 'error', message: 'x' })).toBe(true);
    for (const ui of [
      { phase: 'starting' },
      { phase: 'recording', seconds: 3 },
      { phase: 'transcribing' },
    ] as const)
      expect(canSendOrder('fai X', ui)).toBe(false);
    expect(canSendOrder('   ', { phase: 'idle' })).toBe(false);
  });

  it('dopo l’invio il testo dettato arrivato nel frattempo non si cancella', () => {
    expect(boxAfterSend('fai X', 'fai X')).toBe('');
    expect(boxAfterSend('fai X prepara il piano', 'fai X')).toBe('prepara il piano');
    expect(boxAfterSend('un altro testo', 'fai X')).toBe('un altro testo');
  });
});
