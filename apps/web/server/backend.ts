import { DataError } from '../src/data/types.ts';
import { pushAction } from './push/actions.ts';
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

/**
 * Notifiche push della persona (iscrivere o togliere un dispositivo, scelte, prova): stesse regole di identità e di
 * richiesta di `handleRpc` (cookie demo, solo JSON dalla stessa origine). Mai chiavi nelle risposte.
 */
export async function handlePush(req: Request): Promise<Response> {
  if (!isSimulatedMode()) return notSimulated();
  const foreign = foreignRequest(req);
  if (foreign) return json({ error: { code: 'forbidden', message: foreign } }, { status: 403 });
  const uid = userOf(req);
  if (!uid) return json({ error: { code: 'forbidden', message: 'Accedi per continuare.' } }, { status: 403 });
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
  try {
    return json({ result: await pushAction(rt, uid, body) });
  } catch (e) {
    const err = e instanceof DataError ? e : toDataError(e);
    const status =
      err.code === 'forbidden'
        ? 403
        : err.code === 'invalid'
          ? 400
          : err.code === 'not_found'
            ? 404
            : err.code === 'offline'
              ? 500
              : 409;
    if (err.code === 'offline') console.error('[hq] errore non previsto (push):', err.message);
    return json({ error: { code: err.code, message: err.message } }, { status });
  }
}

/**
 * Flusso SSE: gli argomenti che cambiano e gli eventi delle run, solo per i workspace di cui la persona fa parte.
 * L'appartenenza si rilegge (come la persona, RLS) ogni `recheckMs`: chi esce da un workspace smette di riceverne
 * gli eventi, e se non ne ha più nessuno il flusso si chiude.
 */
export async function handleEvents(req: Request, opts: { recheckMs?: number } = {}): Promise<Response> {
  if (!isSimulatedMode()) return notSimulated();
  let rt: Runtime;
  try {
    rt = await getRuntime();
  } catch (e) {
    return json({ error: { code: 'offline', message: (e as Error).message } }, { status: 503 });
  }
  const uid = userOf(req);
  if (!uid) return json({ error: { code: 'forbidden', message: 'Accedi per continuare.' } }, { status: 403 });
  const store = rt.userStore(uid);
  const membership = async (): Promise<Set<string>> =>
    new Set((await store.workspaces.listMine()).map((w) => w.id));
  let mine = await membership();
  if (mine.size === 0)
    return json(
      { error: { code: 'forbidden', message: 'Non fai parte di nessun workspace.' } },
      { status: 403 },
    );
  const enc = new TextEncoder();
  let off: (() => void) | null = null;
  const timers: ReturnType<typeof setInterval>[] = [];
  let closed = false;
  const stop = () => {
    closed = true;
    off?.();
    off = null;
    for (const t of timers) clearInterval(t);
  };
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const write = (chunk: string) => {
        if (closed) return;
        try {
          controller.enqueue(enc.encode(chunk));
        } catch {
          /* connessione già chiusa */
        }
      };
      const send = (event: string, data: unknown) =>
        write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
      const close = () => {
        if (closed) return;
        stop();
        try {
          controller.close();
        } catch {
          /* già chiuso */
        }
      };
      write('retry: 2000\n\n');
      send('ready', { workspaces: [...mine] });
      off = rt.hub.subscribe((m) => {
        if (m.workspaceId !== '*' && !mine.has(m.workspaceId)) return;
        if (m.kind === 'topics') {
          if (m.userId && m.userId !== uid) return;
          send('topics', { workspaceId: m.workspaceId, topics: m.topics });
        } else send('run_event', m.event);
      });
      timers.push(setInterval(() => write(': ping\n\n'), 15_000));
      timers.push(
        setInterval(() => {
          membership()
            .then((now) => {
              mine = now;
              if (now.size === 0) close();
            })
            .catch(() => {
              /* lettura non riuscita: si riprova al giro dopo */
            });
        }, opts.recheckMs ?? 15_000),
      );
      req.signal.addEventListener('abort', close);
    },
    cancel() {
      stop();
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

/**
 * Avvio anticipato (`src/instrumentation.ts`): con il bot Telegram vero il runtime deve partire subito, perché il long
 * polling riceve i messaggi anche se nessuno ha ancora aperto l'app. Senza `HQ_TELEGRAM=real` non fa nulla.
 */
export async function warmUp(env: NodeJS.ProcessEnv = process.env): Promise<void> {
  if (!isSimulatedMode(env) || env.HQ_TELEGRAM?.trim().toLowerCase() !== 'real') return;
  try {
    await getRuntime();
  } catch (e) {
    console.warn('[hq] avvio del runtime non riuscito:', toDataError(e).message);
  }
}
