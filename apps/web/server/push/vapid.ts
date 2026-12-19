import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import webpush from 'web-push';

/**
 * Chiavi VAPID del server (identificano chi spedisce ai servizi push di Google/Apple/Mozilla).
 *
 * La **privata è un segreto**: mai nel DB, mai al browser, mai nei log, mai nel repository.
 * - Produzione: variabili d'ambiente `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` (da un gestore di segreti;
 *   si generano con `pnpm --filter @hq/web push:keys`). Con l'ambiente impostato il file non si legge né si crea.
 * - Simulazione (`HQ_MODE=simulated`): senza variabili si generano al primo avvio e si salvano in
 *   `workspace/vapid.json` (cartella dei dati simulati, già fuori da git, permessi 0600). Cancellare il file = nuove
 *   chiavi: i dispositivi già iscritti smettono di ricevere e vanno riattivati (l'app lo chiede da sola).
 * Mai `.env.local`: non si legge e non si scrive.
 */
export interface VapidKeys {
  publicKey: string;
  privateKey: string;
  /** `mailto:` o `https:` di chi risponde delle notifiche (richiesto dai servizi push). */
  subject: string;
  source: 'env' | 'file' | 'memory';
}

const PUBLIC = /^[A-Za-z0-9_-]{87}$/; // P-256 non compressa, base64url
const PRIVATE = /^[A-Za-z0-9_-]{43}$/; // 32 byte, base64url

const DEFAULT_SUBJECT = 'mailto:hq-lab@example.com';

export function vapidSubject(env: Record<string, string | undefined>): string {
  const s = env.VAPID_SUBJECT?.trim();
  if (s && /^(mailto:[^\s@]+@[^\s@]+|https:\/\/[^\s]+)$/.test(s)) return s;
  const app = env.HQ_APP_URL?.trim();
  if (app?.startsWith('https://')) return app;
  return DEFAULT_SUBJECT;
}

export function validVapidPair(publicKey: string, privateKey: string): boolean {
  return PUBLIC.test(publicKey) && PRIVATE.test(privateKey);
}

/**
 * Carica le chiavi. `file`: dove tenerle in simulazione (null = solo in memoria, per i test e `HQ_PERSIST=0`).
 * Restituisce null se non ci sono variabili e non si è in simulazione (le notifiche restano spente).
 */
export function loadVapid(opts: {
  env?: Record<string, string | undefined>;
  file: string | null;
  simulated: boolean;
  onLog?: (line: string) => void;
}): VapidKeys | null {
  const env = opts.env ?? process.env;
  const subject = vapidSubject(env);
  const pub = env.VAPID_PUBLIC_KEY?.trim();
  const priv = env.VAPID_PRIVATE_KEY?.trim();
  if (pub || priv) {
    if (pub && priv && validVapidPair(pub, priv))
      return { publicKey: pub, privateKey: priv, subject, source: 'env' };
    opts.onLog?.(
      'push: VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY mancanti o con un formato non valido: notifiche spente (si generano con `pnpm --filter @hq/web push:keys`)',
    );
    return null;
  }
  if (!opts.simulated) return null;
  if (opts.file && existsSync(opts.file)) {
    try {
      const j = JSON.parse(readFileSync(opts.file, 'utf8')) as { publicKey?: unknown; privateKey?: unknown };
      if (
        typeof j.publicKey === 'string' &&
        typeof j.privateKey === 'string' &&
        validVapidPair(j.publicKey, j.privateKey)
      )
        return { publicKey: j.publicKey, privateKey: j.privateKey, subject, source: 'file' };
    } catch {
      /* file rovinato: se ne crea uno nuovo sotto */
    }
    opts.onLog?.(
      'push: il file delle chiavi VAPID non è leggibile: ne creo di nuove (i dispositivi vanno riattivati)',
    );
  }
  const k = webpush.generateVAPIDKeys();
  if (!opts.file) return { publicKey: k.publicKey, privateKey: k.privateKey, subject, source: 'memory' };
  mkdirSync(dirname(opts.file), { recursive: true });
  writeFileSync(
    opts.file,
    `${JSON.stringify({ publicKey: k.publicKey, privateKey: k.privateKey }, null, 2)}\n`,
    {
      mode: 0o600,
    },
  );
  try {
    chmodSync(opts.file, 0o600);
  } catch {
    /* su Windows i permessi POSIX non si applicano: la cartella è dell'utente */
  }
  return { publicKey: k.publicKey, privateKey: k.privateKey, subject, source: 'file' };
}
