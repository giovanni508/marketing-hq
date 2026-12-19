import type { CostEntry, CostRepository } from '@hq/core';

export class MemoryCostRepo implements CostRepository {
  entries: CostEntry[] = [];
  async record(input: Omit<CostEntry, 'id' | 'createdAt'>) {
    const e: CostEntry = { ...input, id: crypto.randomUUID(), createdAt: new Date().toISOString() };
    this.entries.push(e);
    return e;
  }
  async monthTotalEur(
    workspaceId: string,
    month: string,
    options?: { clientId?: string; service?: string; timeZone?: string },
  ) {
    return this.entries
      .filter(
        (e) =>
          e.workspaceId === workspaceId &&
          e.createdAt.slice(0, 7) === month &&
          (!options?.clientId || e.clientId === options.clientId) &&
          (!options?.service || e.service === options.service),
      )
      .reduce((s, e) => s + (e.costActualEur ?? e.costEstimatedEur), 0);
  }
}
