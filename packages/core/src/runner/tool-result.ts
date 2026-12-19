/**
 * Esito di una chiamata MCP letto dal testo del `tool_result`.
 *
 * I connettori noti (GHL, Meta Ads) possono rispondere con un errore dentro il testo e senza `is_error`: per la
 * prova di esecuzione un "successo" va riconosciuto, non presunto. Forme considerate (`docs/CONNETTORI.md`, skill
 * `ghl-builder`): JSON con `error`/`errors`/`success:false`/`ok:false`/`status`, codici HTTP, errori della Graph API
 * (`{"error":{"message","code"}}`, "(#100) …"), "Needs authentication", "Not available yet", anteprime
 * (`dryRun`), approvazione o conferma richiesta (`requiresApproval`, `requires_confirmation`).
 *
 * Il testo libero si guarda solo all'inizio: una didascalia citata nel risultato non deve passare per un errore.
 */

export type ToolResultVerdict =
  | { kind: 'ok' }
  /**
   * Errore. `definite`: l'azione non è avvenuta (richiesta rifiutata). Non definito (timeout, 5xx, limite di
   * frequenza, errore generico): non si sa se il servizio l'abbia eseguita.
   */
  | { kind: 'error'; definite: boolean; reason: string }
  /** Nessuna esecuzione: anteprima, approvazione o conferma ancora da dare. */
  | { kind: 'not_executed'; reason: string };

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);

