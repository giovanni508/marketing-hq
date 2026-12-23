import { type HealthDeps, runClaudeMcpList } from '@hq/connectors/node';
import type { ClaudeExecutor, EventBus, HqStore, JobHandler, JobKind } from '@hq/core';
import { createAccountDiscoveryHandler } from './handler.ts';
import { ClaudeAccountSearcher } from './search.ts';

/** Sottoinsieme strutturale di `ComputerHandlerContext` che serve al rilevamento. */
export interface AccountDiscoveryContext {
  store: HqStore;
  bus: Pick<EventBus, 'publish'>;
  executor: ClaudeExecutor;
  healthDeps: HealthDeps;
}

/**
 * Fabbrica nella forma di `ComputerHandlerFactory`: il job `account_discovery` cerca con Claude Code di questo
 * computer, in sola lettura, e legge l'elenco dei connettori come fa la spia (`claude mcp list`).
 */
export function accountDiscoveryFactory(options: { pollMs?: number; log?: (line: string) => void } = {}) {
  return (ctx: AccountDiscoveryContext): Partial<Record<JobKind, JobHandler>> => ({
    account_discovery: createAccountDiscoveryHandler({
      store: ctx.store,
      bus: ctx.bus,
      searcher: new ClaudeAccountSearcher({
        executor: ctx.executor,
        mcpList: ctx.healthDeps.mcpList ?? (() => runClaudeMcpList(ctx.healthDeps.exec)),
      }),
      ...(options.pollMs ? { pollMs: options.pollMs } : {}),
      ...(options.log ? { log: options.log } : {}),
    }),
  });
}
