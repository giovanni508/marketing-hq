import { DataError } from '../src/data/types.ts';
import { toDataError } from './util.ts';

/**
 * Pezzi HTTP comuni al server simulato (`backend.ts`) e a quello di produzione (`prod/backend.ts`): risposte JSON
 * senza cache, controllo di origine e traduzione degli errori in codici HTTP. Nessuna dipendenza da PGlite o dal runtime.
 */

export const json = (body: unknown, init: ResponseInit = {}): Response =>
  new Response(JSON.stringify(body), {
    ...init,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store', ...(init.headers ?? {}) },
  });

/**
 * Le chiamate arrivano solo da `BackendDataSource` (stessa origine, JSON). Un modulo HTML di un altro sito non
 * può mandare `application/json` senza preflight CORS, e un'origine diversa dichiarata si rifiuta.
 */
export function foreignRequest(req: Request): string | null {
  const type = (req.headers.get('content-type') ?? '').split(';')[0]?.trim().toLowerCase();
  if (type !== 'application/json') return 'la richiesta deve essere JSON';
  return foreignOrigin(req);
}

/** Solo l'origine (per le GET senza corpo): un'origine diversa dichiarata si rifiuta. */
export function foreignOrigin(req: Request): string | null {
  const origin = req.headers.get('origin');
  if (origin) {
    let host: string | null = null;
    try {
      host = new URL(origin).host;
    } catch {
      /* origine non leggibile */
    }
    const allowed = [req.headers.get('host'), req.headers.get('x-forwarded-host'), new URL(req.url).host];
    if (!host || !allowed.includes(host)) return 'origine non ammessa';
  }
  if (req.headers.get('sec-fetch-site') === 'cross-site') return 'origine non ammessa';
  return null;
}

export function statusOfError(err: DataError): number {
  return err.code === 'forbidden'
    ? 403
    : err.code === 'not_found'
      ? 404
      : err.code === 'invalid'
        ? 400
        : err.code === 'offline'
          ? 500
          : 409;
}

/** Risposta JSON di un errore del servizio (gli errori non previsti si registrano, senza mostrarne i dettagli interni). */
export function errorResponse(e: unknown, extraHeaders: Record<string, string> = {}): Response {
  const err = e instanceof DataError ? e : toDataError(e);
  if (err.code === 'offline') console.error('[hq] errore non previsto:', e);
  return json(
    { error: { code: err.code, message: err.message } },
    { status: statusOfError(err), headers: extraHeaders },
  );
}
