/** Registro dei connettori, stato dei server MCP di Claude Code, spie e health-check. */

export { ClaudeCliError, claudeVersion, defaultExec, type ExecFn, runClaudeMcpList } from './claude-cli.ts';
export {
  type Clock,
  type ConnectorHealth,
  checkBeforeRun,
  HealthChecker,
  type HealthContext,
  type HealthDeps,
  type HealthReport,
  HealthScheduler,
  type HealthSchedulerOptions,
  type PreRunVerdict,
} from './health.ts';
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
  fromRawServers,
  type McpServerEntry,
  type McpServerState,
  type McpTransport,
  parseMcpList,
  parseMcpListLine,
} from './mcp-list.ts';
export { CONNECTOR_REGISTRY, getConnector, mcpToolPolicies, STATUS_BAR_CONNECTORS } from './registry.ts';
