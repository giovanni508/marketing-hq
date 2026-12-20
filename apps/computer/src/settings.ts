import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { defaultConfigPath } from '@hq/runtime/computer';

/**
 * Preferenze dell'app (nessun segreto): partenza automatica e se la guida iniziale è stata completata. Stanno accanto
 * al file delle agenzie abilitate (`~/.hq-lab/computer.json`).
 */
export interface AppSettings {
  version: 1;
  /** Parte da sola all'accesso a Windows (default: sì). */
  autostart: boolean;
  /** La prima guida è stata completata almeno una volta. */
  setupDone: boolean;
}

export const DEFAULT_SETTINGS: AppSettings = { version: 1, autostart: true, setupDone: false };

/** Argomento con cui Windows rilancia l'app all'accesso: parte nella tray senza aprire la finestra. */
export const HIDDEN_ARG = '--nascosto';

export function defaultSettingsPath(): string {
  return join(dirname(defaultConfigPath()), 'computer-app.json');
}

export class SettingsStore {
  private readonly path: string;
  constructor(path: string = defaultSettingsPath()) {
    this.path = path;
  }

  read(): AppSettings {
    try {
      const raw = JSON.parse(readFileSync(this.path, 'utf8')) as Partial<AppSettings>;
      return {
        version: 1,
        autostart: typeof raw.autostart === 'boolean' ? raw.autostart : DEFAULT_SETTINGS.autostart,
        setupDone: raw.setupDone === true,
      };
    } catch {
      return { ...DEFAULT_SETTINGS };
    }
  }

  update(patch: Partial<Pick<AppSettings, 'autostart' | 'setupDone'>>): AppSettings {
    const next = { ...this.read(), ...patch };
    mkdirSync(dirname(this.path), { recursive: true });
    const tmp = `${this.path}.tmp`;
    writeFileSync(tmp, `${JSON.stringify(next, null, 2)}\n`, 'utf8');
    renameSync(tmp, this.path);
    return next;
  }
}

/** Opzioni di `app.setLoginItemSettings`. Solo Windows e macOS, e solo per l'app installata (non in sviluppo). */
export interface LoginItemOptions {
  openAtLogin: boolean;
  args: string[];
}

export function loginItemOptions(
  settings: Pick<AppSettings, 'autostart'>,
  env: { packaged: boolean; platform: NodeJS.Platform; disabled?: boolean },
): LoginItemOptions | null {
  // `disabled`: prove e CI (HQ_COMPUTER_NO_LOGIN_ITEM=1) non devono toccare il registro di Windows
  if (!env.packaged || env.disabled) return null;
  if (env.platform !== 'win32' && env.platform !== 'darwin') return null;
  return { openAtLogin: settings.autostart, args: settings.autostart ? [HIDDEN_ARG] : [] };
}

/** All'apertura la finestra si mostra se manca la guida o se l'app non è partita da sola all'accesso. */
export function shouldShowWindowAtStart(
  args: readonly string[],
  settings: Pick<AppSettings, 'setupDone'>,
): boolean {
  if (!settings.setupDone) return true;
  return !args.includes(HIDDEN_ARG);
}
