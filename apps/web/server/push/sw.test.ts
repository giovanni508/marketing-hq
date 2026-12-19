import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { isInternalPath, PUSH_FALLBACK_PATH } from '@hq/core';
import { describe, expect, it } from 'vitest';

const SW = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'public', 'sw.js'), 'utf8');
const ORIGIN = 'https://hq.example.test';

type Listener = (e: unknown) => void;
interface Opened {
  navigated: string[];
  focused: number;
  opened: string[];
}

/** Carica il vero `public/sw.js` in un contesto con un `self` finto: nessun browser, nessuna rete. */
function loadSw(windows: Array<{ url: string; navigable?: boolean }> = []) {
  const listeners = new Map<string, Listener>();
  const shown: Array<{ title: string; options: Record<string, unknown> }> = [];
  const state: Opened = { navigated: [], focused: 0, opened: [] };
  const self = {
    location: { origin: ORIGIN },
    addEventListener: (t: string, l: Listener) => listeners.set(t, l),
    skipWaiting: () => undefined,
    registration: {
      showNotification: async (title: string, options: Record<string, unknown>) => {
        shown.push({ title, options });
      },
    },
    clients: {
      claim: async () => undefined,
      matchAll: async () =>
        windows.map((w) => ({
          url: w.url,
          ...(w.navigable === false
            ? {}
            : {
                navigate: async (u: string) => {
                  state.navigated.push(u);
                  return { focus: async () => void state.focused++ };
                },
              }),
          focus: async () => void state.focused++,
        })),
      openWindow: async (u: string) => void state.opened.push(u),
    },
    URL,
  };
  vm.runInNewContext(SW, { self, URL, decodeURIComponent, Promise }, { filename: 'sw.js' });
  const waits: Promise<unknown>[] = [];
  const fire = async (type: string, e: Record<string, unknown>) => {
    const l = listeners.get(type);
    if (!l) throw new Error(`nessun listener ${type}`);
    l({ ...e, waitUntil: (p: Promise<unknown>) => void waits.push(p) });
    await Promise.all(waits.splice(0));
  };
  return { fire, shown, state, listeners };
}

const pushEvent = (data: unknown, raw = false) => ({
  data: { json: () => (raw ? JSON.parse(data as string) : data) },
});
const click = (data: unknown) => ({ notification: { close: () => undefined, data } });

