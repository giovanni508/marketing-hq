/**
 * Porte (solo tipi) verso il mondo esterno. Ogni porta ha un'implementazione reale e una simulata
 * (HQ_MODE=simulated): il core dipende solo da queste interfacce.
 */

import type { AccountDiscovery, AccountDiscoveryReport, DiscoveryHintsInput } from './account-discovery.ts';
import type { ActivityEvent, CostEntry } from './activity.ts';
import type { AgentManifest } from './agent.ts';
import type {
  ChatChannelKey,
  ChatMention,
  ChatMessage,
  ChatMessageKind,
  ChatRead,
  ChatReplyClaimStatus,
  ChatUnread,
  ChatWorkProposal,
} from './chat.ts';
import type {
  Client,
  ClientAccount,
  ClientAgentToggle,
  ClientAutomationOverride,
  NewClientAccount,
  NewClientInput,
} from './client.ts';
import type { ClientResearch, ClientResearchReport, ResearchScope } from './client-research.ts';
import type { ConnectorLight, Id, JsonObject, JsonValue, MemberRole, ModelTier } from './common.ts';
import type { ConnectorStatus } from './connector.ts';
import type { Draft, DraftStatus, Feedback } from './draft.ts';
import type {
  DriveClientCredentials,
  DriveClientInput,
  DriveClientStatus,
  DriveFileEntry,
  DriveFolder,
  DriveLink,
  FolderTemplate,
} from './drive.ts';
import type { HqEvent, HqEventOf, HqEventType } from './events.ts';
import type {
  ClientImport,
  ClientImportItem,
  ClientImportItemKind,
  ClientImportPhase,
  ClientImportSource,
} from './import.ts';
import type { DeviceInventory } from './inventory.ts';
import type { Job, JobKind, JobSource } from './job.ts';
import type { Lesson, MemoryEntry, MemoryLink, MemorySearchQuery } from './memory.ts';
import type { Run, RunEvent } from './run.ts';
import type { SocialPlan, SocialPlanStatus, SocialPlanVersion, SocialPost } from './social.ts';
import type {
  TELEGRAM_ZENO_SLUG,
  TelegramActionClaim,
  TelegramActionKind,
  TelegramActionToken,
  TelegramChatType,
  TelegramCodeStatus,
  TelegramDeliveryResult,
  TelegramEditMessageText,
  TelegramGroup,
  TelegramGroupNotify,
  TelegramId,
  TelegramIssuedCode,
  TelegramLaunchRefusal,
  TelegramNotice,
  TelegramOrderCreateStatus,
  TelegramOrderProposal,
  TelegramOutboxItem,
  TelegramSender,
  TelegramSendMessage,
  TelegramStatusMessage,
  TelegramUserLink,
  TranscriptResult,
} from './telegram.ts';
import type {
  Device,
  Member,
  NewWorkspaceInput,
  NewWorkspaceInvite,
  Presence,
  Workspace,
  WorkspaceCatalog,
  WorkspaceInvite,
  WorkspaceSettings,
} from './workspace.ts';

// ---------------------------------------------------------------------------
// Claude Code
// ---------------------------------------------------------------------------

export interface ClaudeStatus {
  installed: boolean;
  loggedIn: boolean;
  version: string | null;
  /** Server MCP visti da `claude mcp list` (nome → stato grezzo). */
  mcpServers: Array<{ name: string; status: string }>;
}

export interface ClaudeRunRequest {
  /** Prompt utente (contesto composto dal runner). */
  prompt: string;
  systemPrompt: string;
  model: ModelTier | (string & {});
  /** Tool consentiti dal manifest (nomi Claude Code / MCP). */
  allowedTools: string[];
  cwd: string;
  /** Strumenti negati in questa run (in più a quelli sempre negati dall'esecutore), es. le scritture MCP. */
  disallowedTools?: string[];
  maxTurns?: number;
  /**
   * Guardia delle azioni: l'esecutore installa l'hook `hq-action-guard` (PreToolUse e SessionStart) con queste
   * regole. Ogni strumento MCP non concesso è negato; la sola scrittura ammessa è quella della bozza approvata,
   * identica. `logFile` è il log delle decisioni che il runner legge.
   */
  actionGuard?: { policyFile: string; logFile: string };
  /**
   * Nessuno strumento (contratti 1.5, risposte in chat): nessuno strumento integrato (`--tools ""`) e nessun server
   * MCP (`--strict-mcp-config` senza configurazioni), in più ai divieti e alla guardia.
   */
  noTools?: boolean;
  /**
   * `replace`: il system prompt sostituisce quello di Claude Code (`--system-prompt-file`) invece di aggiungersi
   * (default `append`). Solo per chiamate senza strumenti: meno token e nessuna istruzione sugli strumenti.
   */
  systemPromptMode?: 'append' | 'replace';
  /**
   * Etichette per log e costi. `purpose: 'chat-reply'` (contratti 1.5): risposta di un agente in chat, fase `light`;
   * `runId` è la run del messaggio a cui si risponde o, senza run, l'id del messaggio.
   */
  meta: {
    runId: Id;
    agentSlug: string;
    phase: 'draft' | 'critique' | 'escalation' | 'light';
    purpose?: 'chat-reply';
  };
}

/** Eventi normalizzati da `claude -p --output-format stream-json`. */
export type ClaudeStreamEvent =
  | { type: 'text'; text: string }
  | { type: 'tool_use'; id: string; name: string; input: JsonValue }
  | { type: 'tool_result'; toolUseId: string; isError: boolean; content: string }
  | { type: 'usage'; model: string; inputTokens: number; outputTokens: number }
  | {
      type: 'result';
      text: string;
      isError: boolean;
      durationMs: number;
      costUsd: number | null;
      /** La chiamata è fallita perché è finito il limite di Claude: fino a quando, e se vale per tutti i modelli. */
      limit?: { until: string; allModels: boolean };
    };

/** Esegue Claude Code. Implementazioni: `LocalCliExecutor` (CLI locale), `FakeExecutor` (test). */
export interface ClaudeExecutor {
  readonly kind: 'local-cli' | 'fake' | (string & {});
  /**
   * L'esecutore sa installare la guardia delle azioni (`ClaudeRunRequest.actionGuard`). Senza, il runner non
   * concede mai uno strumento di scrittura (si fallisce chiusi).
   */
  readonly supportsActionGuard?: boolean;
  status(): Promise<ClaudeStatus>;
  run(request: ClaudeRunRequest, signal?: AbortSignal): AsyncIterable<ClaudeStreamEvent>;
}

// ---------------------------------------------------------------------------
// Google Drive
// ---------------------------------------------------------------------------

export interface DriveFolderRef {
  id: string;
  name: string;
  url: string;
  /** Drive condiviso (preferito) o cartella condivisa del Drive personale. */
  sharedDriveId: string | null;
}

export interface DriveFileRef {
  id: string;
  name: string;
  mimeType: string;
  url: string;
  sizeBytes: number | null;
  modifiedAt: string;
  lastModifiedByName: string | null;
  isFolder: boolean;
}

export interface EnsureTemplateResult {
  created: Array<{ logicalPath: string; folder: DriveFolderRef }>;
  existing: Array<{ logicalPath: string; folder: DriveFolderRef }>;
}

