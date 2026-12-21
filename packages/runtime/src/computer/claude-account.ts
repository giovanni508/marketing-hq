import { type ChildProcessWithoutNullStreams, spawn } from 'node:child_process';
import {
  type ClaudeAuthRead,
  claudeAccountLabel,
  claudeBin,
  defaultExec,
  type ExecFn,
} from '@hq/connectors/node';
import { type Job, resolveSpawnTarget } from '@hq/core';

/**
 * Cambio dell'account Claude di QUESTO computer, dall'app (decisioni 401-408). Il job è un `health_check` con
 * `payload.action = 'switch_claude_account'` creato solo dalla RPC `enqueue_claude_account_switch`. Il computer:
 *   1. rifiuta se ci sono run in corso o un altro cambio (non si toglie l'account sotto i piedi di un agente);
 *   2. `claude auth logout`, poi `claude auth login` (apre il browser DEL PC);
 *   3. riporta all'app SOLO l'indirizzo `https://claude.ai/oauth/authorize…` che il comando stampa (pubblico, scade) e se
 *      chiede "Paste code here": il codice incollato dalla persona arriva dal DB, passa allo stdin del processo e si
 *      cancella (il DB lo cancella nel consegnarlo; qui non si conserva né si scrive mai nei log);
 *   4. timeout di 10 minuti; a fine lavoro rilegge `claude auth status` e rifà il controllo dei connettori.
 * Non si legge né si salva alcuna credenziale di Claude: dello stato si usano i soli campi pubblici.
 */

export const SWITCH_ACTION = 'switch_claude_account';
export const LOGIN_TIMEOUT_MS = 10 * 60_000;
export const LOGIN_POLL_MS = 2000;

export interface LoginSessionState {
  phase: string;
  /** La persona ha incollato un codice e non è ancora stato preso. */
  codePending: boolean;
}

/** Porta verso il DB (RPC della migrazione 20261220002500), come la persona del computer. */
export interface ClaudeLoginPort {
  report(
    sessionId: string,
    input: { phase: string; url?: string | null; needsCode?: boolean | null; message?: string | null },
  ): Promise<LoginSessionState>;
  /** Prende il codice incollato (il DB lo cancella nel consegnarlo). */
  takeCode(sessionId: string): Promise<string | null>;
}

/** Il processo `claude auth login`, ridotto a ciò che serve (e finto nei test). */
export interface LoginProcess {
  onOutput(cb: (chunk: string) => void): void;
  onExit(cb: (code: number | null) => void): void;
  writeStdin(text: string): void;
  kill(): void;
}

export type SpawnLogin = () => LoginProcess;

