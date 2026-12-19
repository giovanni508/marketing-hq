import type { DrainReport, UpdateOutcome } from './bot.ts';
import { redactSecrets } from './render.ts';

/**
 * Logica HTTP delle due Edge Function (`supabase/functions/telegram-webhook` e `telegram-outbox`), scritta sulle sole
 * API web (`Request`, `Response`, `crypto.subtle`): gira in Deno e si prova con Vitest senza rete.
 * Le funzioni vere (`index.ts`) sono sottili: leggono i segreti dall'ambiente, costruiscono il bot e chiamano qui.
 */

const enc = new TextEncoder();

/**
 * Confronto di due testi a tempo costante rispetto al contenuto: si confrontano gli hash SHA-256 (stessa lunghezza
 * sempre) con un OR di tutte le differenze, così la durata non dice quanti caratteri iniziali coincidono né la lunghezza.
 */
export async function timingSafeEqualStrings(a: string, b: string): Promise<boolean> {
  const [ha, hb] = await Promise.all([
    crypto.subtle.digest('SHA-256', enc.encode(a)),
    crypto.subtle.digest('SHA-256', enc.encode(b)),
  ]);
  const x = new Uint8Array(ha);
  const y = new Uint8Array(hb);
  let diff = a.length === b.length ? 0 : 1;
  for (let i = 0; i < x.length; i++) diff |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return diff === 0;
}

const text = (status: number, body: Record<string, unknown>): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

/** Un segreto del webhook ammesso da Telegram: 1–256 caratteri `A-Za-z0-9_-`. */
const SECRET_FORMAT = /^[A-Za-z0-9_-]{1,256}$/;
/** Un update di Telegram è piccolo (pochi KB); oltre questo non è di Telegram. */
const MAX_BODY_BYTES = 256 * 1024;

export interface WebhookDeps {
  /** `TELEGRAM_WEBHOOK_SECRET` (assente = la funzione non risponde: meglio un errore che accettare tutto). */
  secret: string | undefined;
  bot: { handleUpdate(raw: unknown): Promise<UpdateOutcome> };
  /**
   * Dove affidare il lavoro che non deve far aspettare la risposta (in Supabase `EdgeRuntime.waitUntil`): qui si
   * svuota la coda in uscita. Senza, non si fa nulla (la prende pg_cron).
   */
  afterResponse?: (work: Promise<unknown>) => void;
  /** Cosa fare dopo ogni update lavorato (di solito: svuotare la coda). */
  afterUpdate?: () => Promise<unknown>;
  onLog?: (line: string) => void;
}

/**
 * Webhook di Telegram. Risponde:
 * - 405 se non è POST; 500 se il segreto non è configurato o malformato; 401 se l'header segreto non coincide;
 * - 413/400 per corpo troppo grande o non JSON;
 * - 200 se l'esito è `handled`, `ignored`, `duplicate` o `invalid` (non ha senso rimandarlo);
 * - 500 se l'esito è `error` (decisione 162): Telegram lo rimanda con il suo ritardo crescente e il bot ha già
 *   "dimenticato" l'update, quindi il doppione non viene scartato. Il corpo non dice mai perché.
 */
