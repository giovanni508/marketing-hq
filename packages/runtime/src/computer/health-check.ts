import { HealthChecker } from '@hq/connectors/node';
import type { JobHandler } from '@hq/core';
import type { ComputerHandlerContext } from './handler-context.ts';

/** Id del connettore dal payload del job: assente (o non valido) = tutti i connettori del computer. */
export function connectorIdOf(payload: unknown): string | null {
  if (typeof payload !== 'object' || payload === null) return null;
  const id = (payload as { connectorId?: unknown }).connectorId;
  return typeof id === 'string' && /^[a-z0-9][a-z0-9-]{0,62}$/.test(id) ? id : null;
}

/**
 * Job `health_check`: le spie dei connettori di QUESTA persona e computer, scritte in `connector_status`.
 * Con `payload.connectorId` controlla solo quel connettore ("Testa" in Connessioni); senza controlla tutti
 * ("Aggiorna i connettori", decisione 377).
 */
export function createHealthCheckHandler(ctx: ComputerHandlerContext): JobHandler {
  return async (job) => {
    const checker = new HealthChecker({
      ...ctx.healthDeps,
      store: ctx.store.collaboration,
      bus: ctx.bus,
      now: ctx.now,
    });
    const only = connectorIdOf(job.payload);
    const report = await checker.check(
      { workspaceId: job.workspaceId, userId: ctx.userId, deviceId: ctx.deviceId },
      only ? [only] : undefined,
    );
    const count = (l: string) => report.connectors.filter((c) => c.light === l).length;
    return { verdi: count('green'), gialli: count('yellow'), rossi: count('red'), grigi: count('grey') };
  };
}