/** Esecuzione reale di `claude auth login` (mai nei test: lì si inietta `spawnLogin`). */
export function spawnClaudeLogin(env: NodeJS.ProcessEnv = process.env): LoginProcess {
  const target = resolveSpawnTarget(claudeBin(), ['auth', 'login']);
  const child: ChildProcessWithoutNullStreams = spawn(target.file, target.args, {
    env,
    windowsHide: true,
    windowsVerbatimArguments: target.windowsVerbatimArguments,
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  const outputs: Array<(c: string) => void> = [];
  const exits: Array<(code: number | null) => void> = [];
  const emit = (c: Buffer | string) => {
    for (const cb of outputs) cb(c.toString());
  };
  child.stdout.on('data', emit);
  child.stderr.on('data', emit);
  child.stdin.on('error', () => {
    /* il processo è già uscito: lo dice 'close' */
  });
  let closed = false;
  const closeAll = (code: number | null) => {
    if (closed) return;
    closed = true;
    for (const cb of exits) cb(code);
  };
  child.on('error', () => closeAll(null));
  child.on('close', (code) => closeAll(code));
  return {
    onOutput: (cb) => void outputs.push(cb),
    onExit: (cb) => void exits.push(cb),
    writeStdin: (text) => void child.stdin.write(text),
    kill: () => {
      try {
        child.kill();
      } catch {
        /* già chiuso */
      }
    },
  };
}

/** `claude auth logout`. Un errore (già scollegato) non ferma il cambio; solo Claude Code assente sì. */
export async function claudeLogout(exec: ExecFn = defaultExec): Promise<void> {
  try {
    await exec(claudeBin(), ['auth', 'logout'], { timeoutMs: 30_000 });
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT')
      throw new Error('Claude Code non è installato su questo computer');
  }
}

/** Chi decide se ora si può cambiare account (implementato dal `Computer`): `begin` dà null se si può, altrimenti la frase di rifiuto per la persona. */
export interface AccountSwitchGate {
  begin(): string | null;
  end(): void;
}

export interface ClaudeAccountContext {
  port: ClaudeLoginPort;
  spawnLogin: SpawnLogin;
  logout: () => Promise<void>;
  readAccount: () => Promise<ClaudeAuthRead>;
  gate: AccountSwitchGate;
  /** Rifà il controllo dei connettori (tutte le agenzie di questo computer). */
  refresh: () => Promise<unknown>;
  timeoutMs?: number;
  pollEveryMs?: number;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  onLog?: (line: string) => void;
}

// biome-ignore lint/suspicious/noControlCharactersInRegex: sequenze ANSI dei colori del terminale
const ANSI = /\u001b\[[0-9;?]*[ -/]*[@-~]/g;
const URL_RE = /https:\/\/(?:claude\.ai|claude\.com)\/oauth\/authorize\?[^\s"'<>]+/;
const PASTE_RE = /paste\s+(?:the\s+)?code/i;

/** Indirizzo di accesso nell'output (con i ritorni a capo e i colori tolti), o null. Solo claude.ai/claude.com. */
export function findLoginUrl(output: string): string | null {
  const clean = output.replace(ANSI, '');
  const m = URL_RE.exec(clean);
  return m ? m[0].replace(/[.,;)\]]+$/, '') : null;
}

export function asksForCode(output: string): boolean {
  return PASTE_RE.test(output.replace(ANSI, ''));
}

export const SWITCH_REFUSAL_RUNS =
  'Ci sono lavori degli agenti in corso su questo computer: aspetta che finiscano e riprova. Non tolgo l\u2019account a un agente che sta lavorando.';

export interface SwitchResult {
  outcome: 'done' | 'failed' | 'refused' | 'cancelled' | 'timeout';
}

/** Il gestore dell'azione `switch_claude_account`. Lancia solo per un job non valido; gli esiti normali vanno nella sessione. */
export async function runClaudeAccountSwitch(
  job: Pick<Job, 'payload' | 'createdBy' | 'targetUserId'>,
  userId: string,
  c: ClaudeAccountContext,
): Promise<SwitchResult> {
  const log = c.onLog ?? (() => {});
  const sessionId = (job.payload as { sessionId?: unknown }).sessionId;
  if (typeof sessionId !== 'string' || !/^[0-9a-f-]{36}$/i.test(sessionId))
    throw new Error('cambio account: sessione non valida');
  // difesa in più: il job lo crea la RPC per chi ha chiesto; un job di altri o senza autore non si esegue
  if (job.createdBy !== userId || (job.targetUserId != null && job.targetUserId !== userId))
    throw new Error('cambio account: il job non è di questa persona, rifiutato');

  const sleep = c.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const now = c.now ?? Date.now;
  const timeoutMs = c.timeoutMs ?? LOGIN_TIMEOUT_MS;
  const pollMs = c.pollEveryMs ?? LOGIN_POLL_MS;
  const safeReport = async (
    input: Parameters<ClaudeLoginPort['report']>[1],
  ): Promise<LoginSessionState | null> => {
    try {
      return await c.port.report(sessionId, input);
    } catch (e) {
      log(`cambio account Claude: aggiornamento non riuscito (${(e as Error).message})`);
      return null;
    }
  };

  const refusal = c.gate.begin();
  if (refusal !== null) {
    await safeReport({ phase: 'errore', message: refusal });
    log('cambio account Claude: rifiutato (lavori in corso o altro cambio aperto)');
    return { outcome: 'refused' };
  }
  let proc: LoginProcess | null = null;
  try {
    const start = await safeReport({ phase: 'avvio', message: "Esco dall'account attuale…" });
    if (start?.phase !== 'avvio') return { outcome: start?.phase === 'annullato' ? 'cancelled' : 'failed' };
    try {
      await c.logout();
    } catch (e) {
      await safeReport({ phase: 'errore', message: (e as Error).message });
      return { outcome: 'failed' };
    }

    proc = c.spawnLogin();
    let buf = '';
    let url: string | null = null;
    let askedCode = false;
    let exited: { code: number | null } | null = null;
    proc.onOutput((chunk) => {
      buf = (buf + chunk).slice(-8000);
    });
    proc.onExit((code) => {
      exited = { code };
    });
    const deadline = now() + timeoutMs;
    let phase = 'avvio';
    log('cambio account Claude: accesso avviato, in attesa della persona nel browser');

    for (;;) {
      const foundUrl = findLoginUrl(buf);
      const wantsCode = asksForCode(buf);
      let changed = false;
      if (foundUrl && foundUrl !== url) {
        url = foundUrl;
        changed = true;
      }
      if (wantsCode && !askedCode) {
        askedCode = true;
        changed = true;
      }
      if (changed) {
        phase = askedCode ? 'attesa_codice' : 'attesa_browser';
        const msg = askedCode
          ? 'Se claude.ai ti mostra un codice, incollalo qui sotto.'
          : 'Si è aperta la pagina di claude.ai sul PC: entra con l\u2019account che vuoi far usare agli agenti.';
        const st = await safeReport({ phase, url, needsCode: askedCode, message: msg });
        if (st?.phase === 'annullato') {
          proc.kill();
          log('cambio account Claude: annullato dalla persona');
          return { outcome: 'cancelled' };
        }
      }
      if (exited) break;
      if (now() >= deadline) {
        proc.kill();
        await safeReport({
          phase: 'errore',
          message:
            'Sono passati 10 minuti senza che l\u2019accesso fosse completato: riprova da «Cambia account Claude».',
        });
        log('cambio account Claude: tempo scaduto');
        return { outcome: 'timeout' };
      }
      await sleep(pollMs);
      // un giro dopo l'altro: tengo viva la sessione, vedo se la persona ha annullato o incollato il codice
      const st = await safeReport({ phase });
      if (st?.phase === 'annullato' || st?.phase === 'errore' || st?.phase === 'fatto') {
        proc.kill();
        log("cambio account Claude: sessione chiusa dall'app");
        return { outcome: 'cancelled' };
      }
      if (st?.codePending) {
        let code = await c.port.takeCode(sessionId).catch(() => null);
        if (code) {
          proc.writeStdin(`${code}\n`);
          code = null; // monouso: non si conserva
          log('cambio account Claude: codice consegnato a Claude Code');
        }
      }
    }

    const code = (exited as { code: number | null } | null)?.code ?? null;
    await safeReport({ phase: 'verifica', message: 'Controllo il nuovo account…' });
    const after = await c.readAccount();
    if (code === 0 && after.account?.loggedIn) {
      const label = claudeAccountLabel(after.account);
      await safeReport({
        phase: 'fatto',
        message: label ? `Ora gli agenti usano ${label}.` : 'Claude Code è collegato.',
      });
      log('cambio account Claude: fatto');
      return { outcome: 'done' };
    }
    await safeReport({
      phase: 'errore',
      message:
        code === 0
          ? 'L\u2019accesso si è chiuso ma Claude Code non risulta collegato: riprova da «Cambia account Claude».'
          : `L\u2019accesso non è andato a buon fine${code == null ? '' : ` (codice ${code})`}. Riprova da «Cambia account Claude».`,
    });
    log(`cambio account Claude: non riuscito (uscita ${code ?? '?'})`);
    return { outcome: 'failed' };
  } finally {
    try {
      proc?.kill();
    } catch {
      /* già chiuso */
    }
    c.gate.end();
    // il controllo dei connettori si rifà SEMPRE: anche se è andata male, le spie devono dire come stanno le cose
    await Promise.resolve(c.refresh()).catch((e) =>
      log(`cambio account Claude: controllo dei connettori non riuscito (${(e as Error).message})`),
    );
  }
}