/** Accesso a Drive con l'account della persona. Implementazioni: `GoogleDriveClient`, `LocalFsDrive`. */
export interface DriveClient {
  getFolder(folderId: string): Promise<DriveFolderRef | null>;
  listChildren(
    folderId: string,
    options?: { foldersOnly?: boolean; modifiedAfter?: string },
  ): Promise<DriveFileRef[]>;
  /** Idempotente: restituisce la cartella esistente con lo stesso nome invece di duplicarla. */
  ensureFolder(parentId: string, name: string): Promise<{ folder: DriveFolderRef; created: boolean }>;
  /** Crea le sottocartelle mancanti del template senza toccare quelle esistenti. */
  ensureTemplate(rootFolderId: string, template: FolderTemplate): Promise<EnsureTemplateResult>;
  /** Testo estratto (documenti, PDF); null se il tipo non è leggibile. */
  readText(fileId: string): Promise<string | null>;
  /** Il file com'è (una foto da cui generare, un'immagine da caricare); oltre `maxBytes` rifiuta. */
  readBytes?(
    fileId: string,
    options: { maxBytes: number },
  ): Promise<{ name: string; mimeType: string; bytes: Uint8Array }>;
  upload(input: {
    parentId: string;
    name: string;
    mimeType: string;
    content: Uint8Array | string;
    logicalPath: string;
  }): Promise<DriveLink>;
  /** Verifica chi del team ha accesso alla cartella. */
  checkAccess(folderId: string, emails: string[]): Promise<Array<{ email: string; hasAccess: boolean }>>;
}

/** Scrittura di un output di un agente su Drive (implementazione: `driveOutputWriter` di @hq/drive). */
export interface AgentOutputWriteInput {
  workspaceId: Id;
  /** Null = output di workspace (es. briefing su più clienti), nella cartella Drive del workspace. */
  clientId: Id | null;
  /** Radice Drive del cliente o del workspace. */
  rootFolderId: string;
  agentSlug: string;
  title: string;
  content: string | Uint8Array;
  /** Cartella logica dichiarata, es. "06_Report/Briefing" (le cartelle mensili ricevono la sottocartella AAAA-MM). */
  folder: string;
  extension: 'md' | 'html' | 'json' | 'csv' | 'png' | 'jpg' | 'mp4';
  runId: Id | null;
  draftId?: Id | null;
  date?: Date;
  /** Fuso del nome e della sottocartella mensile (default Europe/Rome). */
  timeZone?: string;
}

export interface AgentOutputWriter {
  write(input: AgentOutputWriteInput): Promise<DriveLink>;
}

/**
 * Collegamento Meta attuale nel Claude Code di chi lancia (il connettore lavora su un solo ad account per volta,
 * docs/CONNETTORI.md §1.4). Si legge prima di ogni run che usa Meta, per confrontarlo con il cliente.
 */
export interface MetaConnectionProbe {
  current(): Promise<{ adAccountId: string | null; pageId: string | null } | null>;
}

// ---------------------------------------------------------------------------
// Meta Ads e GoHighLevel (via MCP del Claude Code della persona, mai chiamati direttamente dall'app)
// ---------------------------------------------------------------------------

export interface InsightRow {
  date: string;
  campaignId: string | null;
  adId: string | null;
  spendEur: number;
  impressions: number;
  clicks: number;
  ctr: number;
  cpl: number | null;
  roas: number | null;
  frequency: number | null;
}

export interface MetaAdsPort {
  getInsights(input: {
    adAccountId: string;
    since: string;
    until: string;
    level: 'account' | 'campaign' | 'ad';
  }): Promise<InsightRow[]>;
  listCampaigns(
    adAccountId: string,
  ): Promise<Array<{ id: string; name: string; status: string; dailyBudgetEur: number | null }>>;
  /** Azione reale: crea la campagna sempre in PAUSA. Richiede un Draft approvato. */
  createPausedCampaign(input: {
    adAccountId: string;
    draftId: Id;
    spec: JsonObject;
  }): Promise<{ campaignId: string }>;
  /** Azione reale: pubblica su pagina Facebook o profilo Instagram. Richiede un Draft approvato dal Capo. */
  publishPost(input: {
    channel: 'facebook' | 'instagram';
    pageOrIgId: string;
    caption: string;
    mediaUrls: string[];
    idempotencyKey: string;
  }): Promise<{ externalId: string; url: string }>;
  listComments(input: {
    pageOrIgId: string;
    since: string;
  }): Promise<Array<{ id: string; text: string; author: string; createdAt: string }>>;
}

export interface GhlReview {
  id: string;
  rating: number;
  text: string;
  author: string;
  createdAt: string;
  replied: boolean;
  source: string;
}

export interface GhlPort {
  listReviews(input: { locationId: string; since?: string }): Promise<GhlReview[]>;
  /** Azione reale (pubblicazione): richiede un Draft approvato dal Capo. */
  replyToReview(input: { locationId: string; reviewId: string; text: string; draftId: Id }): Promise<void>;
  listAppointments(input: {
    locationId: string;
    from: string;
    to: string;
  }): Promise<Array<{ id: string; title: string; startsAt: string; contactName: string | null }>>;
  listNewLeads(input: {
    locationId: string;
    since: string;
  }): Promise<Array<{ id: string; name: string; source: string | null; createdAt: string }>>;
  /** Azione reale: richiesta di recensione a un contatto. */
  /** Richiesta di recensione: canale (es. sms, email, whatsapp) e testo sono quelli della bozza approvata. */
  sendReviewRequest(input: {
    locationId: string;
    contactId: string;
    channel: string;
    text: string;
    draftId: Id;
  }): Promise<void>;
}

// ---------------------------------------------------------------------------
// Regola di spesa (una sola: `decideSpend` di @hq/costs, iniettata nel gate come `costsSpendPolicy`)
// ---------------------------------------------------------------------------

/** `message`: messaggi a pagamento (SMS di GHL, a segmento). */
export type SpendKind = 'image' | 'video' | 'audio' | 'speech' | 'message' | 'other';

export interface SpendPolicyInput {
  kind: SpendKind;
  /** Stima in euro; null = non stimabile (serve sempre conferma). */
  estimatedEur: number | null;
  /** La stima poggia su prezzi non confermati: si confronta con il tetto con un margine. */
  unverified?: boolean;
  /** Tetto mensile del workspace: è il vincolo (default 0 € = ogni spesa chiede conferma). */
  workspaceCapEur: number;
  /** Speso nel mese (fuso di Roma) da tutte le persone del workspace, ognuna con il suo account (decisione 410). */
  spentThisMonthEur: number;
  /** Sotto-tetto facoltativo del cliente: null = vale solo quello del workspace. */
  clientCapEur?: number | null;
  spentThisMonthClientEur?: number;
  /** Tetto per run dal manifest dell'agente. */
  maxPerRunEur?: number | null;
  spentInRunEur?: number;
}

export interface SpendPolicyDecision {
  mode: 'autonomous' | 'confirm';
  /** Motivi in italiano, mostrati accanto all'importo nella richiesta di conferma. */
  reasons: string[];
  exceedsCap: boolean;
  comparedEur: number | null;
}

/** Regola di spesa. Il core non ne ha una sua: la riceve (fallisce chiusa se manca). */
export interface SpendPolicy {
  decide(input: SpendPolicyInput): SpendPolicyDecision;
}

// ---------------------------------------------------------------------------
// Event bus
// ---------------------------------------------------------------------------

export type Unsubscribe = () => void;

export interface EventBus {
  publish(event: HqEvent): Promise<void>;
  subscribe<T extends HqEventType>(
    type: T,
    handler: (event: HqEventOf<T>) => void | Promise<void>,
  ): Unsubscribe;
  subscribeAll(handler: (event: HqEvent) => void | Promise<void>): Unsubscribe;
}

// ---------------------------------------------------------------------------
// DataStore: repository su Supabase (o PGlite nei test). Sempre con la sessione della persona (RLS).
// ---------------------------------------------------------------------------

