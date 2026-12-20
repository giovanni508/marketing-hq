import { join } from 'node:path';
import { compareVersions, MIN_CLAUDE_VERSION, parseClaudeVersion } from '@hq/runtime';

/** Pagina ufficiale di installazione di Claude Code: l'app la apre, non scarica né esegue nulla da sola. */
export const CLAUDE_INSTALL_URL = 'https://code.claude.com/docs/en/setup';

export type ClaudeCheckState = 'ok' | 'missing' | 'too_old' | 'not_logged_in' | 'unreadable';

export interface ClaudeCheck {
  state: ClaudeCheckState;
  version: string | null;
  /** Eseguibile con cui ha risposto (percorso o `claude`). */
  binary: string | null;
  /** Messaggio per la persona, in italiano. */
  message: string;
}

export type ExecLike = (
  file: string,
  args: string[],
  options: { timeoutMs: number },
) => Promise<{ stdout: string; stderr: string }>;

export interface ClaudeCheckDeps {
  exec: ExecLike;
  env: Record<string, string | undefined>;
  platform: NodeJS.Platform;
  home: string;
  exists: (path: string) => boolean;
  min?: string;
}

/**
 * Dove Claude Code si installa di solito, per quando il PATH dell'app (ereditato da Windows all'accesso) non lo
 * conosce ancora perché l'installazione è recente. Sono solo percorsi da provare con `--version`, mai da leggere.
 */
export function candidateClaudePaths(
  env: Record<string, string | undefined>,
  platform: NodeJS.Platform,
  home: string,
): string[] {
  if (platform === 'win32') {
    const appData = env.APPDATA ?? join(home, 'AppData', 'Roaming');
    const local = env.LOCALAPPDATA ?? join(home, 'AppData', 'Local');
    return [
      join(home, '.local', 'bin', 'claude.exe'),
      join(appData, 'npm', 'claude.cmd'),
      join(local, 'Programs', 'claude', 'claude.exe'),
    ];
  }
  return [
    join(home, '.local', 'bin', 'claude'),
    '/usr/local/bin/claude',
    '/opt/homebrew/bin/claude',
    join(home, '.npm-global', 'bin', 'claude'),
  ];
}

/**
 * Eseguibili da provare, in ordine: `HQ_CLAUDE_BIN` (se impostato è l'unico), poi `claude` nel PATH, poi i
 * percorsi abituali che esistono su disco.
 */
export function claudeCandidates(
  deps: Pick<ClaudeCheckDeps, 'env' | 'platform' | 'home' | 'exists'>,
): string[] {
  const forced = deps.env.HQ_CLAUDE_BIN?.trim();
  if (forced) return [forced];
  return [
    'claude',
    ...candidateClaudePaths(deps.env, deps.platform, deps.home).filter((p) => deps.exists(p)),
  ];
}

/**
 * Controlla Claude Code della persona: installato (`claude --version`), almeno alla versione minima delle run e
 * collegato a un piano (`claude auth status`, si guarda solo `loggedIn`). Non legge né inoltra credenziali o token.
 */
export async function checkClaude(deps: ClaudeCheckDeps): Promise<ClaudeCheck> {
  const min = deps.min ?? MIN_CLAUDE_VERSION;
  let found: { binary: string; raw: string } | null = null;
  for (const binary of claudeCandidates(deps)) {
    try {
      const { stdout } = await deps.exec(binary, ['--version'], { timeoutMs: 15_000 });
      if (stdout.trim()) {
        found = { binary, raw: stdout };
        break;
      }
    } catch {
      /* prossimo candidato */
    }
  }
  if (!found)
    return {
      state: 'missing',
      version: null,
      binary: null,
      message: 'Claude Code non è installato su questo computer (o non risponde).',
    };
  const version = parseClaudeVersion(found.raw);
  if (!version)
    return {
      state: 'unreadable',
      version: null,
      binary: found.binary,
      message: 'Claude Code risponde ma non riconosco la versione.',
    };
  if (compareVersions(version, min) < 0)
    return {
      state: 'too_old',
      version,
      binary: found.binary,
      message: `Claude Code ${version} è troppo vecchio: serve almeno la ${min}. Aggiornalo con "claude update".`,
    };
  // con un piano non collegato il comando può uscire con un codice diverso da 0 ma stampare comunque il JSON
  let statusOut = '';
  try {
    statusOut = (await deps.exec(found.binary, ['auth', 'status'], { timeoutMs: 20_000 })).stdout;
  } catch (e) {
    statusOut = (e as { stdout?: string }).stdout ?? '';
  }
  let loggedIn = false;
  try {
    const parsed: unknown = JSON.parse(statusOut);
    loggedIn =
      typeof parsed === 'object' && parsed !== null && (parsed as { loggedIn?: unknown }).loggedIn === true;
  } catch {
    loggedIn = false;
  }
  if (!loggedIn)
    return {
      state: 'not_logged_in',
      version,
      binary: found.binary,
      message: 'Claude Code è installato ma non è collegato al tuo piano: aprilo e accedi.',
    };
  return { state: 'ok', version, binary: found.binary, message: `Claude Code ${version} è pronto.` };
}
