/** Modalità simulata e test: DataStore su PGlite (Postgres in memoria). Solo Node. */
export * from './store/pg-gateway.ts';
export * from './store/pglite-store.ts';
export { createTestDb, type CreateTestDbOptions, type TestDb, type Tx } from './testing/index.ts';
