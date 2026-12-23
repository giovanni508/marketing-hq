/**
 * Guardia delle azioni (hook `PreToolUse` di Claude Code, script `hq-action-guard`): regole e decisione.
 *
 * Questo file è caricato anche dallo script dell'hook, eseguito da Claude Code a ogni chiamata di strumento:
 * niente dipendenze (solo tipi e file vicini, anch'essi senza dipendenze), così l'hook parte in fretta e non
 * dipende da altro codice del monorepo.
 */

import {
  type BrowserGuardRule,
  type BrowserGuardState,
  decideBrowserCall,
  EMPTY_BROWSER_STATE,
  isBrowserTool,
} from './browser-rules.ts';
import { type GuardCallFile, isGuardCallFiles } from './call-files.ts';
import { type DropboxReadRule, dropboxReadMismatch, isDropboxToolName } from './dropbox-scope.ts';
import { type GhlReadRule, ghlReadMismatch, isGhlPersonalRead, isGhlReadRule } from './ghl-reads.ts';
import { isMetaScopeRule, type MetaScopeRule, metaScopeMismatch } from './meta-scope.ts';

export type GuardJson = string | number | boolean | null | GuardJson[] | { [key: string]: GuardJson };
export type GuardJsonObject = { [key: string]: GuardJson };

/** Una chiamata di scrittura consentita nella run: quella (o una di quelle, in ordine) della bozza approvata. */
export interface ExpectedWriteCall {
  /** Nomi completi con cui lo strumento può comparire (es. `mcp__ghl__execute_operation`, `mcp__claude_ai_CRM__…`). */
  tools: string[];
  /** Input atteso: ogni chiave deve esserci, con valore identico (ordine delle chiavi indifferente). */
  input: GuardJsonObject;
  /** Chiavi facoltative ammesse solo con questo valore (es. `dryRun: false`). */
  optional: GuardJsonObject;
  /** Chiavi di solo testo descrittivo ammesse (es. `reason`): stringhe brevi, non cambiano l'operazione. */
  freeText: string[];
}

/** Regole della guardia per una run (file `policy.json` della cartella temporanea della run). */
export interface ActionGuardPolicy {
  version: 1;
  /** Bozza approvata in esecuzione (null nelle run che producono bozze). */
  draftId: string | null;
  /** Strumenti MCP di lettura concessi alla run (nomi completi). Ogni altro strumento MCP è negato. */
  mcpReadTools: string[];
  /** La chiamata di scrittura approvata, o null: nessuna scrittura. Con `writes` è la prima della lista. */
  write: ExpectedWriteCall | null;
  /**
   * Più chiamate di scrittura approvate, in ordine (decisione 478): ognuna è ammessa una sola volta e solo dopo la
   * precedente. Assente o vuota: vale `write` da sola.
   */
  writes?: ExpectedWriteCall[] | null;
  /**
   * File del cliente dentro le chiamate approvate (decisione 562): Claude scrive il segnaposto, l'hook mette il file.
   * Il confronto con la bozza si fa sui segnaposto; dopo la chiamata, sull'input con i file veri.
   */
  files?: GuardCallFile[] | null;
  /**
   * Letture Meta con il connettore ufficiale (decisione 481): ogni chiamata `ads_*` concessa deve contenere un ad
   * account del cliente. Assente o null: nessuna regola (gli strumenti `ads_*` non si concedono).
   */
  metaScope?: MetaScopeRule | null;
  /**
   * Strumenti non MCP ammessi. Assente o null: passano al sistema dei permessi (run che producono bozze). Un
   * elenco: ogni altro strumento non MCP è negato (run di esecuzione: niente Read, Agent, WebFetch, Workflow…).
   */
  nonMcpTools?: string[] | null;
  /**
   * Letture GHL con `execute_operation` (solo nelle run che producono bozze): la configurazione dell'account
   * (`GHL_READ_OPERATIONS`) e i gruppi con dati di persone dichiarati dal lavoro (`GHL_READ_GROUPS`), sulla Location del
   * cliente. Assente o null: lo strumento resta negato.
   */
  ghlReads?: GhlReadRule | null;
  /**
   * Letture Dropbox (decisione 243): gli strumenti di lettura concessi alla run passano solo con percorsi dentro le
   * cartelle Dropbox agganciate al cliente. Assente o null: ogni strumento di un server Dropbox è negato.
   */
  dropboxReads?: DropboxReadRule | null;
  /**
   * Browser (Playwright MCP locale `hq-browser`, decisioni 256-265): domini ammessi, clic di navigazione e, nelle
   * esecuzioni, il piano della bozza approvata. Assente o null: ogni strumento del browser è negato.
   */
  browser?: BrowserGuardRule | null;
}

