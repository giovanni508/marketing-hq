/**
 * Account Claude di ogni computer e "Cambia account" dall'app (decisioni 401-408): regole pure, usate dalle pagine,
 * dalle fixture e dai test. Nessun token e nessun dato che non sia già pubblico: e-mail, piano e organizzazione di
 * `claude auth status`, indirizzi di claude.ai.
 */
import type {
  ClaudeLoginPhase,
  ClaudeLoginView,
  ConnectionsPerson,
  ConnectorAuthLink,
  ConnectorView,
  Light,
} from '../data/types.ts';

export const CLAUDE_CONNECTORS_URL = 'https://claude.ai/settings/connectors';

/** Fasi in cui la sessione è ancora aperta (il computer ci sta lavorando). */
export const OPEN_PHASES: readonly ClaudeLoginPhase[] = [
  'in_coda',
  'avvio',
  'attesa_browser',
  'attesa_codice',
  'verifica',
];
export const isLoginOpen = (phase: ClaudeLoginPhase): boolean => OPEN_PHASES.includes(phase);

/** Una sessione chiusa da più di così non si mostra più (resta un messaggio vecchio). */
export const LOGIN_RESULT_VISIBLE_MS = 15 * 60_000;
/** Ancora in coda dopo tanto: il computer non l'ha presa (probabilmente è spento). */
export const LOGIN_QUEUE_HINT_MS = 20_000;
/** Cadenza di lettura mentre la sessione è aperta. */
export const LOGIN_POLL_MS = 1500;

export const BROWSER_WARNING =
  'Il browser deve avere claude.ai con lo stesso account: altrimenti esci da claude.ai e rientra con quello giusto.';
export const MOBILE_LOGIN_NOTE =
  'L\u2019accesso si apre sul PC: fallo quando sei davanti al computer. Se il browser giusto è un altro, usa il link «Apri la pagina di accesso».';
export const NOT_LINKED_TEXT = 'Claude Code non è collegato a nessun account';
/** Il computer non esce dall'account prima di entrare nel nuovo: annullare non lascia Claude Code scollegato. */
export const SWITCH_LOST_ACCOUNT_NOTE =
  'Claude Code resta con l\u2019account di prima: lo vedi nella spia di Claude. Puoi riprovare quando vuoi.';

