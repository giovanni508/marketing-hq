import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { MediaItem, MediaRequest } from '@hq/core';
import sharp from 'sharp';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { type MuapiExec, MuapiGenerator, type MuapiResult } from '../../src/media/muapi.ts';

/**
 * Generazione con MuAPI (decisione 554): programma e rete finti, nessuna spesa. Le prove che contano sono quelle su «mai
 * pagare due volte» e «mai la chiave nei messaggi».
 */
let dataDir: string;
let png: Uint8Array<ArrayBuffer>;
beforeEach(async () => {
  dataDir = await mkdtemp(join(tmpdir(), 'hq-gen-'));
  png = new Uint8Array(
    await sharp({ create: { width: 1600, height: 2000, channels: 3, background: '#336699' } })
      .png()
      .toBuffer(),
  );
});
afterEach(() => rm(dataDir, { recursive: true, force: true }));

const item = (over: Partial<MediaItem> = {}): MediaItem => ({
  id: 'V1_1080x1350',
  label: 'V1, 1080×1350',
  kind: 'image',
  model: 'nano-banana-2',
  prompt: 'Palestra all’alba, «luce» sul pavimento',
  size: { width: 1080, height: 1350 },
  seconds: null,
  startImage: null,
  ...over,
});

const ok = (o: unknown): MuapiResult => ({ code: 0, stdout: `${JSON.stringify(o, null, 2)}\n`, stderr: '' });
const err = (code: MuapiResult['code'], stderr = ''): MuapiResult => ({ code, stdout: '', stderr });
const DONE = ok({ status: 'completed', outputs: ['https://cdn.example.com/a.png'] });
const SENT = ok({ request_id: 'richiesta-1', status: 'processing' });
/** Ciò che httpx stampa quando la rete cade dopo l'invio. */
const DROPPED = err(
  1,
  'Traceback (most recent call last):\n  …\nhttpx.ReadTimeout: The read operation timed out',
);

interface Script {
  run?: MuapiResult[];
  wait?: MuapiResult[];
  result?: MuapiResult[];
  upload?: MuapiResult;
  balance?: MuapiResult;
}
function world(script: Script = {}, download: () => Response = () => new Response(png)) {
  const calls: string[] = [];
  const bodies: Array<Record<string, unknown>> = [];
  const urls: string[] = [];
  let clock = Date.UTC(2026, 11, 23);
  const tick = (ms: number) => {
    clock += ms;
  };
  const next = (list: MuapiResult[] | undefined, fallback: MuapiResult) => list?.shift() ?? fallback;
  const exec: MuapiExec = async (args, o) => {
    const verb = args[0] === 'predict' || args[0] === 'account' ? `${args[1]}` : `${args[0]}`;
    calls.push(verb);
    if (verb === 'run') {
      bodies.push(JSON.parse(await readFile(join(o.cwd ?? '', args[3] ?? ''), 'utf8')));
      expect(args).toContain('--no-wait');
      return next(script.run, SENT);
    }
    if (verb === 'upload') return script.upload ?? ok({ url: 'https://cdn.example.com/partenza.jpg' });
    if (verb === 'wait') {
      clock += Number(args[4]) * 1000;
      return next(script.wait, DONE);
    }
    if (verb === 'result') return next(script.result, DONE);
    return script.balance ?? ok({ balance: 3, email: 'persona@example.com' });
  };
  const make = () =>
    new MuapiGenerator({
      exec,
      dataDir,
      now: () => clock,
      sleep: async (ms) => tick(ms),
      fetch: async (url) => {
        urls.push(url);
        return download();
      },
    });
  const generate = (over: Partial<MediaRequest> = {}) =>
    make().generate({
      draftId: 'bozza-1',
      item: item(),
      startImage: null,
      requestId: null,
      resend: false,
      signal: new AbortController().signal,
      sending: async () => void calls.push('segna'),
      accepted: async (id) => void calls.push(`presa ${id}`),
      ...over,
    });
  return {
    /** Le chiamate al programma, senza le scritture sulla bozza. */
    get calls() {
      return calls.filter((c) => c !== 'segna' && !c.startsWith('presa '));
    },
    all: calls,
    bodies,
    urls,
    generate,
    make,
    tick,
  };
}
const count = (calls: string[], verb: string) => calls.filter((c) => c === verb).length;