const HEAD = 240;
const NEEDS_AUTH = /needs? authentication|not authenticated|authentication required|non autenticat/i;
const NOT_AVAILABLE = /not available yet/i;
const REJECTED =
  /unauthori[sz]ed|forbidden|permission denied|insufficient (permission|scope)|invalid (token|parameter|request|location)|bad request|not found|\(#(?:3|10|100|102|190|200|2\d\d)\)|oauthexception/i;
const AMBIGUOUS =
  /time(d)? ?out|timeout|etimedout|econnreset|econnrefused|socket hang up|service unavailable|temporarily unavailable|bad gateway|gateway time|too many requests|rate ?limit|\(#(?:1|2|4|17|32|341)\)/i;
const PENDING =
  /(conferma|approvazione) richiest|confirmation (is )?required|requires? (user )?(approval|confirmation)|awaiting (approval|confirmation)|in attesa di (approvazione|conferma)/i;
const ERROR_HEAD = /^\s*(error|errore|failed|failure|exception)\b/i;

const PENDING_STATUS =
  /^(pending|awaiting|requires?)[_ -]?(approval|confirmation)|^(approval|confirmation)[_ -]?(required|pending)/i;
const FAILED_STATUS = /^(error|failed|failure|fail|rejected|denied)$/i;
// codici di errore "temporanei" della Graph API (1, 2: servizio; 4, 17, 32, 341: limiti di frequenza)
const GRAPH_TRANSIENT = new Set([1, 2, 4, 17, 32, 341]);

function fromStatusCode(n: number): ToolResultVerdict | null {
  if (n < 400) return null;
  const transient = n === 408 || n === 425 || n === 429 || n >= 500;
  return { kind: 'error', definite: !transient, reason: `codice di stato ${n}` };
}

function text(v: unknown): string {
  if (typeof v === 'string') return v;
  if (isObj(v) && typeof v.message === 'string') return v.message;
  return '';
}

function fromObject(o: Obj, depth: number): ToolResultVerdict | null {
  if (o.dryRun === true || o.dry_run === true || o.preview === true)
    return { kind: 'not_executed', reason: 'anteprima (dryRun): nessuna esecuzione' };
  if (
    o.requiresApproval === true ||
    o.requires_approval === true ||
    o.requiresConfirmation === true ||
    o.requires_confirmation === true ||
    o.confirmationRequired === true ||
    o.confirmation_required === true
  )
    return { kind: 'not_executed', reason: 'approvazione o conferma richiesta: non eseguita' };
  if (typeof o.status === 'string' && PENDING_STATUS.test(o.status.trim()))
    return { kind: 'not_executed', reason: `stato "${o.status}": non eseguita` };

  if (o.error !== undefined && o.error !== null && o.error !== false && o.error !== '') {
    const msg = text(o.error) || (typeof o.error === 'string' ? o.error : 'errore');
    const code = isObj(o.error) && typeof o.error.code === 'number' ? o.error.code : null;
    const sc = typeof o.statusCode === 'number' ? fromStatusCode(o.statusCode) : null;
    const transient =
      (code !== null && GRAPH_TRANSIENT.has(code)) ||
      AMBIGUOUS.test(msg) ||
      (sc?.kind === 'error' && !sc.definite);
    return { kind: 'error', definite: !transient, reason: msg.slice(0, 200) || 'errore' };
  }
  if (Array.isArray(o.errors) && o.errors.length > 0) {
    const msg = text(o.errors[0]) || (typeof o.errors[0] === 'string' ? o.errors[0] : 'errori');
    return { kind: 'error', definite: !AMBIGUOUS.test(msg), reason: String(msg).slice(0, 200) };
  }
  if (o.success === false || o.ok === false || o.isError === true || o.is_error === true)
    return {
      kind: 'error',
      definite: !AMBIGUOUS.test(text(o.message) || text(o.error)),
      reason: text(o.message) || 'esito negativo (success/ok false)',
    };
  if (typeof o.status === 'string' && FAILED_STATUS.test(o.status.trim()))
    return { kind: 'error', definite: !AMBIGUOUS.test(text(o.message)), reason: `stato "${o.status}"` };
  for (const k of ['statusCode', 'status_code', 'status'] as const) {
    const v = o[k];
    if (typeof v === 'number') {
      const r = fromStatusCode(v);
      if (r) return r;
    }
  }
  // risposte annidate: `{ result: {...} }`, `{ data: {...} }`, blocchi `content: [{ type: "text", text: "{...}" }]`
  if (depth < 2) {
    for (const k of ['result', 'data', 'response']) {
      const inner = o[k];
      if (isObj(inner)) {
        const r = fromObject(inner, depth + 1);
        if (r) return r;
      }
    }
    if (Array.isArray(o.content))
      for (const block of o.content)
        if (isObj(block) && typeof block.text === 'string') {
          const r = fromText(block.text, depth + 1);
          if (r) return r;
        }
  }
  return null;
}

function fromText(content: string, depth: number): ToolResultVerdict | null {
  const t = content.trim();
  if (t.startsWith('{') || t.startsWith('[')) {
    try {
      const parsed: unknown = JSON.parse(t);
      if (isObj(parsed)) return fromObject(parsed, depth);
      if (Array.isArray(parsed))
        for (const item of parsed)
          if (isObj(item)) {
            const r = fromObject(item, depth + 1);
            if (r) return r;
          }
      return null;
    } catch {
      /* non è JSON: si guarda il testo */
    }
  }
  const head = t.slice(0, HEAD);
  if (NEEDS_AUTH.test(head)) return { kind: 'error', definite: true, reason: 'connettore non autenticato' };
  if (NOT_AVAILABLE.test(head)) return { kind: 'error', definite: true, reason: 'funzione non disponibile' };
  if (PENDING.test(head)) return { kind: 'not_executed', reason: 'conferma o approvazione richiesta' };
  if (ERROR_HEAD.test(head) || REJECTED.test(head.slice(0, 120)) || AMBIGUOUS.test(head.slice(0, 120))) {
    const transient = AMBIGUOUS.test(head) && !REJECTED.test(head);
    return { kind: 'error', definite: !transient, reason: head.replace(/\s+/g, ' ').slice(0, 200) };
  }
  const http = /^\s*(?:http\s*)?(4\d\d|5\d\d)\b/i.exec(head);
  if (http) return fromStatusCode(Number(http[1]));
  return null;
}

/**
 * Giudica il risultato di una chiamata. `isError` è il flag dello stream: da solo è sempre un errore, definito
 * solo se anche il testo dice che la richiesta è stata rifiutata.
 */
export function inspectToolResult(content: string, isError: boolean): ToolResultVerdict {
  const found = fromText(content, 0);
  if (isError) {
    if (found?.kind === 'error') return found;
    const rejected = REJECTED.test(content.slice(0, HEAD)) && !AMBIGUOUS.test(content.slice(0, HEAD));
    return {
      kind: 'error',
      definite: rejected,
      reason: content.replace(/\s+/g, ' ').slice(0, 200) || 'errore dello strumento',
    };
  }
  return found ?? { kind: 'ok' };
}