describe('service worker: evento push', () => {
  it('mostra titolo, testo e tag ricevuti; il percorso viene validato', async () => {
    const sw = loadSw();
    await sw.fire(
      'push',
      pushEvent({
        title: 'HQ Lab',
        body: 'Bozza da decidere · Palestra',
        url: '/approvazioni?bozza=1',
        tag: 'hq:draft:1',
      }),
    );
    expect(sw.shown).toHaveLength(1);
    expect(sw.shown[0]).toMatchObject({
      title: 'HQ Lab',
      options: {
        body: 'Bozza da decidere · Palestra',
        tag: 'hq:draft:1',
        data: { url: '/approvazioni?bozza=1' },
      },
    });
  });

  it('un percorso non interno diventa la Caverna, mai un altro sito', async () => {
    const sw = loadSw();
    await sw.fire('push', pushEvent({ title: 'x', body: 'y', url: 'https://evil.example/phish' }));
    expect((sw.shown[0]?.options.data as { url: string } | undefined)?.url).toBe('/caverna');
  });

  it('contenuto illeggibile o vuoto: esce comunque una notifica generica (obbligo di userVisibleOnly)', async () => {
    for (const ev of [
      pushEvent('non è json', true),
      { data: null },
      pushEvent(null),
      pushEvent({ title: 5, body: {} }),
    ]) {
      const sw = loadSw();
      await sw.fire('push', ev);
      expect(sw.shown).toHaveLength(1);
      expect(sw.shown[0]?.title).toBe('HQ Lab');
      expect(sw.shown[0]?.options.body).toBe('Novità in HQ Lab');
    }
  });

  it('titolo e testo molto lunghi vengono tagliati', async () => {
    const sw = loadSw();
    await sw.fire('push', pushEvent({ title: 'T'.repeat(500), body: 'B'.repeat(5000), url: '/chat' }));
    expect(sw.shown[0]?.title.length).toBeLessThanOrEqual(60);
    expect(String(sw.shown[0]?.options.body).length).toBeLessThanOrEqual(200);
  });

  it('non registra altri ascoltatori (nessuna cache, nessun fetch)', () => {
    const sw = loadSw();
    expect([...sw.listeners.keys()].sort()).toEqual(['activate', 'install', 'notificationclick', 'push']);
    expect(SW).not.toMatch(/caches\.|addEventListener\('fetch'|importScripts/);
  });
});

describe('service worker: tocco sulla notifica', () => {
  it('senza finestre aperte ne apre una sulla pagina giusta', async () => {
    const sw = loadSw();
    await sw.fire('notificationclick', click({ url: '/live/abc' }));
    expect(sw.state.opened).toEqual([`${ORIGIN}/live/abc`]);
  });

  it('con una finestra dell\u2019app aperta la porta alla pagina e la mette davanti', async () => {
    const sw = loadSw([{ url: `${ORIGIN}/caverna` }]);
    await sw.fire('notificationclick', click({ url: '/approvazioni' }));
    expect(sw.state.navigated).toEqual([`${ORIGIN}/approvazioni`]);
    expect(sw.state.focused).toBeGreaterThan(0);
    expect(sw.state.opened).toEqual([]);
  });

  it('finestre di altre origini non si toccano', async () => {
    const sw = loadSw([{ url: 'https://altro.example/x' }]);
    await sw.fire('notificationclick', click({ url: '/chat' }));
    expect(sw.state.navigated).toEqual([]);
    expect(sw.state.opened).toEqual([`${ORIGIN}/chat`]);
  });

  it('percorsi pericolosi o assenti portano alla Caverna', async () => {
    for (const url of [
      '//evil.example',
      '/\\evil.example',
      'https://evil.example',
      'javascript:alert(1)',
      '/a/../b',
      null,
      undefined,
      7,
      '',
    ]) {
      const sw = loadSw();
      await sw.fire('notificationclick', click({ url }));
      expect(sw.state.opened, String(url)).toEqual([`${ORIGIN}/caverna`]);
    }
    const sw = loadSw();
    await sw.fire('notificationclick', click(null));
    expect(sw.state.opened).toEqual([`${ORIGIN}/caverna`]);
  });
});

describe('la regola del service worker coincide con isInternalPath del core', () => {
  const cases: unknown[] = [
    '/caverna',
    '/approvazioni?bozza=00000000-0000-4000-8000-0000000000d1',
    '/chat?canale=cliente%3A00000000-0000-4000-8000-0000000000c1',
    '/live/abc',
    '/',
    '',
    'caverna',
    '//evil.com',
    '/\\evil.com',
    'https://evil.com',
    'javascript:alert(1)',
    'data:text/html,x',
    '/a/../b',
    '/..',
    '/a/..',
    '/%2e%2e/x',
    '/%2E%2E%2fx',
    '/x y',
    '/x\ny',
    '/x\ty',
    '/a\\b',
    '/a%5Cb',
    '/%2F%2Fevil.com',
    '/%E0%A4%A',
    `/${'a'.repeat(299)}`,
    `/${'a'.repeat(300)}`,
    '/x\u0000y',
    '/x\u007fy',
    '/perché',
    null,
    undefined,
    42,
    {},
  ];
  it.each(cases.map((c) => [JSON.stringify(c), c]))('%s', async (_name, c) => {
    const sw = loadSw();
    await sw.fire('notificationclick', click({ url: c }));
    const expected = isInternalPath(c) ? `${ORIGIN}${c as string}` : `${ORIGIN}${PUSH_FALLBACK_PATH}`;
    expect(new URL(sw.state.opened[0] as string).href).toBe(new URL(expected).href);
  });
});