export interface WorkspaceRepository {
  listMine(): Promise<Array<Workspace & { role: MemberRole }>>;
  getSettings(workspaceId: Id): Promise<WorkspaceSettings>;
  updateSettings(
    workspaceId: Id,
    patch: Partial<Omit<WorkspaceSettings, 'workspaceId' | 'updatedAt'>>,
  ): Promise<WorkspaceSettings>;
  listMembers(workspaceId: Id): Promise<Member[]>;
  dbSizeBytes(): Promise<number>;
  /**
   * Crea un workspace e ne fa Capo chi chiama (contratti 1.8, RPC `create_workspace`): solo un fondatore (email in
   * `private.workspace_founders`) o chi è già Capo di un workspace. `catalog` = `buildWorkspaceCatalog()`.
   */
  create(input: NewWorkspaceInput & { catalog: WorkspaceCatalog }): Promise<Workspace>;
  /** Inviti del workspace (solo il Capo li vede: RLS). */
  listInvites(workspaceId: Id): Promise<WorkspaceInvite[]>;
  /** Il Capo invita un'email con un ruolo; nessuna email parte da qui (la persona entra con Google o il link). */
  invite(input: NewWorkspaceInvite): Promise<WorkspaceInvite>;
  revokeInvite(inviteId: Id): Promise<void>;
  /** Alla prima visita: entra nei workspace che hanno invitato l'email verificata della sessione. */
  acceptMyInvites(): Promise<Member[]>;
}

export interface ClientRepository {
  list(workspaceId: Id, filter?: { sectorId?: Id; assignedTo?: Id }): Promise<Client[]>;
  get(clientId: Id): Promise<Client | null>;
  create(input: Omit<Client, 'id' | 'createdAt' | 'updatedAt'>): Promise<Client>;
  update(
    clientId: Id,
    patch: Partial<Omit<Client, 'id' | 'workspaceId' | 'createdAt' | 'updatedAt'>>,
  ): Promise<Client>;
  listAgentToggles(clientId: Id): Promise<ClientAgentToggle[]>;
  setAgentEnabled(clientId: Id, agentSlug: string, enabled: boolean): Promise<ClientAgentToggle>;
  listAutomationOverrides(clientId: Id): Promise<ClientAutomationOverride[]>;
  setAutomationOverride(
    input: Omit<ClientAutomationOverride, 'updatedBy' | 'updatedAt'>,
  ): Promise<ClientAutomationOverride>;
  listDriveFolders(clientId: Id): Promise<DriveFolder[]>;
  upsertDriveFolders(folders: Array<Omit<DriveFolder, 'id' | 'createdAt'>>): Promise<DriveFolder[]>;
  listDriveFiles(
    clientId: Id,
    options?: { logicalPathPrefix?: string; since?: string },
  ): Promise<DriveFileEntry[]>;
  upsertDriveFiles(files: Array<Omit<DriveFileEntry, 'id' | 'indexedAt'>>): Promise<number>;
  /**
   * "Nuovo cliente" (contratti 1.8, RPC `create_client`): scheda, settore, account, cartella Drive radice e
   * assegnazioni in una transazione; solo Capo o Manager (il Manager è assegnato da sé). I toggle degli agenti li crea
   * il DB (decisione 18). Le sottocartelle Drive no: vedi docs/PRODUZIONE.md §3.
   */
  createNew(input: NewClientInput): Promise<Client>;
}

export interface RunRepository {
  /** `id` solo quando serve saperlo prima (la cartella dei file da dare al browser). */
  create(input: Omit<Run, 'id' | 'createdAt'> & { id?: Id }): Promise<Run>;
  update(runId: Id, patch: Partial<Omit<Run, 'id' | 'workspaceId' | 'createdAt'>>): Promise<Run>;
  get(runId: Id): Promise<Run | null>;
  list(workspaceId: Id, filter?: { clientId?: Id; agentSlug?: string; limit?: number }): Promise<Run[]>;
  appendEvent(input: Omit<RunEvent, 'id' | 'createdAt'>): Promise<RunEvent>;
}

export interface DraftRepository {
  create(
    input: Omit<Draft, 'id' | 'requiresCapo' | 'createdAt' | 'updatedAt' | 'decidedBy' | 'decidedAt'>,
  ): Promise<Draft>;
  get(draftId: Id): Promise<Draft | null>;
  /** Dalla più recente. */
  list(
    workspaceId: Id,
    filter?: { status?: DraftStatus[]; clientId?: Id; agentSlug?: string; actionId?: string; limit?: number },
  ): Promise<Draft[]>;
  /** Decisione (approved | edited | rejected): il DB verifica ruolo e assegnazione. */
  decide(
    draftId: Id,
    decision: {
      status: 'approved' | 'edited' | 'rejected';
      payload?: JsonValue;
      diff?: string;
      reason?: string;
    },
  ): Promise<Draft>;
  /**
   * Presa in carico atomica dell'esecuzione (RPC `claim_draft_execution`): restituisce la bozza solo se è
   * approvata (o fallita, per un nuovo tentativo), nessun'altra esecuzione è in corso e restano tentativi.
   * Altrimenti null. Due computer insieme: uno solo la prende. Una bozza con l'esito da verificare
   * (`executionUnverifiedAt`) non si prende mai. `idempotent: false` (servizio senza chiave di idempotenza,
   * es. Meta): una presa in carico scaduta senza esito rende la bozza "da verificare" invece di riprenderla.
   */
  claimExecution(
    draftId: Id,
    leaseSeconds?: number,
    options?: { idempotent?: boolean },
  ): Promise<Draft | null>;
  /**
   * Esecuzione dopo l'ok (RPC `enqueue_draft_execution`, contratti 1.11, decisioni 477, 554 e 560): un job `agent_run`
   * con `approvedDraftId` per una bozza approvata con `mcp`, `browser` o le generazioni, solo da chi può approvarla. Uno
   * solo aperto per bozza: richiederlo restituisce quello. Dopo un errore lo si può chiedere di nuovo («Riprova»), ma mai
   * se l'esito è da verificare. Assente negli store senza database.
   */
  enqueueExecution?(draftId: Id, capabilities: readonly string[]): Promise<Id>;
  /**
   * Elimina delle bozze come la persona collegata (RPC `delete_drafts`): le pubblicazioni e le spese solo il Capo, mai
   * mentre un computer le usa. Restituisce quelle rimaste, con il motivo. Assente negli store senza database.
   */
  remove?(workspaceId: Id, draftIds: readonly Id[]): Promise<Array<{ id: Id; reason: string }>>;
  /**
   * Esito dell'esecuzione presa in carico (RPC `complete_draft_execution`). `attempt` è `executionAttempts`
   * della bozza restituita da `claimExecution`: si chiude solo la propria presa in carico (un tentativo in
   * ritardo, dopo che un altro ha ripreso la bozza, è rifiutato).
   */
  markExecuted(
    draftId: Id,
    result: {
      ok: boolean;
      executionResult: JsonValue;
      driveLinks?: DriveLink[];
      attempt: number;
      /**
       * Esito ignoto (RPC `complete_draft_execution_unverified`): la bozza resta `failed` ma "da verificare",
       * senza nuovi tentativi. `ok` è ignorato. `note` dice a chi conferma perché.
       */
      unverified?: { note: string };
    },
  ): Promise<Draft>;
  /**
   * A che punto è l'esecuzione del tentativo `attempt` (RPC `save_draft_execution_progress`, decisione 554): sostituisce
   * `executionResult` e allunga la presa in carico, senza chiuderla. Errore se la presa in carico non è più quella.
   */
  saveExecutionProgress(draftId: Id, attempt: number, executionResult: JsonValue): Promise<void>;
  /**
   * Il Capo conferma com'è andata un'azione "da verificare" (RPC `confirm_draft_execution_outcome`, ruolo Capo
   * verificato dal DB): `executed` = è avvenuta (la bozza diventa `executed`), `not_executed` = non è avvenuta
   * (cade il blocco, si può ritentare), `partial` = le parti incerte sono avvenute ma ne restano altre da fare (la bozza
   * torna a «Riprova» solo per quelle). Registra chi, quando e la nota in `executionResult`.
   */
  confirmExecutionOutcome(
    draftId: Id,
    outcome: 'executed' | 'not_executed' | 'partial',
    note?: string,
  ): Promise<Draft>;
  /**
   * Segna che la run del tentativo `attempt` sta per partire (RPC `begin_draft_execution`): da qui la guardia
   * può autorizzare la scrittura e la presa in carico non si rilascia più (`releaseExecution` risponde false).
   */
  beginExecution(draftId: Id, attempt: number): Promise<boolean>;
  /**
   * Rilascia la presa in carico del tentativo `attempt` senza consumarlo (RPC `release_draft_execution`):
   * solo quando l'esecuzione non è partita (mai dopo `beginExecution`). False se la presa in carico non è più
   * quella o l'esecuzione è iniziata.
   */
  releaseExecution(draftId: Id, attempt: number): Promise<boolean>;
  lock(draftId: Id, seconds: number): Promise<Draft>;
  unlock(draftId: Id): Promise<Draft>;
  /**
   * "Salva" di una bozza in attesa, senza deciderla (contratti 1.4, decisione 135): nuovo contenuto con la chiamata
   * annidata (`mcp`) riallineata al testo mostrato, originale dell'agente conservato (lo fissa il DB) e diff
   * unificato ricalcolato dall'originale. Il DB lo ammette a chi opera sul cliente (spese e pubblicazioni: solo il
   * Capo) e mai mentre un'altra persona tiene il lock morbido. Con `expectedUpdatedAt` (l'`updatedAt` della bozza che la persona ha aperto) la
   * modifica fallisce se nel frattempo la bozza è cambiata. Schema dell'azione e controlli di spesa: usare
   * `updateDraftPayload` del core, che li fa prima di chiamare questo metodo.
   */
  updatePayload(
    draftId: Id,
    payload: JsonValue,
    options?: { expectedUpdatedAt?: string | null },
  ): Promise<Draft>;
}

