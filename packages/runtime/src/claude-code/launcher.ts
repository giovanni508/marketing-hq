/**
 * La finestra di «Passa a Claude Code» (decisione 515). Non deve essere figlia del servizio (l'icona, con Riavvia e
 * Ferma, chiude tutto l'albero dei processi): la apre un `cmd /c start` che esce subito. Riceve un ambiente fatto solo
 * delle variabili di Windows, quindi niente di `.env.local` e nessuna chiave API. Sulla riga di comando non passa
 * nessun percorso: la cartella è quella di lavoro, il resto sta in `avvia.cmd`.
 */
import { execFile, spawn } from 'node:child_process';
import { lstatSync, readFileSync, writeFileSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { resolveSpawnTarget } from '@hq/core';
import type { ListedSession } from './events.ts';
import { CLAUDE_ID } from './files.ts';

type Env = Record<string, string | undefined>;

/** Variabili che la finestra e `claude stop` possono ricevere. Tutto il resto resta nel servizio. */
const ALLOWED = new Set(
  [
    'SystemRoot',
    'SystemDrive',
    'windir',
    'ComSpec',
    'PATHEXT',
    'PATH',
    'TEMP',
    'TMP',
    'USERPROFILE',
    'HOMEDRIVE',
    'HOMEPATH',
    'HOME',
    'APPDATA',
    'LOCALAPPDATA',
    'ProgramData',
    'ProgramFiles',
    'ProgramFiles(x86)',
    'ProgramW6432',
    'CommonProgramFiles',
    'CommonProgramFiles(x86)',
    'CommonProgramW6432',
    'USERNAME',
    'USERDOMAIN',
    'COMPUTERNAME',
    'NUMBER_OF_PROCESSORS',
    'PROCESSOR_ARCHITECTURE',
    'OS',
    'PUBLIC',
    'ALLUSERSPROFILE',
    'LOGONSERVER',
    'SESSIONNAME',
    'DriverData',
    'LANG',
    'LC_ALL',
    'TERM',
    'CLAUDE_CONFIG_DIR',
    'CLAUDE_CODE_GIT_BASH_PATH',
    'HTTP_PROXY',
    'HTTPS_PROXY',
    'NO_PROXY',
    'NODE_EXTRA_CA_CERTS',
  ].map((k) => k.toUpperCase()),
);

export function cleanWindowEnv(env: Env): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(env)) if (v !== undefined && ALLOWED.has(k.toUpperCase())) out[k] = v;
  return out;
}

/**
 * `avvia.cmd`: Windows Terminal può ricaricare le variabili della persona dal registro, quindi le chiavi API si
 * tolgono anche qui.
 */
