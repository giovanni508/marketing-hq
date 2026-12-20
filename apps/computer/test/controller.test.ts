import { describe, expect, it } from 'vitest';
import type { ClaudeCheck } from '../src/claude-check.ts';
import {
  type AgencyInfo,
  ComputerApp,
  type ControllerDeps,
  type RunningComputer,
} from '../src/controller.ts';
import { handleAction } from '../src/ipc.ts';
import type { AppSettings } from '../src/settings.ts';

const AGENCIES: AgencyInfo[] = [
  { id: 'a1', slug: 'sales', name: 'Sales Process', role: 'capo' },
  { id: 'a2', slug: 'altra', name: 'Altra Agenzia', role: 'manager' },
];
const OK: ClaudeCheck = { state: 'ok', version: '2.1.332', binary: 'claude', message: 'pronto' };

function setup(over: Partial<ControllerDeps> = {}) {
  const log = {
    opened: [] as string[],
    started: 0,
    stopped: 0,
    enabledAtStart: [] as string[][],
    driveConnected: [] as string[],
    loggedOut: 0,
    hooks: null as null | { onHeartbeat: (w: string, at: Date) => void },
  };
  let settings: AppSettings = { version: 1, autostart: true, setupDone: false };
  const enabled = new Set<string>();
  const tokens = new Set<string>();
  let saved: { userId: string; email: string | null } | null = null;
  const deps: ControllerDeps = {
    configured: true,
    appUrl: 'https://hq.example.it',
    settings: {
      read: () => settings,
      update: (p) => {
        settings = { ...settings, ...p };
        return settings;
      },
    },
    local: {
      enabled: () => [...enabled],
      enable: (id) => void enabled.add(id),
      disable: (id) => void enabled.delete(id),
    },
    auth: {
      whoami: async () => saved,
      restore: async () => ({ user: { id: 'u1', email: 'anna@example.it' } }),
      loginWithGoogle: async ({ openUrl }) => {
        await openUrl('https://accounts.google.test/auth');
        saved = { userId: 'u1', email: 'anna@example.it' };
        return { user: { id: 'u1', email: 'anna@example.it' } };
      },
      logout: async () => {
        log.loggedOut++;
        saved = null;
      },
      stop: () => undefined,
    },
    listAgencies: async () => AGENCIES,
    createComputer: async (_s, hooks) => {
      log.hooks = hooks;
      const c: RunningComputer = {
        start: async () => {
          log.started++;
          log.enabledAtStart.push([...enabled].sort());
        },
        stop: () => {
          log.stopped++;
        },
      };
      return c;
    },
    hasDriveToken: async (id) => tokens.has(id),
    connectDrive: async (id, openUrl) => {
      await openUrl('https://accounts.google.test/drive');
      tokens.add(id);
      log.driveConnected.push(id);
    },
    disconnectDrive: async (id) => void tokens.delete(id),
    checkClaude: async () => OK,
    openUrl: async (u) => void log.opened.push(u),
    now: () => new Date('2026-03-01T10:00:00Z'),
    ...over,
  };
  return {
    app: new ComputerApp(deps),
    log,
    enabled,
    tokens,
    deps,
    setSaved: (s: typeof saved) => (saved = s),
  };
}

