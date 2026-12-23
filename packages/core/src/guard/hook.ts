import { appendFileSync, closeSync, existsSync, openSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { browserHostAllowed, httpsHost, isBrowserTool, stateAfterResult } from './browser-rules.ts';
import { updateBrowserState } from './browser-state.ts';
import {
  callRefs,
  callUploadRef,
  createdId,
  fillCallRefs,
  uploadedUrl,
  uploadRefCall,
} from './call-files.ts';
import { reduceGhlResponse } from './ghl-reduce.ts';
import {
  type ActionGuardPolicy,
  decideToolUse,
  type ExpectedWriteCall,
  expectedWrites,
  type GuardDecision,
  type GuardLogEntry,
  isApprovedWriteTool,
  parsePolicy,
  writeMismatch,
} from './policy.ts';

/** File della cartella della guardia (accanto a `policy.json`). */
export const GUARD_FILES = {
  policy: 'policy.json',
  log: 'guard.log',
  /**
   * Creato in modo esclusivo alla prima scrittura autorizzata. Con più chiamate approvate (decisione 478) ogni posto ha
   * il suo file (`write.lock`, poi `write.2.lock`, `write.3.lock`…): ognuno si prende una volta sola, nell'ordine.
   */
  writeLock: 'write.lock',
} as const;

/** File di blocco del posto `index` (da 0) delle scritture approvate. */
export function writeLockFile(index: number): string {
  return index === 0 ? GUARD_FILES.writeLock : `write.${index + 1}.lock`;
}

/** File con l'azienda della Location del cliente: la sola con cui si possono cercare gli utenti (decisione 563). */
const COMPANY_FILE = 'ghl-company';

/** L'azienda in una risposta di `get-location` già ridotta, se parla della Location chiesta. */
function companyOf(reduced: string, input: unknown): string | null {
  const data = (JSON.parse(reduced.startsWith('{') ? reduced : '{}') as { data?: unknown }).data;
  const location = (data as { location?: { id?: unknown; companyId?: unknown } } | undefined)?.location;
  const asked = (input as { locationId?: unknown } | null)?.locationId;
  if (!location || (location.id !== undefined && location.id !== asked)) return null;
  const id = location.companyId;
  return typeof id === 'string' && /^[A-Za-z0-9_-]{1,100}$/.test(id) ? id : null;
}

/** Le regole con l'azienda già letta in questa run: la ricerca degli utenti parte solo dopo `get-location`. */
function withCompany(dir: string, policy: ActionGuardPolicy): ActionGuardPolicy {
  const f = join(/* turbopackIgnore: true */ dir, COMPANY_FILE);
  if (!policy.ghlReads?.companyIds || !existsSync(f)) return policy;
  return { ...policy, ghlReads: { ...policy.ghlReads, companyIds: [readFileSync(f, 'utf8')] } };
}

/** File con l'indirizzo restituito dal caricamento della chiamata `call` (da 1): lo usa `hq:upload:<n>`. */
const uploadUrlFile = (call: number): string => `upload.${call}.url`;

/**
 * Una chiamata approvata con i segnaposto scambiati (decisione 562): i file della run in base64 e gli indirizzi dei
 * caricamenti già riusciti. `missing`: il primo segnaposto senza un valore.
 */
function withFiles(
  dir: string,
  policy: ActionGuardPolicy,
  input: unknown,
): { value: unknown; missing: string | null } {
  return fillCallRefs(input, (ref) => {
    const call = uploadRefCall(ref);
    if (call !== null) {
      const f = join(/* turbopackIgnore: true */ dir, uploadUrlFile(call));
      return existsSync(f) ? readFileSync(f, 'utf8') : null;
    }
    const file = policy.files?.find((x) => x.ref === ref)?.file;
    return file ? readFileSync(join(/* turbopackIgnore: true */ dir, file)).toString('base64') : null;
  });
}

/**
 * Claude legge nella risposta del caricamento l'indirizzo vero e a volte scrive quello al posto del segnaposto: è lo
 * stesso file, quindi si riporta al segnaposto prima del confronto con la bozza.
 */
function withUploadRefs(dir: string, input: unknown, calls: number): unknown {
  const refs = new Map<string, string>();
  for (let call = 1; call <= calls; call++) {
    const f = join(/* turbopackIgnore: true */ dir, uploadUrlFile(call));
    if (existsSync(f)) refs.set(readFileSync(f, 'utf8'), callUploadRef(call));
  }
  if (refs.size === 0) return input;
  const back = (v: unknown): unknown => {
    if (typeof v === 'string') return refs.get(v) ?? v;
    if (Array.isArray(v)) return v.map(back);
    if (typeof v === 'object' && v !== null)
      return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, back(x)]));
    return v;
  };
  return back(input);
}

