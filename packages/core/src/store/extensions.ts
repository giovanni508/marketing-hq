/**
 * Estensioni locali del DataStore: i contratti non hanno (ancora) repository per agenti, account
 * dei clienti, settori e lettura dei piani social. Le implementazioni (PGlite e Supabase) stanno in
 * `@hq/db`; il core dipende solo da queste interfacce. Proposta di integrazione nei contratti: vedi
 * il report del backend.
 */
import type {
  AgentManifest,
  ClientAccount,
  DataStore,
  Id,
  MemberRole,
  SocialPlan,
  SocialPlanVersion,
} from '../contracts/index.ts';

export interface InstalledAgent {
  workspaceId: Id;
  slug: string;
  version: string;
  phase1: 'active' | 'coming_soon';
  enabled: boolean;
  activePromptVersionId: Id | null;
}

export interface PromptVersionRow {
  id: Id;
  workspaceId: Id;
  agentSlug: string;
  version: number;
  body: string;
  origin: 'manual' | 'proposed';
  createdAt: string;
}

export interface AgentRepository {
  /** Crea o aggiorna la riga `agents` dal manifest (solo Capo o service). */
  upsertFromManifest(workspaceId: Id, manifest: AgentManifest): Promise<InstalledAgent>;
  list(workspaceId: Id): Promise<InstalledAgent[]>;
  get(workspaceId: Id, slug: string): Promise<InstalledAgent | null>;
  /** Prompt attivo (versione puntata da `agents.active_prompt_version_id`). */
  getActivePrompt(workspaceId: Id, slug: string): Promise<PromptVersionRow | null>;
  listPromptVersions(workspaceId: Id, slug: string): Promise<PromptVersionRow[]>;
  /** Rende attiva una versione esistente. */
  activatePromptVersion(workspaceId: Id, agentSlug: string, promptVersionId: Id): Promise<void>;
  /** Registra una nuova versione e la rende attiva. */
  addPromptVersion(input: {
    workspaceId: Id;
    agentSlug: string;
    body: string;
    origin: 'manual' | 'proposed';
  }): Promise<PromptVersionRow>;
}

export interface ClientSectorRef {
  sectorId: Id;
  slug: string;
  confidence: number;
  isPrimary: boolean;
  confirmed: boolean;
}

export interface ClientExtrasRepository {
  listAccounts(clientId: Id): Promise<ClientAccount[]>;
  listSectors(clientId: Id): Promise<ClientSectorRef[]>;
  /** Ruolo e assegnazione di una persona rispetto a un cliente (serve al gate per chi ha approvato). */
  memberAccess(
    workspaceId: Id,
    userId: Id,
    clientId: Id | null,
  ): Promise<{ role: MemberRole; isAssigned: boolean } | null>;
}

export interface SocialReader {
  getPlan(planId: Id): Promise<SocialPlan | null>;
  listPlans(clientId: Id): Promise<SocialPlan[]>;
  latestVersion(planId: Id): Promise<SocialPlanVersion | null>;
}

/** DataStore del contratto più le estensioni locali. È il tipo che il core usa ovunque. */
export type HqStore = DataStore & {
  agents: AgentRepository;
  clientExtras: ClientExtrasRepository;
  socialReader: SocialReader;
};