describe('una generazione che riesce', () => {
  it('manda il prompt intero al modello, aspetta, scarica e porta l’immagine al formato esatto', async () => {
    const w = world();
    const out = await w.generate();
    expect(out).toMatchObject({ state: 'ready', requestId: 'richiesta-1', extension: 'png' });
    if (out.state !== 'ready') return;
    expect(await sharp(out.content).metadata()).toMatchObject({ width: 1080, height: 1350, format: 'png' });
    expect(out.note).toBeUndefined();
    expect(w.calls).toEqual(['run', 'wait']);
    expect(w.bodies[0]).toMatchObject({ prompt: item().prompt, aspect_ratio: '4:5' });
  });

  it('una foto del cliente si carica con un nome nostro e poi si passa al modello', async () => {
    const w = world();
    const out = await w.generate({
      item: item({ model: 'nano-banana-2-edit', startImage: 'drive://sala.jpg' }),
      startImage: { name: 'Sala Rossi 2026.jpg', bytes: new Uint8Array([1]) },
    });
    expect(out.state).toBe('ready');
    expect(w.calls).toEqual(['upload', 'run', 'wait']);
    expect(w.bodies[0]).toMatchObject({ images_list: ['https://cdn.example.com/partenza.jpg'] });
  });

  it('un video resta com’è', async () => {
    const mp4 = new Uint8Array([0, 0, 0, 24, ...Buffer.from('ftypisom')]);
    const w = world({}, () => new Response(mp4));
    const out = await w.generate({
      item: item({
        kind: 'video',
        model: 'wan2.2-text-to-video',
        seconds: 5,
        size: { width: 1080, height: 1920 },
      }),
    });
    expect(out).toMatchObject({ state: 'ready', extension: 'mp4', content: mp4 });
  });

  it('un’immagine piccola si ingrandisce, ma si dice', async () => {
    const small = await sharp({ create: { width: 512, height: 640, channels: 3, background: '#fff' } })
      .webp()
      .toBuffer();
    const out = await world({}, () => new Response(new Uint8Array(small))).generate();
    expect(out).toMatchObject({ state: 'ready', extension: 'jpg', note: 'ingrandita: generata a 512×640' });
  });
});

