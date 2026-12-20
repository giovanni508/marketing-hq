import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  deviceLabel,
  isIos,
  PUSH_PREVIEW_MESSAGE,
  type PushEnv,
  pushSupport,
  unsubscribeThisDevice,
  urlBase64ToUint8Array,
} from './push.ts';

const IPHONE =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1';
const ANDROID =
  'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36';
const WIN_EDGE =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36 Edg/126.0.0.0';

const env = (over: Partial<PushEnv>): PushEnv => ({
  userAgent: ANDROID,
  hasServiceWorker: true,
  hasPushManager: true,
  hasNotification: true,
  standalone: false,
  permission: 'default',
  ...over,
});

describe('pushSupport', () => {
  it('Android/desktop con le API: si può attivare', () => {
    expect(pushSupport(env({}))).toEqual({ state: 'ready' });
    expect(pushSupport(env({ userAgent: WIN_EDGE }))).toEqual({ state: 'ready' });
  });
  it('iPhone in Safari (non installata): spiega come aggiungerla alla Home, anche se le API mancano', () => {
    expect(pushSupport(env({ userAgent: IPHONE, hasPushManager: false, hasNotification: false }))).toEqual({
      state: 'ios-install',
    });
  });
  it('iPhone con l\u2019app dalla Home: si può attivare', () => {
    expect(pushSupport(env({ userAgent: IPHONE, standalone: true }))).toEqual({ state: 'ready' });
  });
  it('iPad che si presenta come Mac (touch) è iOS', () => {
    expect(
      isIos({
        userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)',
        platform: 'MacIntel',
        maxTouchPoints: 5,
      }),
    ).toBe(true);
    expect(
      isIos({
        userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)',
        platform: 'MacIntel',
        maxTouchPoints: 0,
      }),
    ).toBe(false);
  });
  it('permesso negato e browser senza push', () => {
    expect(pushSupport(env({ permission: 'denied' }))).toEqual({ state: 'denied' });
    expect(pushSupport(env({ hasPushManager: false }))).toEqual({ state: 'unsupported' });
    expect(pushSupport(env({ hasServiceWorker: false }))).toEqual({ state: 'unsupported' });
  });
  it('anteprima di sviluppo: niente service worker, lo dice invece di restare muto', () => {
    expect(pushSupport(env({ preview: true }))).toEqual({ state: 'preview' });
    expect(PUSH_PREVIEW_MESSAGE).toMatch(/In questa anteprima le notifiche non sono attive/);
  });
});

describe('aiuti', () => {
  it('etichetta del dispositivo: solo sistema e browser', () => {
    expect(deviceLabel(ANDROID)).toBe('Chrome su Android');
    expect(deviceLabel(WIN_EDGE)).toBe('Edge su Windows');
    expect(deviceLabel(IPHONE)).toBe('Safari su iPhone');
    expect(deviceLabel('boh')).toBe('Dispositivo');
  });
  it('chiave VAPID base64url → byte', () => {
    const b = urlBase64ToUint8Array(
      'BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM',
    );
    expect(b.byteLength).toBe(65);
    expect(b[0]).toBe(4); // punto non compresso
    expect(Array.from(urlBase64ToUint8Array('_-8'))).toEqual([255, 239]);
  });
});

describe('logout: disiscrizione di questo dispositivo', () => {
  afterEach(() => vi.unstubAllGlobals());
  const setup = (fetchImpl: () => Promise<unknown>) => {
    const unsubscribe = vi.fn(async () => true);
    const sub = { endpoint: 'https://fcm.googleapis.com/fcm/send/x', unsubscribe };
    vi.stubGlobal('navigator', {
      serviceWorker: {
        getRegistration: async () => ({ active: {}, pushManager: { getSubscription: async () => sub } }),
        ready: new Promise(() => undefined),
      },
    });
    const fetchMock = vi.fn(fetchImpl);
    vi.stubGlobal('fetch', fetchMock);
    return { unsubscribe, fetchMock };
  };

  it('toglie l\u2019iscrizione nel browser e avvisa il server', async () => {
    const { unsubscribe, fetchMock } = setup(
      async () => new Response(JSON.stringify({ result: {} }), { status: 200 }),
    );
    await unsubscribeThisDevice();
    expect(unsubscribe).toHaveBeenCalledTimes(1);
    expect(
      JSON.parse((fetchMock.mock.calls[0] as unknown as [string, { body: string }])[1].body),
    ).toMatchObject({
      action: 'unsubscribe',
    });
  });

  it('se il server non risponde l\u2019iscrizione nel browser si toglie lo stesso e l\u2019uscita non si blocca', async () => {
    const { unsubscribe } = setup(async () => {
      throw new Error('rete caduta');
    });
    await expect(unsubscribeThisDevice()).resolves.toBeUndefined();
    expect(unsubscribe).toHaveBeenCalledTimes(1);
  });

  it('se il server risponde con un errore (sessione già persa) idem', async () => {
    const { unsubscribe } = setup(async () => new Response('{}', { status: 403 }));
    await expect(unsubscribeThisDevice()).resolves.toBeUndefined();
    expect(unsubscribe).toHaveBeenCalledTimes(1);
  });
});