/** Il codice di claude.ai: lettere, numeri e pochi simboli, senza spazi (lo ricontrolla anche il DB). */
export const LOGIN_CODE_RE = /^[A-Za-z0-9._~#:/+=-]{6,400}$/;
export function normalizeLoginCode(raw: string): string {
  return raw.trim();
}
export function loginCodeProblem(raw: string): string | null {
  const c = normalizeLoginCode(raw);
  if (!c) return 'Incolla il codice che claude.ai ti mostra.';
  if (!LOGIN_CODE_RE.test(c))
    return 'Il codice non sembra giusto: copialo per intero dalla pagina di claude.ai.';
  return null;
}

/** "email · piano · organizzazione" → parti (il computer scrive sempre in questo ordine, saltando quelle che non ci sono). */
export interface ClaudeAccountParts {
  email: string | null;
  plan: string | null;
  org: string | null;
}
export function accountParts(label: string | null | undefined): ClaudeAccountParts | null {
  if (!label?.trim()) return null;
  const parts = label.split(' · ').map((p) => p.trim());
  const email = parts.find((p) => p.includes('@')) ?? null;
  const rest = parts.filter((p) => p !== email);
  return { email, plan: rest[0] ?? null, org: rest[1] ?? null };
}

/** La stessa cosa come si legge a schermo: "email, piano, organizzazione". */
export function accountLine(label: string | null | undefined): string | null {
  const p = accountParts(label);
  if (!p) return null;
  return [p.email, p.plan, p.org].filter(Boolean).join(', ');
}

export interface PersonClaude {
  light: Light;
  /** "email, piano, organizzazione", o null se non si conosce. */
  line: string | null;
  email: string | null;
  /** Frase per chi non è collegato. */
  problem: string | null;
}

/** L'account Claude di una persona, dalla spia `claude` del suo computer. */
export function claudeOfPerson(p: ConnectionsPerson | null): PersonClaude {
  const c = p?.connectors.find((x) => x.id === 'claude');
  const line = accountLine(c?.accountLabel ?? null);
  const parts = accountParts(c?.accountLabel ?? null);
  if (!c) return { light: 'grey', line: null, email: null, problem: null };
  if (c.light === 'red' && !line) return { light: 'red', line: null, email: null, problem: NOT_LINKED_TEXT };
  return { light: c.light, line, email: parts?.email ?? null, problem: null };
}

/**
 * L'account Claude del MIO computer per la barra di stato, dalla spia `claude` di `listConnectors` (che è già la mia).
 * `email` null = il computer non l'ha ancora riportata (o Claude Code non è collegato).
 */
export interface MyClaudeChip {
  light: Light;
  email: string | null;
  /** "email · piano · organizzazione" completa, per il suggerimento. */
  line: string | null;
  text: string;
}
export function myClaudeChip(list: readonly ConnectorView[] | null | undefined): MyClaudeChip {
  const c = list?.find((x) => x.id === 'claude');
  if (!c) return { light: 'grey', email: null, line: null, text: 'Claude: controllo…' };
  const parts = accountParts(c.accountLabel);
  const line = accountLine(c.accountLabel);
  if (parts?.email) return { light: c.light, email: parts.email, line, text: `Claude: ${parts.email}` };
  if (c.light === 'grey')
    return { light: 'grey', email: null, line: null, text: 'Claude: nessun computer collegato' };
  if (c.light === 'red')
    return { light: 'red', email: null, line: null, text: `Claude: ${NOT_LINKED_TEXT.toLowerCase()}` };
  return {
    light: c.light,
    email: null,
    line,
    text: line ? `Claude: ${line}` : 'Claude: account non ancora letto',
  };
}

// ------------------------------------------------------------------ la sessione di cambio account

export interface LoginHeadline {
  tone: 'wait' | 'action' | 'ok' | 'error';
  title: string;
  text: string;
}

export function loginHeadline(v: ClaudeLoginView, nowMs: number): LoginHeadline {
  switch (v.phase) {
    case 'in_coda': {
      const waited = nowMs - new Date(v.createdAt).getTime();
      return waited > LOGIN_QUEUE_HINT_MS
        ? {
            tone: 'wait',
            title: 'In attesa del tuo computer',
            text: 'Il tuo computer HQ non ha ancora preso la richiesta: probabilmente è spento. Accendilo (icona vicino all\u2019orologio) e aspetta qualche secondo, oppure annulla.',
          }
        : { tone: 'wait', title: 'Avviso il tuo computer…', text: 'Di solito ci vogliono pochi secondi.' };
    }
    case 'avvio':
      return { tone: 'wait', title: 'Apro l\u2019accesso a claude.ai…', text: v.message ?? 'Un attimo.' };
    case 'attesa_browser':
    case 'attesa_codice':
      return {
        tone: 'action',
        title: 'Si è aperta la pagina di claude.ai sul PC',
        text: 'Entra con l\u2019account che vuoi far usare agli agenti. Quando hai finito torna qui: si aggiorna da solo.',
      };
    case 'verifica':
      return { tone: 'wait', title: 'Controllo il nuovo account…', text: v.message ?? 'Quasi fatto.' };
    case 'fatto':
      return { tone: 'ok', title: 'Fatto', text: v.message ?? 'Claude Code è collegato al nuovo account.' };
    case 'annullato':
      return { tone: 'error', title: 'Annullato', text: SWITCH_LOST_ACCOUNT_NOTE };
    default:
      return {
        tone: 'error',
        title: 'Non è riuscito',
        text: v.message ?? 'Riprova da «Cambia account Claude».',
      };
  }
}

/** La sessione va mostrata: aperta, oppure chiusa da poco. */
export function loginVisible(v: ClaudeLoginView | null, nowMs: number): v is ClaudeLoginView {
  if (!v) return false;
  if (isLoginOpen(v.phase)) return true;
  const end = new Date(v.finishedAt ?? v.createdAt).getTime();
  return nowMs - end < LOGIN_RESULT_VISIBLE_MS;
}

/** Secondi che restano prima dei 10 minuti di attesa massima. */
export function loginSecondsLeft(v: ClaudeLoginView, nowMs: number): number {
  return Math.max(0, Math.ceil((new Date(v.expiresAt).getTime() - nowMs) / 1000));
}

// ------------------------------------------------------------------ "Autorizza" dei connettori

export interface AuthorizeInfo {
  kind: 'link' | 'fallback';
  /** Indirizzo da aprire (solo `link`). */
  url: string | null;
}

/** Il link per un connettore: per nome del server (quello di `claude mcp list`), altrimenti per id del connettore di HQ. */
export function authLinkFor(
  row: { serverName?: string | null; connectorId?: string | null },
  links: readonly ConnectorAuthLink[],
): AuthorizeInfo {
  const byName = row.serverName ? links.find((l) => l.serverName === row.serverName) : undefined;
  const byId = row.connectorId ? links.find((l) => l.connectorId === row.connectorId) : undefined;
  const hit = byName ?? byId;
  if (hit?.url && isStartAuthUrl(hit.url)) return { kind: 'link', url: hit.url };
  return { kind: 'fallback', url: null };
}

/** Solo l'indirizzo atteso: https://claude.ai/api/organizations/…/mcp/start-auth/mcpsrv_…?product_surface=cli */
export const START_AUTH_RE =
  /^https:\/\/claude\.ai\/api\/organizations\/[A-Za-z0-9-]{8,64}\/mcp\/start-auth\/mcpsrv_[A-Za-z0-9]{6,80}\?product_surface=cli$/;
export const isStartAuthUrl = (u: string): boolean => START_AUTH_RE.test(u);
/** L'indirizzo di accesso di claude.ai (quello che `claude auth login` stampa). */
export const LOGIN_URL_RE = /^https:\/\/(?:claude\.ai|claude\.com)\/oauth\/authorize\?[^\s<>"]+$/;
export const isLoginUrl = (u: string): boolean => LOGIN_URL_RE.test(u);

export function authorizeWarning(email: string | null): string {
  return email
    ? `Il browser deve avere claude.ai con lo stesso account di Claude Code (${email}). Se ne ha un altro, esci da claude.ai e rientra con questo.`
    : 'Il browser deve avere claude.ai con lo stesso account di Claude Code. Se ne ha un altro, esci da claude.ai e rientra con quello giusto.';
}

/** Ripiego quando l'id del server non si trova: istruzioni senza terminale. */
export function authorizeFallbackSteps(name: string, email: string | null): string[] {
  return [
    `Apri claude.ai/settings/connectors${email ? ` con l\u2019account ${email}` : ''}.`,
    `Trova «${name}» e premi Connetti (o Autorizza).`,
    'Torna qui e premi «Ho autorizzato, ricontrolla».',
  ];
}

/** Dopo l'autorizzazione conviene ricontrollare i connettori appena la persona torna sulla pagina. */
export const AUTH_RECHECK_DELAY_MS = 1500;
