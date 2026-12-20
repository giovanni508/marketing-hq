import { type DeviceInventoryRepository, type Id, INVENTORY_REPORT_MINUTES } from '@hq/core';
import type { InventorySnapshot } from './collect.ts';

export interface InventoryTarget {
  deviceId: Id;
  workspaceId: Id;
  /** Repository `inventory` dello store della persona (la sessione decide chi scrive: RLS e trigger). */
  inventory: Pick<DeviceInventoryRepository, 'report'>;
  /** Riduce la fotografia a ciò che quell'agenzia può vedere (default: tutto). */
  scope?: (snapshot: InventorySnapshot) => InventorySnapshot;
}

export interface InventoryReporterOptions {
  collect: () => Promise<InventorySnapshot>;
  targets: () => InventoryTarget[];
  intervalMs?: number;
  onError?: (error: unknown, target?: InventoryTarget) => void;
}

/**
 * Riporta l'inventario all'avvio e ogni 30 minuti (decisione 252): una lettura per giro, una scrittura per ogni riga
 * `devices` (una per agenzia): ogni agenzia riceve la propria riga e nulla di un'altra.
 */
export class InventoryReporter {
  private readonly o: InventoryReporterOptions;
  private timer: ReturnType<typeof setInterval> | null = null;
  constructor(options: InventoryReporterOptions) {
    this.o = options;
  }

  async reportNow(): Promise<number> {
    let snapshot: InventorySnapshot;
    try {
      snapshot = await this.o.collect();
    } catch (e) {
      this.o.onError?.(e);
      return 0;
    }
    let done = 0;
    for (const t of this.o.targets()) {
      try {
        await t.inventory.report({ deviceId: t.deviceId, ...(t.scope ? t.scope(snapshot) : snapshot) });
        done++;
      } catch (e) {
        this.o.onError?.(e, t);
      }
    }
    return done;
  }

  start(): void {
    if (this.timer) return;
    void this.reportNow();
    this.timer = setInterval(
      () => void this.reportNow(),
      this.o.intervalMs ?? INVENTORY_REPORT_MINUTES * 60_000,
    );
    this.timer.unref?.();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }
}
