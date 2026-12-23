import type { DriveClient, DriveFileEntry, Id } from '../contracts/index.ts';
import type { GuardPlanStep } from '../guard/browser-rules.ts';
import { findClientFile } from '../media/drive-path.ts';
import type { HqStore } from '../store/extensions.ts';
import type { BrowserRunSupport } from './browser-payload.ts';

/** Peso massimo di un file da caricare in una pagina: un video di un minuto ci sta. */
export const UPLOAD_MAX_BYTES = 100 * 1024 * 1024;

/** Un file del cliente da dare al browser: come lo scrive il piano, e quale file è su Drive. */
export interface BrowserUpload {
  ref: string;
  file: DriveFileEntry;
}

/**
 * I file dei passi `upload` di un piano approvato (decisione 559), cercati solo tra quelli del cliente. Un percorso che non
 * è suo, o che non c'è più, ferma l'esecuzione prima di iniziare: a metà piano la campagna resterebbe incompleta.
 */
export async function findUploads(
  store: Pick<HqStore, 'clients'>,
  clientId: Id | null,
  steps: readonly GuardPlanStep[],
): Promise<{ uploads: BrowserUpload[]; missing: string[] }> {
  const refs = [...new Set(steps.flatMap((s) => (s.kind === 'upload' && s.value ? [s.value] : [])))];
  const found = await Promise.all(
    refs.map(async (ref) => ({ ref, file: clientId ? await findClientFile(store, clientId, ref) : null })),
  );
  return {
    uploads: found.flatMap(({ ref, file }) => (file ? [{ ref, file }] : [])),
    missing: found.filter((x) => !x.file).map((x) => x.ref),
  };
}

/** Scarica i file nella cartella che il browser della run può leggere e scrive nel piano i percorsi veri. */
export async function bringUploads(i: {
  runId: Id;
  uploads: readonly BrowserUpload[];
  steps: readonly GuardPlanStep[];
  drive: DriveClient;
  files: NonNullable<BrowserRunSupport['files']>;
}): Promise<GuardPlanStep[]> {
  const paths = new Map<string, string>();
  for (const [n, { ref, file }] of i.uploads.entries()) {
    if (!i.drive.readBytes) throw new Error('questo Drive non fa scaricare i file');
    const { bytes } = await i.drive.readBytes(file.driveFileId, { maxBytes: UPLOAD_MAX_BYTES });
    // il numero davanti tiene distinti due file con lo stesso nome in cartelle diverse
    paths.set(ref, await i.files.put(i.runId, `${n + 1} ${file.name}`, bytes));
  }
  return i.steps.map((s) =>
    s.kind === 'upload' && s.value ? { ...s, value: paths.get(s.value) ?? s.value } : s,
  );
}
