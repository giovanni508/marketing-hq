import { mkdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import type { ClaudeAccount } from '@hq/connectors';

/**
 * File di stato per l'icona (decisione 407): una sola riga di testo con l'account Claude di questo PC, per esempio
 * `Claude: ada@studio.example (Pro)`. Contiene solo e-mail e piano (campi pubblici di `claude auth status`): mai token,
 * mai altro. Lo scrive il computer a ogni controllo dei connettori; l'icona (PowerShell) lo legge quando si apre il menu.
 */
export const ACCOUNT_STATE_NAME = 'claude-account.txt';

/** `HQ_ACCOUNT_STATE_FILE` (lo imposta l'icona), altrimenti `%LOCALAPPDATA%\hq-lab\claude-account.txt` o `~/.hq-lab/claude-account.txt`. */
export function defaultAccountStatePath(
  env: Record<string, string | undefined> = process.env,
  platform: NodeJS.Platform = process.platform,
  home: string = homedir(),
): string {
  const fromEnv = env.HQ_ACCOUNT_STATE_FILE?.trim();
  if (fromEnv) return fromEnv;
  const local = env.LOCALAPPDATA?.trim();
  if (platform === 'win32' && local) return join(local, 'hq-lab', ACCOUNT_STATE_NAME);
  return join(home, '.hq-lab', ACCOUNT_STATE_NAME);
}

/** La riga per l'icona. `account` null = non si è riusciti a leggerlo. */
export function accountStateLine(read: { installed: boolean; account: ClaudeAccount | null }): string {
  if (!read.installed) return 'Claude: Claude Code non è installato';
  if (!read.account) return 'Claude: account non leggibile';
  if (!read.account.loggedIn) return 'Claude: non collegato a nessun account';
  const who = read.account.email ?? 'account collegato';
  const plan = read.account.plan
    ? read.account.plan.charAt(0).toUpperCase() + read.account.plan.slice(1)
    : null;
  return plan ? `Claude: ${who} (${plan})` : `Claude: ${who}`;
}

export interface AccountStateFs {
  write: (path: string, text: string) => void;
}

const realFs: AccountStateFs = {
  write: (p, t) => {
    mkdirSync(dirname(p), { recursive: true });
    writeFileSync(p, t, 'utf8');
  },
};

/** Scrive la riga; un errore di scrittura non deve fermare il controllo dei connettori. */
export function writeAccountState(path: string, line: string, fs: AccountStateFs = realFs): boolean {
  try {
    fs.write(path, `${line}\n`);
    return true;
  } catch {
    return false;
  }
}
