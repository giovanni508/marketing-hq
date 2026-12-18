import type { MemoryEntry, MemoryRepository } from '@hq/core';

/**
 * `MemoryRepository` + elenco delle voci scadute ancora attive (serve all'archiviazione periodica).
 * Richiesta di estensione del contratto: vedi report.
 */
export interface ExpirableMemoryRepository extends MemoryRepository {
  listExpiredActive(workspaceId: string, now: Date): Promise<MemoryEntry[]>;
}
