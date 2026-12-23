import {
  type DiscoveryHints,
  type RawGhlWork,
  type RawServiceResult,
  type RawWebResearch,
  SAMPLE_GHL_LOCATIONS,
  sampleGhlCalls,
  sampleWebResearch,
} from '@hq/core';
import type { ConnectorAvailability } from '../account-discovery/types.ts';
import type { ClientResearcher, WebQuery } from './types.ts';

export interface FakeClientResearcherOptions {
  ghl?: ConnectorAvailability;
  /** Attesa simulata di ogni passo (ms). */
  delayMs?: number;
  locations?: RawServiceResult;
  work?: (locationId: string) => RawGhlWork;
  web?: (query: WebQuery) => RawWebResearch;
}

/** Dati di esempio: nessun Claude, nessuna rete. Per la simulazione e le prove. */
export class FakeClientResearcher implements ClientResearcher {
  readonly seen: Array<{ step: 'locations' | 'ghl' | 'web'; input: unknown }> = [];
  private readonly o: FakeClientResearcherOptions;

  constructor(options: FakeClientResearcherOptions = {}) {
    this.o = options;
  }

  async ghlAvailability(): Promise<ConnectorAvailability> {
    return this.o.ghl ?? { state: 'connected', serverName: 'claude.ai CRM' };
  }

  async searchLocations(hints: DiscoveryHints, signal: AbortSignal): Promise<RawServiceResult> {
    this.seen.push({ step: 'locations', input: hints });
    await this.wait(signal);
    return this.o.locations ?? { status: 'ok', candidates: [...SAMPLE_GHL_LOCATIONS] };
  }

  async readGhl(input: { locationId: string }, signal: AbortSignal): Promise<RawGhlWork> {
    this.seen.push({ step: 'ghl', input });
    await this.wait(signal);
    return this.o.work?.(input.locationId) ?? { status: 'ok', calls: sampleGhlCalls('Location di esempio') };
  }

  async searchWeb(query: WebQuery, signal: AbortSignal): Promise<RawWebResearch> {
    this.seen.push({ step: 'web', input: query });
    await this.wait(signal);
    return this.o.web?.(query) ?? sampleWebResearch(query, query.hint);
  }

  private async wait(signal: AbortSignal): Promise<void> {
    if (!this.o.delayMs) return;
    await new Promise<void>((resolve, reject) => {
      const t = setTimeout(resolve, this.o.delayMs);
      signal.addEventListener(
        'abort',
        () => {
          clearTimeout(t);
          reject(new Error('ricerca interrotta'));
        },
        { once: true },
      );
    });
  }
}
