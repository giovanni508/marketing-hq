import type { ClaudeCheck } from './claude-check.ts';
import { CLAUDE_INSTALL_URL } from './claude-check.ts';
import type { AppSettings } from './settings.ts';
import type { TrayAgency, TrayInput } from './tray-state.ts';

export interface AgencyInfo {
  id: string;
  slug: string;
  name: string;
  role: string;
}

export interface AgencyView extends AgencyInfo {
  /** Abilitata a mano su questo computer (decisioni 326-329). */
  enabled: boolean;
  driveConnected: boolean;
}

/** Il computer in esecuzione (`Computer` di `@hq/runtime`; nei test uno finto). */
export interface RunningComputer {
  start(): Promise<void>;
  stop(): void;
}

export interface SessionLike {
  user: { id: string; email?: string | null };
}

export interface ControllerDeps {
  /** La build ha una configurazione valida. Senza, l'app mostra solo l'errore. */
  configured: boolean;
  appUrl: string | null;
  settings: {
    read(): AppSettings;
    update(patch: Partial<Pick<AppSettings, 'autostart' | 'setupDone'>>): AppSettings;
  };
  local: { enabled(): string[]; enable(id: string): void; disable(id: string): void };
  auth: {
    whoami(): Promise<{ userId: string; email: string | null } | null>;
    restore(): Promise<SessionLike>;
    loginWithGoogle(options: { openUrl: (url: string) => void | Promise<void> }): Promise<SessionLike>;
    logout(): Promise<void>;
    stop(): void;
  };
  listAgencies(userId: string): Promise<AgencyInfo[]>;
  /** Costruisce il computer per la sessione (non lo avvia). */
  createComputer(
    session: SessionLike,
    hooks: { onHeartbeat: (workspaceId: string, at: Date) => void; onLog: (line: string) => void },
  ): Promise<RunningComputer>;
  hasDriveToken(workspaceId: string): Promise<boolean>;
  connectDrive(workspaceId: string, openUrl: (url: string) => void | Promise<void>): Promise<void>;
  disconnectDrive(workspaceId: string): Promise<void>;
  checkClaude(): Promise<ClaudeCheck>;
  openUrl(url: string): Promise<void>;
  now?: () => Date;
  log?: (line: string) => void;
}

/** Ciò che la finestra e la tray vedono: solo dati semplici, nessun segreto. */
export interface AppSnapshot {
  configured: boolean;
  appUrl: string | null;
  installUrl: string;
  claude: ClaudeCheck | null;
  user: { userId: string; email: string | null } | null;
  agencies: AgencyView[];
  running: boolean;
  lastHeartbeatAt: string | null;
  autostart: boolean;
  setupDone: boolean;
  /** Operazione in corso (per i pulsanti), o null. */
  busy: 'claude' | 'login' | 'drive' | 'agencies' | 'logout' | null;
  error: string | null;
}

