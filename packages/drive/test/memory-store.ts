import { randomUUID } from 'node:crypto';
import type { DriveFileEntry, DriveFolder, HqEvent } from '@hq/core';
import type { DriveStore } from '../src/index.ts';

/** DataStore minimo in memoria per i test del modulo Drive. */
export class MemoryDriveStore implements DriveStore {
  folders: DriveFolder[] = [];
  files: DriveFileEntry[] = [];

  async listDriveFolders(clientId: string) {
    return this.folders.filter((f) => f.clientId === clientId);
  }

  async upsertDriveFolders(rows: Array<Omit<DriveFolder, 'id' | 'createdAt'>>) {
    return rows.map((r) => {
      const i = this.folders.findIndex((f) => f.clientId === r.clientId && f.logicalPath === r.logicalPath);
      const row: DriveFolder = {
        ...r,
        id: this.folders[i]?.id ?? randomUUID(),
        createdAt: this.folders[i]?.createdAt ?? new Date().toISOString(),
      };
      if (i >= 0) this.folders[i] = row;
      else this.folders.push(row);
      return row;
    });
  }

  async listDriveFiles(clientId: string, options?: { logicalPathPrefix?: string; since?: string }) {
    return this.files.filter(
      (f) =>
        f.clientId === clientId &&
        (!options?.logicalPathPrefix || f.logicalPath.startsWith(options.logicalPathPrefix)) &&
        (!options?.since || f.modifiedAt > options.since),
    );
  }

  async upsertDriveFiles(rows: Array<Omit<DriveFileEntry, 'id' | 'indexedAt'>>) {
    for (const r of rows) {
      const i = this.files.findIndex((f) => f.clientId === r.clientId && f.driveFileId === r.driveFileId);
      const row: DriveFileEntry = {
        ...r,
        id: this.files[i]?.id ?? randomUUID(),
        indexedAt: new Date().toISOString(),
      };
      if (i >= 0) this.files[i] = row;
      else this.files.push(row);
    }
    return rows.length;
  }
}

export class CollectingBus {
  events: HqEvent[] = [];
  async publish(e: HqEvent) {
    this.events.push(e);
  }
}
