import type { AutomationClientState, AutomationStateReader, PlanStepRef } from '@hq/core';
import { type Filter, f, type Gateway } from './gateway.ts';

const RECEIVE_WORK = ['active', 'onboarding'];

/** Stato dei clienti per i lavori automatici (decisione 551): quattro letture sole, qualunque sia il numero di clienti. */
export function createAutomationStateReader(g: Gateway): AutomationStateReader {
  return async (workspaceId, only) => {
    const ofWorkspace = f.eq('workspace_id', workspaceId);
    const ofClient: Filter[] = only ? [ofWorkspace, f.eq('client_id', only)] : [ofWorkspace];
    const [clients, toggles, overrides, accounts] = await Promise.all([
      g.select('clients', {
        columns: ['id'],
        where: [ofWorkspace, f.in('status', RECEIVE_WORK), ...(only ? [f.eq('id', only)] : [])],
        order: [{ column: 'created_at' }],
      }),
      g.select('client_agents', { columns: ['client_id', 'agent_slug', 'enabled'], where: ofClient }),
      g.select('client_automations', { columns: ['client_id', 'automation_id', 'enabled'], where: ofClient }),
      g.select('client_accounts', {
        columns: ['client_id', 'service', 'kind', 'external_id', 'label'],
        where: ofClient,
      }),
    ]);
    return clients.map((c): AutomationClientState => {
      const mine = (r: { client_id?: unknown }) => r.client_id === c.id;
      return {
        clientId: c.id as string,
        agents: new Map(toggles.filter(mine).map((t) => [t.agent_slug as string, t.enabled === true])),
        overrides: new Map(
          overrides.filter(mine).map((o) => [o.automation_id as string, o.enabled === true]),
        ),
        accounts: accounts.filter(mine).map((a) => ({
          service: a.service as string,
          kind: a.kind as string,
          externalId: a.external_id as string,
          label: typeof a.label === 'string' ? a.label : null,
        })),
      };
    });
  };
}

/** Passi di un piano di Zeno, quanto basta allo scheduler per non rifare ciò che il piano fa già (decisione 551). */
export function createPlanStepsReader(g: Gateway): (chainRunId: string) => Promise<PlanStepRef[]> {
  return async (chainRunId) =>
    (
      await g.select('chain_run_steps', {
        columns: ['position', 'agent_slug', 'automation_id', 'status', 'run_id'],
        where: [f.eq('chain_run_id', chainRunId)],
        order: [{ column: 'position' }],
      })
    ).map((s) => ({
      position: Number(s.position),
      agentSlug: s.agent_slug as string,
      automationId: typeof s.automation_id === 'string' ? s.automation_id : null,
      status: s.status as string,
      runId: typeof s.run_id === 'string' ? s.run_id : null,
    }));
}
