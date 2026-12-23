import type { DiscoveryHints, DiscoveryService, RawServiceResult, RawSocialResult } from '@hq/core';

export type { RawServiceResult, RawSocialResult };

/** Stato di un connettore su questo computer, da `claude mcp list`. */
export interface ConnectorAvailability {
  state: 'connected' | 'not_connected' | 'needs_auth' | 'error';
  /** Nome del server MCP come lo mostra Claude Code (es. "claude.ai CRM"); null se non c'è. */
  serverName: string | null;
  /** Meta raggiunto dal server Higgsfield (`meta_ads_read`) invece che dal connettore ufficiale. */
  viaHiggsfield?: boolean;
}

export type DiscoveryAvailability = Record<DiscoveryService, ConnectorAvailability>;

/** Claude Code assente o senza accesso: la ricerca non può partire per nessun servizio. */
export class DiscoveryUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DiscoveryUnavailableError';
  }
}

/** Chi cerca gli account: `ClaudeAccountSearcher` (Claude Code in sola lettura) o `FakeAccountSearcher`. */
export interface AccountSearcher {
  /** Quali connettori ci sono su questo computer. Solleva `DiscoveryUnavailableError` se manca Claude Code. */
  availability(): Promise<DiscoveryAvailability>;
  search(service: DiscoveryService, hints: DiscoveryHints, signal: AbortSignal): Promise<RawServiceResult>;
  /** Account del pianificatore social e utenti, solo nella Location già agganciata al cliente (decisione 563). */
  searchSocial(input: { locationId: string }, signal: AbortSignal): Promise<RawSocialResult>;
}