export interface JobQueueRepository {
  enqueue(input: {
    workspaceId: Id;
    kind: JobKind;
    source: JobSource;
    clientId?: Id | null;
    agentSlug?: string | null;
    automationId?: string | null;
    payload?: JsonObject;
    priority?: number;
    runAt?: string;
    maxAttempts?: number;
    requiredCapabilities?: string[];
    targetDeviceId?: Id | null;
    /** Solo i computer di questa persona (es. la proprietaria della casella Gmail). */
    targetUserId?: Id | null;
    dedupeKey?: string | null;
  }): Promise<Job | null>;
  /** Un job (per seguire lo stato di un lancio). */
  get(jobId: Id): Promise<Job | null>;
  /** Il job con questa chiave anti-doppione nel workspace (contratti 1.6: lancio ripetuto con `dedupeKey`). */
  findByDedupeKey(workspaceId: Id, dedupeKey: string): Promise<Job | null>;
  /** `claim_job`: atomico, mai lo stesso job a due computer. */
  claim(deviceId: Id, capabilities: string[], leaseSeconds?: number): Promise<Job | null>;
  /** `heartbeat`: rinnova i lease del computer; restituisce quanti job ha esteso. */
  heartbeat(deviceId: Id, leaseSeconds?: number): Promise<number>;
  /** `heartbeat_jobs`: come `heartbeat`, ma restituisce gli id rinnovati (un job annullato non c'è più). */
  heartbeatJobs(deviceId: Id, leaseSeconds?: number): Promise<Id[]>;
  start(jobId: Id, deviceId: Id, runId?: Id | null): Promise<Job>;
  complete(jobId: Id, deviceId: Id, result?: JsonValue): Promise<Job>;
  fail(jobId: Id, deviceId: Id, error: string, retryInSeconds?: number): Promise<Job>;
  /**
   * `postpone_job`: è finito il limite di Claude, o non è ancora l'ora di un SMS. Il job torna in coda e il tentativo
   * non conta. Con `pauseDevice` il computer non prende altri lavori di Claude fino a quell'ora, e intanto il job lo può
   * fare il computer di un altro; senza, il job aspetta quell'ora.
   */
  postpone(
    jobId: Id,
    deviceId: Id,
    input: { reason: string; until: string; pauseDevice: boolean },
  ): Promise<Job>;
  cancel(jobId: Id): Promise<Job>;
  releaseExpiredLeases(): Promise<number>;
  /**
   * Chiude come `failed` (`needs_device`, con un evento `job.needs_device` nel feed) i job mai presi da nessun
   * computer entro `maxAgeSeconds` (RPC `expire_unclaimed_jobs`): non restano in coda per sempre.
   */
  expireUnclaimed(workspaceId: Id, maxAgeSeconds?: number): Promise<Job[]>;
}

export interface MemoryRepository {
  search(query: MemorySearchQuery): Promise<Array<MemoryEntry & { rank: number }>>;
  read(entryId: Id): Promise<MemoryEntry | null>;
  write(input: Omit<MemoryEntry, 'id' | 'createdAt' | 'updatedAt' | 'status'>): Promise<MemoryEntry>;
  append(entryId: Id, markdown: string): Promise<MemoryEntry>;
  link(input: Omit<MemoryLink, 'createdAt'>): Promise<MemoryLink>;
  archive(entryId: Id): Promise<MemoryEntry>;
  /** Voci attive con scadenza passata (per l'archiviazione periodica). */
  listExpiredActive(workspaceId: Id, now: Date): Promise<MemoryEntry[]>;
}

export interface LearningRepository {
  addFeedback(input: Omit<Feedback, 'id' | 'createdAt'>): Promise<Feedback>;
  proposeLesson(
    input: Omit<Lesson, 'id' | 'createdAt' | 'status' | 'decidedBy' | 'decidedAt'>,
  ): Promise<Lesson>;
  decideLesson(lessonId: Id, status: 'active' | 'retired'): Promise<Lesson>;
  listLessons(
    workspaceId: Id,
    filter?: { status?: Lesson['status']; agentSlug?: string; clientId?: Id },
  ): Promise<Lesson[]>;
  /** Feedback di una run: quelli sulla run e quelli sulle sue bozze (per la valutazione di Alfred). */
  listFeedback(runId: Id): Promise<Feedback[]>;
}

export interface CollaborationRepository {
  upsertPresence(input: Omit<Presence, 'lastSeenAt'>): Promise<Presence>;
  listPresence(workspaceId: Id, options?: { clientId?: Id }): Promise<Presence[]>;
  logActivity(input: Omit<ActivityEvent, 'id' | 'createdAt'>): Promise<ActivityEvent>;
  /** Dalla più recente. `until`: solo fino a quell'istante compreso (per sfogliare all'indietro). */
  listActivity(
    workspaceId: Id,
    options?: { clientId?: Id; limit?: number; until?: string },
  ): Promise<ActivityEvent[]>;
  registerDevice(input: Omit<Device, 'id' | 'createdAt' | 'lastSeenAt' | 'pausedUntil'>): Promise<Device>;
  /** `pause_device`: il computer non prende lavori di Claude fino a quell'ora; `null` toglie la pausa. */
  pauseDevice(deviceId: Id, until: string | null): Promise<Device>;
  upsertConnectorStatus(
    input: Omit<ConnectorStatus, 'lastCheckedAt'> & { light: ConnectorLight },
  ): Promise<ConnectorStatus>;
  listConnectorStatus(workspaceId: Id, options?: { userId?: Id }): Promise<ConnectorStatus[]>;
}

export interface CostRepository {
  record(input: Omit<CostEntry, 'id' | 'createdAt'>): Promise<CostEntry>;
  /**
   * Somma del mese (tutte le persone, ognuna con il suo account). `timeZone` decide i confini del mese
   * (default Europe/Rome): va passato lo stesso fuso con cui si è calcolato `month`.
   */
  monthTotalEur(
    workspaceId: Id,
    month: string,
    options?: { clientId?: Id; service?: string; timeZone?: string },
  ): Promise<number>;
}

