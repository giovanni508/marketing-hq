import type { PushPreferences } from '@hq/core/browser';

/**
 * Notifiche push dal lato del browser: cosa il dispositivo sa fare, iscrizione (solo con un gesto esplicito) e
 * disiscrizione. Il server decide chi riceve cosa; qui non passa mai nessun contenuto di lavoro.
 */
export interface PushStatus {
  enabled: boolean;
  publicKey: string | null;
  preferences: PushPreferences;
  devices: number;
  thisDevice: boolean;
}

export interface PushEnv {
  userAgent: string;
  platform?: string;
  maxTouchPoints?: number;
  hasServiceWorker: boolean;
  hasPushManager: boolean;
  hasNotification: boolean;
  /** L'app è aperta dalla schermata Home (installata). */
  standalone: boolean;
  permission: 'default' | 'granted' | 'denied' | 'unsupported';
  /** Anteprima di sviluppo: il service worker non si registra (vedi `SwRegister`), quindi le notifiche non partono. */
  preview?: boolean;
}

export type PushSupport =
  /** Si può attivare. */
  | { state: 'ready' }
  /** iPhone/iPad con Safari: serve prima "Aggiungi alla schermata Home" (iOS 16.4+). */
  | { state: 'ios-install' }
  | { state: 'denied' }
  | { state: 'unsupported' }
  /** Sviluppo senza `NEXT_PUBLIC_HQ_PUSH_DEV=1`: nessun service worker, le notifiche non si possono attivare. */
  | { state: 'preview' };

export const PUSH_PREVIEW_MESSAGE =
  'In questa anteprima le notifiche non sono attive: servono l\u2019app installata, la build di produzione o l\u2019avvio con NEXT_PUBLIC_HQ_PUSH_DEV=1 (vedi guida).';

export const isIos = (env: Pick<PushEnv, 'userAgent' | 'platform' | 'maxTouchPoints'>): boolean =>
  /iPad|iPhone|iPod/.test(env.userAgent) || (env.platform === 'MacIntel' && (env.maxTouchPoints ?? 0) > 1);

export function pushSupport(env: PushEnv): PushSupport {
  // su iOS le API push esistono solo dentro l'app aggiunta alla Home: in Safari mancano e basta
  if (isIos(env) && !env.standalone) return { state: 'ios-install' };
  if (env.preview) return { state: 'preview' };
  if (!env.hasServiceWorker || !env.hasPushManager || !env.hasNotification) return { state: 'unsupported' };
  if (env.permission === 'denied') return { state: 'denied' };
  return { state: 'ready' };
}

export function readPushEnv(): PushEnv {
  const nav = navigator as Navigator & { standalone?: boolean };
  return {
    userAgent: nav.userAgent,
    platform: nav.platform,
    maxTouchPoints: nav.maxTouchPoints,
    hasServiceWorker: 'serviceWorker' in navigator,
    hasPushManager: 'PushManager' in window,
    hasNotification: 'Notification' in window,
    standalone: window.matchMedia('(display-mode: standalone)').matches || nav.standalone === true,
    permission: 'Notification' in window ? Notification.permission : 'unsupported',
    preview: process.env.NODE_ENV !== 'production' && process.env.NEXT_PUBLIC_HQ_PUSH_DEV !== '1',
  };
}

/** Nome breve del dispositivo ("Android", "iPhone", "Windows"): solo per riconoscerlo, mai un identificativo. */
export function deviceLabel(userAgent: string): string {
  const os = /Android/.test(userAgent)
    ? 'Android'
    : /iPhone|iPod/.test(userAgent)
      ? 'iPhone'
      : /iPad/.test(userAgent)
        ? 'iPad'
        : /Windows/.test(userAgent)
          ? 'Windows'
          : /Mac OS X|Macintosh/.test(userAgent)
            ? 'Mac'
            : /Linux/.test(userAgent)
              ? 'Linux'
              : 'Dispositivo';
  const br = /Edg\//.test(userAgent)
    ? 'Edge'
    : /Firefox\//.test(userAgent)
      ? 'Firefox'
      : /Chrome\//.test(userAgent)
        ? 'Chrome'
        : /Safari\//.test(userAgent)
          ? 'Safari'
          : null;
  return br ? `${br} su ${os}` : os;
}

