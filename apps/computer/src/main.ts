import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defaultExec } from '@hq/connectors/node';
import { SupabaseDataStore } from '@hq/db';
import { connectGoogleAccount, KeyringTokenStore } from '@hq/drive';
import {
  type AuthClientLike,
  ComputerAuth,
  ComputerConfigStore,
  createComputerService,
  createComputerSupabaseClient,
  DRIVE_CLIENT_MISSING_MESSAGE,
  KeyringSecretStore,
  MuapiGenerator,
  openSystemUrl,
  resolveDriveClient,
} from '@hq/runtime/computer';
import {
  app,
  BrowserWindow,
  ipcMain,
  Menu,
  type MenuItemConstructorOptions,
  nativeImage,
  Tray,
} from 'electron';
import { type AppConfig, appConfigFromEnv, parseAppConfigFile } from './build-config.ts';
import { checkClaude } from './claude-check.ts';
import { ComputerApp, type ControllerDeps } from './controller.ts';
import { renderIcon } from './icons.ts';
import { handleAction } from './ipc.ts';
import { packagedExecutorOptions, resourcePaths } from './paths.ts';
import { runSelfTest } from './self-test.ts';
import { loginItemOptions, SettingsStore, shouldShowWindowAtStart } from './settings.ts';
import { buildTrayMenu, type MenuAction, type MenuSpec, trayLevel, trayTooltip } from './tray-state.ts';

const here = dirname(fileURLToPath(import.meta.url));
const packaged = app.isPackaged;
const REPO_ROOT = join(here, '..', '..', '..');
const resourcesPath = packaged ? process.resourcesPath : null;
const paths = resourcePaths({ resourcesPath, repoRoot: REPO_ROOT });
const GUARD_SCRIPT = join(here, 'guard.mjs');

/** `--self-test=<file>`: prova l'installazione e scrive il risultato nel file, poi esce (senza rete né account). */
const selfTestArg = process.argv.find((a) => a.startsWith('--self-test='));

/** HQ_CLAUDE_BIN scelto dalla persona (prima che l'app ne imposti uno trovato da sé). */
const userClaudeBin = process.env.HQ_CLAUDE_BIN;

function logLine(line: string): void {
  // solo nel registro del processo (visibile lanciando l'app da terminale): nessun dato dei clienti, nessun segreto
  process.stderr.write(`[hq] ${line}\n`);
}

function loadConfig(): { config: AppConfig | null; problem: string | null } {
  try {
    if (resourcesPath) {
      const file = join(resourcesPath, 'config.json');
      if (!existsSync(file)) return { config: null, problem: 'config.json non trovato nel pacchetto' };
      return { config: parseAppConfigFile(readFileSync(file, 'utf8')), problem: null };
    }
    // sviluppo (`pnpm --filter @hq/computer start`): stesse variabili di `.env.local` alla radice del repository
    const envFile = join(REPO_ROOT, '.env.local');
    if (existsSync(envFile)) process.loadEnvFile(envFile);
    return { config: appConfigFromEnv(process.env), problem: null };
  } catch (e) {
    return { config: null, problem: (e as Error).message };
  }
}

