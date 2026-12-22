/**
 * I file del ponte di «Passa a Claude Code» sul computer (decisione 517), una cartella per agenzia:
 * `ponte.json` (acceso: sessione e cartella), `eventi/<sessione>/` (scritti dall'hook della cartella),
 * `avviate/<id>` (le sessioni di Claude Code aperte dallo script: si fermano solo quelle) e `stato-<sessione>.json`.
 * La stessa cartella la calcola `ponte.mjs` (`scripts/hq-light/ponte.ts`).
 */
import { mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

export function claudeCodeBaseDir(env: Record<string, string | undefined> = process.env): string {
  if (env.HQ_CLAUDE_CODE_DIR) return env.HQ_CLAUDE_CODE_DIR;
  return env.LOCALAPPDATA
    ? join(env.LOCALAPPDATA, 'hq-lab', 'claude-code')
    : join(homedir(), '.hq-lab', 'claude-code');
}

export interface Bridge {
  sessionId: string;
  folder: string;
}

const UUID = /^[0-9a-fA-F-]{8,64}$/;
/** Identificativo breve di una sessione di Claude Code (mai altro su una riga di comando). */
export const CLAUDE_ID = /^[0-9a-f]{6,36}$/;

export function readJson<T>(file: string): T | null {
  try {
    return JSON.parse(readFileSync(file, 'utf8')) as T;
  } catch {
    return null;
  }
}

/** Scrittura atomica: nome temporaneo, poi rinomina. */
export function writeJson(file: string, value: unknown): void {
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(value), { mode: 0o600 });
  renameSync(tmp, file);
}

const list = (dir: string): string[] => {
  try {
    return readdirSync(dir).sort();
  } catch {
    return [];
  }
};

/** I file di una agenzia; `dir` = `<base>/<workspaceId>`. */
export function bridgeFiles(dir: string) {
  const session = (id: string) => {
    if (!UUID.test(id)) throw new Error('identificativo di sessione non valido');
    return id;
  };
  const read = (): Bridge | null => {
    const b = readJson<Bridge>(join(dir, 'ponte.json'));
    return b && typeof b.folder === 'string' && typeof b.sessionId === 'string' && UUID.test(b.sessionId)
      ? b
      : null;
  };
  return {
    read,
    turnOn(bridge: Bridge): void {
      mkdirSync(join(dir, 'eventi', session(bridge.sessionId)), { recursive: true });
      writeJson(join(dir, 'ponte.json'), bridge);
    },
    /** Spegne il ponte (con `sessionId`, solo se è ancora di quella sessione). */
    turnOff(sessionId?: string): void {
      if (sessionId && read()?.sessionId !== sessionId) return;
      rmSync(join(dir, 'ponte.json'), { force: true });
    },
    events: (sessionId: string): string[] =>
      list(join(dir, 'eventi', session(sessionId))).filter((f) => f.endsWith('.json')),
    eventPath: (sessionId: string, name: string) => join(dir, 'eventi', session(sessionId), name),
    stateFile: (sessionId: string) => join(dir, `stato-${session(sessionId)}.json`),
    /** Toglie eventi e stato di una sessione finita. */
    forget(sessionId: string): void {
      rmSync(join(dir, 'eventi', session(sessionId)), { recursive: true, force: true });
      rmSync(join(dir, `stato-${session(sessionId)}.json`), { force: true });
    },
    /** Le sessioni (cartelle di eventi) rimaste sul disco. */
    sessions: (): string[] => list(join(dir, 'eventi')).filter((s) => UUID.test(s)),
    started: (): string[] => list(join(dir, 'avviate')).filter((id) => CLAUDE_ID.test(id)),
    forgetStarted(id: string): void {
      if (CLAUDE_ID.test(id)) rmSync(join(dir, 'avviate', id), { force: true });
    },
  };
}
export type BridgeFiles = ReturnType<typeof bridgeFiles>;
