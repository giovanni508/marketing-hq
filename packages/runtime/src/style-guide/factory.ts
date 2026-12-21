import { runClaudeMcpList } from '@hq/connectors/node';
import type { JobHandler } from '@hq/core';
import type { HistoryImportContext } from '../history-import/factory.ts';
import type { ImportBucket } from '../history-import/sources.ts';
import { SafePageFetcher } from './fetch-page.ts';
import { ClaudeStyleGhlReader } from './ghl.ts';
import { createStyleGuideHandler } from './handler.ts';
import type { PageFetcher, StyleStorePort } from './types.ts';
import { ClaudeStyleWriter } from './writer.ts';

/**
 * La guida di stile sul computer vero: Claude Code della persona (scrittura senza strumenti, lettura GHL con la guardia),
 * pagine pubbliche con `SafePageFetcher`, repository con la sessione della persona. Si passa a `historyImportFactory`
 * come `styleGuide`, che le dà il bucket `hq-import`.
 */
export function styleGuideFactory(o: {
  repo: (ctx: HistoryImportContext) => StyleStorePort;
  fetcher?: PageFetcher;
  log?: (line: string) => void;
}) {
  return (ctx: HistoryImportContext, bucket: ImportBucket | null): JobHandler => {
    const health = ctx.healthDeps;
    return createStyleGuideHandler({
      repo: o.repo(ctx),
      store: ctx.store,
      writer: new ClaudeStyleWriter({ executor: ctx.executor }),
      fetcher: o.fetcher ?? new SafePageFetcher(),
      ghl: health
        ? new ClaudeStyleGhlReader({
            executor: ctx.executor,
            mcpList: health.mcpList ?? (() => runClaudeMcpList(health.exec)),
          })
        : null,
      bucket,
      now: ctx.now,
      ...(o.log ? { log: o.log } : {}),
    });
  };
}
