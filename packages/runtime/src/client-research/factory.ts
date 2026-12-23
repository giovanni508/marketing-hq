import { type HealthDeps, runClaudeMcpList } from '@hq/connectors/node';
import type { ClaudeExecutor, HqStore, JobHandler, JobKind } from '@hq/core';
import { ClaudeClientResearcher } from './claude.ts';
import { createClientResearchHandler } from './handler.ts';

/** Sottoinsieme strutturale di `ComputerHandlerContext` che serve alla ricerca. */
export interface ClientResearchContext {
  store: HqStore;
  executor: ClaudeExecutor;
  healthDeps: HealthDeps;
}

/** Fabbrica nella forma di `ComputerHandlerFactory`: il job `client_research` con il Claude Code di questo computer. */
export function clientResearchFactory(options: { pollMs?: number; log?: (line: string) => void } = {}) {
  return (ctx: ClientResearchContext): Partial<Record<JobKind, JobHandler>> => ({
    client_research: createClientResearchHandler({
      store: ctx.store,
      researcher: new ClaudeClientResearcher({
        executor: ctx.executor,
        mcpList: ctx.healthDeps.mcpList ?? (() => runClaudeMcpList(ctx.healthDeps.exec)),
      }),
      ...options,
    }),
  });
}