export async function handleTelegramWebhook(req: Request, deps: WebhookDeps): Promise<Response> {
  if (req.method !== 'POST') return text(405, { ok: false });
  if (!deps.secret || !SECRET_FORMAT.test(deps.secret)) {
    deps.onLog?.('webhook: TELEGRAM_WEBHOOK_SECRET mancante o non valido');
    return text(500, { ok: false });
  }
  const given = req.headers.get('x-telegram-bot-api-secret-token') ?? '';
  if (!(await timingSafeEqualStrings(given, deps.secret))) return text(401, { ok: false });

  const declared = Number(req.headers.get('content-length') ?? '0');
  if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) return text(413, { ok: false });
  let raw: string;
  try {
    raw = await req.text();
  } catch {
    return text(400, { ok: false });
  }
  if (raw.length > MAX_BODY_BYTES) return text(413, { ok: false });
  let update: unknown;
  try {
    update = JSON.parse(raw);
  } catch {
    return text(400, { ok: false });
  }

  let outcome: UpdateOutcome;
  try {
    outcome = await deps.bot.handleUpdate(update);
  } catch (e) {
    // `handleUpdate` non lancia mai; se succede lo si tratta come un errore da rimandare
    deps.onLog?.(`webhook: ${redactSecrets(e instanceof Error ? e.message : String(e))}`);
    return text(500, { ok: false });
  }
  if (deps.afterUpdate && deps.afterResponse) {
    const work = deps.afterUpdate().catch((e) => {
      deps.onLog?.(`webhook: coda: ${redactSecrets(e instanceof Error ? e.message : String(e))}`);
    });
    deps.afterResponse(work);
  }
  if (outcome.status === 'error') {
    deps.onLog?.(`webhook: update in errore: ${redactSecrets(outcome.message)}`);
    return text(500, { ok: false });
  }
  return text(200, { ok: true, status: outcome.status });
}

export interface OutboxDeps {
  /** `TELEGRAM_OUTBOX_SECRET`: chi chiama (pg_cron + pg_net, Database Webhook) lo manda come `Authorization: Bearer …`. */
  secret: string | undefined;
  bot: {
    drainOutbox(options?: { limit?: number; leaseSeconds?: number }): Promise<DrainReport>;
    sweep(): Promise<unknown>;
  };
  /** Tempo massimo di una chiamata (default 45 s: sotto il limite delle Edge Function). */
  budgetMs?: number;
  /** Attesa tra due giri se la coda ha ancora messaggi in attesa del ritmo per chat (default 1 s). */
  idleMs?: number;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  onLog?: (line: string) => void;
}

/**
 * Svuota la coda in uscita (`telegram_outbox`) e lancia `telegram_sweep`. I messaggi di una chat escono a 1 s l'uno
 * dall'altro (il ritmo lo decide il DB in `claim_telegram_outbox`): si fanno più giri finché c'è qualcosa da mandare o
 * si esaurisce il tempo. Chiamata da pg_cron ogni minuto e dal webhook.
 */
export async function handleTelegramOutbox(req: Request, deps: OutboxDeps): Promise<Response> {
  if (req.method !== 'POST') return text(405, { ok: false });
  if (!deps.secret || deps.secret.length < 16) {
    deps.onLog?.('outbox: TELEGRAM_OUTBOX_SECRET mancante o troppo corto');
    return text(500, { ok: false });
  }
  const auth = req.headers.get('authorization') ?? '';
  const bearer = auth.startsWith('Bearer ') ? auth.slice(7) : '';
  if (!(await timingSafeEqualStrings(bearer, deps.secret))) return text(401, { ok: false });

  const now = deps.now ?? Date.now;
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const deadline = now() + (deps.budgetMs ?? 45_000);
  const total: DrainReport = { sent: 0, edited: 0, answered: 0, retried: 0, dropped: 0, failed: 0 };
  let rounds = 0;
  try {
    for (;;) {
      rounds += 1;
      const r = await deps.bot.drainOutbox({ limit: 20 });
      for (const k of Object.keys(total) as Array<keyof DrainReport>) total[k] += r[k];
      const worked = r.sent + r.edited + r.answered + r.dropped + r.failed + r.retried;
      // niente di pronto: finito. Qualcosa spedito: ce n'è forse altro che aspettava il ritmo per chat.
      if (worked === 0 || now() + (deps.idleMs ?? 1000) >= deadline) break;
      await sleep(deps.idleMs ?? 1000);
    }
    await deps.bot.sweep();
  } catch (e) {
    deps.onLog?.(`outbox: ${redactSecrets(e instanceof Error ? e.message : String(e))}`);
    return text(500, { ok: false });
  }
  return text(200, { ok: true, rounds, ...total });
}
