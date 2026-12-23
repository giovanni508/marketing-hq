import type { DriveClient, DriveFileEntry, Id } from '../contracts/index.ts';
import { callFileId, callFileRef, callRefs, isCallFileRef } from '../guard/call-files.ts';
import type { ExpectedWriteCall } from '../guard/policy.ts';
import { mediaType } from '../media/file-type.ts';
import { SOCIAL_MEDIA_MAX_BYTES } from '../social/ghl-post.ts';
import type { HqStore } from '../store/extensions.ts';

const MIME_OF = { png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp', mp4: 'video/mp4' } as const;

/** Un file del cliente dentro una chiamata approvata: il segnaposto, il file su Drive e il tipo scritto nella chiamata. */
export interface CallFile {
  ref: string;
  file: DriveFileEntry;
  mimeType: string | null;
}

/** Il tipo dichiarato accanto a un segnaposto: `{ fileName, mimeType, base64: "hq:file:…" }`. */
function declaredType(value: unknown, ref: string): string | null {
  if (Array.isArray(value)) {
    for (const v of value) {
      const t = declaredType(v, ref);
      if (t) return t;
    }
    return null;
  }
  if (typeof value !== 'object' || value === null) return null;
  const o = value as Record<string, unknown>;
  if (o.base64 === ref) return typeof o.mimeType === 'string' ? o.mimeType : null;
  return declaredType(Object.values(o), ref);
}

/** I file delle chiamate approvate, cercati solo tra quelli del cliente (decisione 562): un id che non è suo ferma tutto. */
export async function findCallFiles(
  store: Pick<HqStore, 'clients'>,
  clientId: Id | null,
  calls: readonly ExpectedWriteCall[],
): Promise<{ files: CallFile[]; missing: number }> {
  const inputs = calls.map((c) => c.input);
  const refs = [...new Set(callRefs(inputs).filter(isCallFileRef))];
  if (refs.length === 0) return { files: [], missing: 0 };
  const owned = clientId ? (await store.clients.listDriveFiles(clientId)).filter((f) => !f.deletedAt) : [];
  const files = refs.flatMap((ref): CallFile[] => {
    const file = owned.find((f) => f.driveFileId === callFileId(ref));
    return file ? [{ ref: callFileRef(file.driveFileId), file, mimeType: declaredType(inputs, ref) }] : [];
  });
  return { files, missing: refs.length - files.length };
}

/** Scarica i file della chiamata. Il tipo si legge dal contenuto: un'immagine con il nome sbagliato non parte. */
export async function bringCallFiles(
  files: readonly CallFile[],
  drive: DriveClient,
): Promise<Array<{ ref: string; bytes: Uint8Array }>> {
  const out: Array<{ ref: string; bytes: Uint8Array }> = [];
  for (const { ref, file, mimeType } of files) {
    if (!drive.readBytes) throw new Error('questo Drive non fa scaricare i file');
    const { bytes } = await drive.readBytes(file.driveFileId, { maxBytes: SOCIAL_MEDIA_MAX_BYTES });
    const type = mediaType(bytes);
    if (!type || MIME_OF[type] !== mimeType)
      throw new Error(`«${file.name}» non è un file ${mimeType ?? 'del tipo dichiarato'}`);
    out.push({ ref, bytes });
  }
  return out;
}
