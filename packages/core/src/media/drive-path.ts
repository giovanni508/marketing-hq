import type { DriveFileEntry, DriveLink, Id } from '../contracts/index.ts';
import type { HqStore } from '../store/extensions.ts';
import type { MediaItemResult } from './plan.ts';

const same = (a: string, b: string) =>
  a.normalize('NFC').trim().toLowerCase() === b.normalize('NFC').trim().toLowerCase();

/** Dove sta un file su Drive, come lo scrivono gli agenti: "drive://01_Materiali cliente/foto/sala.jpg". */
export const drivePath = (f: { logicalPath: string; name: string }): string =>
  `drive://${[...f.logicalPath.split('/').filter(Boolean), f.name].join('/')}`;

const MIME: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', mp4: 'video/mp4' };

/** Il collegamento di un file già salvato da un tentativo precedente (un esito da verificare non li registra). */
export function driveLinkOf(file: NonNullable<MediaItemResult['file']>): DriveLink {
  const folder = file.percorso
    .replace(/^drive:\/\//i, '')
    .split('/')
    .slice(0, -1)
    .join('/');
  const ext = file.nome.split('.').pop()?.toLowerCase() ?? '';
  return {
    fileId: file.id,
    name: file.nome,
    url: file.url,
    mimeType: MIME[ext] ?? 'application/octet-stream',
    logicalPath: folder,
  };
}

/** L'id dentro un link di Google Drive, o `null`. */
export function driveIdFromUrl(ref: string): string | null {
  const m = /^https:\/\/(?:drive|docs)\.google\.com\/.*?(?:\/d\/|[?&]id=)([A-Za-z0-9_-]{10,})/.exec(
    ref.trim(),
  );
  return m?.[1] ?? null;
}

/**
 * Un file citato in una bozza, cercato SOLO tra quelli del cliente già nell'indice: un percorso o un link che non è suo
 * non si apre (la bozza la scrive un agente, che ha letto contenuti esterni). Con più file uguali vale il più recente.
 */
export async function findClientFile(
  store: Pick<HqStore, 'clients'>,
  clientId: Id,
  ref: string,
): Promise<DriveFileEntry | null> {
  const files = (await store.clients.listDriveFiles(clientId))
    .filter((f) => !f.deletedAt)
    .sort((a, b) => b.modifiedAt.localeCompare(a.modifiedAt));
  const id = driveIdFromUrl(ref);
  if (id) return files.find((f) => f.driveFileId === id) ?? null;
  const byUrl = files.find((f) => f.url === ref.trim());
  if (byUrl) return byUrl;
  const path = /^drive:\/\/(.+)$/i.exec(ref.trim())?.[1];
  if (!path) return null;
  const parts = path.split('/').filter(Boolean);
  const name = parts.pop() ?? '';
  const folder = parts.join('/');
  const exact = files.find((f) => same(f.name, name) && same(f.logicalPath, folder));
  if (exact) return exact;
  // il nome da solo basta se è unico: gli agenti a volte sbagliano la cartella, mai il file
  const named = files.filter((f) => same(f.name, name));
  return named.length === 1 ? (named[0] as DriveFileEntry) : null;
}