export function windowScript(o: { node: string; claudeBin?: string }): string {
  const q = (v: string) => v.replace(/["\r\n]/g, '').replace(/%/g, '%%');
  return [
    '@echo off',
    'chcp 65001 >nul',
    'title HQ Lab - Claude Code',
    // ogni variabile ANTHROPIC_*: chiavi, token e indirizzi alternativi
    `for /f "tokens=1 delims==" %%v in ('set ANTHROPIC_ 2^>nul') do set "%%v="`,
    ...(o.claudeBin && isAbsolute(o.claudeBin) ? [`set "HQ_CLAUDE_BIN=${q(o.claudeBin)}"`] : []),
    // `exit /b` sulla stessa riga: cmd rilegge il file mentre lavora, e un aggiornamento può averlo cambiato
    `"${q(o.node)}" avvia-squadra.mjs --da-hq & exit /b`,
    '',
  ].join('\r\n');
}

/** Argomenti di `cmd.exe`: Windows Terminal se c'è, altrimenti la console. */
export function windowArgs(hasTerminal: boolean): string[] {
  const run = ['cmd.exe', '/k', '.\\avvia.cmd'];
  return ['/d', '/c', 'start', 'HQ Lab', ...(hasTerminal ? ['wt.exe', '-w', 'new', '-d', '.', ...run] : run)];
}

export function hasWindowsTerminal(env: Env): boolean {
  if (!env.LOCALAPPDATA) return false;
  try {
    // è un alias di app (un collegamento speciale): si guarda che ci sia, senza seguirlo
    lstatSync(join(env.LOCALAPPDATA, 'Microsoft', 'WindowsApps', 'wt.exe'));
    return true;
  } catch {
    return false;
  }
}

const sameContent = (file: string, content: string): boolean => {
  try {
    return readFileSync(file, 'utf8') === content;
  } catch {
    return false;
  }
};

export interface OpenWindowOptions {
  folder: string;
  env?: Env;
  node?: string;
  claudeBin?: string;
  hasTerminal?: boolean;
  spawnFn?: typeof spawn;
}

/** Apre la finestra e torna subito. */
export async function openClaudeCodeWindow(o: OpenWindowOptions): Promise<void> {
  const env = o.env ?? process.env;
  const file = join(o.folder, 'avvia.cmd');
  const script = windowScript({
    node: o.node ?? process.execPath,
    ...(o.claudeBin ? { claudeBin: o.claudeBin } : {}),
  });
  if (!sameContent(file, script)) writeFileSync(file, script);
  const comspec = env.ComSpec ?? env.COMSPEC ?? join(env.SystemRoot ?? 'C:\\Windows', 'System32', 'cmd.exe');
  const child = (o.spawnFn ?? spawn)(comspec, windowArgs(o.hasTerminal ?? hasWindowsTerminal(env)), {
    cwd: o.folder,
    env: cleanWindowEnv(env),
    detached: true,
    stdio: 'ignore',
    windowsHide: true,
  });
  await new Promise<void>((resolve, reject) => {
    child.once('error', (e) => reject(new Error(`non riesco ad aprire la finestra: ${e.message}`)));
    child.once('spawn', () => resolve());
  });
  child.unref();
}

export interface ClaudeCommandOptions {
  claudeBin?: string;
  env?: Env;
  execFn?: typeof execFile;
}

/** Un comando breve di Claude Code: ambiente pulito, nessuna finestra, mezzo minuto al massimo. */
function runClaude(
  args: string[],
  o: ClaudeCommandOptions,
): Promise<{ error: Error | null; stdout: string; stderr: string }> {
  const env = cleanWindowEnv(o.env ?? process.env);
  const target = resolveSpawnTarget(o.claudeBin ?? 'claude', args, process.platform, env);
  return new Promise((resolve) => {
    (o.execFn ?? execFile)(
      target.file,
      target.args,
      {
        env,
        timeout: 30_000,
        windowsHide: true,
        ...(target.windowsVerbatimArguments ? { windowsVerbatimArguments: true } : {}),
      },
      (error, stdout, stderr) => resolve({ error, stdout: String(stdout), stderr: String(stderr) }),
    );
  });
}

/**
 * Tutte le sessioni di Claude Code della persona, anche quelle ferme. Si tengono solo identificativi e stato: nomi e
 * cartelle delle altre sessioni non servono e non si scrivono da nessuna parte (nemmeno nell'errore).
 */
export async function listClaudeSessions(o: ClaudeCommandOptions = {}): Promise<ListedSession[]> {
  const { error, stdout } = await runClaude(['agents', '--json', '--all'], o);
  let list: unknown = null;
  try {
    if (!error) list = JSON.parse(stdout.slice(Math.max(0, stdout.search(/^\s*\[/m))));
  } catch {
    /* non è un elenco */
  }
  if (!Array.isArray(list)) throw new Error('non riesco a leggere le sessioni di Claude Code');
  const text = (v: unknown) => (typeof v === 'string' ? v : undefined);
  return list.map((s: Record<string, unknown> | null) => ({
    id: text(s?.id),
    sessionId: text(s?.sessionId),
    state: text(s?.state),
    status: text(s?.status),
    alive: typeof s?.pid === 'number',
  }));
}

/**
 * Chiude una sessione aperta dallo script: `claude stop <id>` e poi `claude rm <id>`, che la toglie dal pannello (la
 * prossima apertura fa nascere un agente nuovo, con le istruzioni aggiornate). La conversazione resta sul computer
 * (`claude --resume`). Una sessione che la persona ha già tolto da sé va bene così.
 */
export async function stopClaudeSession(id: string, o: ClaudeCommandOptions = {}): Promise<void> {
  if (!CLAUDE_ID.test(id)) throw new Error('identificativo di Claude Code non valido');
  const run = async (command: 'stop' | 'rm') => {
    const { error, stdout, stderr } = await runClaude([command, id], o);
    if (error && !/no session matching/i.test(`${stdout} ${stderr}`)) throw error;
  };
  const stopped = await run('stop').then(
    () => null,
    (e: Error) => e,
  );
  // `rm` ferma anche una sessione che `stop` non è riuscito a fermare
  await run('rm').catch((e: Error) => {
    throw stopped ?? e;
  });
}