/**
 * Strumenti non MCP delle run di esecuzione: solo `ToolSearch`, che carica la definizione di uno strumento MCP
 * differito (senza, lo strumento di scrittura potrebbe non essere chiamabile). Non legge né scrive nulla.
 */
export const EXECUTION_NON_MCP_TOOLS: readonly string[] = ['ToolSearch'];

export type GuardDecisionKind = 'allow' | 'deny' | 'pass';

export interface GuardDecision {
  /** `pass`: nessuna decisione della guardia (vale il sistema dei permessi di Claude Code). */
  decision: GuardDecisionKind;
  /** `write`: candidata a essere la scrittura approvata. */
  kind: 'read' | 'write' | 'mcp' | 'other' | 'browser';
  reason: string;
  /** Solo strumenti del browser: passo del piano ammesso e modifiche allo stato della sessione (le applica l'hook). */
  browser?: { step?: number; state?: Partial<BrowserGuardState> };
}

/** Riga del log della guardia (JSON per riga), letto dal runner. */
export interface GuardLogEntry {
  at: string;
  event: 'session_start' | 'pre_tool_use' | 'post_tool_use';
  toolUseId?: string;
  tool?: string;
  decision?: GuardDecisionKind;
  kind?: GuardDecision['kind'];
  reason?: string;
  /**
   * Solo `post_tool_use`: l'input con cui lo strumento è stato davvero eseguito (dopo eventuali altri hook) è
   * identico alla chiamata approvata. Per gli strumenti che non sono la scrittura approvata è sempre true.
   */
  matches?: boolean;
  /** Solo `post_tool_use` del post programmato: l'id con cui il servizio lo ha creato (decisione 562). */
  createdId?: string;
  /** Solo chiamate del browser ammesse da un piano: indice (da 0) del passo del piano. */
  browserStep?: number;
}

/** Chiamate di scrittura approvate della run, nell'ordine (lista vuota: nessuna scrittura). */
export function expectedWrites(policy: Pick<ActionGuardPolicy, 'write' | 'writes'>): ExpectedWriteCall[] {
  if (policy.writes && policy.writes.length > 0) return policy.writes;
  return policy.write ? [policy.write] : [];
}

/** Lo strumento è quello di una delle scritture approvate. */
export function isApprovedWriteTool(
  policy: Pick<ActionGuardPolicy, 'write' | 'writes'>,
  tool: string,
): boolean {
  return expectedWrites(policy).some((w) => w.tools.includes(tool));
}

/** Testo libero ammesso nelle chiavi descrittive (`reason`, `context`). */
export const FREE_TEXT_MAX = 500;

const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/** Uguaglianza strutturale di due valori JSON (ordine delle chiavi indifferente). */
export function jsonEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    return a.every((x, i) => jsonEqual(x, b[i]));
  }
  if (isObj(a) && isObj(b)) {
    const ka = Object.keys(a);
    if (ka.length !== Object.keys(b).length) return false;
    return ka.every((k) => Object.hasOwn(b, k) && jsonEqual(a[k], b[k]));
  }
  return false;
}

/** Motivo per cui l'input non è la chiamata approvata, o null se coincide. */
export function writeMismatch(expected: ExpectedWriteCall, input: unknown): string | null {
  if (!isObj(input)) return "l'input dello strumento non è un oggetto";
  for (const [key, value] of Object.entries(expected.input)) {
    if (!Object.hasOwn(input, key)) return `manca "${key}" della chiamata approvata`;
    if (!jsonEqual(input[key], value)) return `"${key}" diverso da quello approvato`;
  }
  for (const [key, value] of Object.entries(input)) {
    if (Object.hasOwn(expected.input, key)) continue;
    if (Object.hasOwn(expected.optional, key)) {
      if (!jsonEqual(value, expected.optional[key])) return `"${key}" con un valore non ammesso`;
      continue;
    }
    if (expected.freeText.includes(key)) {
      if (typeof value !== 'string' || value.length > FREE_TEXT_MAX) return `"${key}" non è un testo breve`;
      continue;
    }
    return `campo "${key}" non presente nella bozza approvata`;
  }
  return null;
}