function message(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/**
 * La logica dell'app, senza Electron: tiene lo stato, esegue le azioni della persona (controllo di Claude Code,
 * accesso con Google, agenzie, Drive) e fa partire e fermare il computer. Tutto ciò che tocca il sistema arriva da
 * `ControllerDeps`, quindi si prova con adattatori finti. Le azioni sono messe in fila: una alla volta.
 */
export class ComputerApp {
  private readonly d: ControllerDeps;
  private readonly listeners = new Set<() => void>();
  private chain: Promise<unknown> = Promise.resolve();
  private claude: ClaudeCheck | null = null;
  private user: { userId: string; email: string | null } | null = null;
  private agencies: AgencyInfo[] = [];
  private drive = new Map<string, boolean>();
  private computer: RunningComputer | null = null;
  private session: SessionLike | null = null;
  private running = false;
  private lastHeartbeat: Date | null = null;
  private busy: AppSnapshot['busy'] = null;
  private error: string | null = null;

  constructor(deps: ControllerDeps) {
    this.d = deps;
  }

  private now(): Date {
    return (this.d.now ?? (() => new Date()))();
  }

  private log(line: string): void {
    this.d.log?.(line);
  }

  /** Si registra per essere avvisati di ogni cambio di stato (tray e finestra). Restituisce la funzione per togliersi. */
  onChange(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private emit(): void {
    for (const fn of this.listeners) fn();
  }

  private serial<T>(busy: AppSnapshot['busy'], fn: () => Promise<T>): Promise<T> {
    const run = async () => {
      this.busy = busy;
      this.emit();
      try {
        return await fn();
      } finally {
        this.busy = null;
        this.emit();
      }
    };
    const next = this.chain.then(run, run);
    this.chain = next.catch(() => undefined);
    return next;
  }

  snapshot(): AppSnapshot {
    const settings = this.d.settings.read();
    const enabled = new Set(this.d.local.enabled());
    return {
      configured: this.d.configured,
      appUrl: this.d.appUrl,
      installUrl: CLAUDE_INSTALL_URL,
      claude: this.claude,
      user: this.user,
      agencies: this.agencies.map((a) => ({
        ...a,
        enabled: enabled.has(a.id),
        driveConnected: this.drive.get(a.id) === true,
      })),
      running: this.running,
      lastHeartbeatAt: this.lastHeartbeat?.toISOString() ?? null,
      autostart: settings.autostart,
      setupDone: settings.setupDone,
      busy: this.busy,
      error: this.error,
    };
  }

  /** Lo stato per la tray (stesse informazioni, con le date vere). */
  trayInput(): TrayInput {
    const s = this.snapshot();
    const agencies: TrayAgency[] = s.agencies.map((a) => ({
      id: a.id,
      name: a.name,
      enabled: a.enabled,
      driveConnected: a.driveConnected,
    }));
    return {
      configured: s.configured,
      email: s.user ? (s.user.email ?? s.user.userId) : null,
      agencies,
      running: s.running,
      lastHeartbeatAt: this.lastHeartbeat,
      claude: s.claude,
      autostart: s.autostart,
      now: this.now(),
      error: s.error,
    };
  }

  /** All'avvio dell'app: controlla Claude Code e, se c'è un accesso salvato, riparte. */
  async init(): Promise<void> {
    if (!this.d.configured) return;
    await Promise.all([this.refreshClaude(), this.resume()]);
  }

  /** Riprende l'accesso salvato nel portachiavi (senza aprire il browser). */
  private resume(): Promise<void> {
    return this.serial(null, async () => {
      const who = await this.d.auth.whoami().catch(() => null);
      if (!who) return;
      try {
        await this.enter(await this.d.auth.restore());
      } catch (e) {
        this.user = null;
        this.error = `Accesso scaduto: entra di nuovo con Google (${message(e)})`;
      }
    });
  }

  /** Controllo di Claude Code (installato, versione, collegato a un piano). */
  refreshClaude(): Promise<ClaudeCheck> {
    return this.serial('claude', async () => {
      this.claude = await this.d.checkClaude();
      return this.claude;
    });
  }

  /** "Entra con Google": browser di sistema, poi elenco delle agenzie. Nessuna agenzia si abilita da sola. */
  login(): Promise<void> {
    return this.serial('login', async () => {
      this.error = null;
      try {
        await this.d.auth.loginWithGoogle({ openUrl: (u) => this.d.openUrl(u) });
        await this.enter(await this.d.auth.restore());
      } catch (e) {
        this.error = message(e);
      }
    });
  }

  /** Dopo un accesso valido: legge chi sei e le agenzie, e fa partire il computer. */
  private async enter(session: SessionLike): Promise<void> {
    this.session = session;
    this.user = { userId: session.user.id, email: session.user.email ?? null };
    this.error = null;
    this.agencies = await this.d.listAgencies(session.user.id);
    await this.refreshDrive();
    await this.restartComputer();
  }

  private async refreshDrive(): Promise<void> {
    for (const a of this.agencies) this.drive.set(a.id, await this.d.hasDriveToken(a.id).catch(() => false));
  }

  /** Ferma e riavvia il computer con le agenzie abilitate ora (serve anche dopo un cambio di Drive). */
  private async restartComputer(): Promise<void> {
    this.computer?.stop();
    this.computer = null;
    this.running = false;
    if (!this.session || this.d.local.enabled().length === 0) return;
    try {
      this.computer = await this.d.createComputer(this.session, {
        onHeartbeat: (_ws, at) => {
          this.lastHeartbeat = at;
          this.emit();
        },
        onLog: (l) => this.log(l),
      });
      await this.computer.start();
      this.running = true;
    } catch (e) {
      this.error = `Il computer non è partito: ${message(e)}`;
    }
  }

  /** Interruttore di un'agenzia: ogni agenzia si abilita a mano (decisioni 326-329). */
  setAgency(workspaceId: string, enabled: boolean): Promise<void> {
    return this.serial('agencies', async () => {
      if (!this.agencies.some((a) => a.id === workspaceId)) return;
      if (enabled) this.d.local.enable(workspaceId);
      else this.d.local.disable(workspaceId);
      this.error = null;
      await this.restartComputer();
    });
  }

  connectDrive(workspaceId: string): Promise<void> {
    return this.serial('drive', async () => {
      const a = this.agencies.find((x) => x.id === workspaceId);
      if (!a) return;
      this.error = null;
      try {
        await this.d.connectDrive(workspaceId, (u) => this.d.openUrl(u));
        await this.refreshDrive();
        await this.restartComputer();
      } catch (e) {
        this.error = `Drive di ${a.name}: ${message(e)}`;
      }
    });
  }

  disconnectDrive(workspaceId: string): Promise<void> {
    return this.serial('drive', async () => {
      if (!this.agencies.some((x) => x.id === workspaceId)) return;
      await this.d.disconnectDrive(workspaceId);
      await this.refreshDrive();
      await this.restartComputer();
    });
  }

  /** Esci dall'account: ferma il computer e toglie la sessione dal portachiavi (le agenzie abilitate restano scelte). */
  logout(): Promise<void> {
    return this.serial('logout', async () => {
      this.computer?.stop();
      this.computer = null;
      this.running = false;
      await this.d.auth.logout();
      this.user = null;
      this.session = null;
      this.agencies = [];
      this.lastHeartbeat = null;
    });
  }

  setAutostart(enabled: boolean): AppSettings {
    const s = this.d.settings.update({ autostart: enabled });
    this.emit();
    return s;
  }

  /** La guida è finita: l'app resta nella tray. */
  finishSetup(): void {
    this.d.settings.update({ setupDone: true });
    this.emit();
  }

  openInstallPage(): Promise<void> {
    return this.d.openUrl(CLAUDE_INSTALL_URL);
  }

  openWebApp(): Promise<void> {
    return this.d.appUrl ? this.d.openUrl(this.d.appUrl) : Promise.resolve();
  }

  /** Chiusura dell'app: ferma il computer e l'aggiornamento della sessione. */
  async shutdown(): Promise<void> {
    await this.chain.catch(() => undefined);
    this.computer?.stop();
    this.computer = null;
    this.running = false;
    this.d.auth.stop();
  }
}
