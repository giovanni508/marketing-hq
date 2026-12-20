import { createDriveSyncHandler } from './drive-sync.ts';
import type { ComputerHandlerFactory } from './handler-context.ts';
import { createHealthCheckHandler } from './health-check.ts';

/**
 * PUNTO DI REGISTRAZIONE dei gestori di job del computer (decisione 283). Ogni pezzo che aggiunge un tipo di job
 * sul computer (B5/B6: `history_import`, Dropbox) aggiunge qui UNA riga: una fabbrica che, dato il contesto di
 * un'agenzia (`ComputerHandlerContext`), restituisce i suoi gestori. Non servono altre modifiche al runner del computer.
 * Le fabbriche sono chiamate una volta per agenzia: i gestori non condividono stato tra agenzie.
 */
export const COMPUTER_HANDLER_FACTORIES: ComputerHandlerFactory[] = [
  (ctx) => ({ drive_sync: createDriveSyncHandler(ctx), health_check: createHealthCheckHandler(ctx) }),
];