/**
 * Decide una chiamata di strumento. Gli strumenti MCP sono negati per default: passano solo le letture concesse
 * e la scrittura identica alla bozza approvata (la regola non dipende dai nomi dei server: un server sconosciuto
 * o con un nome diverso dal registro è negato). Gli strumenti non MCP passano al sistema dei permessi.
 * `writesDone`: scritture approvate già ammesse in questa run (le conta l'hook con i file di blocco): si ammette solo
 * la successiva, una volta sola. Il blocco atomico di ogni posto lo prende l'hook, non questa funzione.
 */
export function decideToolUse(
  policy: ActionGuardPolicy,
  event: { tool_name?: unknown; tool_input?: unknown },
  browserState: BrowserGuardState = EMPTY_BROWSER_STATE,
  writesDone = 0,
): GuardDecision {
  const tool = typeof event.tool_name === 'string' ? event.tool_name : '';
  if (!tool) return { decision: 'deny', kind: 'other', reason: 'chiamata senza nome dello strumento' };
  if (!tool.startsWith('mcp__')) {
    if (policy.nonMcpTools && !policy.nonMcpTools.includes(tool))
      return {
        decision: 'deny',
        kind: 'other',
        reason: `strumento "${tool}" non concesso nell'esecuzione di una bozza approvata (solo la chiamata approvata)`,
      };
    return { decision: 'pass', kind: 'other', reason: 'strumento non MCP' };
  }
  // Dropbox: anche se il registro concede la lettura, vale solo dentro la cartella del cliente; senza regola, mai
  const dropbox = policy.dropboxReads;
  if (dropbox?.tools.includes(tool) && policy.mcpReadTools.includes(tool)) {
    const why = dropboxReadMismatch(dropbox, event.tool_input, tool);
    if (why)
      return {
        decision: 'deny',
        kind: 'read',
        reason: `${why}: Dropbox si legge solo dentro la cartella agganciata al cliente`,
      };
    return { decision: 'pass', kind: 'read', reason: 'lettura Dropbox dentro la cartella del cliente' };
  }
  if (isDropboxToolName(tool) && policy.mcpReadTools.includes(tool))
    return {
      decision: 'deny',
      kind: 'mcp',
      reason: `strumento Dropbox "${tool}" non concesso: senza una cartella Dropbox agganciata al cliente (e con nomi verificati) Dropbox non si usa`,
    };
  if (isBrowserTool(tool)) {
    if (!policy.browser)
      return {
        decision: 'deny',
        kind: 'browser',
        reason: 'questa run non ha il browser (non è nel manifest)',
      };
    const b = decideBrowserCall(policy.browser, browserState, tool, event.tool_input);
    return {
      decision: b.decision,
      kind: 'browser',
      reason: b.reason,
      browser: { ...(b.step !== undefined ? { step: b.step } : {}), ...(b.state ? { state: b.state } : {}) },
    };
  }
  // Meta ufficiale: la lettura concessa vale solo sull'ad account del cliente, chiamata per chiamata
  const meta = policy.metaScope;
  if (meta?.tools.includes(tool) && policy.mcpReadTools.includes(tool)) {
    const why = metaScopeMismatch(meta, event.tool_input, tool);
    if (why)
      return {
        decision: 'deny',
        kind: 'read',
        reason: `${why}: Meta si legge solo sull'account del cliente`,
      };
    return { decision: 'pass', kind: 'read', reason: "lettura Meta sull'ad account del cliente" };
  }
  if (policy.mcpReadTools.includes(tool))
    return { decision: 'pass', kind: 'read', reason: 'lettura concessa alla run' };
  const reads = policy.ghlReads;
  if (reads?.tools.includes(tool) && !isApprovedWriteTool(policy, tool)) {
    const why = ghlReadMismatch(reads, event.tool_input);
    if (why)
      return {
        decision: 'deny',
        kind: 'mcp',
        reason: `${why}: con execute_operation questa run può solo leggere (operazioni in elenco, Location del cliente)`,
      };
    // esplicito: lo strumento non è tra gli `allowedTools` della run, lo concede solo la guardia
    return {
      decision: 'allow',
      kind: 'read',
      reason: `lettura GHL ammessa (operazione in elenco, Location del cliente)${
        isGhlPersonalRead((event.tool_input as { operationId?: unknown }).operationId)
          ? ': i dati arrivano senza telefoni, email e indirizzi'
          : ''
      }`,
    };
  }
  const writes = expectedWrites(policy);
  if (writes.some((w) => w.tools.includes(tool))) {
    const total = writes.length;
    if (writesDone >= total)
      return {
        decision: 'deny',
        kind: 'write',
        reason:
          total === 1
            ? 'la bozza approvata consente una sola chiamata di scrittura, già fatta in questa run'
            : `le ${total} chiamate approvate della bozza sono già state fatte in questa run`,
      };
    const next = writes[writesDone] as ExpectedWriteCall;
    const why = next.tools.includes(tool)
      ? writeMismatch(next, event.tool_input)
      : 'strumento diverso da quello della chiamata approvata';
    if (why) {
      const later = writes
        .slice(writesDone + 1)
        .some((w) => w.tools.includes(tool) && writeMismatch(w, event.tool_input) === null);
      return {
        decision: 'deny',
        kind: 'write',
        reason: later
          ? `chiamata fuori ordine: prima va fatta la chiamata ${writesDone + 1} di ${total} (bozza ${policy.draftId})`
          : `${why}: si esegue solo la bozza approvata, identica (bozza ${policy.draftId}${total > 1 ? `, chiamata ${writesDone + 1} di ${total}` : ''})`,
      };
    }
    return {
      decision: 'allow',
      kind: 'write',
      reason:
        total > 1
          ? `chiamata ${writesDone + 1} di ${total} identica alla bozza approvata ${policy.draftId}`
          : `chiamata identica alla bozza approvata ${policy.draftId}`,
    };
  }
  return {
    decision: 'deny',
    kind: 'mcp',
    reason: `strumento MCP "${tool}" non concesso in questa run (HQ Lab nega ogni strumento non elencato)`,
  };
}

