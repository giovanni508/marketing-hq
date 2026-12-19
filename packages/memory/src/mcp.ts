/**
 * Entry point del server MCP `hq-memory` (trasporto stdio).
 *   node packages/memory/dist/mcp.js
 * Stdout è riservato al protocollo: i log vanno su stderr.
 */
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { createServiceFromEnv } from './backend.ts';
import { contextFromEnv } from './config.ts';
import { createMemoryMcpServer } from './mcp-server.ts';

async function main(): Promise<void> {
  const ctx = contextFromEnv(process.env);
  const { service, mode } = createServiceFromEnv(process.env);
  const server = createMemoryMcpServer(service, ctx);
  await server.connect(new StdioServerTransport());
  console.error(`[hq-memory] avviato (${mode}) workspace=${ctx.workspaceId} autore=${ctx.actor.type}`);
}

main().catch((err) => {
  console.error(`[hq-memory] errore all'avvio: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
