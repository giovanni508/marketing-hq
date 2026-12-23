import type { DiscoveryHints, RawGhlWork, RawServiceResult, RawWebResearch } from '@hq/core';
import type { ConnectorAvailability } from '../account-discovery/types.ts';

/** Ciò che si sa del cliente quando si cerca sul web. Solo dati dell'azienda. */
export interface WebQuery {
  name: string;
  website: string | null;
  city: string | null;
  /** L'indizio scritto dalla persona. */
  hint: string | null;
  services: readonly string[];
}

/** Chi fa la ricerca: `ClaudeClientResearcher` (Claude Code in sola lettura) o `FakeClientResearcher`. */
export interface ClientResearcher {
  /** Il connettore GoHighLevel di questo computer. Solleva `DiscoveryUnavailableError` se manca Claude Code. */
  ghlAvailability(): Promise<ConnectorAvailability>;
  /** Le Location che somigliano al cliente, se non ne ha una collegata. */
  searchLocations(hints: DiscoveryHints, signal: AbortSignal): Promise<RawServiceResult>;
  /** Il lavoro già fatto, solo nella Location collegata al cliente. */
  readGhl(input: { locationId: string }, signal: AbortSignal): Promise<RawGhlWork>;
  /** Dati pubblici dell'azienda. */
  searchWeb(query: WebQuery, signal: AbortSignal): Promise<RawWebResearch>;
}