export interface SocialRepository {
  createPlan(input: { workspaceId: Id; clientId: Id; period: string }): Promise<SocialPlan>;
  addVersion(input: Omit<SocialPlanVersion, 'id' | 'createdAt' | 'version'>): Promise<SocialPlanVersion>;
  /** Il DB rifiuta i passaggi saltati e i ruoli non abilitati. */
  transition(planId: Id, to: SocialPlanStatus, notes?: string): Promise<SocialPlan>;
  listPosts(planId: Id): Promise<SocialPost[]>;
  /** Post programmati nel pianificatore con la data in quell'intervallo: da ricontrollare (contratti 1.14). */
  duePosts?(workspaceId: Id, between: { from: string; to: string }): Promise<SocialPost[]>;
  upsertPost(input: Omit<SocialPost, 'id' | 'createdAt' | 'updatedAt'>): Promise<SocialPost>;
}

// ---------------------------------------------------------------------------
// Agenti installati, account e settori dei clienti, lettura dei piani social
// (prima erano estensioni locali del backend in store/extensions.ts)
// ---------------------------------------------------------------------------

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
  /** Opzioni dell'agente salvate dalla UI per il workspace (tabella `agent_options`, contratti 1.8); null = mai salvate. */
  getWorkspaceOptions(workspaceId: Id, slug: string): Promise<JsonObject | null>;
  /** Opzioni dell'agente proprie di un cliente, che vincono su quelle dell'agenzia (decisione 533); null = nessuna. */
  getClientOptions?(clientId: Id, slug: string): Promise<JsonObject | null>;
  /** Salva le opzioni (Capo, Manager, Operatore). Valori già validati contro lo schema del manifest. */
  setWorkspaceOptions(workspaceId: Id, slug: string, options: JsonObject): Promise<void>;
}

export interface ClientSectorRef {
  sectorId: Id;
  slug: string;
  confidence: number;
  isPrimary: boolean;
  confirmed: boolean;
}

/** Assegnazione di un settore a un cliente (classificazione di Alfred o scelta di una persona). */
export interface ClientSectorAssignment {
  sectorId: Id;
  confidence: number;
  isPrimary: boolean;
  source: 'agent' | 'person';
  confirmed: boolean;
}

