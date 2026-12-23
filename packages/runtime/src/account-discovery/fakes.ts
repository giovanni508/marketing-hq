import {
  type DiscoveryHints,
  type DiscoveryService,
  type RawCandidate,
  SAMPLE_GHL_LOCATIONS,
  SAMPLE_META_ACCOUNTS,
  sampleSocialResult,
} from '@hq/core';
import type { AccountSearcher, DiscoveryAvailability, RawServiceResult, RawSocialResult } from './types.ts';

export interface FakeAccountSearcherOptions {
  /** Stato dei connettori (default: tutti collegati). */
  availability?: Partial<DiscoveryAvailability>;
  /** Attesa simulata per servizio (ms). */
  delayMs?: number;
  ghl?: RawCandidate[];
  meta?: RawCandidate[];
  /** Esito diverso da `ok` per un servizio. */
  status?: Partial<Record<DiscoveryService, RawServiceResult['status']>>;
  /** Cosa trova nella Location (default: una pagina, un Instagram e due utenti dichiarati finti). */
  social?: (locationId: string) => RawSocialResult;
}

/** Cerca tra account di esempio: nessun Claude, nessuna rete. Per la simulazione e i test. */
export class FakeAccountSearcher implements AccountSearcher {
  readonly searched: Array<{ service: DiscoveryService; hints: DiscoveryHints }> = [];
  readonly socialSearched: string[] = [];
  private readonly o: FakeAccountSearcherOptions;

  constructor(options: FakeAccountSearcherOptions = {}) {
    this.o = options;
  }

  async availability(): Promise<DiscoveryAvailability> {
    return {
      ghl: { state: 'connected', serverName: 'claude.ai CRM' },
      meta: { state: 'connected', serverName: 'claude.ai META' },
      ...this.o.availability,
    };
  }

  async search(
    service: DiscoveryService,
    hints: DiscoveryHints,
    signal: AbortSignal,
  ): Promise<RawServiceResult> {
    this.searched.push({ service, hints });
    await this.wait(signal);
    const status = this.o.status?.[service] ?? 'ok';
    if (status !== 'ok') return { status, candidates: [] };
    return {
      status: 'ok',
      candidates:
        service === 'ghl'
          ? (this.o.ghl ?? [...SAMPLE_GHL_LOCATIONS])
          : (this.o.meta ?? [...SAMPLE_META_ACCOUNTS]),
    };
  }

  async searchSocial(input: { locationId: string }, signal: AbortSignal): Promise<RawSocialResult> {
    this.socialSearched.push(input.locationId);
    await this.wait(signal);
    return (this.o.social ?? sampleSocialResult)(input.locationId);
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
