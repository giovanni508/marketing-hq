#!/usr/bin/env node
/**
 * hq-action-guard: hook di Claude Code per le run di HQ Lab.
 *
 *   node hq-action-guard.ts pre <policy.json>     (PreToolUse: decide la chiamata)
 *   node hq-action-guard.ts post <policy.json>    (PostToolUse: registra l'input davvero eseguito e, se serve,
 *                                                  sostituisce la risposta)
 *   node hq-action-guard.ts start <policy.json>   (SessionStart: segna che la guardia è attiva)
 *
 * Legge l'evento JSON da stdin. Esce con 0 e, se decide, stampa il JSON con `permissionDecision`.
 * Qualsiasi errore esce con 1: il runner installa l'hook con `onFailure: "block"`, quindi la chiamata è bloccata. Solo
 * dopo la chiamata (`post`) non c'è più nulla da bloccare: la risposta di uno strumento MCP si toglie.
 */
import { type GuardHookMode, handleGuardEvent, uncheckedResult } from './hook.ts';

const [mode, policyFile] = process.argv.slice(2);

let raw = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk) => {
  raw += chunk;
});
process.stdin.on('end', () => {
  let event: unknown = {};
  try {
    if ((mode !== 'pre' && mode !== 'post' && mode !== 'start') || !policyFile)
      throw new Error('uso: hq-action-guard pre|post|start <policy.json>');
    event = raw.trim() ? JSON.parse(raw) : {};
    if (typeof event !== 'object' || event === null) throw new Error('evento non valido');
    const out = handleGuardEvent(mode as GuardHookMode, policyFile, event as Record<string, unknown>);
    if (out) process.stdout.write(JSON.stringify(out));
    process.exitCode = 0;
  } catch (e) {
    process.stderr.write(`hq-action-guard: ${(e as Error).message}\n`);
    const removed = mode === 'post' ? uncheckedResult(event) : null;
    if (removed) process.stdout.write(JSON.stringify(removed));
    process.exitCode = removed ? 0 : 1;
  }
});
