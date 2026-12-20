import { HealthChecker } from '@hq/connectors/node';
import type { JobHandler } from '@hq/core';
import type { ComputerHandlerContext } from './handler-context.ts';

/** Job `health_check`: le spie dei connettori di QUESTA persona e computer, scritte in `connector_status`. */
export function createHealthCheckHandler(ctx: ComputerHandlerContext): JobHandler {
  return async (job) => {
    const checker = new HealthChecker({
      ...ctx.healthDeps,
      store: ctx.store.collaboration,
      bus: ctx.bus,
      now: ctx.now,
    });
    const report = await checker.check({
      workspaceId: job.workspaceId,
      userId: ctx.userId,
      deviceId: ctx.deviceId,
    });
    const count = (l: string) => report.connectors.filter((c) => c.light === l).length;
    return { verdi: count('green'), gialli: count('yellow'), rossi: count('red'), grigi: count('grey') };
  };
}