describe('mai pagare due volte', () => {
  it.each([
    ['la rete cade dopo l’invio', DROPPED],
    ['il programma non finisce', err('timeout')],
    ['la risposta non ha il numero della richiesta', ok({ status: 'processing' })],
    ['errore del servizio senza spiegazione', err(1, 'Error: Internal Server Error')],
  ])('%s: incerta, e il tentativo dopo non rinvia', async (_name, run) => {
    const w = world({ run: [run] });
    expect((await w.generate()).state).toBe('uncertain');
    expect((await w.generate()).state).toBe('uncertain');
    expect(count(w.calls, 'run')).toBe(1);
    // il Capo ha controllato che non è avvenuta: solo ora si rifà
    expect((await w.generate({ resend: true })).state).toBe('ready');
    expect(count(w.calls, 'run')).toBe(2);
  });

  it('una richiesta già accettata si riprende con il suo id, da questo o da un altro computer', async () => {
    const w = world();
    expect((await w.generate({ requestId: 'richiesta-9' })).state).toBe('ready');
    expect(w.calls).toEqual(['wait']);
  });

  it('fermata mentre aspetta: alla ripresa l’id è nel registro, anche se la bozza non lo sa', async () => {
    const out = await world({ wait: [err('aborted')] }).generate();
    expect(out).toMatchObject({ state: 'failed', requestId: 'richiesta-1' });
    const later = world();
    expect((await later.generate({ requestId: null })).state).toBe('ready');
    expect(later.calls).toEqual(['wait']);
  });

  it('un file già scaricato non si richiede: Drive non l’aveva preso', async () => {
    const w = world();
    await w.generate();
    const again = await w.generate({ requestId: 'richiesta-1' });
    expect(again).toMatchObject({ state: 'ready', extension: 'png' });
    expect(w.urls).toHaveLength(1);
    expect(w.calls).toEqual(['run', 'wait']);
  });

  it('non riuscita sul servizio: la richiesta è chiusa e il tentativo dopo ne fa una nuova', async () => {
    const w = world({
      wait: [err(1, 'Error: Generation failed: unsafe content')],
      result: [ok({ status: 'failed', error: 'unsafe content' })],
    });
    expect(await w.generate()).toEqual({
      state: 'failed',
      reason: 'MuAPI non è riuscito a generarla: unsafe content',
      requestId: null,
      charged: true,
    });
    expect((await w.generate()).state).toBe('ready');
    expect(count(w.calls, 'run')).toBe(2);
  });

  it('non riuscita e rimborsata: non è una spesa', async () => {
    const w = world({
      wait: [err(1, 'Error: Generation failed')],
      result: [ok({ status: 'failed', error: 'x', refunded: true })],
    });
    expect(await w.generate()).toMatchObject({ state: 'failed', charged: false });
  });

  it('l’invio si segna sulla bozza prima di partire, e il numero appena arriva', async () => {
    const w = world();
    await w.generate();
    expect(w.all).toEqual(['segna', 'run', 'presa richiesta-1', 'wait']);
    // la bozza non si può scrivere: non parte niente
    const cut = world();
    const out = await cut.generate({
      draftId: 'bozza-2',
      sending: async () => {
        throw new Error('rete');
      },
    });
    expect(out).toMatchObject({ state: 'failed', requestId: null, stop: true });
    expect(cut.calls).toEqual([]);
  });

  it('una richiesta accettata che il servizio non trova più: decide il Capo, non si ripaga da sola', async () => {
    const w = world({ wait: [err(5)], result: [err(5)] });
    expect(await w.generate()).toEqual({
      state: 'uncertain',
      reason: 'MuAPI non trova più la richiesta',
      requestId: 'richiesta-1',
    });
    // il Capo dice che non c'è: il vecchio numero, sulla bozza e nel registro, non vale più
    expect((await w.generate({ requestId: 'richiesta-1', resend: true })).state).toBe('ready');
    expect(count(w.calls, 'run')).toBe(2);
  });

  it('ancora in corso dopo il tempo massimo: resta ripresa, non rifatta', async () => {
    const processing = ok({ status: 'processing' });
    const w = world({
      wait: Array(10).fill(err(1, 'Error: Timed out waiting for result after 120s')),
      result: Array(10).fill(processing),
    });
    expect(await w.generate()).toMatchObject({
      state: 'failed',
      requestId: 'richiesta-1',
      reason: expect.stringMatching(/non pronta dopo 8 minuti/),
    });
  });

  it('il file non si scarica: tre prove, poi si potrà riprendere', async () => {
    const w = world({}, () => new Response('no', { status: 503 }));
    expect(await w.generate()).toEqual({
      state: 'failed',
      requestId: 'richiesta-1',
      reason: 'generata, ma non scaricata: il servizio risponde 503',
    });
    expect(w.urls).toHaveLength(3);
  });
});

