import { DataError } from '../src/data/types.ts';
import { getRuntime, isSimulatedMode, type Runtime } from './runtime.ts';
import { BackendService } from './service.ts';
import { toDataError } from './util.ts';

/**
 * Punto d'ingresso del livello server, caricato dalle route handler di Next (`/api/hq/rpc` e `/api/hq/events`)
 * con un import a runtime: lo eseguono Node e il suo TypeScript nativo, non il bundler (PGlite, Drive e gli altri
 * moduli Node restano fuori dal bundle).
 *
 * Identità: modalità simulata, cookie `hq_uid` (httpOnly) con l'id dell'utente seed. Non è un'autenticazione:
 * serve a far girare ogni richiesta come quella persona (`asUser`) così le RLS valgono davvero. Per questo vale
 * **solo con `HQ_MODE=simulated` dichiarato**: con qualsiasi altro valore (o senza) il cookie si ignora e le route
 * rispondono 503, così un'installazione reale non accetta mai un'identità scelta dal browser.
 */
const COOKIE = 'hq_uid';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function readCookie(req: Request, name: string): string | null {
  const raw = req.headers.get('cookie') ?? '';
  for (const part of raw.split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === name) return decodeURIComponent(v.join('='));
  }
  return null;
}

function userOf(req: Request): string | null {
  if (!isSimulatedMode()) return null;
  const v = readCookie(req, COOKIE);
  return v && UUID.test(v) ? v : null;
}

const cookieHeader = (value: string | null): string =>
  value
    ? `${COOKIE}=${encodeURIComponent(value)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${60 * 60 * 24 * 30}`
    : `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`;

const json = (body: unknown, init: ResponseInit = {}): Response =>
  new Response(JSON.stringify(body), {
    ...init,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store', ...(init.headers ?? {}) },
  });

const notSimulated = (): Response =>
  json(
    {
      error: {
        code: 'offline',
        message: 'Il backend di HQ in questo processo serve solo la modalità simulata (HQ_MODE=simulated).',
      },
    },
    { status: 503 },
  );

/**
 * Le chiamate arrivano solo da `BackendDataSource` (stessa origine, JSON). Un modulo HTML di un altro sito non
 * può mandare `application/json` senza preflight CORS, e un'origine diversa dichiarata si rifiuta.
 */
function foreignRequest(req: Request): string | null {
  const type = (req.headers.get('content-type') ?? '').split(';')[0]?.trim().toLowerCase();
  if (type !== 'application/json') return 'la richiesta deve essere JSON';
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
  return null;
}

export async function handleRpc(req: Request): Promise<Response> {
  if (!isSimulatedMode()) return notSimulated();
  const foreign = foreignRequest(req);
  if (foreign) return json({ error: { code: 'forbidden', message: foreign } }, { status: 403 });
  let rt: Runtime;
  try {
    rt = await getRuntime();
  } catch (e) {
    return json({ error: { code: 'offline', message: (e as Error).message } }, { status: 503 });
  }
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return json({ error: { code: 'invalid', message: 'richiesta non valida' } }, { status: 400 });
  }
  if (!body || typeof body !== 'object' || Array.isArray(body))
    return json({ error: { code: 'invalid', message: 'richiesta non valida' } }, { status: 400 });
  const { method: rawMethod, args: rawArgs } = body as { method?: unknown; args?: unknown };
  const method = typeof rawMethod === 'string' ? rawMethod : '';
  // gli argomenti si validano nel servizio (tupla Zod per metodo): qui passano così come arrivano
  const args = rawArgs === undefined ? [] : rawArgs;
  try {
    if (method === 'signOut')
      return json({ result: null }, { headers: { 'set-cookie': cookieHeader(null) } });
    const svc = new BackendService(rt, userOf(req));
    const result = await svc.call(method, args);
    const headers: Record<string, string> = {};
    if (method === 'signIn') headers['set-cookie'] = cookieHeader((result as { userId: string }).userId);
    return json({ result: result ?? null }, { headers });
  } catch (e) {
    const err = e instanceof DataError ? e : toDataError(e);
    const status =
      err.code === 'forbidden'
        ? 403
        : err.code === 'not_found'
          ? 404
          : err.code === 'invalid'
            ? 400
            : err.code === 'offline'
              ? 500
              : 409;
    if (err.code === 'offline') console.error('[hq] errore non previsto:', e);
    return json({ error: { code: err.code, message: err.message } }, { status });
  }
}

/** Flusso SSE: gli argomenti che cambiano e gli eventi delle run, solo per i workspace di cui la persona fa parte. */
export async function handleEvents(req: Request): Promise<Response> {
  if (!isSimulatedMode()) return notSimulated();
  let rt: Runtime;
  try {
    rt = await getRuntime();
  } catch (e) {
    return json({ error: { code: 'offline', message: (e as Error).message } }, { status: 503 });
  }
  const uid = userOf(req);
  if (!uid) return json({ error: { code: 'forbidden', message: 'Accedi per continuare.' } }, { status: 403 });
  const mine = new Set((await rt.userStore(uid).workspaces.listMine()).map((w) => w.id));
  const enc = new TextEncoder();
  let off: (() => void) | null = null;
  let beat: ReturnType<typeof setInterval> | null = null;
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const send = (event: string, data: unknown) => {
        try {
          controller.enqueue(enc.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
        } catch {
          /* connessione già chiusa */
        }
      };
      controller.enqueue(enc.encode('retry: 2000\n\n'));
      send('ready', { workspaces: [...mine] });
      off = rt.hub.subscribe((m) => {
        if (m.workspaceId !== '*' && !mine.has(m.workspaceId)) return;
        if (m.kind === 'topics') send('topics', { workspaceId: m.workspaceId, topics: m.topics });
        else send('run_event', m.event);
      });
      beat = setInterval(() => {
        try {
          controller.enqueue(enc.encode(': ping\n\n'));
        } catch {
          /* chiusa */
        }
      }, 15_000);
      req.signal.addEventListener('abort', () => {
        off?.();
        if (beat) clearInterval(beat);
        try {
          controller.close();
        } catch {
          /* già chiuso */
        }
      });
    },
    cancel() {
      off?.();
      if (beat) clearInterval(beat);
    },
  });
  return new Response(stream, {
    headers: {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-cache, no-transform',
      connection: 'keep-alive',
      'x-accel-buffering': 'no',
    },
  });
}