/** Scritture approvate già prese in questa run (posti consecutivi dal primo). */
export function writesTaken(dir: string, max: number): number {
  let n = 0;
  while (n < max && existsSync(join(/* turbopackIgnore: true */ dir, writeLockFile(n)))) n++;
  return n;
}

/** Posto (da 0) preso dalla chiamata `toolUseId`, o -1. */
function slotOf(dir: string, toolUseId: string, max: number): number {
  for (let i = 0; i < max; i++) {
    const f = join(/* turbopackIgnore: true */ dir, writeLockFile(i));
    if (!existsSync(f)) return -1;
    if (readFileSync(f, 'utf8') === toolUseId) return i;
  }
  return -1;
}

export type GuardHookMode = 'pre' | 'post' | 'start';

/** Uscita JSON di un hook `PreToolUse` (formato di Claude Code). */
export interface PreToolUseOutput {
  hookSpecificOutput: {
    hookEventName: 'PreToolUse';
    permissionDecision: 'allow' | 'deny';
    permissionDecisionReason: string;
    /** L'input con cui lo strumento parte davvero: la chiamata approvata con i file al posto dei segnaposto. */
    updatedInput?: Record<string, unknown>;
  };
}

/**
 * Uscita JSON di un hook `PostToolUse`: sostituisce il risultato di uno strumento MCP (pagina finita fuori dominio,
 * risposta di GoHighLevel con dati di persone). L'agente legge solo questo testo.
 */
export interface PostToolUseOutput {
  hookSpecificOutput: {
    hookEventName: 'PostToolUse';
    updatedMCPToolOutput: Array<{ type: 'text'; text: string }>;
    additionalContext?: string;
  };
}

/** Avviso che prende il posto del risultato di una pagina fuori dai domini ammessi (il contenuto non arriva al modello). */
export function offsiteNotice(url: string): string {
  return `HQ Lab: la pagina è finita fuori dai domini ammessi (${url}) e il suo contenuto è stato rimosso: non è stato letto. Ora puoi solo tornare in un dominio ammesso con browser_navigate. Segnala il reindirizzamento in warnings.`;
}

/**
 * La guardia non è riuscita a controllare il risultato di uno strumento MCP (regole illeggibili, disco pieno): con
 * `onFailure: "block"` un `PostToolUse` fallito lascerebbe comunque leggere la risposta originale, quindi si toglie.
 * Manca anche la riga nel log: una scrittura resta «da verificare», mai provata.
 */
export function uncheckedResult(event: unknown): PostToolUseOutput | null {
  const tool =
    typeof event === 'object' && event !== null ? (event as { tool_name?: unknown }).tool_name : null;
  if (typeof tool !== 'string' || !tool.startsWith('mcp__')) return null;
  return {
    hookSpecificOutput: {
      hookEventName: 'PostToolUse',
      updatedMCPToolOutput: [
        {
          type: 'text',
          text: 'HQ Lab: la guardia non ha potuto controllare questa risposta e l’ha tolta. Non ripetere la chiamata: segnala il problema in warnings.',
        },
      ],
    },
  };
}

const operationOf = (input: unknown): unknown =>
  typeof input === 'object' && input !== null ? (input as Record<string, unknown>).operationId : undefined;

function log(dir: string, entry: GuardLogEntry): void {
  appendFileSync(join(/* turbopackIgnore: true */ dir, GUARD_FILES.log), `${JSON.stringify(entry)}\n`, {
    mode: 0o600,
  });
}

/** Posto `index` delle scritture autorizzate: true se questa chiamata ha creato il blocco (atomico). */
function takeWriteLock(dir: string, toolUseId: string, index = 0): boolean {
  try {
    const fd = openSync(join(/* turbopackIgnore: true */ dir, writeLockFile(index)), 'wx', 0o600);
    appendFileSync(fd, toolUseId);
    closeSync(fd);
    return true;
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'EEXIST') return false;
    throw e;
  }
}

