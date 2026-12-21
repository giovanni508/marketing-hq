import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';

/**
 * Aggiornamento dei connettori dall'icona (decisione 379). L'icona non parla con il database: crea un file segnale e il
 * computer, che lo controlla ogni pochi secondi, lo cancella e rifà il controllo dei connettori per tutte le agenzie
 * attive. Il file è vuoto: conta solo che esista (nessun dato, nessun segreto).
 */
export const REFRESH_SIGNAL_NAME = 'aggiorna-connettori';
/** Ogni quanto il computer guarda se c'è il file segnale. */
export const REFRESH_SIGNAL_EVERY_MS = 10_000;

/**
 * Percorso del file segnale: `HQ_REFRESH_SIGNAL_FILE` (lo imposta l'icona, che conosce la sua cartella dati), altrimenti
 * `%LOCALAPPDATA%\hq-lab\aggiorna-connettori` su Windows e `~/.hq-lab/aggiorna-connettori` altrove.
 */
export function defaultRefreshSignalPath(
  env: Record<string, string | undefined> = process.env,
  platform: NodeJS.Platform = process.platform,
  home: string = homedir(),
): string {
  const fromEnv = env.HQ_REFRESH_SIGNAL_FILE?.trim();
  if (fromEnv) return fromEnv;
  const local = env.LOCALAPPDATA?.trim();
  if (platform === 'win32' && local) return join(local, 'hq-lab', REFRESH_SIGNAL_NAME);
  return join(home, '.hq-lab', REFRESH_SIGNAL_NAME);
}

/** Filesystem minimo (iniettabile nei test). */
export interface SignalFs {
  exists: (path: string) => boolean;
  remove: (path: string) => void;
}

const realFs: SignalFs = {
  exists: (p) => existsSync(p),
  remove: (p) => rmSync(p, { force: true }),
};

/**
 * Funzione "consuma il segnale": true se il file c'era (e lo ha cancellato), false altrimenti. Un file che non si
 * riesce a cancellare conta come segnale una volta sola per esistenza: se resta lì lo si segnala di nuovo al giro
 * dopo, ma mai più di un controllo per giro.
 */
export function createRefreshSignal(
  path: string = defaultRefreshSignalPath(),
  fs: SignalFs = realFs,
): () => boolean {
  return () => {
    if (!fs.exists(path)) return false;
    try {
      fs.remove(path);
    } catch {
      // non cancellabile: si prova ancora al giro dopo
    }
    return true;
  };
}

/** Crea il file segnale (per `pnpm hq:computer aggiorna` e per i test; l'icona lo crea da sé in PowerShell). */
export function writeRefreshSignal(path: string = defaultRefreshSignalPath()): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, '', 'utf8');
}

export const HEALTH_EVERY_MIN_DEFAULT = 15;
export const HEALTH_EVERY_MIN_MIN = 5;
const HEALTH_EVERY_MIN_MAX = 24 * 60;

/**
 * Ogni quanti millisecondi il computer ricontrolla i connettori da solo (decisione 378): 15 minuti, oppure
 * `HQ_HEALTH_EVERY_MIN` di `.env.local` (minimo 5, massimo un giorno). Un valore non numerico vale il default.
 */
export function healthEveryMsFromEnv(env: Record<string, string | undefined> = process.env): number {
  const raw = env.HQ_HEALTH_EVERY_MIN?.trim();
  const n = raw ? Number(raw) : Number.NaN;
  const min = Number.isFinite(n)
    ? Math.min(Math.max(n, HEALTH_EVERY_MIN_MIN), HEALTH_EVERY_MIN_MAX)
    : HEALTH_EVERY_MIN_DEFAULT;
  return Math.round(min * 60_000);
}
