import { type Actor, MemoryScope, WORKSPACE_IDS } from '@hq/core';
import { MemoryError } from './errors.ts';
import type { MemoryContext } from './service.ts';

/** Livelli scrivibili da un agente quando il runner non li indica. */
export const DEFAULT_AGENT_WRITE_SCOPES: MemoryScope[] = ['client', 'agent'];

export interface McpEnv {
  [key: string]: string | undefined;
}

function parseScopes(raw: string | undefined, name: string): MemoryScope[] | undefined {
  if (!raw?.trim()) return undefined;
  return raw.split(',').map((s) => {
    const r = MemoryScope.safeParse(s.trim());
    if (!r.success)
      throw new MemoryError(
        'invalid_input',
        `${name}: livello non valido "${s.trim()}" (team, sector, client, agent)`,
      );
    return r.data;
  });
}

/**
 * Contesto del server MCP dalle variabili d'ambiente, impostate dal runner all'avvio della run
 * (l'agente non può cambiarle):
 * HQ_WORKSPACE_ID, HQ_AGENT_SLUG | HQ_USER_ID, HQ_RUN_ID, HQ_CLIENT_ID, HQ_SECTOR_IDS (virgole),
 * HQ_MEMORY_READ_SCOPES, HQ_MEMORY_WRITE_SCOPES.
 */
export function contextFromEnv(env: McpEnv): MemoryContext {
  const simulated = env.HQ_MODE === 'simulated';
  const workspaceId = env.HQ_WORKSPACE_ID ?? (simulated ? WORKSPACE_IDS.salesProcess : undefined);
  if (!workspaceId) throw new MemoryError('invalid_input', 'manca HQ_WORKSPACE_ID');
  let actor: Actor;
  if (env.HQ_AGENT_SLUG) actor = { type: 'agent', agentSlug: env.HQ_AGENT_SLUG };
  else if (env.HQ_USER_ID) actor = { type: 'person', userId: env.HQ_USER_ID };
  else if (simulated) actor = { type: 'system' };
  else throw new MemoryError('invalid_input', 'manca HQ_AGENT_SLUG o HQ_USER_ID (chi scrive?)');
  const read = parseScopes(env.HQ_MEMORY_READ_SCOPES, 'HQ_MEMORY_READ_SCOPES');
  // senza livelli dichiarati un agente scrive solo dove scrivono "tutti gli agenti": cliente e propria memoria
  // (team e settore restano a Capo e Alfred, che li ricevono dal manifest tramite HQ_MEMORY_WRITE_SCOPES)
  const write =
    parseScopes(env.HQ_MEMORY_WRITE_SCOPES, 'HQ_MEMORY_WRITE_SCOPES') ??
    (actor.type === 'agent' ? DEFAULT_AGENT_WRITE_SCOPES : undefined);
  return {
    workspaceId,
    actor,
    runId: env.HQ_RUN_ID || null,
    clientId: env.HQ_CLIENT_ID || null,
    agentSlug: env.HQ_AGENT_SLUG || null,
    sectorIds: env.HQ_SECTOR_IDS
      ? env.HQ_SECTOR_IDS.split(',')
          .map((s) => s.trim())
          .filter(Boolean)
      : [],
    ...(read ? { allowedReadScopes: read } : {}),
    ...(write ? { allowedWriteScopes: write } : {}),
  };
}