/** La chiave pubblica VAPID arriva in base64url, `pushManager.subscribe` la vuole in byte. */
export function urlBase64ToUint8Array(b64: string): Uint8Array<ArrayBuffer> {
  const pad = '='.repeat((4 - (b64.length % 4)) % 4);
  const bin = atob((b64 + pad).replace(/-/g, '+').replace(/_/g, '/'));
  const out = new Uint8Array(new ArrayBuffer(bin.length));
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

const sameKey = (a: ArrayBuffer | null, b: Uint8Array): boolean => {
  if (!a || a.byteLength !== b.byteLength) return false;
  const x = new Uint8Array(a);
  return x.every((v, i) => v === b[i]);
};

export class PushUnavailableError extends Error {}

async function api<T>(body: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch('/api/hq/push', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
  } catch {
    throw new PushUnavailableError('Non riesco a raggiungere il server.');
  }
  const j = (await res.json().catch(() => null)) as {
    result?: T;
    error?: { code: string; message: string };
  } | null;
  if (!res.ok || !j || j.error || j.result === undefined) {
    if (res.status === 503 || res.status === 403 || res.status === 404)
      throw new PushUnavailableError(
        'Le notifiche funzionano solo con il server collegato e con la sessione aperta.',
      );
    throw new Error(j?.error?.message ?? 'Qualcosa è andato storto con le notifiche.');
  }
  return j.result;
}

/** Il service worker di questa pagina, senza aspettare per sempre (in sviluppo non c'è: vedi `SwRegister`). */
async function registration(timeoutMs = 4000): Promise<ServiceWorkerRegistration | null> {
  if (!('serviceWorker' in navigator)) return null;
  const existing = await navigator.serviceWorker.getRegistration();
  if (existing?.active) return existing;
  return Promise.race([
    navigator.serviceWorker.ready,
    new Promise<null>((r) => setTimeout(() => r(null), timeoutMs)),
  ]);
}

export async function thisEndpoint(): Promise<string | null> {
  try {
    const reg = await registration(1500);
    return (await reg?.pushManager.getSubscription())?.endpoint ?? null;
  } catch {
    return null;
  }
}

export async function pushStatus(): Promise<PushStatus> {
  const reg = await registration(1500).catch(() => null);
  const sub = (await reg?.pushManager.getSubscription().catch(() => null)) ?? null;
  const st = await api<PushStatus>({ action: 'status', ...(sub ? { endpoint: sub.endpoint } : {}) });
  // iscrizione fatta con altre chiavi del server (file VAPID rifatto): non funziona più, conta come non attiva
  if (
    st.thisDevice &&
    st.publicKey &&
    sub &&
    !sameKey(sub.options.applicationServerKey, urlBase64ToUint8Array(st.publicKey))
  )
    return { ...st, thisDevice: false };
  return st;
}

/**
 * Attiva le notifiche su questo dispositivo. Va chiamata DAL CLIC dell'utente (il permesso si chiede qui, mai prima).
 */
export async function enablePush(): Promise<PushStatus> {
  const support = pushSupport(readPushEnv());
  if (support.state === 'preview') throw new Error(PUSH_PREVIEW_MESSAGE);
  if (support.state !== 'ready') throw new Error('Questo dispositivo non può ricevere notifiche.');
  // prima cosa nel gesto: il permesso (i browser lo concedono solo dentro un clic)
  const permission = await Notification.requestPermission();
  if (permission !== 'granted') throw new Error('Il permesso non è stato dato: le notifiche restano spente.');
  const st = await api<PushStatus>({ action: 'status' });
  if (!st.enabled || !st.publicKey)
    throw new Error('Le notifiche non sono attive su questo server (mancano le chiavi VAPID).');
  const reg = await registration();
  if (!reg)
    throw new Error(
      'Il service worker non è attivo. Usa la versione di produzione (pnpm build, pnpm start) oppure avvia con NEXT_PUBLIC_HQ_PUSH_DEV=1.',
    );
  const key = urlBase64ToUint8Array(st.publicKey);
  let sub = await reg.pushManager.getSubscription();
  // iscrizione fatta con altre chiavi del server (file VAPID rifatto): non funzionerebbe più, si rifà
  if (sub && !sameKey(sub.options.applicationServerKey, key)) {
    await sub.unsubscribe();
    sub = null;
  }
  sub ??= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
  const j = sub.toJSON() as { endpoint?: string; keys?: { p256dh?: string; auth?: string } };
  if (!j.endpoint || !j.keys?.p256dh || !j.keys.auth)
    throw new Error('Il browser non ha dato un\u2019iscrizione valida.');
  return api<PushStatus>({
    action: 'subscribe',
    subscription: {
      endpoint: j.endpoint,
      keys: { p256dh: j.keys.p256dh, auth: j.keys.auth },
      label: deviceLabel(navigator.userAgent),
    },
  });
}

/**
 * Toglie l'iscrizione di questo dispositivo: nel browser SEMPRE (anche se il server non risponde), sul server con una
 * richiesta fatta nello stesso momento, finché la sessione c'è. Se la richiesta al server fallisce l'errore sale dopo
 * che il browser è già a posto. False se non c'era nessuna iscrizione.
 */
async function removeThisDevice(): Promise<boolean> {
  const reg = await registration(1500);
  const sub = await reg?.pushManager.getSubscription();
  if (!sub) return false;
  const [server, browser] = await Promise.allSettled([
    api<PushStatus>({ action: 'unsubscribe', endpoint: sub.endpoint }),
    sub.unsubscribe(),
  ]);
  if (server.status === 'rejected') throw server.reason;
  if (browser.status === 'rejected') throw browser.reason;
  return true;
}

/** Spegne le notifiche su questo dispositivo (server e browser). */
export async function disablePush(): Promise<PushStatus> {
  await removeThisDevice();
  return pushStatus();
}

/** All'uscita (logout): toglie questo dispositivo, senza mai bloccare l'uscita. */
export async function unsubscribeThisDevice(timeoutMs = 3000): Promise<void> {
  try {
    await Promise.race([removeThisDevice(), new Promise((r) => setTimeout(r, timeoutMs))]);
  } catch {
    /* nel browser l'iscrizione si è già tolta; senza rete o senza server resta solo la riga sul server, che il 404/410 al prossimo invio cancella */
  }
}

export const setPushPreferences = (patch: Partial<PushPreferences>): Promise<PushStatus> =>
  api<PushStatus>({ action: 'preferences', patch });

export const sendPushTest = (): Promise<PushStatus & { sent: number }> => api({ action: 'test' });
