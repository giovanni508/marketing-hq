import type { ActionLevel, ConnectorLight, Id } from '../contracts/common.ts';
import type { DraftStatus } from '../contracts/draft.ts';
import type { RunStatus } from '../contracts/run.ts';
import type { AutomationStateReader } from '../jobs/automation-state.ts';

/**
 * Letture per la situazione di HQ (decisione 550): ciò che aspetta e ciò che è successo da un certo momento, su tanti
 * clienti insieme. Fuori dai contratti: sono righe senza i contenuti pesanti (payload delle bozze, consegne delle run).
 */
export interface SituationDraft {
  id: Id;
  clientId: Id | null;
  agentSlug: string;
  title: string;
  level: ActionLevel;
  isPublication: boolean;
  requiresCapo: boolean;
  status: DraftStatus;
  costEur: number | null;
  createdAt: string;
  decidedBy: Id | null;
  decidedAt: string | null;
  executedAt: string | null;
  /** HQ non sa se l'azione è avvenuta: lo conferma il Capo. */
  unverified: boolean;
}

export interface SituationRun {
  id: Id;
  clientId: Id | null;
  agentSlug: string;
  automationId: string | null;
  status: RunStatus;
  error: string | null;
  at: string;
}

export interface SituationEvent {
  type: string;
  summary: string;
  clientId: Id | null;
  agentSlug: string | null;
  severity: string | null;
  link: string | null;
  /** Run a cui si riferisce, se si riferisce a una run. */
  runId: Id | null;
  at: string;
}

export interface SituationFile {
  clientId: Id;
  name: string;
  url: string;
  folder: string;
  uploadedBy: string | null;
  modifiedAt: string;
  /** Quando HQ lo ha visto per la prima volta. */
  seenAt: string;
}

export interface SituationRows {
  /** Bozze aperte: in attesa, approvate ma non ancora eseguite, non riuscite, con l'esito da verificare. */
  open: SituationDraft[];
  /** Bozze decise o eseguite da quel momento. */
  decided: SituationDraft[];
  runs: SituationRun[];
  events: SituationEvent[];
  files: SituationFile[];
  /** Prime letture di una cartella: quei file c'erano già, non sono novità. */
  firstReads: Array<{ clientId: Id; count: number; at: string }>;
  costs: Array<{ clientId: Id | null; service: string; eur: number }>;
  lights: Array<{ userId: Id; connectorId: string; light: ConnectorLight }>;
}

export interface SituationQuery {
  workspaceId: Id;
  clientIds: readonly Id[];
  /** Anche ciò che non è di nessun cliente. */
  agency: boolean;
  from: string;
}

export interface SituationReader {
  /** Clienti attivi o in onboarding con agenti, automazioni e account (questi con id e nome). */
  states: AutomationStateReader;
  /** Le run riuscite di un lavoro da quel momento, per quel cliente (o per tutta l'agenzia). */
  doneRuns(q: {
    workspaceId: Id;
    automationId: string;
    clientId: Id | null;
    since: string;
  }): Promise<Array<{ at: string; forUserId: Id | null }>>;
  rows(q: SituationQuery): Promise<SituationRows>;
}
