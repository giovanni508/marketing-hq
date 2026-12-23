import { type ChildProcess, type ChildProcessWithoutNullStreams, spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type {
  ClaudeExecutor,
  ClaudeRunRequest,
  ClaudeStatus,
  ClaudeStreamEvent,
} from '../contracts/ports.ts';
import { BROWSER_SERVER_NAME } from '../guard/browser-rules.ts';
import { ACTION_GUARD_SCRIPT } from '../guard/files.ts';
import type { ClaudeLiveRequest, ClaudeLiveSignal } from './live.ts';
import { resolveSpawnTarget } from './spawn-command.ts';
import { newParseState, parseStreamLine } from './stream-json.ts';
import { markRunDirActive, markRunDirDone } from './temp-cleanup.ts';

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
  /**
   * Isola le run dai plugin della persona (default true): vedi `RunIsolation`. Se l'elenco dei plugin non si
   * riesce a leggere la run non parte (si fallisce chiusi). `false` solo per i test con un CLI finto.
   */
  isolatePlugins?: boolean;
  /** Elenco degli id dei plugin installati (default: `claude plugin list --json`). Per i test. */
  listPlugins?: () => Promise<string[]>;
  /**
   * Server del browser (Playwright MCP locale, decisione 257) per le run la cui guardia ha il browser: restituisce il
   * comando del server, che l'esecutore scrive in un file di configurazione nella cartella della run e passa con
   * `--mcp-config` (si AGGIUNGE ai connettori della persona; niente `--strict-mcp-config`). Senza: nessun browser.
   * Per le tracce e gli screenshot `dir` è la cartella temporanea della run; un provider può usarne un'altra.
   */
  browserMcp?: (ctx: { dir: string; runId: string }) => BrowserMcpServer | null;
}

/** Definizione del server MCP del browser, nella forma del file `--mcp-config` di Claude Code. */
export interface BrowserMcpServer {
  command: string;
  args: string[];
  env?: Record<string, string>;
}

/** La policy della guardia prevede il browser? Illeggibile = no (nessun server in più). */
function runHasBrowser(request: ClaudeRunRequest): boolean {
  const file = request.actionGuard?.policyFile;
  if (!file) return false;
  try {
    const policy = JSON.parse(readFileSync(file, 'utf8')) as { browser?: unknown };
    return typeof policy.browser === 'object' && policy.browser !== null;
  } catch {
    return false;
  }
}

/**
 * Isolamento delle run dalle personalizzazioni della persona (plugin e hook), verificato dal vivo con Claude
 * Code 2.1.332 (decisione 68):
 * - `--setting-sources user` resta, perché senza la sorgente `user` spariscono anche i connettori di claude.ai
 *   (con `""`, `local`, `project`, `--restricted`, `CLAUDE_CODE_SAFE_MODE` i server MCP sono 0);
 * - `enabledPlugins: { <id>: false }` per ogni plugin installato e `syncClaudeAiPlugins: false` (i plugin
 *   "synced" di claude.ai): restano solo i 4 plugin interni di Claude Code, niente hook né server MCP di plugin;
 * - `disableAllHooks: true` NON si può usare: spegne anche l'hook della guardia (anche quelli di `--settings`);
 * - gli hook scritti in `~/.claude/settings.json` restano (stessa sorgente dei connettori): la guardia li affianca,
 *   e ogni chiamata di scrittura è verificata di nuovo da un hook PostToolUse con l'input davvero eseguito.
 */
export interface RunIsolation {
  syncClaudeAiPlugins: false;
  enabledPlugins: Record<string, false>;
}

/**
 * La run esegue una bozza approvata? Lo dice la policy della guardia (`draftId`): illeggibile = si assume di sì
 * (nel dubbio si rilegge l'elenco).
 */
function isExecutionRun(request: ClaudeRunRequest): boolean {
  const file = request.actionGuard?.policyFile;
  if (!file) return false;
  try {
    const policy = JSON.parse(readFileSync(file, 'utf8')) as { draftId?: unknown };
    return typeof policy.draftId === 'string' && policy.draftId.length > 0;
  } catch {
    return true;
  }
}