/**
 * Gestisce un evento dell'hook. `start` (SessionStart): segna nel log che la guardia è attiva.
 * `pre` (PreToolUse): decide, registra nel log e restituisce l'uscita da stampare (null = nessuna decisione).
 * Ogni errore (regole illeggibili, log non scrivibile) si propaga: lo script esce con codice 1 e Claude Code,
 * con `onFailure: "block"`, blocca la chiamata.
 */
export function handleGuardEvent(
  mode: 'pre' | 'start',
  policyFile: string,
  event: Record<string, unknown>,
  now?: Date,
): PreToolUseOutput | null;
export function handleGuardEvent(
  mode: 'post',
  policyFile: string,
  event: Record<string, unknown>,
  now?: Date,
): PostToolUseOutput | null;
export function handleGuardEvent(
  mode: GuardHookMode,
  policyFile: string,
  event: Record<string, unknown>,
  now?: Date,
): PreToolUseOutput | PostToolUseOutput | null;
export function handleGuardEvent(
  mode: GuardHookMode,
  policyFile: string,
  event: Record<string, unknown>,
  now: Date = new Date(),
): PreToolUseOutput | PostToolUseOutput | null {
  const dir = dirname(policyFile);
  const policy = parsePolicy(readFileSync(policyFile, 'utf8'));
  if (mode === 'start') {
    log(dir, { at: now.toISOString(), event: 'session_start' });
    return null;
  }
  const toolUseId = typeof event.tool_use_id === 'string' ? event.tool_use_id : '';
  if (mode === 'post') {
    // PostToolUse: l'input ESEGUITO (dopo tutti gli hook, anche di altre fonti) deve essere la chiamata approvata.
    const tool = typeof event.tool_name === 'string' ? event.tool_name : '';
    const isWrite = isApprovedWriteTool(policy, tool);
    const writes = expectedWrites(policy);
    let why: string | null = null;
    let created: string | null = null;
    if (isWrite) {
      // l'input eseguito si confronta con la chiamata approvata del posto che questa chiamata ha preso
      const slot = slotOf(dir, toolUseId, writes.length);
      const expected = slot >= 0 ? writes[slot] : writes.length === 1 ? writes[0] : undefined;
      why = expected
        ? writeMismatch(
            // con i file: si confronta ciò che è partito davvero, non il segnaposto
            {
              ...expected,
              input: withFiles(dir, policy, expected.input).value as ExpectedWriteCall['input'],
            },
            event.tool_input,
          )
        : 'chiamata di scrittura senza un posto autorizzato';
      // l'indirizzo del file caricato serve alla chiamata del post: si tiene solo se è partita quella approvata
      const url = expected && !why && slot >= 0 ? uploadedUrl(event.tool_response) : null;
      if (url && writes.some((w) => callRefs(w.input).some((r) => uploadRefCall(r) === slot + 1)))
        writeFileSync(join(/* turbopackIgnore: true */ dir, uploadUrlFile(slot + 1)), url, { mode: 0o600 });
      if (!why && operationOf(event.tool_input) === 'create-post') created = createdId(event.tool_response);
    }
    // browser: l'indirizzo della pagina dopo la chiamata (un redirect fuori dominio nega le chiamate successive)
    let offsite: string | null = null;
    if (policy.browser && isBrowserTool(tool)) {
      const domains = policy.browser.domains;
      const after = updateBrowserState(dir, (st) => {
        const next = stateAfterResult(st, tool, event.tool_input, event.tool_response);
        const outside =
          next.url?.startsWith('http') && !browserHostAllowed(httpsHost(next.url) ?? '', domains);
        // il contenuto di una pagina fuori dominio non resta nello stato (né arriva al modello, vedi sotto)
        return {
          state: outside ? { ...next, snapshot: '', text: st.text } : next,
          result: outside ? next.url : null,
        };
      });
      offsite = after;
    }
    // GoHighLevel: una risposta con dati di persone arriva all'agente ridotta ai campi che servono (decisione 548)
    const reads = policy.ghlReads;
    const reduced =
      reads?.tools.includes(tool) && !isWrite
        ? reduceGhlResponse(operationOf(event.tool_input), event.tool_response, {
            names: reads.names === true,
            locationIds: reads.locationIds,
            brief: reads.brief === true,
          })
        : null;
    if (reduced !== null && reads?.companyIds && operationOf(event.tool_input) === 'get-location') {
      const company = companyOf(reduced, event.tool_input);
      if (company)
        writeFileSync(join(/* turbopackIgnore: true */ dir, COMPANY_FILE), company, { mode: 0o600 });
    }
    log(dir, {
      at: now.toISOString(),
      event: 'post_tool_use',
      toolUseId,
      tool,
      kind: isWrite ? 'write' : 'other',
      matches: why === null,
      ...(created ? { createdId: created } : {}),
      ...(why ? { reason: `input eseguito diverso da quello autorizzato: ${why}` } : {}),
      ...(reduced !== null ? { reason: 'risposta ridotta ai campi che servono, senza recapiti' } : {}),
      ...(offsite
        ? {
            reason: `pagina fuori dai domini ammessi dopo la chiamata (${offsite}): risultato sostituito da un avviso`,
          }
        : {}),
    });
    if (offsite) {
      return {
        hookSpecificOutput: {
          hookEventName: 'PostToolUse',
          updatedMCPToolOutput: [{ type: 'text', text: offsiteNotice(offsite) }],
          additionalContext: offsiteNotice(offsite),
        },
      };
    }
    if (reduced !== null)
      return {
        hookSpecificOutput: {
          hookEventName: 'PostToolUse',
          updatedMCPToolOutput: [{ type: 'text', text: reduced }],
        },
      };
    return null;
  }
  const tool = typeof event.tool_name === 'string' ? event.tool_name : '';
  let d: GuardDecision;
  let updatedInput: Record<string, unknown> | null = null;
  if (policy.browser && isBrowserTool(tool))
    // lettura dello stato e ammissione del passo in un solo blocco: due chiamate insieme non prendono lo stesso passo
    d = updateBrowserState(dir, (st) => {
      const dec = decideToolUse(policy, event, st);
      return { state: { ...st, ...(dec.browser?.state ?? {}) }, result: dec };
    });
  else {
    const total = expectedWrites(policy).length;
    const done = total > 0 ? writesTaken(dir, total) : 0;
    const input = done > 0 ? withUploadRefs(dir, event.tool_input, done) : event.tool_input;
    d = decideToolUse(withCompany(dir, policy), { ...event, tool_input: input }, undefined, done);
    if (d.decision === 'allow' && d.kind === 'write' && callRefs(input).length > 0) {
      const filled = withFiles(dir, policy, input);
      if (filled.missing) {
        const call = uploadRefCall(filled.missing);
        d = {
          decision: 'deny',
          kind: 'write',
          reason:
            call !== null
              ? `il caricamento della chiamata ${call} non ha dato un indirizzo: la chiamata non può partire`
              : 'un file della bozza approvata non è disponibile: la chiamata non può partire',
        };
      } else updatedInput = filled.value as Record<string, unknown>;
    }
    if (d.decision === 'allow' && d.kind === 'write' && !takeWriteLock(dir, toolUseId, done))
      d = {
        decision: 'deny',
        kind: 'write',
        reason:
          total > 1
            ? `la chiamata ${done + 1} di ${total} della bozza approvata è già stata presa da un'altra chiamata`
            : 'la bozza approvata consente una sola chiamata di scrittura, già fatta in questa run',
      };
  }
  log(dir, {
    at: now.toISOString(),
    event: 'pre_tool_use',
    toolUseId,
    tool: typeof event.tool_name === 'string' ? event.tool_name : '',
    decision: d.decision,
    kind: d.kind,
    reason: d.reason,
    ...(d.browser?.step !== undefined ? { browserStep: d.browser.step } : {}),
  });
  if (d.decision === 'pass') return null;
  return {
    hookSpecificOutput: {
      hookEventName: 'PreToolUse',
      permissionDecision: d.decision,
      permissionDecisionReason: `HQ Lab: ${d.reason}`,
      ...(updatedInput && d.decision === 'allow' ? { updatedInput } : {}),
    },
  };
}
