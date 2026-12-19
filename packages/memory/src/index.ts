/** Memoria condivisa (team, settore, cliente, agente) e server MCP `hq-memory`. */

export { createServiceFromEnv } from './backend.ts';
export { contextFromEnv, DEFAULT_AGENT_WRITE_SCOPES, type McpEnv } from './config.ts';
export { MemoryError, type MemoryErrorCode } from './errors.ts';
export {
  InMemoryMemoryRepository,
  type InMemoryMemoryRepositoryOptions,
  stemIt,
} from './in-memory-repository.ts';
export { createMemoryMcpServer, MCP_LIMITS, MCP_SERVER_NAME, MCP_SERVER_VERSION } from './mcp-server.ts';
export { assertSectorSafe, type ClientIdentity, findClientLeaks } from './privacy.ts';
export { SCOPE_PRIORITY } from './rows.ts';
export {
  LessonProposeInput,
  LinkRelation,
  type MemoryContext,
  MemorySearchInput,
  MemoryService,
  type MemoryServiceDeps,
  MemoryWriteInput,
} from './service.ts';
export { FileLessonStore, staticClients } from './sim.ts';
export { type SqlExecutor, SqlMemoryRepository } from './sql-repository.ts';
export { supabaseClientDirectory, supabaseLessonProposer } from './supabase-extras.ts';
export { SupabaseMemoryRepository } from './supabase-repository.ts';
export type { ExpirableMemoryRepository } from './types.ts';
