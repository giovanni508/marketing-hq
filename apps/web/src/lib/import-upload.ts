import { HISTORY_IMPORT_LIMITS } from '@hq/core/browser';
import type { ImportUploadFile } from '../data/types.ts';

/**
 * Caricamento dei file di un import nel bucket privato `hq-import` (migrazione 20261220000600): il browser scrive
 * direttamente su Supabase Storage con il token della sessione (Vercel non vede i file: limite di 4,5 MB per richiesta
 * e nessun disco). Percorso: `<workspace>/<import>/<nome>`; le policy lasciano scrivere solo a chi ha chiesto l'import.
 */

/** Nome adatto a una chiave di Storage e alla regex del DB (`[^/]{1,200}`): senza barre, caratteri strani, né duplicati. */
export function storageSafeNames(names: readonly string[]): string[] {
  const used = new Set<string>();
  return names.map((raw) => {
    const clean =
      raw
        .normalize('NFC')
        .replace(/[^\p{L}\p{N} ._()+,&@'-]/gu, '_')
        .replace(/^\.+/, '_')
        .trim()
        .slice(0, 180) || 'file';
    let name = clean;
    for (let n = 2; used.has(name.toLowerCase()); n++) {
      const dot = clean.lastIndexOf('.');
      name = dot > 0 ? `${clean.slice(0, dot)} (${n})${clean.slice(dot)}` : `${clean} (${n})`;
    }
    used.add(name.toLowerCase());
    return name;
  });
}

/** Controlla i limiti prima di caricare: byte per file e per import (decisione 249). */
export function checkImportFiles(files: readonly Pick<ImportUploadFile, 'name' | 'size'>[]): string | null {
  if (files.length === 0) return 'Scegli almeno un file.';
  if (files.length > HISTORY_IMPORT_LIMITS.maxFilesPerImport)
    return `Al massimo ${HISTORY_IMPORT_LIMITS.maxFilesPerImport} file per import.`;
  const big = files.find((f) => f.size > HISTORY_IMPORT_LIMITS.maxFileBytes);
  if (big) return `«${big.name}» supera ${HISTORY_IMPORT_LIMITS.maxFileBytes / 1024 / 1024} MB.`;
  const total = files.reduce((n, f) => n + f.size, 0);
  if (total > HISTORY_IMPORT_LIMITS.maxUploadBytesPerImport)
    return `In totale al massimo ${HISTORY_IMPORT_LIMITS.maxUploadBytesPerImport / 1024 / 1024} MB per import: dividi in più import.`;
  return null;
}

export interface StorageTarget {
  supabaseUrl: string;
  anonKey: string;
  accessToken: string;
  workspaceId: string;
  importId: string;
}

export async function uploadToImportBucket(
  t: StorageTarget,
  file: { name: string; mimeType: string; bytes: Uint8Array },
  fetchImpl: typeof fetch = fetch,
): Promise<void> {
  const res = await fetchImpl(
    `${t.supabaseUrl.replace(/\/$/, '')}/storage/v1/object/hq-import/${t.workspaceId}/${t.importId}/${encodeURIComponent(file.name)}`,
    {
      method: 'POST',
      headers: {
        apikey: t.anonKey,
        authorization: `Bearer ${t.accessToken}`,
        'content-type': file.mimeType || 'application/octet-stream',
        'x-upsert': 'false',
      },
      body: file.bytes as unknown as BodyInit,
    },
  );
  if (!res.ok) {
    const detail = await res.text().catch(() => '');
    throw new Error(
      `Caricamento di «${file.name}» non riuscito (${res.status}) ${detail.slice(0, 120)}`.trim(),
    );
  }
}

export function toBase64(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
