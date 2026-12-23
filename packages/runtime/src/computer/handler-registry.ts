import { accountDiscoveryFactory } from '../account-discovery/factory.ts';
import { clientResearchFactory } from '../client-research/factory.ts';
import { historyImportFactory } from '../history-import/factory.ts';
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
  // import dello storico (B6): senza accesso allo Storage le sorgenti `upload` falliscono con un messaggio; `cli.ts`
  // lo sostituisce con la versione che legge il bucket `hq-import` con la sessione della persona
  historyImportFactory(),
  // rilevamento degli account GHL e Meta (decisioni 390-397): Claude Code in sola lettura, solo per chi l'ha chiesto
  accountDiscoveryFactory(),
  // ricerca attiva di un cliente (decisione 582): web e GoHighLevel in sola lettura, solo per chi l'ha chiesta
  clientResearchFactory(),
];
