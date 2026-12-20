import type { ComputerApp } from './controller.ts';

/** Azioni che la finestra può chiedere. Argomenti sempre controllati: id di agenzia presenti, booleani veri. */
export async function handleAction(app: ComputerApp, name: unknown, arg: unknown): Promise<unknown> {
  const snap = app.snapshot();
  const agencyId = (): string | null =>
    typeof arg === 'string' && snap.agencies.some((a) => a.id === arg) ? arg : null;
  switch (name) {
    case 'check-claude':
      return app.refreshClaude();
    case 'open-install':
      return app.openInstallPage();
    case 'login':
      return app.login();
    case 'logout':
      return app.logout();
    case 'set-agency': {
      const a = arg as { id?: unknown; enabled?: unknown } | null;
      const id = typeof a?.id === 'string' && snap.agencies.some((x) => x.id === a.id) ? a.id : null;
      if (!id || typeof a?.enabled !== 'boolean') throw new Error('richiesta non valida');
      return app.setAgency(id, a.enabled);
    }
    case 'connect-drive': {
      const id = agencyId();
      if (!id) throw new Error('agenzia non valida');
      return app.connectDrive(id);
    }
    case 'disconnect-drive': {
      const id = agencyId();
      if (!id) throw new Error('agenzia non valida');
      return app.disconnectDrive(id);
    }
    case 'set-autostart':
      if (typeof arg !== 'boolean') throw new Error('richiesta non valida');
      return app.setAutostart(arg);
    case 'open-web':
      return app.openWebApp();
    case 'finish':
      return app.finishSetup();
    default:
      throw new Error('azione sconosciuta');
  }
}