describe('app del computer (controller con adattatori finti)', () => {
  it('all avvio senza accesso salvato controlla solo Claude Code e non avvia il computer', async () => {
    const { app, log } = setup();
    await app.init();
    const s = app.snapshot();
    expect(s.claude?.state).toBe('ok');
    expect(s.user).toBeNull();
    expect(s.running).toBe(false);
    expect(log.started).toBe(0);
  });

  it('Entra con Google: apre il browser di sistema, mostra le agenzie ma NON ne abilita nessuna', async () => {
    const { app, log, enabled } = setup();
    await app.init();
    await app.login();
    const s = app.snapshot();
    expect(log.opened).toEqual(['https://accounts.google.test/auth']);
    expect(s.user?.email).toBe('anna@example.it');
    expect(s.agencies.map((a) => [a.id, a.enabled])).toEqual([
      ['a1', false],
      ['a2', false],
    ]);
    expect(enabled.size).toBe(0);
    expect(log.started).toBe(0); // niente agenzie abilitate: il computer non parte
    expect(s.running).toBe(false);
  });

  it('abilitare un agenzia fa partire il computer solo per quella; disabilitarla lo ferma', async () => {
    const { app, log } = setup();
    await app.login();
    await app.setAgency('a1', true);
    expect(log.started).toBe(1);
    expect(log.enabledAtStart[0]).toEqual(['a1']);
    expect(app.snapshot().running).toBe(true);
    await app.setAgency('a2', true);
    expect(log.enabledAtStart[1]).toEqual(['a1', 'a2']);
    await app.setAgency('a1', false);
    await app.setAgency('a2', false);
    expect(app.snapshot().running).toBe(false);
    expect(log.stopped).toBe(log.started);
  });

  it('un agenzia che non è tra le tue non si abilita', async () => {
    const { app, enabled, log } = setup();
    await app.login();
    await app.setAgency('altrui', true);
    expect(enabled.size).toBe(0);
    expect(log.started).toBe(0);
  });

  it('Collega Drive: per agenzia, e il computer riparte per prendere il nuovo collegamento', async () => {
    const { app, log } = setup();
    await app.login();
    await app.setAgency('a1', true);
    await app.connectDrive('a1');
    expect(log.driveConnected).toEqual(['a1']);
    expect(log.opened).toContain('https://accounts.google.test/drive');
    const s = app.snapshot();
    expect(s.agencies.find((a) => a.id === 'a1')?.driveConnected).toBe(true);
    expect(s.agencies.find((a) => a.id === 'a2')?.driveConnected).toBe(false);
    expect(log.started).toBe(2);
    await app.disconnectDrive('a1');
    expect(app.snapshot().agencies[0]?.driveConnected).toBe(false);
  });

  it('un errore di Drive si mostra e non ferma il resto', async () => {
    const { app } = setup({
      connectDrive: async () => {
        throw new Error('consenso negato');
      },
    });
    await app.login();
    await app.setAgency('a1', true);
    await app.connectDrive('a1');
    expect(app.snapshot().error).toMatch(/Sales Process.*consenso negato/);
    expect(app.snapshot().running).toBe(true);
  });

  it('accesso rifiutato (finestra chiusa, tempo scaduto): errore leggibile, nessuna sessione', async () => {
    const { app } = setup({
      auth: {
        whoami: async () => null,
        restore: async () => {
          throw new Error('no');
        },
        loginWithGoogle: async () => {
          throw new Error('tempo scaduto: accesso non completato');
        },
        logout: async () => undefined,
        stop: () => undefined,
      },
    });
    await app.login();
    expect(app.snapshot().user).toBeNull();
    expect(app.snapshot().error).toMatch(/tempo scaduto/);
  });

  it('con una sessione salvata riparte da sola con le agenzie già abilitate', async () => {
    const { app, log, enabled, setSaved } = setup();
    setSaved({ userId: 'u1', email: 'anna@example.it' });
    enabled.add('a2');
    await app.init();
    expect(app.snapshot().user?.email).toBe('anna@example.it');
    expect(log.enabledAtStart).toEqual([['a2']]);
    expect(app.snapshot().running).toBe(true);
  });

  it('sessione scaduta: chiede di entrare di nuovo, senza partire', async () => {
    const { app, log, setSaved } = setup({
      auth: {
        whoami: async () => ({ userId: 'u1', email: 'anna@example.it' }),
        restore: async () => {
          throw new Error('token revocato');
        },
        loginWithGoogle: async () => ({ user: { id: 'u1' } }),
        logout: async () => undefined,
        stop: () => undefined,
      },
    });
    setSaved({ userId: 'u1', email: 'anna@example.it' });
    await app.init();
    expect(app.snapshot().user).toBeNull();
    expect(app.snapshot().error).toMatch(/Accesso scaduto/);
    expect(log.started).toBe(0);
  });

  it('il battito arriva allo stato e alla tray', async () => {
    const { app, log } = setup();
    await app.login();
    await app.setAgency('a1', true);
    log.hooks?.onHeartbeat('a1', new Date('2026-03-01T09:59:40Z'));
    expect(app.snapshot().lastHeartbeatAt).toBe('2026-03-01T09:59:40.000Z');
    const t = app.trayInput();
    expect(t.email).toBe('anna@example.it');
    expect(t.lastHeartbeatAt?.toISOString()).toBe('2026-03-01T09:59:40.000Z');
    expect(t.agencies.find((a) => a.id === 'a1')?.enabled).toBe(true);
  });

  it('esci dall account: ferma il computer e toglie la sessione, le agenzie scelte restano scelte', async () => {
    const { app, log, enabled } = setup();
    await app.login();
    await app.setAgency('a1', true);
    await app.logout();
    expect(log.loggedOut).toBe(1);
    expect(app.snapshot().user).toBeNull();
    expect(app.snapshot().running).toBe(false);
    expect(enabled.has('a1')).toBe(true);
  });

  it('senza configurazione dell installer non fa nulla e lo dice', async () => {
    const { app, log } = setup({ configured: false });
    await app.init();
    expect(app.snapshot().configured).toBe(false);
    expect(app.snapshot().claude).toBeNull();
    expect(log.started).toBe(0);
  });

  it('la partenza automatica si cambia dalle preferenze e avvisa chi ascolta', () => {
    const { app } = setup();
    let n = 0;
    const off = app.onChange(() => n++);
    expect(app.setAutostart(false).autostart).toBe(false);
    expect(app.snapshot().autostart).toBe(false);
    off();
    app.setAutostart(true);
    expect(n).toBe(1);
  });

  it('i link: pagina di installazione di Claude Code e app web, solo quelli', async () => {
    const { app, log } = setup();
    await app.openInstallPage();
    await app.openWebApp();
    expect(log.opened).toEqual(['https://code.claude.com/docs/en/setup', 'https://hq.example.it']);
  });

  it('shutdown ferma il computer', async () => {
    const { app, log } = setup();
    await app.login();
    await app.setAgency('a1', true);
    await app.shutdown();
    expect(log.stopped).toBeGreaterThan(0);
    expect(app.snapshot().running).toBe(false);
  });
});

describe('azioni della finestra (ponte IPC)', () => {
  it('accetta solo azioni con nome e argomenti controllati', async () => {
    const { app, enabled } = setup();
    await app.login();
    await expect(handleAction(app, 'rm -rf', null)).rejects.toThrow(/sconosciuta/);
    await expect(handleAction(app, 'set-agency', { id: 'altrui', enabled: true })).rejects.toThrow(
      /non valida/,
    );
    await expect(handleAction(app, 'set-agency', { id: 'a1', enabled: 'si' })).rejects.toThrow(/non valida/);
    await expect(handleAction(app, 'connect-drive', 'altrui')).rejects.toThrow(/non valida/);
    await expect(handleAction(app, 'set-autostart', 'si')).rejects.toThrow(/non valida/);
    expect(enabled.size).toBe(0);
    await handleAction(app, 'set-agency', { id: 'a1', enabled: true });
    expect([...enabled]).toEqual(['a1']);
  });
});
