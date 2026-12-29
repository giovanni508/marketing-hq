import type { ActionSpec, AgentManifest, AutomationSpec, Id } from '../contracts/index.ts';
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
  /** Di questo cliente si sa abbastanza per scrivere qualcosa di suo (decisione 585). */
  known: boolean;
}

/** Ciò che dice chi è un cliente. Vanno bene anche i nomi delle colonne del database. */
export interface ClientBasics {
  website?: unknown;
  description?: unknown;
  brandVoice?: unknown;
  services?: unknown;
  priceList?: unknown;
  offers?: unknown;
  /** Quanti settori ha. */
  sectors: number;
}

/**
 * Basta una cosa sola: settore, sito, descrizione, servizi, listino, offerte o tono. Con il solo nome un piano sarebbe
 * inventato, uguale per chiunque: prima si completano i dati (decisione 585).
 */
export function isClientKnown(c: ClientBasics): boolean {
  const said = (v: unknown): boolean =>
    typeof v === 'string'
      ? v.trim() !== ''
      : Array.isArray(v)
        ? v.length > 0
        : typeof v === 'object' && v !== null && Object.keys(v).length > 0;
  return (
    c.sectors > 0 || [c.website, c.description, c.brandVoice, c.services, c.priceList, c.offers].some(said)
  );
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
          const [toggles, overrides, accounts, sectors] = await Promise.all([
            store.clients.listAgentToggles(c.id),
            store.clients.listAutomationOverrides(c.id),
            store.clientExtras.listAccounts(c.id),
            store.clientExtras.listSectors(c.id),
          ]);
          return {
            clientId: c.id,
            agents: new Map(toggles.map((t) => [t.agentSlug, t.enabled])),
            overrides: new Map(overrides.map((o) => [o.automationId, o.enabled])),
            accounts,
            known: isClientKnown({ ...c, sectors: sectors.length }),
          };
        }),
    );
  };
}

/**
 * Il lavoro ha bisogno dell'account pubblicitario Meta del cliente (decisione 585). Conta il lavoro, non l'agente: Sole
 * ha Meta tra i connettori obbligatori per il report, ma il piano editoriale lo scrive senza. Di una bozza approvata
 * conta il connettore dell'azione; un lancio libero può usare tutto ciò che l'agente richiede.
 */
export function needsMetaAccount(
  manifest: Pick<AgentManifest, 'requires'>,
  work: {
    automation?: Pick<AutomationSpec, 'tools'> | null;
    approvedAction?: Pick<ActionSpec, 'connector'> | null;
  },
): boolean {
  if (!manifest.requires.mcp.includes('meta-ads')) return false;
  if (work.approvedAction?.connector) return work.approvedAction.connector === 'meta-ads';
  return work.automation ? work.automation.tools.includes('meta-ads') : true;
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
