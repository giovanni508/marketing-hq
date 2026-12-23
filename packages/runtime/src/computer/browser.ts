import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { homedir, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import {
  BROWSER_CAPABILITY,
  type BrowserMcpServer,
  type BrowserRunSupport,
  type DriveClient,
} from '@hq/core';
import { writeAgentOutput } from '@hq/drive';

/**
 * Browser degli agenti sul computer (B10, decisioni 257-258, docs/BROWSER.md): Playwright MCP locale con il profilo
 * della persona per quell'agenzia. NIENTE viene scaricato o installato da qui: se manca il pacchetto, il browser
 * (Edge o Chrome già sul computer) o il profilo, la capacità `browser` non si dichiara e `browserGuide` dice cosa fare.
 */

export type BrowserChannel = 'msedge' | 'chrome';

export interface BrowserEnvironment {
  platform: NodeJS.Platform;
  env: Record<string, string | undefined>;
  home: string;
  exists: (path: string) => boolean;
  /** Percorso dell'avvio di Playwright MCP (`cli.js`) se il pacchetto è installato, altrimenti null. */
  playwrightCli: () => string | null;
}

/** Cartella del pacchetto `@playwright/mcp` come la trova Node da questo sorgente (nessun `npx`, nessuna rete). */
export function resolvePlaywrightMcpCli(): string | null {
  try {
    const require = createRequire(import.meta.url);
    const pkgFile = require.resolve('@playwright/mcp/package.json');
    const pkg = JSON.parse(readFileSync(pkgFile, 'utf8')) as { bin?: string | Record<string, string> };
    const bin =
      typeof pkg.bin === 'string'
        ? pkg.bin
        : (pkg.bin?.['playwright-mcp'] ?? Object.values(pkg.bin ?? {})[0]);
    const cli = bin ? join(dirname(pkgFile), bin) : join(dirname(pkgFile), 'cli.js');
    return existsSync(cli) ? cli : null;
  } catch {
    return null;
  }
}

export function systemEnvironment(): BrowserEnvironment {
  return {
    platform: process.platform,
    env: process.env,
    home: homedir(),
    exists: existsSync,
    playwrightCli: resolvePlaywrightMcpCli,
  };
}

/** Cartella del profilo della persona per quell'agenzia (mai condivisa tra agenzie, mai nel DB). */
export function browserProfileDir(
  workspaceId: string,
  e: Pick<BrowserEnvironment, 'platform' | 'env' | 'home'> = systemEnvironment(),
): string {
  const safe = workspaceId.replace(/[^A-Za-z0-9_-]/g, '_');
  if (e.platform === 'win32')
    return join(e.env.LOCALAPPDATA ?? join(e.home, 'AppData', 'Local'), 'hq-lab', 'browser', safe);
  if (e.platform === 'darwin')
    return join(e.home, 'Library', 'Application Support', 'hq-lab', 'browser', safe);
  return join(e.env.XDG_DATA_HOME ?? join(e.home, '.local', 'share'), 'hq-lab', 'browser', safe);
}

/** Edge (preferito su Windows) o Chrome già installati: percorso dell'eseguibile, mai un download. */
export function findBrowser(
  e: BrowserEnvironment = systemEnvironment(),
): { channel: BrowserChannel; path: string } | null {
  const pf = [e.env.PROGRAMFILES, e.env['PROGRAMFILES(X86)'], e.env.LOCALAPPDATA].filter((x): x is string =>
    Boolean(x),
  );
  const candidates: Array<{ channel: BrowserChannel; path: string }> =
    e.platform === 'win32'
      ? [
          ...pf.map((p) => ({
            channel: 'msedge' as const,
            path: join(p, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
          })),
          ...pf.map((p) => ({
            channel: 'chrome' as const,
            path: join(p, 'Google', 'Chrome', 'Application', 'chrome.exe'),
          })),
        ]
      : e.platform === 'darwin'
        ? [
            { channel: 'msedge', path: '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge' },
            { channel: 'chrome', path: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' },
          ]
        : [
            { channel: 'msedge', path: '/usr/bin/microsoft-edge' },
            { channel: 'chrome', path: '/usr/bin/google-chrome' },
            { channel: 'chrome', path: '/usr/bin/google-chrome-stable' },
          ];
  return candidates.find((c) => e.exists(c.path)) ?? null;
}

export interface BrowserDetection {
  /** Pacchetto, browser e profilo ci sono: il computer dichiara la capacità `browser`. */
  available: boolean;
  /** Cosa manca, in una frase per la persona (vuoto se `available`). */
  missing: string[];
  cli: string | null;
  browser: { channel: BrowserChannel; path: string } | null;
  profileDir: string;
  profileExists: boolean;
}

export function detectBrowser(
  workspaceId: string,
  e: BrowserEnvironment = systemEnvironment(),
): BrowserDetection {
  const cli = e.playwrightCli();
  const browser = findBrowser(e);
  const profileDir = browserProfileDir(workspaceId, e);
  const profileExists = e.exists(profileDir);
  const missing: string[] = [];
  if (!cli) missing.push('il pacchetto Playwright MCP (@playwright/mcp) non è installato');
  if (!browser) missing.push('non trovo Microsoft Edge né Google Chrome');
  if (!profileExists)
    missing.push('manca il profilo del browser per questa agenzia (pnpm hq:computer browser apri <dominio>)');
  return { available: missing.length === 0, missing, cli, browser, profileDir, profileExists };
}

/** Frase per la persona: cosa installare o fare perché gli agenti possano usare il browser. Non installa nulla. */
export function browserGuide(d: BrowserDetection): string {
  if (d.available) return 'Il browser degli agenti è pronto su questo computer.';
  return [
    `Il browser degli agenti non è ancora pronto su questo computer: ${d.missing.join('; ')}.`,
    'Cosa fare (HQ Lab non installa nulla da solo):',
    ...(d.cli
      ? []
      : [
          '1. Installa Playwright MCP nel progetto: pnpm --filter @hq/runtime add @playwright/mcp (poi pnpm install).',
        ]),
    ...(d.browser ? [] : ['2. Installa Microsoft Edge (già presente su Windows 11) o Google Chrome.']),
    ...(d.profileExists
      ? []
      : [
          '3. Crea il profilo e fai tu gli accessi: pnpm hq:computer browser apri <dominio>, entra nel sito (password e codici li scrivi solo tu), poi chiudi la finestra.',
        ]),
    'Finché manca qualcosa, le automazioni che usano il browser vanno avanti senza e te lo dicono.',
  ].join('\n');
}

/** Dentro la cartella degli screenshot, l'unica che Playwright MCP fa leggere al browser: i file da caricare. */
const UPLOADS = 'da-caricare';

/** Cartella degli screenshot di una run (fuori dalla cartella della run, che si cancella alla fine). */
export function browserShotsDir(runId: string, root = join(tmpdir(), 'hq-browser-shots')): string {
  return join(root, runId.replace(/[^A-Za-z0-9_-]/g, '_'));
}

/**
 * Server del browser per una run: `node cli.js --browser msedge --user-data-dir <profilo> --output-dir <screenshot>`.
 * Finestra visibile (non `--headless`: la persona vede cosa succede), nessuna estensione. I NOMI DEI FLAG vanno
 * verificati sulla versione installata di Playwright MCP.
 */
export function browserMcpServer(
  d: Pick<BrowserDetection, 'cli' | 'browser' | 'profileDir'>,
  runId: string,
  shotsRoot?: string,
): BrowserMcpServer | null {
  if (!d.cli || !d.browser) return null;
  const out = browserShotsDir(runId, shotsRoot);
  mkdirSync(out, { recursive: true });
  return {
    command: process.execPath,
    args: [d.cli, '--browser', d.browser.channel, '--user-data-dir', d.profileDir, '--output-dir', out],
  };
}

/** Provider di `LocalCliExecutorOptions.browserMcp` per un'agenzia (rilegge il computer a ogni run). */
export function browserMcpProvider(workspaceId: string, e?: BrowserEnvironment, shotsRoot?: string) {
  return ({ runId }: { dir: string; runId: string }): BrowserMcpServer | null =>
    browserMcpServer(detectBrowser(workspaceId, e), runId, shotsRoot);
}

const IMAGE = /\.(png|jpe?g)$/i;
const MAX_SHOT_BYTES = 8 * 1024 * 1024;

/**
 * Supporto al browser per il Runner di un'agenzia: `available` dalla rilevazione; gli screenshot di una run si
 * leggono una volta e si cancellano dal computer, poi vanno nella cartella Drive del cliente
 * (`99_Archivio/Browser/AAAA-MM`, come ogni file: non passano da Supabase).
 */
export function createBrowserSupport(options: {
  workspaceId: string;
  drive: DriveClient | null;
  detection?: BrowserDetection;
  env?: BrowserEnvironment;
  shotsRoot?: string;
}): BrowserRunSupport {
  const d = options.detection ?? detectBrowser(options.workspaceId, options.env);
  const support: BrowserRunSupport = {
    available: d.available,
    missing: browserGuide(d),
  };
  const drive = options.drive;
  const uploads = (runId: string) => join(browserShotsDir(runId, options.shotsRoot), UPLOADS);
  if (d.available)
    support.files = {
      async put(runId, name, data) {
        const dir = uploads(runId);
        mkdirSync(dir, { recursive: true });
        const path = join(dir, name.replace(/[<>:"/\\|?*]/g, '_'));
        writeFileSync(path, data);
        // barre in avanti: il percorso passa da un JSON scritto dall'agente e la guardia lo vuole identico
        return path.replaceAll('\\', '/');
      },
      async clear(runId) {
        rmSync(uploads(runId), { force: true, recursive: true, maxRetries: 5, retryDelay: 100 });
      },
    };
  if (d.available)
    support.shots = {
      async collect(runId) {
        const dir = browserShotsDir(runId, options.shotsRoot);
        if (!existsSync(dir)) return [];
        const out: Array<{ name: string; data: Uint8Array }> = [];
        for (const name of readdirSync(dir).sort()) {
          if (name === UPLOADS) continue; // servono fino alla fine della run
          const file = join(dir, name);
          // senza Drive gli screenshot non si consegnano a nessuno: si cancellano comunque dal computer
          if (drive && IMAGE.test(name)) {
            const data = readFileSync(file);
            if (data.byteLength <= MAX_SHOT_BYTES) out.push({ name, data: new Uint8Array(data) });
          }
          rmSync(file, { force: true, recursive: true });
        }
        return out;
      },
      async save(i) {
        if (!drive) throw new Error('Drive del cliente non collegato: screenshot non salvato');
        const ext = /\.jpe?g$/i.test(i.name) ? 'jpg' : 'png';
        const { link } = await writeAgentOutput(
          { drive },
          {
            workspaceId: i.workspaceId,
            clientId: i.clientId,
            rootFolderId: i.rootFolderId,
            agentSlug: i.agentSlug,
            title: i.name.replace(/\.[^.]+$/, ''),
            content: i.data,
            folder: '99_Archivio/Browser',
            monthly: true,
            extension: ext,
            runId: i.runId,
            date: i.date,
          },
        );
        return { name: link.name, url: link.url };
      },
    };
  return support;
}

/** Capacità da dichiarare: `browser` solo se tutto è pronto. */
export function browserCapabilities(d: Pick<BrowserDetection, 'available'>): string[] {
  return d.available ? [BROWSER_CAPABILITY] : [];
}

/**
 * `pnpm hq:computer browser apri <dominio>`: apre il browser VERO della persona (finestra visibile) sul profilo
 * dell'agenzia, perché faccia lei gli accessi. Non usa Playwright e non scrive nulla nel profilo.
 */
export function openBrowserProfile(
  d: Pick<BrowserDetection, 'browser' | 'profileDir'>,
  domain: string,
  spawnFn: typeof spawn = spawn,
): { ok: boolean; message: string } {
  if (!d.browser) return { ok: false, message: 'Non trovo Microsoft Edge né Google Chrome: installane uno.' };
  if (!/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(domain))
    return { ok: false, message: 'Indica un dominio, es. business.facebook.com' };
  mkdirSync(d.profileDir, { recursive: true });
  const child = spawnFn(
    d.browser.path,
    [`--user-data-dir=${d.profileDir}`, '--no-first-run', `https://${domain}/`],
    {
      detached: true,
      stdio: 'ignore',
      windowsHide: false,
    },
  );
  child.unref();
  return {
    ok: true,
    message: `Ho aperto ${domain} nel profilo del browser di questa agenzia. Accedi tu (password e codici), poi chiudi la finestra: le run non possono partire con il profilo aperto.`,
  };
}
