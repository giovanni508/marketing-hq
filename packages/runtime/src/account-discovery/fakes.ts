import {
  type DiscoveryHints,
  type DiscoveryService,
  type RawCandidate,
  SAMPLE_GHL_LOCATIONS,
  SAMPLE_META_ACCOUNTS,
} from '@hq/core';
import type { AccountSearcher, DiscoveryAvailability, RawServiceResult } from './types.ts';

export interface FakeAccountSearcherOptions {
  /** Stato dei connettori (default: tutti collegati). */
  availability?: Partial<DiscoveryAvailability>;
  /** Attesa simulata per servizio (ms). */
  delayMs?: number;
  ghl?: RawCandidate[];
  meta?: RawCandidate[];
  /** Esito diverso da `ok` per un servizio. */
  status?: Partial<Record<DiscoveryService, RawServiceResult['status']>>;
}

/** Cerca tra account di esempio: nessun Claude, nessuna rete. Per la simulazione e i test. */
export class FakeAccountSearcher implements AccountSearcher {
  readonly searched: Array<{ service: DiscoveryService; hints: DiscoveryHints }> = [];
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
    if (this.o.delayMs)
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
}