/** Controlla la forma del file delle regole: se non torna, l'hook fallisce (e con `onFailure: "block"` blocca). */
export function parsePolicy(raw: string): ActionGuardPolicy {
  const p: unknown = JSON.parse(raw);
  if (!isObj(p) || p.version !== 1 || !Array.isArray(p.mcpReadTools))
    throw new Error('regole della guardia non valide');
  if (!p.mcpReadTools.every((t) => typeof t === 'string')) throw new Error('letture non valide');
  if (
    p.nonMcpTools !== undefined &&
    p.nonMcpTools !== null &&
    (!Array.isArray(p.nonMcpTools) || !p.nonMcpTools.every((t) => typeof t === 'string'))
  )
    throw new Error('strumenti non MCP non validi');
  if (p.ghlReads !== undefined && p.ghlReads !== null && !isGhlReadRule(p.ghlReads))
    throw new Error('letture GHL non valide');
  if (p.dropboxReads !== undefined && p.dropboxReads !== null) {
    const d = p.dropboxReads;
    if (
      !isObj(d) ||
      !Array.isArray(d.tools) ||
      !d.tools.every((t) => typeof t === 'string') ||
      !Array.isArray(d.folders) ||
      !d.folders.every((t) => typeof t === 'string')
    )
      throw new Error('letture Dropbox non valide');
  }
  if (p.browser !== undefined && p.browser !== null) {
    const b = p.browser;
    if (
      !isObj(b) ||
      !Array.isArray(b.domains) ||
      !b.domains.every((d) => typeof d === 'string') ||
      typeof b.readClicks !== 'boolean' ||
      (b.plan !== null && !Array.isArray(b.plan))
    )
      throw new Error('regole del browser non valide');
  }
  const validWrite = (w: unknown) =>
    isObj(w) &&
    Array.isArray(w.tools) &&
    w.tools.every((t) => typeof t === 'string') &&
    isObj(w.input) &&
    isObj(w.optional) &&
    Array.isArray(w.freeText);
  if (p.write !== null && !validWrite(p.write)) throw new Error('scrittura approvata non valida');
  if (
    p.writes !== undefined &&
    p.writes !== null &&
    (!Array.isArray(p.writes) || !p.writes.every(validWrite))
  )
    throw new Error('scritture approvate non valide');
  if (p.files !== undefined && p.files !== null && !isGuardCallFiles(p.files))
    throw new Error('file delle chiamate non validi');
  if (p.metaScope !== undefined && p.metaScope !== null && !isMetaScopeRule(p.metaScope))
    throw new Error('regola Meta non valida');
  return p as unknown as ActionGuardPolicy;
}
