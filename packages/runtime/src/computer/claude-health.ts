import {
  claudeAccountLabel,
  type ExecFn,
  type HealthDeps,
  readClaudeAccount,
  resolveAuthLink,
} from '@hq/connectors/node';
import { accountStateLine, writeAccountState } from './account-state.ts';

export interface ClaudeHealthOptions {
  exec?: ExecFn | undefined;
  /** File con la riga per l'icona (`null` = non scriverlo). */
  stateFile: string | null;
  /** Controllo di ripiego (esecutore) se `claude auth status` stampa qualcosa che non si capisce. */
  fallbackStatus: () => Promise<{ installed: boolean; loggedIn: boolean }>;
  /** Scrive gli indirizzi "Autorizza" della persona (RPC `report_connector_auth_links`). */
  reportLinks: (
    workspaceId: string,
    deviceId: string,
    links: Array<{ serverName: string; connectorId: string | null; url: string | null }>,
  ) => Promise<unknown>;
}

/**
 * Spia di Claude con l'account (decisione 401) e indirizzi "Autorizza" dei connettori (decisione 404). Un solo
 * `claude auth status` per controllo: e-mail, piano e organizzazione (campi pubblici) diventano `accountLabel` della spia
 * `claude` e la riga dell'icona; l'id dell'organizzazione resta in memoria (serve solo a costruire gli indirizzi).
 */
export function createClaudeHealth(o: ClaudeHealthOptions): Pick<HealthDeps, 'claudeStatus' | 'onNeedsAuth'> {
  let orgId: string | null = null;
  return {
    claudeStatus: async () => {
      const read = await readClaudeAccount(o.exec);
      orgId = read.account?.orgId ?? null;
      if (o.stateFile) writeAccountState(o.stateFile, accountStateLine(read));
      if (!read.installed) return { installed: false, loggedIn: false };
      if (read.account)
        return {
          installed: true,
          loggedIn: read.account.loggedIn,
          accountLabel: claudeAccountLabel(read.account),
        };
      // output che non si capisce: non si conclude "scollegato", si ripiega sul controllo di sempre
      return o.fallbackStatus();
    },
    onNeedsAuth: async (servers, ctx) => {
      if (!ctx.deviceId) return;
      const links = [];
      for (const s of servers)
        links.push({
          serverName: s.serverName,
          connectorId: s.connectorId,
          url: await resolveAuthLink({
            serverName: s.serverName,
            orgId,
            ...(o.exec ? { exec: o.exec } : {}),
          }),
        });
      await o.reportLinks(ctx.workspaceId, ctx.deviceId, links);
    },
  };
}