async function main(): Promise<void> {
  if (process.platform === 'win32') app.setAppUserModelId('it.hqlab.computer');

  if (selfTestArg) {
    await app.whenReady();
    const out = selfTestArg.slice('--self-test='.length);
    const result = await runSelfTest({
      execPath: process.execPath,
      guardScript: GUARD_SCRIPT,
      agentsDir: paths.agentsDir,
      playbooksDir: paths.playbooksDir,
      keyringProbe: async () => {
        const { Entry } = await import('@napi-rs/keyring');
        const v = new Entry('hq-lab-selftest', 'probe').getPassword();
        return `modulo caricato (voce di prova ${v === null ? 'assente' : 'presente'})`;
      },
    });
    writeFileSync(out, `${JSON.stringify(result, null, 2)}\n`, 'utf8');
    app.exit(result.ok ? 0 : 1);
    return;
  }

  if (!app.requestSingleInstanceLock()) {
    app.exit(0);
    return;
  }

  const { config, problem } = loadConfig();
  const settings = new SettingsStore();
  const local = new ComputerConfigStore();

  // --- collegamenti al sistema (reali: in produzione; nei test del controller sono finti)
  let deps: ControllerDeps;
  if (config) {
    const client = createComputerSupabaseClient({ url: config.supabaseUrl, anonKey: config.supabaseAnonKey });
    const secrets = await KeyringSecretStore.system();
    const driveTokens = await KeyringTokenStore.system();
    const auth = new ComputerAuth(client.auth as unknown as AuthClientLike, secrets);
    const oauth = () => ({ clientId: config.googleClientId, clientSecret: config.googleClientSecret });
    deps = {
      configured: true,
      appUrl: config.appUrl,
      settings,
      local,
      auth,
      listAgencies: async (userId) => {
        const store = new SupabaseDataStore(client, userId);
        return (await store.workspaces.listMine()).map((w) => ({
          id: w.id,
          slug: w.slug,
          name: w.name,
          role: w.role,
        }));
      },
      createComputer: async (session, hooks) => {
        const service = await createComputerService({
          client,
          store: new SupabaseDataStore(client, session.user.id),
          userId: session.user.id,
          local,
          secrets,
          driveTokens,
          oauth,
          paths,
          appVersion: app.getVersion(),
          ...(packaged
            ? {
                executor: packagedExecutorOptions({
                  execPath: process.execPath,
                  guardScript: GUARD_SCRIPT,
                }),
              }
            : {}),
          driveHint: 'collega Drive dal menu di HQ Lab',
          media: new MuapiGenerator(),
          onLog: hooks.onLog,
          onHeartbeat: (b) => hooks.onHeartbeat(b.workspaceId, b.at),
        });
        for (const p of service.manifestProblems) hooks.onLog(`manifest non valido: ${JSON.stringify(p)}`);
        return service.computer;
      },
      hasDriveToken: async (id) => (await driveTokens.load(id)) !== null,
      connectDrive: async (id, openUrl) => {
        // il client Google dell'agenzia (configurato dal Capo) vale più di quello della build: un token si rinnova solo
        // con il client che l'ha emesso, quindi collegamento e uso devono scegliere nello stesso modo
        const session = await auth.restore();
        const resolved = await resolveDriveClient({
          store: new SupabaseDataStore(client, session.user.id),
          workspaceId: id,
          fallback: oauth,
          onLog: logLine,
        });
        if (!resolved) throw new Error(DRIVE_CLIENT_MISSING_MESSAGE);
        await connectGoogleAccount({ ...resolved.oauth, tokenStore: driveTokens, account: id, openUrl });
      },
      disconnectDrive: (id) => driveTokens.clear(id),
      checkClaude: async () => {
        const c = await checkClaude({
          exec: defaultExec,
          env: { ...process.env, HQ_CLAUDE_BIN: userClaudeBin },
          platform: process.platform,
          home: homedir(),
          exists: existsSync,
        });
        // un Claude Code trovato fuori dal PATH diventa l'eseguibile di tutto il computer (stesso `HQ_CLAUDE_BIN` del repository)
        if (c.binary && c.binary !== 'claude') process.env.HQ_CLAUDE_BIN = c.binary;
        else if (userClaudeBin === undefined) delete process.env.HQ_CLAUDE_BIN;
        return c;
      },
      openUrl: (u) => openSystemUrl(u),
      log: logLine,
    };
  } else {
    const msg = problem ?? 'configurazione mancante';
    const notConfigured = () => Promise.reject(new Error(msg));
    deps = {
      configured: false,
      appUrl: null,
      settings,
      local,
      auth: {
        whoami: async () => null,
        restore: notConfigured,
        loginWithGoogle: notConfigured,
        logout: async () => undefined,
        stop: () => undefined,
      },
      listAgencies: async () => [],
      createComputer: notConfigured,
      hasDriveToken: async () => false,
      connectDrive: notConfigured,
      disconnectDrive: async () => undefined,
      checkClaude: async () =>
        checkClaude({
          exec: defaultExec,
          env: process.env,
          platform: process.platform,
          home: homedir(),
          exists: existsSync,
        }),
      openUrl: (u) => openSystemUrl(u),
      log: logLine,
    };
    logLine(`configurazione non valida: ${msg}`);
  }

  const computerApp = new ComputerApp(deps);

  // --- finestra della guida
  let win: BrowserWindow | null = null;
  let quitting = false;
  const showWindow = (): void => {
    if (win && !win.isDestroyed()) {
      if (win.isMinimized()) win.restore();
      win.show();
      win.focus();
      return;
    }
    win = new BrowserWindow({
      width: 560,
      height: 720,
      title: 'HQ Lab Computer',
      icon: nativeImage.createFromBuffer(renderIcon(256)),
      autoHideMenuBar: true,
      webPreferences: {
        preload: join(here, 'preload.cjs'),
        contextIsolation: true,
        sandbox: true,
        nodeIntegration: false,
      },
    });
    win.setMenu(null);
    const wc = win.webContents;
    wc.on('will-navigate', (e) => e.preventDefault());
    wc.setWindowOpenHandler(() => ({ action: 'deny' }));
    void win.loadFile(join(here, 'ui', 'index.html'));
    // chiudere la finestra non ferma il computer: resta nella tray
    win.on('close', (e) => {
      if (quitting) return;
      e.preventDefault();
      win?.hide();
    });
    win.on('closed', () => {
      win = null;
    });
  };

  ipcMain.handle('hq:state', (e) => {
    if (!trustedSender(e.senderFrame?.url)) throw new Error('mittente non fidato');
    return computerApp.snapshot();
  });
  ipcMain.handle('hq:action', async (e, name: unknown, arg: unknown) => {
    if (!trustedSender(e.senderFrame?.url)) throw new Error('mittente non fidato');
    await handleAction(computerApp, name, arg);
    return computerApp.snapshot();
  });
  function trustedSender(url: string | undefined): boolean {
    return typeof url === 'string' && url.startsWith('file:') && url.endsWith('/ui/index.html');
  }

  // --- tray
  const icons = new Map<string, Electron.NativeImage>();
  const iconFor = (level: 'off' | 'warn' | 'ok') => {
    let img = icons.get(level);
    if (!img) {
      img = nativeImage.createEmpty();
      img.addRepresentation({ scaleFactor: 1, buffer: renderIcon(16, level) });
      img.addRepresentation({ scaleFactor: 2, buffer: renderIcon(32, level) });
      icons.set(level, img);
    }
    return img;
  };
  const tray = new Tray(iconFor('off'));
  tray.on('click', showWindow);

  const runAction = (a: MenuAction): void => {
    if (a.kind === 'open' || a.kind === 'agencies') showWindow();
    else if (a.kind === 'drive') void computerApp.connectDrive(a.workspaceId);
    else if (a.kind === 'autostart') computerApp.setAutostart(a.enabled);
    else if (a.kind === 'quit') {
      app.quit();
    }
  };
  const toTemplate = (specs: MenuSpec[]): MenuItemConstructorOptions[] =>
    specs.map((s) => {
      const item: MenuItemConstructorOptions = {};
      if (s.type) item.type = s.type;
      if (s.label !== undefined) item.label = s.label;
      if (s.enabled !== undefined) item.enabled = s.enabled;
      if (s.checked !== undefined) item.checked = s.checked;
      if (s.submenu) item.submenu = toTemplate(s.submenu);
      const action = s.action;
      if (action) item.click = () => runAction(action);
      return item;
    });

  let appliedAutostart: boolean | null = null;
  const applyLoginItem = (autostart: boolean): void => {
    if (appliedAutostart === autostart) return;
    const o = loginItemOptions(
      { autostart },
      { packaged, platform: process.platform, disabled: process.env.HQ_COMPUTER_NO_LOGIN_ITEM === '1' },
    );
    if (o) app.setLoginItemSettings(o);
    appliedAutostart = autostart;
  };

  const refresh = (): void => {
    const input = computerApp.trayInput();
    tray.setImage(iconFor(trayLevel(input)));
    tray.setToolTip(trayTooltip(input));
    tray.setContextMenu(Menu.buildFromTemplate(toTemplate(buildTrayMenu(input))));
    applyLoginItem(input.autostart);
    if (win && !win.isDestroyed()) win.webContents.send('hq:state', computerApp.snapshot());
  };
  computerApp.onChange(refresh);
  refresh();
  setInterval(refresh, 30_000).unref();
  // Claude Code può essere installato o collegato mentre l'app è aperta: si ricontrolla ogni 5 minuti
  setInterval(() => void computerApp.refreshClaude().catch(() => undefined), 5 * 60_000).unref();

  app.on('second-instance', showWindow);
  app.on('window-all-closed', () => {
    /* resta nella tray */
  });
  app.on('before-quit', (e) => {
    if (quitting) return;
    e.preventDefault();
    quitting = true;
    void computerApp.shutdown().finally(() => app.exit(0));
  });

  if (shouldShowWindowAtStart(process.argv, settings.read()) || !config) showWindow();
  await computerApp.init();
  refresh();
}

app
  .whenReady()
  .then(main)
  .catch((e: unknown) => {
    process.stderr.write(`${(e as Error).message}\n`);
    app.exit(1);
  });
