/** Modalità simulata e test: DataStore su PGlite (Postgres in memoria). Solo Node. */
export * from './store/pg-gateway.ts';
export * from './store/pglite-store.ts';
export { type CreateTestDbOptions, createTestDb, type TestDb, type Tx } from './testing/index.ts';
