import { describe, expect, it } from 'vitest';
import type { ClaudeCheck } from '../src/claude-check.ts';
import {
  buildTrayMenu,
  formatAgo,
  type MenuSpec,
  type TrayInput,
  trayLevel,
  trayStatusLines,
  trayTooltip,
} from '../src/tray-state.ts';

const now = new Date('2026-03-01T10:00:00Z');
const okClaude: ClaudeCheck = { state: 'ok', version: '2.1.332', binary: 'claude', message: '' };

function input(over: Partial<TrayInput> = {}): TrayInput {
  return {
    configured: true,
    email: 'anna@example.it',
    agencies: [
      { id: 'a1', name: 'Sales Process', enabled: true, driveConnected: true },
      { id: 'a2', name: 'Altra Agenzia', enabled: false, driveConnected: false },
    ],
    running: true,
    lastHeartbeatAt: new Date(now.getTime() - 20_000),
    claude: okClaude,
    autostart: true,
    now,
    error: null,
    ...over,
  };
}

describe('stato della tray', () => {
  it('non collegato: grigio e invito ad aprire HQ Lab', () => {
    const i = input({ email: null, running: false, lastHeartbeatAt: null, agencies: [] });
    expect(trayLevel(i)).toBe('off');
    expect(trayStatusLines(i)[0]).toMatch(/Non collegato/);
  });

  it('collegato con tutto a posto: verde, con email, agenzie abilitate, battito e Claude Code', () => {
    const i = input();
    expect(trayLevel(i)).toBe('ok');
    const lines = trayStatusLines(i);
    expect(lines).toContain('Collegato come anna@example.it');
    expect(lines).toContain('Agenzie abilitate: Sales Process');
    expect(lines).toContain('Ultimo battito: adesso');
    expect(lines).toContain('Claude Code: trovato (2.1.332)');
  });

  it('giallo se manca Claude Code, il battito è vecchio, non ci sono agenzie abilitate o c è un errore', () => {
    expect(trayLevel(input({ claude: { ...okClaude, state: 'missing', version: null } }))).toBe('warn');
    expect(trayLevel(input({ lastHeartbeatAt: new Date(now.getTime() - 10 * 60_000) }))).toBe('warn');
    expect(
      trayLevel(input({ agencies: [{ id: 'a', name: 'A', enabled: false, driveConnected: false }] })),
    ).toBe('warn');
    expect(trayLevel(input({ error: 'sessione scaduta' }))).toBe('warn');
    expect(trayStatusLines(input({ claude: null }))).toContain('Claude Code: controllo in corso…');
  });

  it('senza configurazione dell installer lo dice e resta grigio', () => {
    const i = input({ configured: false });
    expect(trayLevel(i)).toBe('off');
    expect(trayStatusLines(i)[0]).toMatch(/non configurato/);
  });

  it('descrive i vari stati di Claude Code', () => {
    const line = (c: ClaudeCheck | null) =>
      trayStatusLines(input({ claude: c })).find((l) => l.startsWith('Claude Code'));
    expect(line({ ...okClaude, state: 'missing', version: null })).toBe('Claude Code: non trovato');
    expect(line({ ...okClaude, state: 'not_logged_in' })).toMatch(/non collegato al tuo piano/);
    expect(line({ ...okClaude, state: 'too_old' })).toMatch(/troppo vecchio/);
  });

  it('formatAgo: adesso, minuti, ore, giorni', () => {
    const ago = (s: number) => formatAgo(now, new Date(now.getTime() - s * 1000));
    expect(ago(10)).toBe('adesso');
    expect(ago(60)).toBe('1 minuto fa');
    expect(ago(5 * 60)).toBe('5 minuti fa');
    expect(ago(3600)).toBe('1 ora fa');
    expect(ago(3 * 3600)).toBe('3 ore fa');
    expect(ago(86400)).toBe('ieri');
    expect(ago(4 * 86400)).toBe('4 giorni fa');
  });

  it('la tooltip sta nei 127 caratteri di Windows', () => {
    expect(
      trayTooltip(
        input({
          agencies: Array.from({ length: 30 }, (_, i) => ({
            id: `${i}`,
            name: `Agenzia lunga ${i}`,
            enabled: true,
            driveConnected: false,
          })),
        }),
      ).length,
    ).toBeLessThanOrEqual(127);
  });
});

describe('menu della tray', () => {
  const labels = (specs: MenuSpec[]) => specs.map((s) => s.label ?? '---');

  it('ha Apri, Abilita agenzie, Collega Drive per agenzia, avvio con Windows ed Esci', () => {
    const menu = buildTrayMenu(input());
    const l = labels(menu);
    for (const want of [
      'Apri HQ Lab',
      'Abilita agenzie…',
      'Collega Drive per agenzia',
      'Avvia con Windows',
      'Esci',
    ])
      expect(l).toContain(want);
    expect(menu.at(-1)?.action).toEqual({ kind: 'quit' });
  });

  it('il sottomenu Drive elenca le agenzie; quelle non abilitate sono spente', () => {
    const drive = buildTrayMenu(input()).find((m) => m.label === 'Collega Drive per agenzia');
    expect(drive?.submenu?.map((s) => [s.label, s.enabled])).toEqual([
      ['Sales Process (collegato)', true],
      ['Altra Agenzia', false],
    ]);
    expect(drive?.submenu?.[0]?.action).toEqual({ kind: 'drive', workspaceId: 'a1' });
  });

  it('non collegato: Abilita agenzie e Drive sono spenti', () => {
    const menu = buildTrayMenu(input({ email: null, agencies: [] }));
    expect(menu.find((m) => m.label === 'Abilita agenzie…')?.enabled).toBe(false);
    expect(menu.find((m) => m.label === 'Collega Drive per agenzia')?.enabled).toBe(false);
  });

  it('la voce di partenza automatica è una casella e propone il valore opposto', () => {
    const on = buildTrayMenu(input({ autostart: true })).find((m) => m.type === 'checkbox');
    expect(on?.checked).toBe(true);
    expect(on?.action).toEqual({ kind: 'autostart', enabled: false });
    const off = buildTrayMenu(input({ autostart: false })).find((m) => m.type === 'checkbox');
    expect(off?.action).toEqual({ kind: 'autostart', enabled: true });
  });

  it('le righe di stato sono voci spente (non si possono cliccare)', () => {
    const menu = buildTrayMenu(input());
    expect(menu[0]?.enabled).toBe(false);
  });
});
