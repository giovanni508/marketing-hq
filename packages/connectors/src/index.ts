/**
 * Registro dei connettori, mappatura dei server MCP, spie, strumenti MCP per connettore.
 * Questo punto d'ingresso è sicuro per il browser (lo usa `apps/web`): niente moduli di Node.
 * CLI di Claude Code e health-check stanno in `@hq/connectors/node`.
 */

export {
  type ClaudeAccount,
  claudeAccountLabel,
  parseAuthStatus,
} from './claude-auth.ts';
export {
  accountMatches,
  type ConnectorObservation,
  type EvaluatedLight,
  type EvaluateOptions,
  type ExpectedAccount,
  evaluateConnector,
  type LightReason,
  type ProbeResult,
  SLOW_LATENCY_MS,
} from './lights.ts';
export {
  findServerFor,
  mapServersToConnectors,
  normalizeServerName,
  OPTIONAL_MCP_ALIASES,
  serverNamesFor,
  unclaimedServers,
} from './mapping.ts';
export {
  buildStartAuthUrl,
  findMcpServerId,
  isClaudeAiServerName,
  START_AUTH_URL_RE,
} from './mcp-auth.ts';
export {
  fromRawServers,
  type McpServerEntry,
  type McpServerState,
  type McpTransport,
  parseMcpList,
  parseMcpListLine,
} from './mcp-list.ts';
export { CONNECTOR_REGISTRY, getConnector, mcpToolPolicies, STATUS_BAR_CONNECTORS } from './registry.ts';
