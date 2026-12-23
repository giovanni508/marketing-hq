import type { HqStore } from '@hq/core';
import { type CreateTestDbOptions, createTestDb, type TestDb } from '../testing/index.ts';
import { PgGateway } from './pg-gateway.ts';
import { createStore } from './repositories.ts';

/**
 * DataStore su PGlite (Postgres in memoria con le migrazioni e il seed): modalità simulata locale e test.
 * Ogni chiamata passa da una transazione con ruolo `authenticated` e i claim della persona:
 * le RLS e i trigger di guardia valgono come su Supabase.
 */
export class PgliteDataStore implements HqStore {
  declare workspaces: HqStore['workspaces'];
  declare clients: HqStore['clients'];
  declare runs: HqStore['runs'];
  declare drafts: HqStore['drafts'];
  declare draftFiles: HqStore['draftFiles'];
  declare situation: HqStore['situation'];
  declare jobs: HqStore['jobs'];
  declare memory: HqStore['memory'];
  declare learning: HqStore['learning'];
  declare collaboration: HqStore['collaboration'];
  declare costs: HqStore['costs'];
  declare social: HqStore['social'];
  declare agents: HqStore['agents'];
  declare clientExtras: HqStore['clientExtras'];
  declare socialReader: HqStore['socialReader'];
  declare chat: HqStore['chat'];
  declare imports: HqStore['imports'];
  declare inventory: HqStore['inventory'];
  declare driveClients: HqStore['driveClients'];
  declare accountDiscoveries: HqStore['accountDiscoveries'];
  declare clientResearches: HqStore['clientResearches'];

  /** Harness sottostante (superuser per preparare i dati nei test). */
  readonly db: TestDb;
  /** Persona con cui si opera (null = service role). */
  readonly userId: string | null;

  constructor(db: TestDb, userId: string | null = null) {
    this.db = db;
    this.userId = userId;
    Object.assign(this, createStore(new PgGateway(db, userId)));
  }

  /** Crea il database in memoria (migrazioni + seed) e restituisce uno store con ruolo service. */
  static async create(options: CreateTestDbOptions = {}): Promise<PgliteDataStore> {
    return new PgliteDataStore(await createTestDb(options), null);
  }

  /** Stesso database, ma con la sessione di una persona (RLS attive). */
  asUser(userId: string): PgliteDataStore {
    return new PgliteDataStore(this.db, userId);
  }

  /** Stesso database con il ruolo service (bypassa le RLS: solo lato server e test). */
  asService(): PgliteDataStore {
    return new PgliteDataStore(this.db, null);
  }

  close(): Promise<void> {
    return this.db.close();
  }
}
