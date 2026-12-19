#!/usr/bin/env node
/**
 * hq-action-guard: hook di Claude Code per le run di HQ Lab.
 *
 *   node hq-action-guard.ts pre <policy.json>     (PreToolUse: decide la chiamata)
 *   node hq-action-guard.ts post <policy.json>    (PostToolUse: registra l'input davvero eseguito)
 *   node hq-action-guard.ts start <policy.json>   (SessionStart: segna che la guardia è attiva)
 *
 * Legge l'evento JSON da stdin. Esce con 0 e, se decide, stampa il JSON con `permissionDecision`.
 * Qualsiasi errore esce con 1: il runner installa l'hook con `onFailure: "block"`, quindi la chiamata è bloccata.
 */
import { type GuardHookMode, handleGuardEvent } from './hook.ts';

const [mode, policyFile] = process.argv.slice(2);

let raw = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk) => {
  raw += chunk;
});
process.stdin.on('end', () => {
  try {
    if ((mode !== 'pre' && mode !== 'post' && mode !== 'start') || !policyFile)
      throw new Error('uso: hq-action-guard pre|post|start <policy.json>');
    const event: unknown = raw.trim() ? JSON.parse(raw) : {};
    if (typeof event !== 'object' || event === null) throw new Error('evento non valido');
    const out = handleGuardEvent(mode as GuardHookMode, policyFile, event as Record<string, unknown>);
    if (out) process.stdout.write(JSON.stringify(out));
    process.exitCode = 0;
  } catch (e) {
    process.stderr.write(`hq-action-guard: ${(e as Error).message}\n`);
    process.exitCode = 1;
  }
});