/** Plugin interni di Claude Code (`@builtin`) e sincronizzati da claude.ai (`@synced`): non si elencano. */
export function isolationFromPluginIds(ids: readonly string[]): RunIsolation {
  const enabledPlugins: Record<string, false> = {};
  for (const id of ids) if (!/@(builtin|synced)$/.test(id)) enabledPlugins[id] = false;
  return { syncClaudeAiPlugins: false, enabledPlugins };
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
  const hook = (mode: 'pre' | 'post' | 'start') => ({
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
      // l'input DAVVERO eseguito (dopo gli altri hook): la prova di esecuzione lo confronta con la chiamata approvata
      PostToolUse: [{ matcher: '*', hooks: [hook('post')] }],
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

/**
 * Strumenti integrati che una run può avere (`--tools`, elenco chiuso; decisione 572). Claude Code ne aggiunge altri a
 * ogni versione, e parecchi escono dalla run: `ListAgents` e `SendMessage` vedono e scrivono alle altre sessioni aperte
 * sul computer, `CronCreate`, `RemoteTrigger`, `Artifact`, `PublishPlugin` programmano lavori o pubblicano. Un elenco di
 * divieti resterebbe indietro; con questo ciò che non è scritto qui non esiste. Gli strumenti MCP non ne dipendono.
 */
const BUILTIN_TOOLS: readonly string[] = ['Read', 'Glob', 'Grep', 'ToolSearch'];
/** Solo per chi li ha concessi. Elencato qui, `WebFetch` lo usa l'agente stesso: le pagine lette restano tra le fonti. */
const BUILTIN_TOOLS_ON_GRANT: readonly string[] = ['WebSearch', 'WebFetch'];

/** Strumenti integrati della run: quelli di base e quelli concessi, meno i negati. */
export function builtinToolsFor(request: ClaudeRunRequest, options: LocalCliExecutorOptions = {}): string[] {
  const denied = new Set(deniedTools(request, options));
  return [
    ...BUILTIN_TOOLS,
    ...BUILTIN_TOOLS_ON_GRANT.filter((t) => request.allowedTools.includes(t)),
    // le skill servono solo se non sono spente
    ...(options.disableSlashCommands === false ? ['Skill'] : []),
  ].filter((t) => !denied.has(t));
}

/** Oltre questa lunghezza un elenco di strumenti si divide in più argomenti (il flag accetta più valori). */
const MAX_ARG_CHARS = 800;

function listArgs(flag: string, items: readonly string[]): string[] {
  const joined = items.join(',');
  if (joined.length <= MAX_ARG_CHARS) return [flag, joined];
  const out = [flag];
  let chunk: string[] = [];
  let len = 0;
  for (const item of items) {
    if (chunk.length > 0 && len + item.length + 1 > MAX_ARG_CHARS) {
      out.push(chunk.join(','));
      chunk = [];
      len = 0;
    }
    chunk.push(item);
    len += item.length + 1;
  }
  if (chunk.length > 0) out.push(chunk.join(','));
  return out;
}

/**
 * Lunghezza massima della riga di comando su Windows (`CreateProcess`): oltre, `spawn` fallisce con ENAMETOOLONG.
 * Gli elenchi degli strumenti di una run arrivano a 50.000-100.000 caratteri (ogni strumento che scrive o spende,
 * negato con tutti i nomi del suo server): per questo vanno nel file `--settings`, non sulla riga di comando.
 */
export const WINDOWS_COMMAND_LINE_MAX = 32_767;

/** Strumenti negati alla run: quelli sempre negati più quelli della richiesta, senza doppioni. */
function deniedTools(request: ClaudeRunRequest, options: LocalCliExecutorOptions): string[] {
  return [
    ...new Set([
      ...(options.disallowedTools ?? DEFAULT_DISALLOWED_TOOLS),
      ...(request.disallowedTools ?? []),
    ]),
  ];
}

/**
 * Impostazioni della run, scritte nel file passato con `--settings`: isolamento dai plugin, guardia delle azioni e
 * **permessi** (`allow` = strumenti concessi, `deny` = negati). Le regole sono le stesse di `--allowedTools` e
 * `--disallowedTools`, ma da file la riga di comando resta corta (ENAMETOOLONG su Windows, decisione 445).
 */
export function runSettings(
  request: ClaudeRunRequest,
  options: LocalCliExecutorOptions = {},
  isolation: RunIsolation | null = null,
): Record<string, unknown> {
  const allow = request.noTools ? [] : [...request.allowedTools];
  return {
    ...(isolation ?? {}),
    ...(request.actionGuard ? actionGuardSettings(request.actionGuard, options.guardCommand) : {}),
    permissions: { ...(allow.length > 0 ? { allow } : {}), deny: deniedTools(request, options) },
  };
}

/** Lunghezza della riga di comando che Windows riceverà (argomenti tra virgolette e separati da spazi). */
export function commandLineLength(file: string, args: readonly string[]): number {
  return [file, ...args].reduce((n, a) => n + a.length + 3, 0);
}

/**
 * File che sostituiscono i flag lunghi: il CLI li legge da disco, la riga di comando resta corta (il limite di
 * Windows è ~32.767 caratteri, ~8.191 con cmd.exe). Verificati con Claude Code 2.1.332: `--append-system-prompt-file`
 * e `--settings <file>` esistono. Con `settingsFile` gli elenchi degli strumenti stanno nel file (`runSettings`).
 */
export interface ClaudeArgFiles {
  systemPromptFile?: string;
  settingsFile?: string;
  /** Configurazione del server del browser (`--mcp-config`, in aggiunta ai server della persona). */
  mcpConfigFile?: string;
}

/**
 * Costruisce gli argomenti del CLI. Esportata per i test. Senza `files` il system prompt, le impostazioni e gli
 * elenchi degli strumenti sono in linea (solo per i test); `LocalCliExecutor` li passa sempre da file: con
 * `files.settingsFile` concessi e negati sono in quel file (`runSettings`) e sulla riga restano solo i divieti di
 * base, corti, come seconda difesa. Il prompt della run non è mai un argomento: va su stdin.
 */
export function buildClaudeArgs(
  request: ClaudeRunRequest,
  options: LocalCliExecutorOptions = {},
  isolation: RunIsolation | null = null,
  files: ClaudeArgFiles = {},
): string[] {
  const args = ['-p', '--output-format', 'stream-json', '--verbose', '--model', request.model];
  // testo mentre nasce (decisione 502): solo se qualcuno ascolta; gli eventi interi arrivano comunque
  if ((request as ClaudeLiveRequest).onLive) args.push('--include-partial-messages');
  // Modalità esplicita: una `defaultMode` permissiva nelle impostazioni personali (es. bypassPermissions)
  // non deve valere per le run degli agenti.
  args.push('--permission-mode', 'default');
  // Nessuno risponde ai permessi: ciò che non è consentito viene negato, senza attese (Claude Code ≥ 2.1.259).
  args.push('--permission-prompts', 'none');
  // Solo le impostazioni personali (servono per i server MCP e i connettori di claude.ai, che con "" spariscono):
  // le regole e gli hook di progetto e locali della cartella di lavoro non valgono per le run. Le regole
  // "consenti" personali non aggirano i divieti: deny vince su allow e la guardia nega ogni MCP non concesso.
  args.push('--setting-sources', 'user');
  const fromFile = files.settingsFile !== undefined;
  if (files.settingsFile) args.push('--settings', files.settingsFile);
  else if (request.actionGuard || isolation) {
    const settings = {
      ...(isolation ?? {}),
      ...(request.actionGuard ? actionGuardSettings(request.actionGuard, options.guardCommand) : {}),
    };
    args.push('--settings', JSON.stringify(settings));
  }
  if (files.mcpConfigFile && !request.noTools) args.push('--mcp-config', files.mcpConfigFile);
  if (options.disableSlashCommands !== false) args.push('--disable-slash-commands');
  if (request.systemPrompt.trim()) {
    const replace = request.systemPromptMode === 'replace';
    if (files.systemPromptFile)
      args.push(replace ? '--system-prompt-file' : '--append-system-prompt-file', files.systemPromptFile);
    else args.push(replace ? '--system-prompt' : '--append-system-prompt', request.systemPrompt);
  }
  if (request.noTools) {
    // nessuno strumento integrato e nessun server MCP (nessuna `--mcp-config`): restano i divieti e la guardia
    args.push('--tools', '', '--strict-mcp-config');
  } else {
    args.push('--tools', builtinToolsFor(request, options).join(','));
    if (!fromFile && request.allowedTools.length > 0)
      args.push(...listArgs('--allowedTools', request.allowedTools));
  }
  // da file: sulla riga solo i divieti di base (corti), il resto è in `permissions.deny` del file
  const denied = fromFile
    ? [...(options.disallowedTools ?? DEFAULT_DISALLOWED_TOOLS)]
    : deniedTools(request, options);
  if (denied.length > 0) args.push(...listArgs('--disallowedTools', denied));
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
    ) as NodeJS.ProcessEnv;
  }

  private capture(args: string[], timeoutMs = 15_000): Promise<{ code: number | null; stdout: string }> {
    return new Promise((resolve) => {
      let stdout = '';
      let child: ChildProcessWithoutNullStreams;
      try {
        const target = resolveSpawnTarget(this.command, [...this.baseArgs(), ...args]);
        child = spawn(target.file, target.args, {
          env: this.env(),
          windowsHide: true,
          windowsVerbatimArguments: target.windowsVerbatimArguments,
        });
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

  private pluginIsolation: { at: number; value: Promise<RunIsolation> } | null = null;

  /**
   * Plugin da spegnere nelle run (cache 10 minuti, ma prima di ogni run di esecuzione, quella che porta una bozza
   * approvata, l'elenco si rilegge: un plugin installato da poco non deve poter portare hook nella scrittura).
   * Se non si riesce a elencarli, errore: la run non parte.
   */
  private isolation(fresh = false): Promise<RunIsolation | null> {
    if (this.options.isolatePlugins === false) return Promise.resolve(null);
    const cached = this.pluginIsolation;
    if (!fresh && cached && Date.now() - cached.at < 10 * 60_000) return cached.value;
    const value = (async () => {
      const ids = this.options.listPlugins
        ? await this.options.listPlugins()
        : await this.installedPluginIds();
      return isolationFromPluginIds(ids);
    })();
    this.pluginIsolation = { at: Date.now(), value };
    value.catch(() => {
      if (this.pluginIsolation?.value === value) this.pluginIsolation = null;
    });
    return value;
  }

  private async installedPluginIds(): Promise<string[]> {
    const r = await this.capture(['plugin', 'list', '--json'], 90_000);
    if (r.code !== 0)
      throw new Error('impossibile isolare la run dai plugin: `claude plugin list --json` non riuscito');
    let parsed: unknown;
    try {
      parsed = JSON.parse(r.stdout);
    } catch {
      throw new Error("impossibile isolare la run dai plugin: l'elenco dei plugin non è leggibile");
    }
    if (!Array.isArray(parsed))
      throw new Error("impossibile isolare la run dai plugin: l'elenco dei plugin non è leggibile");
    return parsed
      .map((p) => (typeof p === 'object' && p !== null ? (p as { id?: unknown }).id : null))
      .filter((id): id is string => typeof id === 'string');
  }

  async *run(request: ClaudeRunRequest, signal?: AbortSignal): AsyncIterable<ClaudeStreamEvent> {
    const isolation = await this.isolation(isExecutionRun(request));
    // System prompt e impostazioni (guardia, plugin) passano da file temporanei, il prompt da stdin: nessun
    // argomento cresce con il contenuto della run. `mkdtemp` crea la cartella con permessi 0700 (su Windows dentro
    // %TEMP% del profilo, che eredita i permessi del solo utente); i file sono in sola lettura (0400: su Windows
    // l'attributo "sola lettura"): le impostazioni con la guardia non si modificano durante la run.
    const tmp = mkdtempSync(join(tmpdir(), 'hq-run-'));
    // run in corso: la pulizia all'avvio di un altro runtime nello stesso processo non la tocca
    markRunDirActive(tmp);
    const cleanup = () => {
      markRunDirDone(tmp);
      try {
        // Su Windows un file ancora aperto dal processo che si sta chiudendo dà EBUSY/EPERM: qualche tentativo.
        rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
      } catch {
        /* pulizia best effort: si riprova alla chiusura del processo */
      }
    };
    let child: ChildProcessWithoutNullStreams;
    try {
      const files: ClaudeArgFiles = {};
      if (request.systemPrompt.trim()) {
        files.systemPromptFile = join(tmp, 'system-prompt.txt');
        writeFileSync(files.systemPromptFile, request.systemPrompt, { encoding: 'utf8', mode: 0o400 });
      }
      // sempre: dentro ci sono anche gli strumenti concessi e negati (decisione 445)
      files.settingsFile = join(tmp, 'settings.json');
      writeFileSync(files.settingsFile, JSON.stringify(runSettings(request, this.options, isolation)), {
        encoding: 'utf8',
        mode: 0o400,
      });
      if (this.options.browserMcp && runHasBrowser(request)) {
        const server = this.options.browserMcp({ dir: tmp, runId: request.meta.runId });
        if (server) {
          files.mcpConfigFile = join(tmp, 'browser-mcp.json');
          writeFileSync(
            files.mcpConfigFile,
            JSON.stringify({ mcpServers: { [BROWSER_SERVER_NAME]: server } }),
            {
              encoding: 'utf8',
              mode: 0o400,
            },
          );
        }
      }
      const args = [...this.baseArgs(), ...buildClaudeArgs(request, this.options, isolation, files)];
      const target = resolveSpawnTarget(this.command, args);
      const length = commandLineLength(target.file, target.args);
      if (process.platform === 'win32' && length > WINDOWS_COMMAND_LINE_MAX)
        throw new Error(
          `comando di Claude Code troppo lungo per Windows (${length} caratteri, massimo ${WINDOWS_COMMAND_LINE_MAX}): run non avviata`,
        );
      child = spawn(target.file, target.args, {
        cwd: request.cwd,
        env: this.env(),
        windowsHide: true,
        windowsVerbatimArguments: target.windowsVerbatimArguments,
        // Gruppo di processi proprio (non su Windows), così lo Stop raggiunge anche i figli.
        detached: process.platform !== 'win32',
      });
    } catch (e) {
      cleanup();
      throw e;
    }

    const queue: ClaudeStreamEvent[] = [];
    let done = false;
    let failure: Error | null = null;
    let wake: (() => void) | null = null;
    const notify = () => {
      wake?.();
      wake = null;
    };

    const state = newParseState();
    const onLive = (request as ClaudeLiveRequest).onLive;
    const live = onLive
      ? (s: ClaudeLiveSignal) => {
          try {
            onLive(s);
          } catch {
            /* solo osservabilità */
          }
        }
      : undefined;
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
    child.stdin.on('error', (e: NodeJS.ErrnoException) => {
      // EPIPE: il processo si è chiuso prima di leggere tutto lo stdin; l'esito lo dice `close` (con lo stderr).
      // Su Windows la stessa chiusura si vede come `EOF` o `ECONNRESET`; anche dopo uno Stop è normale.
      if (killedBy || ['EPIPE', 'EOF', 'ERR_STREAM_DESTROYED', 'ECONNRESET'].includes(e.code ?? '')) return;
      if (!failure) failure = new Error(`scrittura del prompt su stdin non riuscita: ${e.message}`);
      killProcessTree(child);
    });
    child.stdin.end(request.prompt);

    const read = (line: string) => {
      for (const ev of parseStreamLine(line, state, live)) {
        if (ev.type === 'result') sawResult = true;
        queue.push(ev);
      }
      notify();
    };
    // Si divide solo su «a capo»: `readline` di Node spezza anche su U+2028 e U+2029, che nel JSON di una riga
    // possono stare dentro un testo, e il risultato andrebbe perso.
    let tail = '';
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      const lines = chunk.split('\n');
      lines[0] = tail + lines[0];
      tail = lines.pop() as string;
      for (const line of lines) read(line);
    });
    child.on('error', (e) => {
      failure = e;
      done = true;
      notify();
    });
    child.on('close', (code) => {
      // ultima riga senza «a capo»
      read(tail);
      tail = '';
      // Anche qui: se il consumatore ha smesso di leggere prima che il processo finisse, la pulizia del `finally`
      // può trovare i file ancora aperti (Windows).
      cleanup();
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
      cleanup();
    }
  }
}