describe('rifiuti certi: niente spesa', () => {
  it.each([
    ['manca il programma', err('missing'), /manca il programma/, true],
    ['manca la chiave', err(3, 'Error: No API key'), /non è collegato/, true],
    [
      'manca la chiave, codice generico',
      err(1, 'Error: No API key configured. Run: muapi auth configure'),
      /non è collegato/,
      true,
    ],
    ['credito finito', err(6, 'Error: {}'), /credito su MuAPI è finito/, true],
    ['modello tolto', err(5), /non ha più il modello nano-banana-2/, undefined],
    [
      'campo non valido',
      err(1, 'Error: {"detail":[{"loc":["body","seed"],"msg":"Field required"}]}'),
      /ha rifiutato i dati: Field required$/,
      undefined,
    ],
    [
      'senza rete',
      err(1, 'Traceback\nhttpx.ConnectError: [Errno 11001] getaddrinfo failed'),
      /controlla la rete/,
      true,
    ],
  ])('%s', async (_name, run, reason, stop) => {
    const w = world({ run: [run] });
    const out = await w.generate();
    expect(out).toMatchObject({ state: 'failed', requestId: null, reason: expect.stringMatching(reason) });
    expect((out as { stop?: boolean }).stop).toBe(stop);
    // e il registro non blocca chi ritenta
    expect((await w.generate()).state).toBe('ready');
  });

  it('troppe richieste: aspetta e riprova da sola', async () => {
    const w = world({ run: [err(4), err(4)] });
    expect((await w.generate()).state).toBe('ready');
    expect(count(w.calls, 'run')).toBe(3);
    expect(await world({ run: Array(4).fill(err(4)) }).generate({ draftId: 'b2' })).toMatchObject({
      state: 'failed',
      reason: expect.stringMatching(/troppe richieste/),
    });
  });

  it('la foto di partenza non si carica: non si genera', async () => {
    const w = world({ upload: err(1, 'Error: too big') });
    const out = await w.generate({
      item: item({ model: 'nano-banana-2-edit', startImage: 'x' }),
      startImage: { name: 'a.jpg', bytes: new Uint8Array([1]) },
    });
    expect(out).toMatchObject({ state: 'failed', requestId: null });
    expect(w.calls).toEqual(['upload']);
  });

  it('Stop prima dell’invio', async () => {
    const stop = new AbortController();
    stop.abort();
    const w = world();
    expect(await w.generate({ signal: stop.signal })).toMatchObject({ state: 'failed', requestId: null });
    expect(w.calls).toEqual([]);
  });
});

describe('ciò che arriva da fuori', () => {
  const link = (url: string) => world({ wait: [ok({ status: 'completed', outputs: [url] })] });

  it.each([
    'http://cdn.example.com/a.png',
    'https://127.0.0.1/a.png',
    'https://[::1]/a.png',
    'https://localhost/a.png',
    'https://nas.local/a.png',
    'file:///C:/Windows/win.ini',
  ])('non apre %s', async (url) => {
    const w = link(url);
    expect(await w.generate()).toMatchObject({
      state: 'failed',
      reason: 'generata, ma non scaricata: indirizzo del file non valido',
    });
    expect(w.urls).toEqual([]);
  });

  it('segue un rinvio solo verso un sito pubblico', async () => {
    const w = world(
      {},
      () => new Response(null, { status: 302, headers: { location: 'http://10.0.0.1/a' } }),
    );
    expect((await w.generate()).state).toBe('failed');
    expect(w.urls.every((u) => u === 'https://cdn.example.com/a.png')).toBe(true);
  });

  it('una pagina al posto dell’immagine non finisce su Drive', async () => {
    const out = await world({}, () => new Response('<html>scaduto</html>')).generate();
    expect(out).toMatchObject({ state: 'failed', reason: expect.stringMatching(/non è un’immagine/) });
  });

  it('nei messaggi mai chiavi o indirizzi lunghi', async () => {
    const key = 'mu_0123456789abcdef0123456789abcdef';
    const out = await world({
      run: [err(1, `Error: bad key ${key} at https://api.example.com/x?k=${key}`)],
    }).generate();
    expect(JSON.stringify(out)).not.toContain(key);
    expect(JSON.stringify(out)).not.toContain('https://');
  });
});

describe('il computer sa generare?', () => {
  it('sì se l’account risponde, e lo ricorda per un po’', async () => {
    const w = world();
    const g = w.make();
    expect(await g.available()).toBe(true);
    w.tick(5 * 60_000);
    expect(await g.available()).toBe(true);
    expect(w.calls).toEqual(['balance']);
    w.tick(6 * 60_000);
    await g.available();
    expect(w.calls).toHaveLength(2);
  });

  it('no senza programma o senza chiave, e si ricontrolla presto', async () => {
    const w = world({ balance: err('missing') });
    const g = w.make();
    expect(await g.available()).toBe(false);
    w.tick(3 * 60_000);
    expect(await g.available()).toBe(false);
    expect(w.calls).toHaveLength(2);
  });
});
