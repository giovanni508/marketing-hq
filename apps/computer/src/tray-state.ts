import type { ClaudeCheck } from './claude-check.ts';

export interface TrayAgency {
  id: string;
  name: string;
  enabled: boolean;
  /** Google Drive collegato per questa agenzia. */
  driveConnected: boolean;
}

/** Tutto ciò che serve per scrivere lo stato nella tray (nessun segreto). */
export interface TrayInput {
  /** L'installer ha una configurazione valida. */
  configured: boolean;
  email: string | null;
  agencies: readonly TrayAgency[];
  /** Il computer sta lavorando (Worker accesi). */
  running: boolean;
  lastHeartbeatAt: Date | null;
  claude: ClaudeCheck | null;
  autostart: boolean;
  now: Date;
  /** Ultimo errore da mostrare (es. sessione scaduta). */
  error: string | null;
}

export type TrayLevel = 'off' | 'warn' | 'ok';

/** "adesso", "3 minuti fa", "2 ore fa", "ieri"... per l'ultimo battito. */
export function formatAgo(now: Date, then: Date): string {
  const s = Math.max(0, Math.round((now.getTime() - then.getTime()) / 1000));
  if (s < 45) return 'adesso';
  const m = Math.round(s / 60);
  if (m < 60) return m === 1 ? '1 minuto fa' : `${m} minuti fa`;
  const h = Math.round(m / 60);
  if (h < 24) return h === 1 ? '1 ora fa' : `${h} ore fa`;
  const d = Math.round(h / 24);
  return d === 1 ? 'ieri' : `${d} giorni fa`;
}

export function enabledAgencies(input: Pick<TrayInput, 'agencies'>): TrayAgency[] {
  return input.agencies.filter((a) => a.enabled);
}

/** Verde: collegato, con Claude Code pronto, almeno un'agenzia e battito recente. Grigio: non collegato. Giallo: il resto. */
export function trayLevel(input: TrayInput): TrayLevel {
  if (!input.configured || !input.email) return 'off';
  const claudeOk = input.claude?.state === 'ok';
  const fresh =
    input.lastHeartbeatAt !== null && input.now.getTime() - input.lastHeartbeatAt.getTime() < 3 * 60_000;
  if (input.running && claudeOk && enabledAgencies(input).length > 0 && fresh && !input.error) return 'ok';
  return 'warn';
}

function claudeLine(c: ClaudeCheck | null): string {
  if (!c) return 'Claude Code: controllo in corso…';
  if (c.state === 'ok') return `Claude Code: trovato (${c.version})`;
  if (c.state === 'not_logged_in') return 'Claude Code: trovato, ma non collegato al tuo piano';
  if (c.state === 'too_old') return `Claude Code: ${c.version} troppo vecchio`;
  if (c.state === 'unreadable') return 'Claude Code: versione non riconosciuta';
  return 'Claude Code: non trovato';
}

/** Le righe di stato mostrate in cima al menu e nella tooltip. */
export function trayStatusLines(input: TrayInput): string[] {
  const lines: string[] = [];
  if (!input.configured) return ['Installer non configurato: scarica di nuovo HQ Lab Computer'];
  lines.push(input.email ? `Collegato come ${input.email}` : 'Non collegato: apri HQ Lab per entrare');
  if (input.email) {
    const on = enabledAgencies(input);
    lines.push(
      on.length === 0
        ? 'Nessuna agenzia abilitata'
        : `Agenzie abilitate: ${on.map((a) => a.name).join(', ')}`,
    );
    lines.push(
      input.lastHeartbeatAt
        ? `Ultimo battito: ${formatAgo(input.now, input.lastHeartbeatAt)}`
        : input.running
          ? 'Ultimo battito: in attesa'
          : 'Computer fermo',
    );
  }
  lines.push(claudeLine(input.claude));
  if (input.error) lines.push(`Attenzione: ${input.error}`);
  return lines;
}

export function trayTooltip(input: TrayInput): string {
  const head = input.email ? 'HQ Lab Computer' : 'HQ Lab Computer (non collegato)';
  return [head, ...trayStatusLines(input)].join('\n').slice(0, 127);
}

/** Descrizione neutra di una voce di menu: `main.ts` la traduce in `MenuItem` di Electron. */
export interface MenuSpec {
  type?: 'normal' | 'separator' | 'checkbox';
  label?: string;
  enabled?: boolean;
  checked?: boolean;
  /** Azione da eseguire al clic (vedi `MenuAction`). */
  action?: MenuAction;
  submenu?: MenuSpec[];
}

export type MenuAction =
  | { kind: 'open' }
  | { kind: 'agencies' }
  | { kind: 'drive'; workspaceId: string }
  | { kind: 'autostart'; enabled: boolean }
  | { kind: 'quit' };

export function buildTrayMenu(input: TrayInput): MenuSpec[] {
  const items: MenuSpec[] = trayStatusLines(input).map((label) => ({ label, enabled: false }));
  items.push({ type: 'separator' });
  items.push({ label: 'Apri HQ Lab', action: { kind: 'open' } });
  const signedIn = input.configured && input.email !== null;
  items.push({ label: 'Abilita agenzie…', enabled: signedIn, action: { kind: 'agencies' } });
  items.push({
    label: 'Collega Drive per agenzia',
    enabled: signedIn && input.agencies.length > 0,
    submenu: input.agencies.map((a) => ({
      label: `${a.name}${a.driveConnected ? ' (collegato)' : ''}`,
      enabled: a.enabled,
      action: { kind: 'drive', workspaceId: a.id } as MenuAction,
    })),
  });
  items.push({ type: 'separator' });
  items.push({
    type: 'checkbox',
    label: 'Avvia con Windows',
    checked: input.autostart,
    action: { kind: 'autostart', enabled: !input.autostart },
  });
  items.push({ label: 'Esci', action: { kind: 'quit' } });
  return items;
}