export interface ClientExtrasRepository {
  listAccounts(clientId: Id): Promise<ClientAccount[]>;
  /**
   * Aggancia un account esterno a un cliente esistente (RPC `link_client_account`, Capo o Manager assegnato; contratti
   * 1.10). Una risorsa già collegata a un altro cliente dà l'errore leggibile di sempre, senza dire di chi è. Per gli
   * account del pianificatore social ce n'è uno per tipo: il nuovo prende il posto di quello di prima (decisione 563).
   */
  linkAccount(clientId: Id, account: NewClientAccount): Promise<ClientAccount>;
  listSectors(clientId: Id): Promise<ClientSectorRef[]>;
  /** Sostituisce i settori del cliente in un colpo solo (RPC `set_client_sectors`, Capo o Manager assegnato). */
  setSectors(clientId: Id, sectors: ClientSectorAssignment[]): Promise<ClientSectorRef[]>;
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

// ---------------------------------------------------------------------------
// Chat della squadra (contratti 1.2)
// ---------------------------------------------------------------------------

/** Campi comuni di un messaggio da pubblicare (testo già ripulito da `ChatService`). */
interface ChatPostBase {
  workspaceId: Id;
  /** Null = canale generale `#squadra`. */
  clientId: Id | null;
  text: string;
  mentions?: ChatMention[];
  runId?: Id | null;
  draftId?: Id | null;
  replyTo?: Id | null;
}

/** Messaggio di una persona: insert diretto con le RLS (membri non Viewer, a proprio nome, `kind = human`). */
export interface ChatPersonPost extends ChatPostBase {
  proposals?: ChatWorkProposal[];
}

/**
 * Messaggio di un agente o del sistema: solo dalla RPC `post_chat_message` (security definer), chiamata dal runner e
 * dal narratore con la sessione di chi opera sul cliente. `dedupeKey` rende idempotente la pubblicazione.
 */
export interface ChatAuthoredPost extends ChatPostBase {
  author: { type: 'agent'; agentSlug: string } | { type: 'system' };
  authorName: string;
  kind: Exclude<ChatMessageKind, 'human'>;
  dedupeKey?: string | null;
}

export interface ChatRepository {
  postAsPerson(input: ChatPersonPost): Promise<ChatMessage>;
  /** Null se un messaggio con la stessa `dedupeKey` esiste già (nessun doppione). */
  postAuthored(input: ChatAuthoredPost): Promise<ChatMessage | null>;
  /**
   * Messaggi di un canale in ordine cronologico: gli ultimi `limit` (default 50, massimo 200) prima del messaggio
   * `beforeId` (cursore per caricare i più vecchi), RPC `list_chat_messages`.
   */
  list(
    workspaceId: Id,
    channel: ChatChannelKey,
    options?: { beforeId?: Id | null; limit?: number },
  ): Promise<ChatMessage[]>;
  get(messageId: Id): Promise<ChatMessage | null>;
  /** Segna letto il canale fino al messaggio indicato (o fino ad adesso), con l'orologio del DB. */
  markRead(workspaceId: Id, channel: ChatChannelKey, upToMessageId?: Id | null): Promise<ChatRead>;
  /** Non letti per canale della persona corrente (solo i canali con almeno un messaggio). */
  unreadCounts(workspaceId: Id): Promise<ChatUnread[]>;
  /**
   * Prenota la risposta di un agente a un messaggio (RPC `claim_chat_reply`, contratti 1.5), PRIMA di chiamare il
   * modello: il DB verifica che il messaggio sia un trigger, che l'agente sia menzionato e attivo, l'interruttore e i
   * tetti (all'ora per workspace e per run), e la prenota una volta sola per `(messaggio, agente)` anche tra computer.
   */
  claimReply(messageId: Id, agentSlug: string): Promise<ChatReplyClaimStatus>;
}

/** Punto d'accesso unico ai dati condivisi. */
export interface DataStore {
  workspaces: WorkspaceRepository;
  clients: ClientRepository;
  runs: RunRepository;
  drafts: DraftRepository;
  jobs: JobQueueRepository;
  memory: MemoryRepository;
  learning: LearningRepository;
  collaboration: CollaborationRepository;
  costs: CostRepository;
  social: SocialRepository;
  agents: AgentRepository;
  clientExtras: ClientExtrasRepository;
  socialReader: SocialReader;
  /** Chat della squadra (contratti 1.2). */
  chat: ChatRepository;
  /** Import dello storico dei clienti (contratti 1.8). */
  imports: ClientImportRepository;
  /** Inventario di Claude Code dei computer, per la sezione "Skill" (contratti 1.8). */
  inventory: DeviceInventoryRepository;
  /** Client OAuth Google dell'agenzia per Drive (contratti 1.9). */
  driveClients: DriveClientRepository;
  /** Rilevamento degli account GHL e Meta di un cliente (contratti 1.10). */
  accountDiscoveries: AccountDiscoveryRepository;
  /** Ricerca attiva di un cliente: web e lavoro già fatto in GoHighLevel (contratti 1.16). */
  clientResearches: ClientResearchRepository;
}

/**
 * Import dello storico (contratti 1.8, docs/IMPORT-E-CONNETTORI.md §2). Lato persona: `create`, `start`, `cancel`,
 * `purge`, letture. Lato computer di chi ha chiesto (stessa sessione): `registerItem`, `finishItem`, `report`.
 */
export interface ClientImportRepository {
  create(input: { clientId: Id; title: string; sources: ClientImportSource[] }): Promise<ClientImport>;
  /** Dopo il caricamento dei file nel bucket: mette in coda il job per il computer di chi ha chiesto. */
  start(importId: Id): Promise<ClientImport>;
  get(importId: Id): Promise<ClientImport | null>;
  list(workspaceId: Id, filter?: { clientId?: Id; limit?: number }): Promise<ClientImport[]>;
  /** Nomi dei file: solo Capo e Manager assegnato (RLS); per gli altri un elenco vuoto. */
  listItems(importId: Id): Promise<ClientImportItem[]>;
  cancel(importId: Id): Promise<ClientImport>;
  /** Toglie da HQ memoria (tag `storico:<id>`) e righe dei file di un import chiuso. */
  purge(importId: Id): Promise<ClientImport>;
  /** Doppione = riga esistente con `status: 'skipped'` e `reason: 'duplicate'` (non si legge di nuovo). */
  registerItem(input: {
    importId: Id;
    source: 'upload' | 'drive' | 'dropbox';
    name: string;
    sha256: string;
    bytes: number;
    mimeType?: string | null;
    kind?: ClientImportItemKind;
  }): Promise<ClientImportItem>;
  finishItem(
    itemId: Id,
    outcome: {
      status: 'done' | 'skipped' | 'failed';
      chunks?: number;
      memoryWritten?: number;
      reason?: string | null;
    },
  ): Promise<ClientImportItem>;
  report(
    importId: Id,
    update: {
      status: 'running' | 'done' | 'failed' | 'cancelled';
      phase?: ClientImportPhase | null;
      chunksTotal?: number | null;
      error?: string | null;
    },
  ): Promise<ClientImport>;
}

/**
 * Rilevamento degli account GHL e Meta (contratti 1.10, migrazione 20261220002400). Lato persona: `enqueue`, `get`,
 * `cancel`. Lato computer di chi ha chiesto (stessa sessione): `report`. Lo leggono solo chi l'ha chiesto e il Capo.
 */
export interface AccountDiscoveryRepository {
  /** Capo o Manager (con un cliente: assegnato): accoda il job per il computer di chi chiede e annulla la ricerca precedente. */
  enqueue(input: {
    workspaceId: Id;
    clientId: Id | null;
    hints: DiscoveryHintsInput;
  }): Promise<AccountDiscovery>;
  /**
   * Cerca gli account del pianificatore social nella Location del cliente (RPC `enqueue_social_discovery`, decisione 563):
   * Capo o Manager del cliente. Senza Location l'errore lo dice. Se una ricerca è già aperta torna quella.
   */
  enqueueSocial(clientId: Id): Promise<AccountDiscovery>;
  /** L'ultima ricerca degli account social di un cliente, tra quelle che si possono leggere. */
  latestSocial(clientId: Id): Promise<AccountDiscovery | null>;
  get(discoveryId: Id): Promise<AccountDiscovery | null>;
  cancel(discoveryId: Id): Promise<AccountDiscovery>;
  /** Il computer di chi ha chiesto: fase e risultati (ogni risultato è validato anche dal DB). */
  report(discoveryId: Id, update: AccountDiscoveryReport): Promise<AccountDiscovery>;
}

/**
 * Ricerca attiva di un cliente (contratti 1.16, migrazione 20261220004300, decisione 582). La leggono il Capo e i Manager
 * del cliente. Lato computer di chi ha chiesto (stessa sessione): `report`.
 */
export interface ClientResearchRepository {
  /** Una ricerca già partita torna com'è; una ancora in coda si rifà con l'indizio nuovo. */
  enqueue(input: { clientId: Id; scope?: ResearchScope; hint?: string | null }): Promise<ClientResearch>;
  get(clientId: Id): Promise<ClientResearch | null>;
  /** Tutte quelle che si possono leggere, per segnare i clienti nell'elenco. */
  list(workspaceId: Id): Promise<ClientResearch[]>;
  cancel(clientId: Id): Promise<ClientResearch>;
  /** Fallisce se nel frattempo è stata annullata o ne è partita un'altra. */
  report(clientId: Id, requestId: Id, update: ClientResearchReport): Promise<ClientResearch>;
  /** Segna che una persona ha detto cosa è giusto: i dati li salva chi chiama. */
  review(clientId: Id, requestId: Id): Promise<ClientResearch>;
}

/**
 * Client Google "App desktop" di un'agenzia (contratti 1.9, migrazione 20261220002000). Nessuna lettura diretta della
 * tabella: tutto passa da RPC. Lo scrive solo il Capo; i valori interi li legge solo il computer di chi opera.
 */
export interface DriveClientRepository {
  /** Tutti i membri: configurato sì/no e ID mascherato (il Capo anche l'ID intero, mai il secret). */
  status(workspaceId: Id): Promise<DriveClientStatus>;
  /** Solo il Capo (RPC `set_workspace_drive_client`): valida, salva e scrive nel registro. */
  set(input: DriveClientInput): Promise<DriveClientStatus>;
  /** Solo il Capo (RPC `clear_workspace_drive_client`). `true` se c'era qualcosa da togliere. */
  clear(workspaceId: Id): Promise<boolean>;
  /** Per il computer di chi opera, mai il Viewer (RPC `get_workspace_drive_client`); null se non configurato. */
  credentials(workspaceId: Id): Promise<DriveClientCredentials | null>;
}

/** Sezione "Skill" (contratti 1.8): il runner scrive l'inventario del proprio computer, i membri lo leggono. */
export interface DeviceInventoryRepository {
  report(input: Omit<DeviceInventory, 'workspaceId' | 'userId' | 'reportedAt'>): Promise<DeviceInventory>;
  list(workspaceId: Id): Promise<DeviceInventory[]>;
}

// ---------------------------------------------------------------------------
// Bot Telegram (contratti 1.6, docs/TELEGRAM.md). Fuori da `DataStore`: il lato del bot usa il ruolo di servizio e vive
// solo nel server fidato (Edge Function in produzione, livello server di Next in Fase 1); il lato delle persone usa la
// loro sessione (RLS) come il resto della UI.
// ---------------------------------------------------------------------------

/**
 * Bot API di Telegram in uscita. Implementazioni: `BotApiTelegram` (HTTP, solo nel server fidato, token da
 * `.env.local`/segreti della Edge Function) e `FakeTelegramApi` (in memoria, telefono simulato).
 * Regole per ogni implementazione: niente `parse_mode` (testo semplice), anteprime dei link spente, mai il token in
 * messaggi d'errore o log (l'URL della Bot API lo contiene); gli errori sono `TelegramApiError`.
 */
export interface TelegramApi {
  readonly kind: 'bot-api' | 'fake' | (string & {});
  /** Nome del bot senza `@` (da `getMe` o dalla configurazione): serve a riconoscere `/ordine@bot` e `@bot`. */
  readonly botUsername: string;
  sendMessage(input: TelegramSendMessage): Promise<{ messageId: number }>;
  /** "message is not modified" non è un errore: si risolve senza fare nulla. */
  editMessageText(input: TelegramEditMessageText): Promise<void>;
  answerCallbackQuery(input: {
    callbackQueryId: string;
    text?: string | null;
    showAlert?: boolean;
  }): Promise<void>;
  /** `getFile`: percorso per lo scaricamento (valido ~1 ora) e dimensione. */
  getFile(fileId: string): Promise<{ filePath: string; fileSize: number | null }>;
  /** Scarica un file del bot; rifiuta oltre `maxBytes` (default `TELEGRAM_VOICE_MAX_BYTES`) senza leggerlo tutto. */
  downloadFile(filePath: string, options?: { maxBytes?: number; signal?: AbortSignal }): Promise<Uint8Array>;
}

/**
 * Trascrittore locale dei vocali (whisper.cpp o simile, sul computer della squadra; nessun servizio a pagamento).
 * Implementazioni: `WhisperCppTranscriber` (processo locale, modello scaricato una volta) e `FakeVoiceTranscriber`
 * (simulazione: restituisce il testo che il telefono simulato ha associato al vocale finto).
 */
export interface VoiceTranscriber {
  readonly kind: 'whisper-cpp' | 'fake' | (string & {});
  /** True se il trascrittore è pronto (eseguibile e modello presenti): solo allora il computer dichiara `transcriber`. */
  available(): Promise<boolean>;
  transcribe(
    input: { audio: Uint8Array; mimeType: string; durationSeconds: number; language: 'it' },
    signal?: AbortSignal,
  ): Promise<{ text: string; language: string | null; durationMs: number }>;
}

/**
 * Audio dei vocali in attesa di trascrizione: Storage privato `telegram-voice` (produzione), memoria (Fase 1).
 * `put` e `remove` solo dal server fidato (ruolo di servizio); `get` dal computer che ha preso il job di trascrizione,
 * con la sua sessione (policy dello Storage: `private.telegram_voice_readable`).
 */
export interface VoiceAudioStore {
  put(input: {
    workspaceId: Id;
    proposalId: Id;
    audio: Uint8Array;
    mimeType: string;
  }): Promise<{ path: string }>;
  get(path: string): Promise<Uint8Array>;
  remove(path: string): Promise<void>;
}

/** Gruppo legato come lo vede la UI (lettura con RLS + nome del cliente e di chi l'ha legato). */
export interface TelegramGroupRow extends TelegramGroup {
  clientName: string;
  linkedByName: string | null;
}

/**
 * Lato delle persone (sessione della persona, RLS): codici, collegamenti, gruppi, consegna delle trascrizioni.
 * Ogni regola di ruolo è nel DB (RPC security definer e policy): la UI non è una difesa.
 */
export interface TelegramRepository {
  /** Il mio collegamento nel workspace (null = non collegato). */
  getMyLink(workspaceId: Id): Promise<TelegramUserLink | null>;
  /** Collegamenti visibili: il proprio; il Capo li vede tutti (pagina Team). */
  listLinks(workspaceId: Id): Promise<TelegramUserLink[]>;
  /** RPC `create_telegram_user_code`: non Viewer; invalida i codici precedenti non usati della persona. */
  createUserCode(workspaceId: Id): Promise<TelegramIssuedCode>;
  /** RPC `unlink_telegram_user`: il proprio collegamento, o quello di chiunque per il Capo (telefono perso). */
  unlinkUser(workspaceId: Id, userId: Id): Promise<boolean>;
  /** RPC `create_telegram_group_code`: Capo, o Manager assegnato al cliente. */
  createGroupCode(clientId: Id): Promise<TelegramIssuedCode>;
  /** Gruppi attivi del workspace (o di un cliente). */
  listGroups(workspaceId: Id, options?: { clientId?: Id | null }): Promise<TelegramGroupRow[]>;
  /** RPC `unlink_telegram_group`: Capo, o Manager assegnato al cliente. */
  unlinkGroup(groupId: Id): Promise<TelegramGroup>;
  /** RPC `update_telegram_group`: notifiche e tetto orario degli ordini (Capo, o Manager assegnato). */
  updateGroup(
    groupId: Id,
    patch: { notify?: TelegramGroupNotify; ordersPerHour?: number },
  ): Promise<TelegramGroup>;
  /**
   * RPC `submit_telegram_transcript`, dal computer che ha preso il job di trascrizione (sessione del suo proprietario):
   * il testo diventa la proposta da confermare (mai un ordine da solo). Chiude anche il job.
   */
  submitTranscript(jobId: Id, deviceId: Id, result: TranscriptResult): Promise<TelegramOrderProposal>;
}

/** Pulsante di un messaggio in uscita, già legato al suo token. */
export interface TelegramRenderAction {
  token: TelegramActionToken;
  kind: TelegramActionKind;
  usedAt: string | null;
  expiresAt: string;
}

/** Riga di un agente nella diretta: eroe, stato della sua run più recente e ultima riga in chat (già ripulita). */
export interface TelegramStatusAgentLine {
  agentSlug: string;
  heroName: string;
  state: 'queued' | 'working' | 'waiting_approval' | 'done' | 'failed';
  lastLine: string | null;
}

/**
 * Letture del bot per comporre i testi (ruolo di servizio). Ogni testo che finisce in Telegram viene da qui: titoli,
 * nomi, testo dell'ordine confermato, righe della chat già ripulite (`sanitizeChatText({ noLinks: true })` all'invio).
 */
export interface TelegramRenderReader {
  /** Tutti i pulsanti legati a un messaggio in coda (`outbox_id`). */
  actionsOf(outboxId: Id): Promise<TelegramRenderAction[]>;
  proposal(proposalId: Id): Promise<{
    proposal: TelegramOrderProposal;
    clientName: string;
    requesterName: string;
    confirmerName: string | null;
  } | null>;
  /** Diretta: ordine, stato del job di Zeno e righe degli agenti del cliente dall'apertura della diretta. */
  status(statusMessageId: Id): Promise<{
    status: TelegramStatusMessage;
    proposal: TelegramOrderProposal;
    clientName: string;
    jobState: 'queued' | 'running' | 'done' | 'failed' | 'cancelled' | null;
    runId: Id | null;
    agents: TelegramStatusAgentLine[];
  } | null>;
  draft(draftId: Id): Promise<{
    draftId: Id;
    title: string;
    agentSlug: string;
    heroName: string;
    clientName: string | null;
    requiresCapo: boolean;
    status: string;
    decidedByName: string | null;
    decisionReason: string | null;
  } | null>;
  chatMessage(
    chatMessageId: Id,
  ): Promise<{ authorName: string; kind: string; text: string; runId: Id | null } | null>;
  /** Nome da mostrare (cliente o persona) per gli avvisi a testo fisso. */
  clientName(clientId: Id): Promise<string | null>;
  personName(workspaceId: Id, userId: Id): Promise<string | null>;
}

/**
 * Ciò che il bot fa COME la persona collegata che ha premuto, con gli stessi controlli dell'app (RLS, trigger, core).
 * Fase 1: `new BackendService(runtime, userId)` (`orderToFury`, `decideDraft`, `enableZenoForTelegram`). Produzione:
 * nella Edge Function, una connessione Postgres diretta (`SUPABASE_DB_URL`) con `set local role authenticated` e i
 * claim della persona (come fa PostgREST e come `asUser` dei test), più `AgentLauncher` con i manifest impacchettati e
 * `decideDraft` del core.
 */
export interface TelegramPersonActions {
  /**
   * Ordine a Zeno per il cliente del gruppo; `dedupeKey` = `telegram:order:<token del Vai>`. Rifiuti come testo per il
   * gruppo; con `refusal: 'agent_off_for_client'` (1.7) il rifiuto è "Zeno spento per il cliente" e il bot può offrire
   * [Accendi Zeno] (il DB ricontrolla che Zeno sia davvero spento).
   */
  orderToFury(
    userId: Id,
    order: { workspaceId: Id; clientId: Id; text: string; dedupeKey: string },
  ): Promise<{ ok: true; jobId: Id } | { ok: false; reason: string; refusal?: TelegramLaunchRefusal }>;
  /**
   * Accende un agente per un cliente COME la persona (1.7), con gli stessi controlli dell'app: Capo, o Manager assegnato
   * al cliente (RLS di `client_agents`, che restano la vera barriera). Da Telegram solo Zeno (`TELEGRAM_ZENO_SLUG`),
   * dopo [Accendi Zeno] e [Sì]. Accenderlo se è già acceso non è un errore. Mai spegnere da qui.
   */
  enableAgentForClient(
    userId: Id,
    input: { workspaceId: Id; clientId: Id; agentSlug: typeof TELEGRAM_ZENO_SLUG },
  ): Promise<{ ok: true } | { ok: false; reason: string }>;
  /** Decisione di una bozza (mai di spesa o pubblicazione: lo verificano RPC, app e DB). */
  decideDraft(
    userId: Id,
    input: {
      workspaceId: Id;
      draftId: Id;
      decision: { action: 'approve' } | { action: 'reject'; reason: string };
    },
  ): Promise<{ ok: true } | { ok: false; reason: string }>;
}

/** Account Telegram che scrive (dal messaggio o dal tocco). */
export interface TelegramActor {
  telegramUserId: TelegramId;
  username: string | null;
  firstName: string | null;
}

/** Chat e topic (null = tutto il gruppo o chat privata). */
export interface TelegramPlace {
  chatId: TelegramId;
  messageThreadId: number | null;
}

/**
 * Lato del bot: SOLO ruolo di servizio, SOLO nel server fidato. Le RPC corrispondenti sono revocate a `authenticated`:
 * un membro non può far agire il bot come un altro utente.
 */
export interface TelegramBotStore {
  updates: {
    /** RPC `record_telegram_update`: true la prima volta (Telegram ripete il webhook finché non risponde 200). */
    record(
      updateId: number,
      kind: 'message' | 'callback_query' | 'my_chat_member' | 'other',
    ): Promise<boolean>;
  };
  contacts: {
    /** RPC `telegram_should_hint`: al massimo un "collega il tuo account" al giorno per account sconosciuto. */
    shouldHint(telegramUserId: TelegramId): Promise<boolean>;
  };
  links: {
    /** RPC `consume_telegram_user_code` (`/start <codice>` in privato). Atomica, con tetto dei tentativi falliti. */
    consumeUserCode(
      code: string,
      actor: TelegramActor,
    ): Promise<{ status: TelegramCodeStatus; workspaceId: Id | null; userId: Id | null }>;
    /** RPC `resolve_telegram_sender`: gruppo legato, persona collegata, ruolo e permessi su quel cliente. */
    resolveSender(place: TelegramPlace, telegramUserId: TelegramId): Promise<TelegramSender>;
  };
  groups: {
    /** RPC `consume_telegram_group_code` (`/collega <codice>` o `/start <codice>` nel gruppo). */
    consumeGroupCode(
      code: string,
      actor: TelegramActor,
      place: TelegramPlace & { chatType: TelegramChatType; title: string | null },
    ): Promise<{
      status: TelegramCodeStatus;
      groupId: Id | null;
      clientId: Id | null;
      workspaceId: Id | null;
    }>;
    /**
     * RPC `unlink_telegram_chat`: `/scollega` (persona che gestisce il cliente) o bot tolto dal gruppo
     * (`telegramUserId` null, motivo `bot_removed`).
     */
    unlinkChat(
      place: TelegramPlace,
      telegramUserId: TelegramId | null,
    ): Promise<{ status: 'ok' | 'not_linked' | 'not_allowed'; groupId: Id | null }>;
    /** RPC `migrate_telegram_chat`: gruppo diventato supergruppo (`migrate_to_chat_id`). */
    migrateChat(fromChatId: TelegramId, toChatId: TelegramId): Promise<number>;
  };
  proposals: {
    /**
     * RPC `create_telegram_order`: ricontrolla mittente e ruolo, tetto orario del gruppo (atomico), crea la proposta;
     * per un testo crea anche i pulsanti [Vai] [Annulla] e il messaggio in coda; per un vocale resta `transcribing`.
     */
    create(input: {
      place: TelegramPlace;
      telegramUserId: TelegramId;
      sourceMessageId: number;
      source: 'text' | 'voice';
      text?: string | null;
      voiceDurationSeconds?: number | null;
    }): Promise<{ status: TelegramOrderCreateStatus; proposal: TelegramOrderProposal | null }>;
    /** RPC `start_telegram_transcription`: audio salvato nello Storage → job `transcription` per un computer `transcriber`. */
    startTranscription(
      proposalId: Id,
      input: { storagePath: string; mimeType: string },
    ): Promise<{ status: 'ok' | 'no_transcriber' | 'stale'; jobId: Id | null }>;
    /**
     * RPC `finish_telegram_order_launch`: dopo `orderToFury` come la persona, registra il job (proposta `launched`,
     * messaggio di stato in diretta, esito nel gruppo) o il motivo del rifiuto (`failed`). Con `refusal:
     * 'agent_off_for_client'` (1.7) il "Non partito" porta [Accendi Zeno] se il DB conferma che Zeno è spento per il
     * cliente, il gruppo è ancora legato e almeno un Capo o Manager assegnato al cliente è collegato a Telegram.
     */
    finishLaunch(
      proposalId: Id,
      outcome: { jobId: Id } | { error: string; refusal?: TelegramLaunchRefusal | null },
    ): Promise<TelegramOrderProposal>;
    /**
     * RPC `finish_telegram_zeno_enable` (1.7): dopo [Sì] (`token` = il pulsante `zeno_enable_confirm` appena consumato)
     * e `enableAgentForClient` come la persona. Con `ok` e Zeno davvero acceso nel DB: la stessa proposta torna
     * `pending` con [Vai] [Annulla] nuovi (token nuovi, quindi chiave di lancio nuova), il "Non partito" perde il
     * pulsante e la conferma dice "acceso". Altrimenti la conferma dice "non acceso" e [Accendi Zeno] resta valido.
     * Idempotente: una seconda chiamata (o una proposta già riproposta da un altro) non ripropone due volte.
     */
    finishZenoEnable(
      token: TelegramActionToken,
      outcome: { ok: true } | { error: string },
    ): Promise<TelegramOrderProposal>;
    get(proposalId: Id): Promise<TelegramOrderProposal | null>;
  };
  actions: {
    /** RPC `claim_telegram_action`: pressione di un pulsante, ricontrollata e (se monouso) consumata in modo atomico. */
    claim(
      token: TelegramActionToken,
      place: TelegramPlace,
      telegramUserId: TelegramId,
    ): Promise<TelegramActionClaim>;
    /** RPC `claim_telegram_reply`: risposta con il motivo di un rifiuto al messaggio del bot `replyToMessageId`. */
    claimReply(
      place: TelegramPlace,
      replyToMessageId: number,
      telegramUserId: TelegramId,
    ): Promise<TelegramActionClaim>;
  };
  statusMessages: {
    get(statusMessageId: Id): Promise<TelegramStatusMessage | null>;
  };
  /** Letture per comporre i messaggi all'invio (sempre dal DB, mai da testo messo in coda). */
  views: TelegramRenderReader;
  outbox: {
    /** Avviso a testo fisso in coda (risposte a comandi, errori), con chiave anti-doppione facoltativa. */
    enqueueNotice(input: {
      workspaceId: Id | null;
      place: TelegramPlace;
      notice: TelegramNotice;
      replyToMessageId?: number | null;
      clientId?: Id | null;
      userId?: Id | null;
      dedupeKey?: string | null;
    }): Promise<void>;
    /** Risposta a un tocco (answerCallbackQuery), da mandare subito. */
    enqueueCallbackAnswer(input: {
      workspaceId: Id | null;
      place: TelegramPlace;
      callbackQueryId: string;
      notice: TelegramNotice | null;
    }): Promise<void>;
    /**
     * RPC `claim_telegram_outbox`: prende fino a `limit` messaggi inviabili ora, rispettando il ritmo per chat
     * (`TELEGRAM_SEND_MIN_SECONDS`, `TELEGRAM_EDIT_MIN_SECONDS`, `TELEGRAM_GROUP_MESSAGES_PER_MINUTE`), con lease.
     */
    claim(limit?: number, leaseSeconds?: number): Promise<TelegramOutboxItem[]>;
    /** RPC `complete_telegram_outbox`: esito dell'invio; con `sent` lega l'id del messaggio a pulsanti e stato. */
    complete(outboxId: Id, result: TelegramDeliveryResult, textHash?: string | null): Promise<void>;
  };
  /** RPC `telegram_sweep`: scadenze (proposte, pulsanti, codici, diretta), ripresa dei lanci interrotti, pulizia. */
  sweep(): Promise<{
    expiredProposals: number;
    finishedStatus: number;
    recoveredLaunches: number;
    deleted: number;
  }>;
}
