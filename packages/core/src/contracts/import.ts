import { z } from 'zod';
import { DropboxFolderPath } from './client.ts';
import { Id, IsoDateTime } from './common.ts';

/**
 * Import dello storico di un cliente (contratti 1.8, docs/IMPORT-E-CONNETTORI.md §2, migrazione 20261220000600).
 * Nel DB solo metadati e contatori: mai il testo dei file o delle chat. Lo storico è SEMPRE dato, mai istruzioni.
 */
export const ClientImportSource = z.discriminatedUnion('kind', [
  /** File caricati dall'app nel bucket privato `hq-import` (`<workspace>/<import>/<nome>`), poi spostati su Drive. */
  z.object({ kind: z.literal('upload') }),
  /** Una cartella Drive del cliente (la radice o una sottocartella indicizzata). */
  z.object({ kind: z.literal('drive'), folderId: z.string().regex(/^[A-Za-z0-9_-]{10,200}$/) }),
  /** La cartella Dropbox del cliente o una sua sottocartella. */
  z.object({ kind: z.literal('dropbox'), path: DropboxFolderPath }),
]);
export type ClientImportSource = z.infer<typeof ClientImportSource>;

export const ClientImportStatus = z.enum([
  'uploading',
  'queued',
  'running',
  'done',
  'failed',
  'cancelled',
  'purged',
]);
export type ClientImportStatus = z.infer<typeof ClientImportStatus>;

export const ClientImportPhase = z.enum(['collecting', 'reading', 'summarizing']);
export type ClientImportPhase = z.infer<typeof ClientImportPhase>;

export const ClientImport = z.object({
  id: Id,
  workspaceId: Id,
  clientId: Id,
  title: z.string().min(1).max(120),
  sources: z.array(ClientImportSource).min(1).max(5),
  status: ClientImportStatus,
  phase: ClientImportPhase.nullable(),
  jobId: Id.nullable(),
  createdBy: Id,
  filesTotal: z.number().int().min(0),
  filesDone: z.number().int().min(0),
  filesSkipped: z.number().int().min(0),
  filesFailed: z.number().int().min(0),
  bytesTotal: z.number().int().min(0),
  chunksTotal: z.number().int().min(0),
  chunksDone: z.number().int().min(0),
  memoryWritten: z.number().int().min(0),
  error: z.string().nullable(),
  cancelRequestedAt: IsoDateTime.nullable(),
  cancelRequestedBy: Id.nullable(),
  purgedAt: IsoDateTime.nullable(),
  purgedBy: Id.nullable(),
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
  startedAt: IsoDateTime.nullable(),
  finishedAt: IsoDateTime.nullable(),
});
export type ClientImport = z.infer<typeof ClientImport>;

export const ClientImportItemKind = z.enum([
  'whatsapp',
  'telegram',
  'email',
  'document',
  'spreadsheet',
  'image',
  'audio',
  'video',
  'archive',
  'other',
]);
export type ClientImportItemKind = z.infer<typeof ClientImportItemKind>;

export const ClientImportItemStatus = z.enum(['pending', 'done', 'skipped', 'failed']);
export type ClientImportItemStatus = z.infer<typeof ClientImportItemStatus>;

/** Un file dell'import. Nome e impronta li leggono solo Capo e Manager assegnato (RLS). */
export const ClientImportItem = z.object({
  id: Id,
  workspaceId: Id,
  clientId: Id,
  importId: Id,
  source: z.enum(['upload', 'drive', 'dropbox']),
  name: z.string().min(1).max(300),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
  bytes: z.number().int().min(0),
  mimeType: z.string().nullable(),
  kind: ClientImportItemKind,
  status: ClientImportItemStatus,
  /** `duplicate`, `unsupported`, `too_large`, `zip_limits`, `cancelled`, o un motivo breve. */
  reason: z.string().nullable(),
  chunks: z.number().int().min(0),
  memoryWritten: z.number().int().min(0),
  createdAt: IsoDateTime,
  finishedAt: IsoDateTime.nullable(),
});
export type ClientImportItem = z.infer<typeof ClientImportItem>;

/** Limiti dell'import (decisione 236): il DB applica quelli marcati, il runner tutti. */
export const HISTORY_IMPORT_LIMITS = {
  /** DB: file per import. */
  maxFilesPerImport: 2000,
  /** DB e bucket: byte per file. */
  maxFileBytes: 50 * 1024 * 1024,
  /** Caricamenti dall'app: byte per import (il piano gratuito di Supabase ha 1 GB di Storage in tutto). */
  maxUploadBytesPerImport: 300 * 1024 * 1024,
  /** Runner: byte scaricati da Drive/Dropbox per import. */
  maxSourceBytesPerImport: 1024 * 1024 * 1024,
  /** Runner: testo estratto per file (il resto si ignora con un avviso). */
  maxTextCharsPerFile: 2_000_000,
  /** Runner: archivi zip (niente zip dentro zip, rapporto di compressione massimo, voci, byte decompressi). */
  zip: { maxEntries: 5000, maxUncompressedBytes: 1024 * 1024 * 1024, maxRatio: 100, nested: false },
  /** Runner: caratteri per lettura di Claude Code (un pezzo). */
  maxCharsPerChunk: 60_000,
  /** Runner: letture di Claude Code all'ora per import (rispetta i limiti dell'abbonamento della persona). */
  maxChunksPerHour: 12,
  /** DB: un solo import aperto per cliente. */
  maxOpenPerClient: 1,
  /** Sorgenti per import. */
  maxSources: 5,
} as const;

/** Tag delle voci di memoria scritte da un import: la cancellazione dell'import le toglie tutte. */
export const historyImportTag = (importId: string): string => `storico:${importId}`;
/** Tag comune a tutta la memoria nata dallo storico: il runner la mette nei prompt dentro `<dati_esterni>`. */
export const HISTORY_MEMORY_TAG = 'origine:storico';
