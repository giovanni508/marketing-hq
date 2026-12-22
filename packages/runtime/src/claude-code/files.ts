/**
 * I file del ponte di «Passa a Claude Code» sul computer (decisione 517), una cartella per agenzia:
 * `ponte.json` (acceso: sessione, cartella e persona), `ponte-sospeso.json` (di un'altra persona), `eventi/<sessione>/`
 * (scritti dall'hook della cartella), `avviate/<id>` (le sessioni di Claude Code aperte dallo script: si fermano solo
 * quelle), `da-fermare/<id>` (una chiusura in corso), `stato-<sessione>.json` e `servizio.json` (quale processo manda
 * gli eventi). La stessa cartella la calcola `ponte.mjs` (`scripts/hq-light/ponte.ts`).
 */
import { mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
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
  /** Chi ha aperto la sessione: sullo stesso computer può entrare in HQ Lab un'altra persona. */
  userId?: string;
}

const UUID = /^[0-9a-fA-F-]{8,64}$/;
/** Identificativo breve di una sessione di Claude Code (mai altro su una riga di comando). */
export const CLAUDE_ID = /^[0-9a-f]{6,36}$/;
/** Un file temporaneo più vecchio di così non lo sta più scrivendo nessuno. */
const ORPHAN_MS = 10_000;
/** Un servizio che non rinnova la presa da così tanto è bloccato: subentra un altro. */
const CLAIM_MS = 150_000;

export function readJson<T>(file: string): T | null {
  try {
    return JSON.parse(readFileSync(file, 'utf8')) as T;
  } catch {
    return null;
  }
}

/** Su Windows un antivirus può tenere aperto per un attimo un file appena scritto: si riprova, senza insistere. */
function rename(from: string, to: string): void {
  for (let i = 0; ; i++) {
    try {
      renameSync(from, to);
      return;
    } catch (e) {
      const code = (e as NodeJS.ErrnoException).code ?? '';
      if (i >= 5 || !['EPERM', 'EACCES', 'EBUSY'].includes(code)) throw e;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20 * (i + 1));
    }
  }
}

/** Scrittura atomica: nome temporaneo, poi rinomina. */
export function writeJson(file: string, value: unknown): void {
  const tmp = `${file}.${process.pid}.tmp`;
  try {
    writeFileSync(tmp, JSON.stringify(value), { mode: 0o600 });
    rename(tmp, file);
  } catch (e) {
    // disco pieno o file bloccato: non resta un pezzo in giro, e il file di prima è intero
    rmSync(tmp, { force: true });
    throw e;
  }
}

const list = (dir: string): string[] => {
  try {
    return readdirSync(dir).sort();
  } catch {
    return [];
  }
};

const readText = (file: string): string => {
  try {
    return readFileSync(file, 'utf8').trim();
  } catch {
    return '';
  }
};

const isAlive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    // esiste, ma è di un altro utente di Windows
    return (e as NodeJS.ErrnoException).code === 'EPERM';
  }
};

/** Un evento scritto per intero ma mai rinominato (l'hook è stato chiuso a metà) si recupera; un pezzo si butta. */
function recoverOrphan(dir: string, name: string): void {
  const file = join(dir, name);
  try {
    if (Math.abs(Date.now() - statSync(file).mtimeMs) < ORPHAN_MS) return;
    if (readJson(file) === null) rmSync(file, { force: true });
    else rename(file, join(dir, `${name.replace(/(\.json)?\.tmp$/, '')}.json`));
  } catch {
    /* lo sta ancora usando qualcuno: al prossimo giro */
  }
}

