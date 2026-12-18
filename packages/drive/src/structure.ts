import {
  type Actor,
  type ClientRepository,
  type DriveClient,
  type DriveFolder,
  type DriveFolderRef,
  type EventBus,
  type FolderTemplate,
  parseDriveFolderUrl,
} from '@hq/core';
import { DriveError } from './errors.ts';
import { makeEvent, publishAll } from './events.ts';

/** Parte del `DataStore` che serve al modulo Drive. */
export type DriveStore = Pick<
  ClientRepository,
  'listDriveFolders' | 'upsertDriveFolders' | 'listDriveFiles' | 'upsertDriveFiles'
>;

const SYSTEM: Actor = { type: 'system' };

/** Dal link incollato nella scheda cliente (o da un id nudo) alla cartella Drive; errore se non esiste o non è accessibile. */
export async function resolveClientRootFolder(
  drive: Pick<DriveClient, 'getFolder'>,
  linkOrId: string,
): Promise<DriveFolderRef> {
  const input = linkOrId.trim();
  const id = parseDriveFolderUrl(input) ?? (/^[A-Za-z0-9_-]{10,}$/.test(input) ? input : null);
  if (!id) throw new DriveError('invalid_input', 'il link non sembra una cartella di Google Drive');
  const folder = await drive.getFolder(id);
  if (!folder)
    throw new DriveError('not_found', 'cartella non trovata o non accessibile con il tuo account Google');
  return folder;
}

export interface EnsureStructureInput {
  workspaceId: string;
  clientId: string;
  rootFolderId: string;
  template: FolderTemplate;
  actor?: Actor;
}

export interface EnsureStructureResult {
  root: DriveFolderRef;
  createdPaths: string[];
  existingPaths: string[];
  folders: DriveFolder[];
}

/**
 * Alla prima connessione (e a ogni ripetizione, è idempotente) crea le sottocartelle del template
 * senza toccare né duplicare quelle esistenti, registra le cartelle su Supabase e annuncia le nuove.
 */
export async function ensureClientFolderStructure(
  deps: { drive: DriveClient; store: DriveStore; bus?: Pick<EventBus, 'publish'> },
  input: EnsureStructureInput,
): Promise<EnsureStructureResult> {
  const root = await deps.drive.getFolder(input.rootFolderId);
  if (!root) throw new DriveError('not_found', 'cartella del cliente non trovata o non accessibile');
  const res = await deps.drive.ensureTemplate(input.rootFolderId, input.template);
  const rows = [
    { logicalPath: '', folder: root, isRoot: true },
    ...res.created.map((c) => ({ ...c, isRoot: false })),
    ...res.existing.map((c) => ({ ...c, isRoot: false })),
  ].map((r) => ({
    workspaceId: input.workspaceId,
    clientId: input.clientId,
    driveFolderId: r.folder.id,
    logicalPath: r.logicalPath,
    url: r.folder.url,
    isRoot: r.isRoot,
  }));
  const folders = await deps.store.upsertDriveFolders(rows);
  await publishAll(
    deps.bus,
    res.created.map((c) =>
      makeEvent('drive.folder_created', input.workspaceId, input.actor ?? SYSTEM, {
        clientId: input.clientId,
        driveFolderId: c.folder.id,
        logicalPath: c.logicalPath,
        url: c.folder.url,
      }),
    ),
  );
  return {
    root,
    createdPaths: res.created.map((c) => c.logicalPath),
    existingPaths: res.existing.map((c) => c.logicalPath),
    folders,
  };
}
