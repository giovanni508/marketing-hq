import type { HealthDeps } from '@hq/connectors/node';
import type { ClaudeExecutor, DriveClient, HqStore, JobHandler, JobKind } from '@hq/core';
import { withStyleGuide } from '../style-guide/dispatch.ts';
import { cleanupStaleImports } from './cleanup.ts';
import { createHistoryImportHandler, type HistoryImportDeps } from './handler.ts';
import { ClaudeHistoryReader } from './reader.ts';
import { type DropboxReader, type ImportBucket, UnverifiedDropboxReader } from './sources.ts';

/** Sottoinsieme strutturale di `ComputerHandlerContext` (branch feat/prod-runner) che serve all'import. */
export interface HistoryImportContext {
  store: HqStore;
  drive: DriveClient | null;
  executor: ClaudeExecutor;
  now: () => Date;
  /** Agenzia e persona di questo computer (se noti): servono alla pulizia del bucket all'avvio. */
  workspaceId?: string;
  userId?: string;
  /** Controllo dei connettori di questo computer (serve alla guida di stile per trovare il connettore GHL). */
  healthDeps?: HealthDeps;
}

export interface HistoryImportFactoryOptions {
  /** Bucket `hq-import` con la sessione della persona (`createSupabaseImportBucket(client.storage.from('hq-import'))`). */
  bucket?: (ctx: HistoryImportContext) => ImportBucket | null;
  /** Dropbox via MCP; default `UnverifiedDropboxReader` (nomi degli strumenti da verificare: non legge nulla). */
  dropbox?: (ctx: HistoryImportContext) => DropboxReader | null;
  overrides?: Partial<HistoryImportDeps>;
  /**
   * Gestore della guida di stile (job `history_import` con `payload.mode = 'stile'`, decisioni 431-438), con il bucket di
   * questa fabbrica. Assente = su questo computer la guida non si prepara (il job fallisce con un messaggio chiaro).
   */
  styleGuide?: (ctx: HistoryImportContext, bucket: ImportBucket | null) => JobHandler | null;
}

/**
 * Fabbrica nella forma di `ComputerHandlerFactory`: alla fusione con `feat/prod-runner` basta aggiungere in
 * `COMPUTER_HANDLER_FACTORIES` la riga `historyImportFactory({ bucket: ... })`.
 */
export function historyImportFactory(options: HistoryImportFactoryOptions = {}) {
  return (ctx: HistoryImportContext): Partial<Record<JobKind, JobHandler>> => {
    const bucket = options.bucket?.(ctx) ?? null;
    // dopo un crash i file di un import chiuso possono essere rimasti nel bucket: si ripulisce all'avvio
    if (bucket && ctx.workspaceId && ctx.userId)
      void cleanupStaleImports({
        store: ctx.store,
        bucket,
        workspaceId: ctx.workspaceId,
        userId: ctx.userId,
        now: ctx.now,
      });
    const history = createHistoryImportHandler({
      store: ctx.store,
      reader: new ClaudeHistoryReader({ executor: ctx.executor }),
      drive: ctx.drive,
      bucket,
      dropbox: options.dropbox ? options.dropbox(ctx) : new UnverifiedDropboxReader(),
      now: ctx.now,
      ...options.overrides,
    });
    return { history_import: withStyleGuide(history, options.styleGuide?.(ctx, bucket) ?? null) };
  };
}
