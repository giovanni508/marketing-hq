import { DataError } from '../src/data/types.ts';
import { getRuntime, type Runtime } from './runtime.ts';
import { BackendService } from './service.ts';
import { toDataError } from './util.ts';

/**
 * Punto d'ingresso del livello server, caricato dalle route handler di Next (`/api/hq/rpc` e `/api/hq/events`)
 * con un import a runtime: lo eseguono Node e il suo TypeScript nativo, non il bundler (PGlite, Drive e gli altri
 * moduli Node restano fuori dal bundle).
 *
 * Identità: modalità simulata, cookie `hq_uid` (httpOnly) con l'id dell'utente seed. Non è un'autenticazione:
 * serve a far girare ogni richiesta come quella persona (`asUser`) così le RLS valgono davvero.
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

export async function handleRpc(req: Request): Promise<Response> {
  let rt: Runtime;
  try {
    rt = await getRuntime();
  } catch (e) {
    return json({ error: { code: 'offline', message: (e as Error).message } }, { status: 503 });
  }
  let body: { method?: string; args?: unknown[] };
  try {
    body = (await req.json()) as { method?: string; args?: unknown[] };
  } catch {
    return json({ error: { code: 'invalid', message: 'richiesta non valida' } }, { status: 400 });
  }
  const method = String(body.method ?? '');
  const args = Array.isArray(body.args) ? body.args : [];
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
      err.code === 'forbidden' ? 403 : err.code === 'not_found' ? 404 : err.code === 'offline' ? 500 : 409;
    if (err.code === 'offline') console.error('[hq] errore non previsto:', e);
    return json({ error: { code: err.code, message: err.message } }, { status });
  }
}

/** Flusso SSE: gli argomenti che cambiano e gli eventi delle run, solo per i workspace di cui la persona fa parte. */
export async function handleEvents(req: Request): Promise<Response> {
  const rt = await getRuntime();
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
