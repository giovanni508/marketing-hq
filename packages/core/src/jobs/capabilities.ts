import type { ClaudeExecutor, Id } from '../contracts/index.ts';
import type { HqStore } from '../store/extensions.ts';

/**
 * Capacità di questo computer per il claim dei job: `claude` (se il CLI è installato e loggato)
 * più i connettori con spia verde o gialla (gialla = funziona, ma account diverso o lento).
 */
export async function deviceCapabilities(input: {
  store: HqStore;
  workspaceId: Id;
  userId: Id;
  deviceId: Id;
  executor?: ClaudeExecutor;
}): Promise<string[]> {
  const caps = new Set<string>();
  if (input.executor) {
    const s = await input.executor.status();
    if (s.installed && s.loggedIn) caps.add('claude');
  } else {
    caps.add('claude');
  }
  const statuses = await input.store.collaboration.listConnectorStatus(input.workspaceId, {
    userId: input.userId,
  });
  for (const s of statuses) {
    if (s.deviceId !== null && s.deviceId !== input.deviceId) continue;
    if (s.light === 'green' || s.light === 'yellow') caps.add(s.connectorId);
  }
  return [...caps];
}
