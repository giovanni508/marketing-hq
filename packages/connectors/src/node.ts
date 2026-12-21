/** Tutto `@hq/connectors` più le parti che usano Node: CLI di Claude Code (`claude mcp list`) e health-check. */

export { type ClaudeAuthRead, readClaudeAccount } from './claude-auth-node.ts';
export {
  ClaudeCliError,
  claudeBin,
  claudeVersion,
  defaultExec,
  type ExecFn,
  runClaudeMcpList,
} from './claude-cli.ts';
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
export * from './index.ts';
export { type AuthLinkLookup, resolveAuthLink } from './mcp-auth-node.ts';
export { mcpServerNamesFromCli } from './mcp-names.ts';
export {
  type MemoryProbeOptions,
  type MemoryServerSpec,
  memoryServerSpec,
  probeMemoryServer,
} from './memory-probe.ts';
