import { type ChildProcess, type ChildProcessWithoutNullStreams, spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import type {
  ClaudeExecutor,
  ClaudeRunRequest,
  ClaudeStatus,
  ClaudeStreamEvent,
} from '../contracts/ports.ts';
import { ACTION_GUARD_SCRIPT } from '../guard/files.ts';
import { newParseState, parseStreamLine } from './stream-json.ts';

export interface LocalCliExecutorOptions {
  /** Eseguibile del CLI (default: `HQ_CLAUDE_BIN` oppure `claude` nel PATH). */
  command?: string;
  /** Argomenti da anteporre (per i test: percorso dello script Node che finge il CLI). */
  commandArgs?: string[];
  /** Disattiva skill e slash command: riduce il contesto di ogni run (default true). */
  disableSlashCommands?: boolean;
  /**
   * Tool sempre negati (default: `DEFAULT_DISALLOWED_TOOLS`): niente shell (Bash, PowerShell), niente scrittura
   * di file e niente lettura di credenziali o file `.env`. I file escono dal runner, non dall'agente.
   */
  disallowedTools?: string[];
  /**
   * Per default `ANTHROPIC_API_KEY` e `ANTHROPIC_AUTH_TOKEN` NON passano al processo: la run usa il login
   * dell'abbonamento della persona (costo zero in più). Metti true solo per scelta esplicita.
   */
  inheritApiKeyEnv?: boolean;
  /** Variabili d'ambiente aggiuntive. */
  env?: Record<string, string>;
  /** Tempo massimo per run (ms). Default 20 minuti. */
  timeoutMs?: number;
  /** Comando dell'hook della guardia (default: questo Node con lo script `hq-action-guard`). Per i test. */
  guardCommand?: { command: string; args: string[] };
}

/** Tempo massimo di una decisione della guardia (s): oltre, con `onFailure: "block"`, la chiamata è bloccata. */
export const ACTION_GUARD_TIMEOUT_S = 30;

/**
 * Impostazioni della run per `--settings`: gli hook della guardia delle azioni. Hook di tipo comando in forma
 * exec (niente shell: su Windows serve un eseguibile vero, Node), `onFailure: "block"` (Claude Code ≥ 2.1.295):
 * se lo script non parte, va in errore o scade, la chiamata è bloccata invece di passare.
 * `disableAllHooks: false` vale sopra le impostazioni personali e di progetto (non sopra quelle gestite).
 */
export function actionGuardSettings(
  guard: NonNullable<ClaudeRunRequest['actionGuard']>,
  command: { command: string; args: string[] } = { command: process.execPath, args: [ACTION_GUARD_SCRIPT] },
): Record<string, unknown> {
  const hook = (mode: 'pre' | 'start') => ({
    type: 'command',
    command: command.command,
    args: [...command.args, mode, guard.policyFile],
    timeout: ACTION_GUARD_TIMEOUT_S,
    onFailure: 'block',
  });
  return {
    disableAllHooks: false,
    hooks: {
      PreToolUse: [{ matcher: '*', hooks: [hook('pre')] }],
      SessionStart: [{ hooks: [hook('start')] }],
    },
  };
}

/**
 * Strumenti negati a ogni run. Le regole di negazione valgono anche se le impostazioni personali della
 * persona (`~/.claude/settings.json`) consentono di più. La lettura di credenziali e chiavi è vietata
 * anche quando `Read` è concesso: un contenuto esterno non deve poter far leggere un token.
 */
export const DEFAULT_DISALLOWED_TOOLS: readonly string[] = [
  'Bash',
  'PowerShell',
  'Write',
  'Edit',
  'NotebookEdit',
  'Read(~/.claude/**)',
  'Read(~/.claude.json)',
  'Read(~/.config/claude/**)',
  'Read(**/.env)',
  'Read(**/.env.*)',
];

/** Costruisce gli argomenti del CLI. Esportata per i test. */
export function buildClaudeArgs(request: ClaudeRunRequest, options: LocalCliExecutorOptions = {}): string[] {
  const args = ['-p', '--output-format', 'stream-json', '--verbose', '--model', request.model];
  // Modalità esplicita: una `defaultMode` permissiva nelle impostazioni personali (es. bypassPermissions)
  // non deve valere per le run degli agenti.
  args.push('--permission-mode', 'default');
  // Nessuno risponde ai permessi: ciò che non è consentito viene negato, senza attese (Claude Code ≥ 2.1.259).
  args.push('--permission-prompts', 'none');
  // Solo le impostazioni personali (servono per i server MCP e i connettori di claude.ai, che con "" spariscono):
  // le regole e gli hook di progetto e locali della cartella di lavoro non valgono per le run. Le regole
  // "consenti" personali non aggirano i divieti: deny vince su allow e la guardia nega ogni MCP non concesso.
  args.push('--setting-sources', 'user');
  if (request.actionGuard)
    args.push('--settings', JSON.stringify(actionGuardSettings(request.actionGuard, options.guardCommand)));
  if (options.disableSlashCommands !== false) args.push('--disable-slash-commands');
  if (request.systemPrompt.trim()) args.push('--append-system-prompt', request.systemPrompt);
  if (request.allowedTools.length > 0) args.push('--allowedTools', request.allowedTools.join(','));
  const denied = [
    ...new Set([
      ...(options.disallowedTools ?? DEFAULT_DISALLOWED_TOOLS),
      ...(request.disallowedTools ?? []),
    ]),
  ];
  if (denied.length > 0) args.push('--disallowedTools', denied.join(','));
  args.push('--no-session-persistence');
  return args;
}

/**
 * Termina il processo e i suoi figli (server MCP, strumenti). Su Windows `child.kill()` chiude solo
 * `claude.exe` e lascia orfani i figli: serve `taskkill /T /F`. Altrove il processo è capo del suo
 * gruppo (`detached`) e il segnale va a tutto il gruppo.
 */
export function killProcessTree(child: ChildProcess, force = false): void {
  const pid = child.pid;
  if (pid === undefined || child.exitCode !== null || child.signalCode !== null) return;
  if (process.platform === 'win32') {
    const tk = spawn('taskkill', ['/pid', String(pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
    tk.on('error', () => child.kill());
    return;
  }
  try {
    process.kill(-pid, force ? 'SIGKILL' : 'SIGTERM');
  } catch {
    child.kill(force ? 'SIGKILL' : 'SIGTERM');
  }
}

/**
 * Esegue Claude Code dal CLI locale della persona, già loggata con il suo abbonamento.
 * Non legge né inoltra file di credenziali: usa solo il CLI. Il prompt passa da stdin.
 * Lo Stop è `AbortSignal`: il processo viene terminato.
 */
export class LocalCliExecutor implements ClaudeExecutor {
  readonly kind = 'local-cli';
  readonly supportsActionGuard = true;
  private readonly options: LocalCliExecutorOptions;

  constructor(options: LocalCliExecutorOptions = {}) {
    this.options = options;
  }

  private get command(): string {
    return this.options.command ?? process.env.HQ_CLAUDE_BIN ?? 'claude';
  }

  private baseArgs(): string[] {
    return this.options.commandArgs ?? [];
  }

  private env(): NodeJS.ProcessEnv {
    const merged: NodeJS.ProcessEnv = { ...process.env, ...this.options.env };
    if (this.options.inheritApiKeyEnv) return merged;
    return Object.fromEntries(
      Object.entries(merged).filter(([k]) => k !== 'ANTHROPIC_API_KEY' && k !== 'ANTHROPIC_AUTH_TOKEN'),
    );
  }

  private capture(args: string[], timeoutMs = 15_000): Promise<{ code: number | null; stdout: string }> {
    return new Promise((resolve) => {
      let stdout = '';
      let child: ChildProcessWithoutNullStreams;
      try {
        child = spawn(this.command, [...this.baseArgs(), ...args], { env: this.env(), windowsHide: true });
      } catch {
        resolve({ code: null, stdout: '' });
        return;
      }
      const timer = setTimeout(() => child.kill(), timeoutMs);
      child.stdout.on('data', (d) => {
        stdout += d.toString();
      });
      child.on('error', () => {
        clearTimeout(timer);
        resolve({ code: null, stdout });
      });
      child.on('close', (code) => {
        clearTimeout(timer);
        resolve({ code, stdout });
      });
    });
  }

  async status(): Promise<ClaudeStatus> {
    const version = await this.capture(['--version']);
    if (version.code !== 0) return { installed: false, loggedIn: false, version: null, mcpServers: [] };
    const ver = /(\d+\.\d+\.\d+)/.exec(version.stdout)?.[1] ?? null;
    let loggedIn = false;
    const auth = await this.capture(['auth', 'status']);
    try {
      const parsed: unknown = JSON.parse(auth.stdout);
      loggedIn =
        typeof parsed === 'object' && parsed !== null && (parsed as { loggedIn?: unknown }).loggedIn === true;
    } catch {
      loggedIn = false;
    }
    const mcp = await this.capture(['mcp', 'list'], 45_000);
    const mcpServers: ClaudeStatus['mcpServers'] = [];
    for (const raw of mcp.stdout.split('\n')) {
      // Righe tipo "nome: comando - ✓ Connected"
      const m = /^([A-Za-z0-9_.:@-]+):\s.*?-\s*(.+)$/.exec(raw.trim());
      if (m?.[1] && m[2]) mcpServers.push({ name: m[1], status: m[2].trim() });
    }
    return { installed: true, loggedIn, version: ver, mcpServers };
  }

  async *run(request: ClaudeRunRequest, signal?: AbortSignal): AsyncIterable<ClaudeStreamEvent> {
    const args = [...this.baseArgs(), ...buildClaudeArgs(request, this.options)];
    const child = spawn(this.command, args, {
      cwd: request.cwd,
      env: this.env(),
      windowsHide: true,
      // Gruppo di processi proprio (non su Windows), così lo Stop raggiunge anche i figli.
      detached: process.platform !== 'win32',
    });

    const queue: ClaudeStreamEvent[] = [];
    let done = false;
    let failure: Error | null = null;
    let wake: (() => void) | null = null;
    const notify = () => {
      wake?.();
      wake = null;
    };

    const state = newParseState();
    let sawResult = false;
    let stderrTail = '';
    let killedBy: 'abort' | 'timeout' | null = null;

    const kill = (why: 'abort' | 'timeout') => {
      killedBy = why;
      killProcessTree(child);
      // Se il processo non si chiude con il primo segnale, seconda botta forzata.
      setTimeout(() => killProcessTree(child, true), 2000).unref();
    };
    const onAbort = () => kill('abort');
    if (signal?.aborted) onAbort();
    else signal?.addEventListener('abort', onAbort, { once: true });
    const timeout = setTimeout(() => kill('timeout'), this.options.timeoutMs ?? 20 * 60_000);

    child.stderr.on('data', (d) => {
      stderrTail = (stderrTail + d.toString()).slice(-2000);
    });
    child.stdin.on('error', () => {
      /* il processo può chiudersi prima di leggere tutto lo stdin */
    });
    child.stdin.end(request.prompt);

    const rl = createInterface({ input: child.stdout });
    rl.on('line', (line) => {
      for (const ev of parseStreamLine(line, state)) {
        if (ev.type === 'result') sawResult = true;
        queue.push(ev);
      }
      notify();
    });
    child.on('error', (e) => {
      failure = e;
      done = true;
      notify();
    });
    child.on('close', (code) => {
      rl.close();
      if (!failure && killedBy === 'abort') failure = new Error('run interrotta (Stop)');
      else if (!failure && killedBy === 'timeout')
        failure = new Error('run interrotta: tempo massimo superato');
      else if (!failure && !sawResult)
        failure = new Error(
          `claude è terminato (codice ${code}) senza risultato${stderrTail ? `: ${stderrTail.trim()}` : ''}`,
        );
      done = true;
      notify();
    });

    try {
      while (true) {
        const ev = queue.shift();
        if (ev) {
          yield ev;
          continue;
        }
        if (done) break;
        await new Promise<void>((resolve) => {
          wake = resolve;
        });
      }
      if (failure) throw failure;
    } finally {
      clearTimeout(timeout);
      signal?.removeEventListener('abort', onAbort);
      killProcessTree(child);
    }
  }
}
