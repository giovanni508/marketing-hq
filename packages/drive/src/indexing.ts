import type {
  Actor,
  CollaborationRepository,
  DriveClient,
  DriveFileEntry,
  DriveFileRef,
  EventBus,
  HqEvent,
} from '@hq/core';
import { makeEvent, publishAll } from './events.ts';
import { sameFolderName } from './names.ts';
import type { DriveStore } from './structure.ts';

/** Cartelle che gli agenti leggono come materiale del cliente. */
export const INDEXED_PATHS = ['01_Materiali cliente', '02_Brand'] as const;

const MAX_DEPTH = 8;
const SYSTEM: Actor = { type: 'system' };

export interface NewMaterial {
  fileId: string;
  name: string;
  mimeType: string;
  url: string;
  logicalPath: string;
  uploadedByName: string | null;
  modifiedAt: string;
}

export interface IndexResult {
  /** File trovati nelle cartelle indicizzate. */
  scanned: number;
  /** File nuovi rispetto all'indice precedente (vuoto in modalità `baseline`). */
  newFiles: NewMaterial[];
  /** File già noti ma cambiati (nome, data, dimensione). */
  updated: number;
  /** File dell'indice non più presenti su Drive (segnati con `deletedAt`). */
  deleted: number;
  /** Frasi per la Caverna, es. "3 nuovi materiali caricati da Filippo". */
  summaries: string[];
}

export interface IndexInput {
  workspaceId: string;
  clientId: string;
  /** Percorsi da indicizzare (default: `01_Materiali cliente` e `02_Brand`). */
  paths?: readonly string[];
  /**
   * Prima sincronizzazione: i file presenti vengono indicizzati ma non annunciati come nuovi.
   * Va passato a `true` solo dalla connessione iniziale del cliente.
   */
  baseline?: boolean;
  actor?: Actor;
  now?: () => Date;
}

/** "3 nuovi materiali caricati da Filippo", raggruppando per persona. */
export function summarizeNewMaterials(files: Array<Pick<NewMaterial, 'uploadedByName'>>): string[] {
  const byPerson = new Map<string | null, number>();
  for (const f of files) byPerson.set(f.uploadedByName, (byPerson.get(f.uploadedByName) ?? 0) + 1);
  return [...byPerson.entries()].map(([who, n]) => {
    const subject = n === 1 ? '1 nuovo materiale caricato' : `${n} nuovi materiali caricati`;
    return who ? `${subject} da ${who}` : subject;
  });
}

/**
 * Sincronizza l'indice di `01_Materiali cliente` e `02_Brand` (nome, tipo, data, link, chi l'ha caricato)
 * e rileva i file nuovi rispetto all'indice precedente. Pensato per il job orario.
 */
export async function indexClientMaterials(
  deps: {
    drive: DriveClient;
    store: DriveStore;
    bus?: Pick<EventBus, 'publish'>;
    activity?: Pick<CollaborationRepository, 'logActivity'>;
  },
  input: IndexInput,
): Promise<IndexResult> {
  const now = input.now ?? (() => new Date());
  const paths = input.paths ?? INDEXED_PATHS;
  const folders = await deps.store.listDriveFolders(input.clientId);
  const previousAll = await deps.store.listDriveFiles(input.clientId);
  const inScope = (p: string) => paths.some((root) => p === root || p.startsWith(`${root}/`));
  const previous = new Map(previousAll.filter((f) => inScope(f.logicalPath)).map((f) => [f.driveFileId, f]));

  const found: Array<{ ref: DriveFileRef; logicalPath: string }> = [];
  const walk = async (folderId: string, logicalPath: string, depth: number) => {
    for (const child of await deps.drive.listChildren(folderId)) {
      if (child.isFolder) {
        if (depth < MAX_DEPTH) await walk(child.id, `${logicalPath}/${child.name}`, depth + 1);
      } else found.push({ ref: child, logicalPath });
    }
  };
  const walked: string[] = [];
  for (const root of paths) {
    const folder = folders.find((f) => sameFolderName(f.logicalPath, root));
    if (folder) {
      await walk(folder.driveFolderId, folder.logicalPath, 0);
      walked.push(folder.logicalPath);
    }
  }

  const newFiles: NewMaterial[] = [];
  const toUpsert: Array<Omit<DriveFileEntry, 'id' | 'indexedAt'>> = [];
  let updated = 0;
  for (const { ref, logicalPath } of found) {
    const prev = previous.get(ref.id);
    const unchanged =
      prev &&
      !prev.deletedAt &&
      prev.name === ref.name &&
      prev.modifiedAt === new Date(ref.modifiedAt).toISOString() &&
      prev.sizeBytes === ref.sizeBytes &&
      prev.logicalPath === logicalPath;
    if (unchanged) continue;
    if (prev) updated++;
    else if (!input.baseline)
      newFiles.push({
        fileId: ref.id,
        name: ref.name,
        mimeType: ref.mimeType,
        url: ref.url,
        logicalPath,
        uploadedByName: ref.lastModifiedByName,
        modifiedAt: ref.modifiedAt,
      });
    toUpsert.push({
      workspaceId: input.workspaceId,
      clientId: input.clientId,
      driveFileId: ref.id,
      name: ref.name,
      mimeType: ref.mimeType,
      logicalPath,
      url: ref.url,
      sizeBytes: ref.sizeBytes,
      modifiedAt: new Date(ref.modifiedAt).toISOString(),
      uploadedByName: prev?.uploadedByName ?? ref.lastModifiedByName,
      runId: prev?.runId ?? null,
      draftId: prev?.draftId ?? null,
      deletedAt: null,
    });
  }
  // File dell'indice che non ci sono più (solo nelle cartelle davvero percorse): si segnano, non si cancellano.
  const foundIds = new Set(found.map((f) => f.ref.id));
  const underWalked = (p: string) => walked.some((root) => p === root || p.startsWith(`${root}/`));
  let deleted = 0;
  for (const prev of previous.values()) {
    if (prev.deletedAt || foundIds.has(prev.driveFileId) || !underWalked(prev.logicalPath)) continue;
    const { id: _id, indexedAt: _i, ...rest } = prev;
    toUpsert.push({ ...rest, deletedAt: now().toISOString() });
    deleted++;
  }
  if (toUpsert.length > 0) await deps.store.upsertDriveFiles(toUpsert);

  const summaries = summarizeNewMaterials(newFiles);
  const actor = input.actor ?? SYSTEM;
  const events: HqEvent[] = newFiles.map((f) =>
    makeEvent(
      'drive.new_file',
      input.workspaceId,
      actor,
      {
        clientId: input.clientId,
        file: {
          fileId: f.fileId,
          name: f.name,
          url: f.url,
          mimeType: f.mimeType,
          logicalPath: f.logicalPath,
          createdAt: f.modifiedAt,
        },
        uploadedByName: f.uploadedByName,
      },
      now(),
    ),
  );
  await publishAll(deps.bus, events);
  if (deps.activity) {
    for (const summary of summaries)
      await deps.activity.logActivity({
        workspaceId: input.workspaceId,
        clientId: input.clientId,
        actor,
        type: 'drive.materials_added',
        summary,
        subject: { type: 'client', id: input.clientId },
        payload: { count: newFiles.length },
      });
  }
  return { scanned: found.length, newFiles, updated, deleted, summaries };
}
