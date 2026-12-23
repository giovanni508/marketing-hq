import { existsSync, readFileSync } from 'node:fs';
import { chmod, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { markRunDirActive, markRunDirDone } from '../executor/temp-cleanup.ts';
import { callFileName } from './call-files.ts';
import { GUARD_FILES } from './hook.ts';
import type { ActionGuardPolicy, GuardLogEntry } from './policy.ts';

/** Percorso dello script dell'hook (`node <script> pre|start <policy.json>`). */
export const ACTION_GUARD_SCRIPT = fileURLToPath(new URL('./hq-action-guard.ts', import.meta.url));

/** File della guardia di una run: cartella temporanea propria, regole leggibili solo dal proprietario. */
export interface ActionGuardFiles {
  dir: string;
  policyFile: string;
  logFile: string;
  cleanup(): Promise<void>;
}

/**
 * Crea la cartella della guardia (`mkdtemp`, 0700) con le regole della run in `policy.json` (0600): la bozza
 * approvata non passa da variabili d'ambiente né dalla riga di comando. Se qualcosa non riesce, l'errore si
 * propaga e la run non riceve strumenti di scrittura. `callFiles`: i file del cliente che l'hook mette al posto dei
 * segnaposto della chiamata approvata (decisione 562).
 */
export async function createActionGuard(
  policy: ActionGuardPolicy,
  baseDir = tmpdir(),
  callFiles: ReadonlyArray<{ ref: string; bytes: Uint8Array }> = [],
): Promise<ActionGuardFiles> {
  const dir = await mkdtemp(join(baseDir, 'hq-guard-'));
  markRunDirActive(dir);
  try {
    await chmod(dir, 0o700);
    const policyFile = join(dir, GUARD_FILES.policy);
    const files = callFiles.map((f, i) => ({ ref: f.ref, file: callFileName(i) }));
    for (const [i, f] of callFiles.entries())
      await writeFile(join(dir, callFileName(i)), f.bytes, { mode: 0o600, flag: 'wx' });
    await writeFile(policyFile, JSON.stringify(files.length > 0 ? { ...policy, files } : policy), {
      mode: 0o600,
      flag: 'wx',
    });
    await chmod(policyFile, 0o600);
    return {
      dir,
      policyFile,
      logFile: join(dir, GUARD_FILES.log),
      cleanup: () => {
        markRunDirDone(dir);
        return rm(dir, { recursive: true, force: true });
      },
    };
  } catch (e) {
    markRunDirDone(dir);
    await rm(dir, { recursive: true, force: true });
    throw e;
  }
}

/** Righe del log della guardia (vuoto se l'hook non ha mai scritto). Le righe illeggibili si ignorano. */
export function readGuardLog(logFile: string): GuardLogEntry[] {
  if (!existsSync(logFile)) return [];
  const out: GuardLogEntry[] = [];
  for (const line of readFileSync(logFile, 'utf8').split('\n')) {
    if (!line.trim()) continue;
    try {
      const e = JSON.parse(line) as GuardLogEntry;
      if (e && (e.event === 'session_start' || e.event === 'pre_tool_use' || e.event === 'post_tool_use'))
        out.push(e);
    } catch {
      /* riga troncata: non è una prova di nulla */
    }
  }
  return out;
}

/** True se il log mostra che la guardia è partita con la sessione (hook SessionStart). */
export function guardStarted(log: readonly GuardLogEntry[]): boolean {
  return log.some((e) => e.event === 'session_start');
}

/** True se la guardia ha valutato questa chiamata (hook PreToolUse). */
export function guardSaw(log: readonly GuardLogEntry[], toolUseId: string): boolean {
  return log.some((e) => e.event === 'pre_tool_use' && e.toolUseId === toolUseId);
}

export interface WriteProof {
  /** La chiamata autorizzata dalla guardia è avvenuta con esito positivo. */
  proven: boolean;
  /** La guardia ha autorizzato una chiamata di scrittura (anche se poi non si sa com'è andata). */
  authorized: boolean;
  toolUseId: string | null;
}

/**
 * Prova dell'esecuzione: la guardia ha autorizzato la chiamata di scrittura (log) E lo stream di Claude Code ne
 * riporta il risultato senza errore (`results`: id della chiamata → `isError`). Un "ok" dell'agente non basta.
 */
export function writeProof(log: readonly GuardLogEntry[], results: ReadonlyMap<string, boolean>): WriteProof {
  const authorized = log.filter(
    (e) => e.event === 'pre_tool_use' && e.decision === 'allow' && e.kind === 'write' && e.toolUseId,
  );
  const ok = authorized.find((e) => results.get(e.toolUseId as string) === false);
  return {
    proven: Boolean(ok),
    authorized: authorized.length > 0,
    toolUseId: ok?.toolUseId ?? authorized[0]?.toolUseId ?? null,
  };
}
