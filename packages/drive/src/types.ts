import type { DriveClient, DriveFileRef } from '@hq/core';

/** Estensione di `DriveClient` con la condivisione delle cartelle (non è nel contratto del core). */
export interface ShareableDriveClient extends DriveClient {
  /** Condivide la cartella con le persone indicate (scrittura). */
  shareFolder(
    folderId: string,
    emails: string[],
    options?: { role?: 'reader' | 'writer'; notify?: boolean },
  ): Promise<void>;
}

export const FOLDER_MIME = 'application/vnd.google-apps.folder';

export function isFolder(ref: Pick<DriveFileRef, 'isFolder'>): boolean {
  return ref.isFolder;
}
