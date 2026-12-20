import { appendFileSync, closeSync, openSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { isBrowserTool, stateAfterResult } from './browser-rules.ts';
import { updateBrowserState } from './browser-state.ts';
import {
  decideToolUse,
  type GuardDecision,
  type GuardLogEntry,
  parsePolicy,
  writeMismatch,
} from './policy.ts';

/** File della cartella della guardia (accanto a `policy.json`). */
export const GUARD_FILES = {
  policy: 'policy.json',
  log: 'guard.log',
  /** Creato in modo esclusivo alla prima scrittura autorizzata: la seconda è negata. */
  writeLock: 'write.lock',
} as const;

export type GuardHookMode = 'pre' | 'post' | 'start';

/** Uscita JSON di un hook `PreToolUse` (formato di Claude Code). */
export interface PreToolUseOutput {
  hookSpecificOutput: {
    hookEventName: 'PreToolUse';
    permissionDecision: 'allow' | 'deny';
    permissionDecisionReason: string;
  };
}

function log(dir: string, entry: GuardLogEntry): void {
  appendFileSync(join(/* turbopackIgnore: true */ dir, GUARD_FILES.log), `${JSON.stringify(entry)}\n`, {
    mode: 0o600,
  });
}

/** Prima scrittura autorizzata della bozza: true se questa chiamata ha creato il blocco (atomico). */
function takeWriteLock(dir: string, toolUseId: string): boolean {
  try {
    const fd = openSync(join(/* turbopackIgnore: true */ dir, GUARD_FILES.writeLock), 'wx', 0o600);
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
  mode: GuardHookMode,
  policyFile: string,
  event: Record<string, unknown>,
  now: Date = new Date(),
): PreToolUseOutput | null {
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
    const isWrite = Boolean(policy.write?.tools.includes(tool));
    const why = isWrite && policy.write ? writeMismatch(policy.write, event.tool_input) : null;
    // browser: l'indirizzo della pagina dopo la chiamata (un redirect fuori dominio nega le chiamate successive)
    if (policy.browser && isBrowserTool(tool))
      updateBrowserState(dir, (st) => ({
        state: stateAfterResult(st, tool, event.tool_input, event.tool_response),
        result: null,
      }));
    log(dir, {
      at: now.toISOString(),
      event: 'post_tool_use',
      toolUseId,
      tool,
      kind: isWrite ? 'write' : 'other',
      matches: why === null,
      ...(why ? { reason: `input eseguito diverso da quello autorizzato: ${why}` } : {}),
    });
    return null;
  }
  const tool = typeof event.tool_name === 'string' ? event.tool_name : '';
  let d: GuardDecision;
  if (policy.browser && isBrowserTool(tool))
    // lettura dello stato e ammissione del passo in un solo blocco: due chiamate insieme non prendono lo stesso passo
    d = updateBrowserState(dir, (st) => {
      const dec = decideToolUse(policy, event, st);
      return { state: { ...st, ...(dec.browser?.state ?? {}) }, result: dec };
    });
  else d = decideToolUse(policy, event);
  if (d.decision === 'allow' && d.kind === 'write' && !takeWriteLock(dir, toolUseId))
    d = {
      decision: 'deny',
      kind: 'write',
      reason: 'la bozza approvata consente una sola chiamata di scrittura, già fatta in questa run',
    };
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
    },
  };
}
