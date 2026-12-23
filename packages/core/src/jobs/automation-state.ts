import type { AgentManifest, AutomationSpec, Id } from '../contracts/index.ts';
import type { HqStore } from '../store/extensions.ts';

/** Ciò che decide se un'automazione parte per un cliente (decisione 551). */
export interface AutomationClientState {
  clientId: Id;
  /** Agenti accesi o spenti per il cliente (assente = spento). */
  agents: ReadonlyMap<string, boolean>;
  /** Automazioni accese o spente a mano; le altre seguono `defaultEnabled`. */
  overrides: ReadonlyMap<string, boolean>;
  /** Id e nome dell'account servono a chi legge più clienti insieme (decisione 550), non ai lavori automatici. */
  accounts: ReadonlyArray<{ service: string; kind: string; externalId?: string; label?: string | null }>;
}

/**
 * Stato dei clienti che possono ricevere lavori (attivi o in onboarding), tutti o uno solo. Il database lo legge con
 * quattro richieste (`createAutomationStateReader` di @hq/db); `storeStateReader` va bene per le prove.
 */
export type AutomationStateReader = (workspaceId: Id, only?: Id) => Promise<AutomationClientState[]>;

export function storeStateReader(store: Pick<HqStore, 'clients' | 'clientExtras'>): AutomationStateReader {
  return async (workspaceId, only) => {
    const one = only ? await store.clients.get(only) : null;
    const clients = only
      ? one && one.workspaceId === workspaceId
        ? [one]
        : []
      : await store.clients.list(workspaceId);
    return Promise.all(
      clients
        .filter((c) => c.status === 'active' || c.status === 'onboarding')
        .map(async (c) => {
          const [toggles, overrides, accounts] = await Promise.all([
            store.clients.listAgentToggles(c.id),
            store.clients.listAutomationOverrides(c.id),
            store.clientExtras.listAccounts(c.id),
          ]);
          return {
            clientId: c.id,
            agents: new Map(toggles.map((t) => [t.agentSlug, t.enabled])),
            overrides: new Map(overrides.map((o) => [o.automationId, o.enabled])),
            accounts,
          };
        }),
    );
  };
}

/** Strumenti interni: non sono una fonte di dati del cliente. */
const INTERNAL_TOOLS = new Set(['google-drive', 'hq-memory', 'hq', 'playbook', 'agents', 'evals', '*']);
/** Account che un cliente deve avere per ciascun servizio: il primo è quello che serve agli agenti che lo richiedono. */
const ACCOUNT_KINDS: Record<string, readonly string[]> = {
  ghl: ['location'],
  'meta-ads': ['ad_account', 'page', 'instagram'],
};

/**
 * Servizio che manca al cliente perché il lavoro abbia senso, o null. Manca quando un connettore obbligatorio dell'agente
 * non ha l'account del cliente, o quando nessuna delle fonti dell'automazione ce l'ha: la run consumerebbe per dire che
 * non può lavorare.
 */
export function missingAccountFor(
  manifest: Pick<AgentManifest, 'requires'>,
  automation: Pick<AutomationSpec, 'tools'>,
  state: Pick<AutomationClientState, 'accounts'>,
): string | null {
  const sources = automation.tools.filter((t) => !INTERNAL_TOOLS.has(t));
  const has = (service: string, kinds: readonly string[]) =>
    state.accounts.some((a) => a.service === service && kinds.includes(a.kind));
  const missing = sources.filter((t) => ACCOUNT_KINDS[t] && !has(t, ACCOUNT_KINDS[t]));
  const mandatory = sources.find(
    (t) => manifest.requires.mcp.includes(t) && ACCOUNT_KINDS[t] && !has(t, ACCOUNT_KINDS[t].slice(0, 1)),
  );
  if (mandatory) return mandatory;
  return missing.length > 0 && missing.length === sources.length ? (missing[0] ?? null) : null;
}
