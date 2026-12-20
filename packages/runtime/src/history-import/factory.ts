import type { ClaudeExecutor, DriveClient, HqStore, JobHandler, JobKind } from '@hq/core';
import { createHistoryImportHandler, type HistoryImportDeps } from './handler.ts';
import { ClaudeHistoryReader } from './reader.ts';
import { type DropboxReader, type ImportBucket, UnverifiedDropboxReader } from './sources.ts';

/** Sottoinsieme strutturale di `ComputerHandlerContext` (branch feat/prod-runner) che serve all'import. */
export interface HistoryImportContext {
  store: HqStore;
  drive: DriveClient | null;
  executor: ClaudeExecutor;
  now: () => Date;
}

export interface HistoryImportFactoryOptions {
  /** Bucket `hq-import` con la sessione della persona (`createSupabaseImportBucket(client.storage.from('hq-import'))`). */
  bucket?: (ctx: HistoryImportContext) => ImportBucket | null;
  /** Dropbox via MCP; default `UnverifiedDropboxReader` (nomi degli strumenti da verificare: non legge nulla). */
  dropbox?: (ctx: HistoryImportContext) => DropboxReader | null;
  overrides?: Partial<HistoryImportDeps>;
}

/**
 * Fabbrica nella forma di `ComputerHandlerFactory`: alla fusione con `feat/prod-runner` basta aggiungere in
 * `COMPUTER_HANDLER_FACTORIES` la riga `historyImportFactory({ bucket: ... })`.
 */
export function historyImportFactory(options: HistoryImportFactoryOptions = {}) {
  return (ctx: HistoryImportContext): Partial<Record<JobKind, JobHandler>> => ({
    history_import: createHistoryImportHandler({
      store: ctx.store,
      reader: new ClaudeHistoryReader({ executor: ctx.executor }),
      drive: ctx.drive,
      bucket: options.bucket?.(ctx) ?? null,
      dropbox: options.dropbox ? options.dropbox(ctx) : new UnverifiedDropboxReader(),
      now: ctx.now,
      ...options.overrides,
    }),
  });
}