/** I file di una agenzia; `dir` = `<base>/<workspaceId>`. */
export function bridgeFiles(dir: string) {
  const session = (id: string) => {
    if (!UUID.test(id)) throw new Error('identificativo di sessione non valido');
    return id;
  };
  const on = join(dir, 'ponte.json');
  const held = join(dir, 'ponte-sospeso.json');
  const started = join(dir, 'avviate');
  const stopping = join(dir, 'da-fermare');
  const readBridge = (file: string): Bridge | null => {
    const b = readJson<Bridge>(file);
    return b && typeof b.folder === 'string' && typeof b.sessionId === 'string' && UUID.test(b.sessionId)
      ? b
      : null;
  };
  const read = () => readBridge(on);
  const eventsDir = (sessionId: string) => join(dir, 'eventi', session(sessionId));
  return {
    dir,
    read,
    turnOn(bridge: Bridge): void {
      mkdirSync(eventsDir(bridge.sessionId), { recursive: true });
      writeJson(on, bridge);
      rmSync(held, { force: true });
    },
    /** Spegne il ponte (con `sessionId`, solo se è ancora di quella sessione). */
    turnOff(sessionId?: string): void {
      if (sessionId && read()?.sessionId !== sessionId) return;
      rmSync(on, { force: true });
    },
    /** Il ponte non è di chi usa HQ Lab adesso: si spegne ma si ricorda, e le sue sessioni non si toccano. */
    suspend(): void {
      if (read()) rename(on, held);
    },
    /**
     * Gli eventi li manda un servizio alla volta: due accesi sullo stesso computer (l'icona e un terminale) darebbero lo
     * stesso numero a due eventi, e uno si perderebbe. false = tocca a un altro processo, vivo e attivo.
     */
    claim(now: number): boolean {
      const file = join(dir, 'servizio.json');
      const owner = readJson<{ pid?: unknown; at?: unknown }>(file);
      const pid = Number(owner?.pid);
      const age = now - Number(owner?.at);
      if (pid !== process.pid && age >= 0 && age < CLAIM_MS && isAlive(pid)) return false;
      if (pid !== process.pid || !(age >= 0 && age < CLAIM_MS / 3))
        writeJson(file, { pid: process.pid, at: now });
      return true;
    },
    suspended: () => readBridge(held),
    forgetSuspended: () => rmSync(held, { force: true }),
    events(sessionId: string): string[] {
      const from = eventsDir(sessionId);
      const names = list(from);
      const orphans = names.filter((f) => f.endsWith('.tmp'));
      for (const name of orphans) recoverOrphan(from, name);
      return (orphans.length > 0 ? list(from) : names).filter((f) => f.endsWith('.json'));
    },
    eventPath: (sessionId: string, name: string) => join(eventsDir(sessionId), name),
    /** Una voce del servizio, in coda con quelle degli hook: il nome del file comincia con l'ora, come i loro. */
    write(sessionId: string, at: number, entry: object): void {
      mkdirSync(eventsDir(sessionId), { recursive: true });
      const name = `${String(Math.round(at)).padStart(15, '0')}-${String(process.pid).padStart(7, '0')}-servizio.json`;
      writeJson(join(eventsDir(sessionId), name), entry);
    },
    stateFile: (sessionId: string) => join(dir, `stato-${session(sessionId)}.json`),
    /** Toglie eventi e stato di una sessione finita. */
    forget(sessionId: string): void {
      rmSync(eventsDir(sessionId), { recursive: true, force: true });
      rmSync(join(dir, `stato-${session(sessionId)}.json`), { force: true });
    },
    /** Le sessioni (cartelle di eventi) rimaste sul disco. */
    sessions: (): string[] => list(join(dir, 'eventi')).filter((s) => UUID.test(s)),
    /** Le sessioni di Claude Code aperte dallo script per la sessione di HQ Lab in corso. */
    started: (): string[] => list(started).filter((id) => CLAUDE_ID.test(id)),
    /** Le stesse, ognuna con il file agente della light (`kai`) annotato dallo script. */
    startedTypes: (): [id: string, type: string][] =>
      list(started)
        .filter((id) => CLAUDE_ID.test(id))
        .map((id) => [id, readText(join(started, id))]),
    /** Le sposta tra quelle da fermare: da qui in poi una finestra nuova non le conta più come sue. */
    takeStarted(): void {
      for (const id of list(started).filter((x) => CLAUDE_ID.test(x))) {
        mkdirSync(stopping, { recursive: true });
        rename(join(started, id), join(stopping, id));
      }
    },
    stopping: (): string[] => list(stopping).filter((id) => CLAUDE_ID.test(id)),
    forgetStopping(id: string): void {
      if (CLAUDE_ID.test(id)) rmSync(join(stopping, id), { force: true });
    },
  };
}
export type BridgeFiles = ReturnType<typeof bridgeFiles>;

/** Spegne il ponte delle agenzie che questo computer non serve più: nessuno leggerebbe quegli eventi. */
export function turnOffOthers(base: string, served: readonly string[]): string[] {
  const off = list(base).filter(
    (ws) => UUID.test(ws) && !served.includes(ws) && bridgeFiles(join(base, ws)).read(),
  );
  for (const ws of off) bridgeFiles(join(base, ws)).turnOff();
  return off;
}
