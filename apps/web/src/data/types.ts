/**
 * Tipi di vista della UI. Tutto ciò che la UI legge ha la forma dei contratti di `@hq/core`,
 * arricchita solo con campi derivati (nomi, spie, avvisi) che il backend potrà calcolare o la UI comporre.
 */
import type {
  ActivityEvent,
  AgentCatalogEntry,
  AgentLaunchResult,
  AutomationCatalogEntry,
  ChatChannel,
  ChatMessage,
  Client,
  ClientAccount,
  CostEntry,
  Device,
  Draft,
  DriveFileEntry,
  DriveFolder,
  JsonObject,
  JsonSchemaObject,
  Lesson,
  Member,
  MemberRole,
  MemoryEntry,
  ModelTier,
  Run,
  RunEvent,
  SectorNode,
  Workspace,
  WorkspaceSettings,
} from '@hq/core/browser';

export type Id = string;
export type Light = 'green' | 'yellow' | 'red' | 'grey';

/** Stati d'animazione dell'agente: gli stessi nomi delle clip nei GLB. */
export type AgentAnimState = 'idle' | 'working' | 'talking' | 'waiting' | 'celebrate' | 'error';
export const ANIM_STATES: readonly AgentAnimState[] = [
  'idle',
  'working',
  'talking',
  'waiting',
  'celebrate',
  'error',
];

export type DataErrorCode = 'forbidden' | 'not_found' | 'blocked' | 'invalid' | 'offline' | 'conflict';
export class DataError extends Error {
  readonly code: DataErrorCode;
  constructor(code: DataErrorCode, message: string) {
    super(message);
    this.name = 'DataError';
    this.code = code;
  }
}

export interface Session {
  userId: Id;
  displayName: string;
  email: string;
  avatarColor: string | null;
}

export interface WorkspaceMembership {
  workspace: Workspace;
  role: MemberRole;
  memberCount: number;
  clientCount: number;
}

// ---- Caverna ----

export interface AgentStation {
  entry: AgentCatalogEntry;
  /** Fase 1 attiva o "in arrivo". */
  available: boolean;
  state: AgentAnimState;
  /** 0..1 mentre lavora. */
  progress: number | null;
  /** Testo del balloon (cosa sta facendo o cosa chiede). */
  message: string | null;
  lastDelivery: { title: string; at: string } | null;
  runId: Id | null;
  pendingApprovals: number;
  /** Lancio in coda: nessun computer con i connettori giusti ha ancora preso il job (la run non esiste). */
  queued?: { jobId: Id; since: string } | null;
}

export interface OnlineMember {
  member: Member;
  online: boolean;
  view: string | null;
  clientName: string | null;
  editingDraftTitle: string | null;
}

export interface WallMetrics {
  adsSpendTodayEur: number;
  adsSpendDeltaPct: number;
  newLeads: number;
  leadsDelta: number;
  reviews: { newCount: number; average: number; negative: number };
  aiCostTodayEur: number;
  connectors: Record<Light, number>;
  /** Dati dimostrativi finché non c'è il backend. */
  demo: true;
}

export interface CaveSnapshot {
  stations: AgentStation[];
  team: OnlineMember[];
  feed: ActivityEvent[];
  wall: WallMetrics;
  approvalsForMe: number;
  approvalsTotal: number;
  dailyGoal: string;
  /** Agenti spenti per il cliente selezionato. */
  offForClient: string[];
}

// ---- Clienti ----

export interface ClientSummary {
  client: Client;
  sectors: SectorNode[];
  assignees: Member[];
  enabledAgents: number;
  driveLinked: boolean;
  accountsOk: boolean;
}

export interface AgentConnectorNeed {
  id: string;
  name: string;
  required: boolean;
  light: Light;
  /** Perché la spia non è verde, se non lo è. */
  reason: string | null;
}

export interface ClientAutomationRow {
  automation: AutomationCatalogEntry;
  enabled: boolean;
  overridden: boolean;
}

export interface ClientAgentRow {
  entry: AgentCatalogEntry;
  enabled: boolean;
  updatedByName: string | null;
  /** Spia gialla: manca un connettore o un account agganciato per questo cliente. */
  warnings: string[];
  automations: ClientAutomationRow[];
}

export interface DriveAccessRow {
  member: Member;
  hasAccess: boolean;
}

export interface ClientDetail {
  client: Client;
  sectors: { sector: SectorNode; confidence: number; isPrimary: boolean; confirmed: boolean }[];
  accounts: (ClientAccount & { light: Light })[];
  assignees: Member[];
  drive: {
    root: DriveFolder | null;
    expectedFolders: number;
    presentFolders: number;
    missingFolders: string[];
    access: DriveAccessRow[];
    recentFiles: DriveFileEntry[];
  };
  memory: MemoryEntry[];
  agents: ClientAgentRow[];
  /** Toggle di agenti e automazioni: Capo, oppure Manager assegnato al cliente. */
  canToggle: boolean;
  /** Scritture sul cliente (es. cartella Drive): Capo, oppure Manager e Operatore assegnati. */
  canEdit: boolean;
}

// ---- Postazione agente ----

export interface AutomationRow {
  automation: AutomationCatalogEntry;
  /** Con un cliente selezionato: stato effettivo per quel cliente. */
  enabledForClient: boolean | null;
  lastRun: Run | null;
  nextRunAt: string | null;
}

export interface UsageRow {
  tier: ModelTier;
  runs: number;
  inputTokens: number;
  outputTokens: number;
  durationMs: number;
  costEur: number;
  phases: string[];
}

export interface AgentDetail {
  station: AgentStation;
  automations: AutomationRow[];
  optionsSchema: JsonSchemaObject;
  optionValues: JsonObject;
  runs: RunView[];
  prompt: { version: string; text: string; updatedAt: string };
  score: { average: number | null; count: number };
  usage: UsageRow[];
  connectors: AgentConnectorNeed[];
  /** Motivi per cui "Lancia" è bloccato (vuoto = si può lanciare). */
  launchBlockers: string[];
  canEditOptions: boolean;
  /** Interruttori delle automazioni per il cliente selezionato (false senza cliente). */
  canToggle: boolean;
}

// ---- Approvazioni e Live ----

export interface DraftView {
  draft: Draft;
  agent: AgentCatalogEntry;
  client: Client | null;
  producedBy: string;
  decidedByName: string | null;
  lockedByName: string | null;
  lockedByOther: boolean;
  canDecide: boolean;
  /** Motivo per cui non posso decidere (mostrato accanto ai pulsanti disattivati). */
  cannotDecideReason: string | null;
  vote: number | null;
  /**
   * Come si esegue l'azione dopo l'approvazione: `mcp` = la run esegue la chiamata approvata, `manual` = da fare a
   * mano (`mcpOperations: []` nel manifest), `simulated` = azione simulata dell'app (spese, porte finte), `none` = nessuna azione.
   */
  executionMode?: 'mcp' | 'manual' | 'simulated' | 'none';
  /** "Segna come fatto": solo per le azioni manuali approvate e solo per chi può approvarle. */
  canMarkDone?: boolean;
  /** Solo per le bozze di spesa: cosa dice la regola di spesa (tetto del workspace, speso, conferma richiesta). */
  spend?: {
    capEur: number;
    spentMonthEur: number;
    mode: 'autonomous' | 'confirm';
    reasons: string[];
  } | null;
}

export type DraftDecision =
  { action: 'approve' } | { action: 'reject'; reason: string } | { action: 'edit'; payload: unknown };

export interface RunView {
  run: Run;
  agent: AgentCatalogEntry;
  client: Client | null;
  launcherName: string;
  deviceName: string | null;
  /** Job della coda da cui nasce la run. Se la run non esiste ancora (`run.status === 'queued'`) l'id della run è `job_<jobId>`. */
  jobId?: Id | null;
}

/** Id di una "run" che è ancora solo un job in coda (la run vera nasce quando un computer prende il job). */
export const queuedRunId = (jobId: Id): Id => `job_${jobId}`;
export const jobIdOfQueuedRun = (runId: Id): Id | null => (runId.startsWith('job_') ? runId.slice(4) : null);
/** Dove portare la persona dopo un lancio: la run, oppure il job in coda. */
export const liveIdOf = (launch: AgentLaunchResult): Id => launch.run?.id ?? queuedRunId(launch.job.id);

export type { RunEvent };

// ---- Connessioni, costi, memoria ----

export interface ConnectorView {
  id: string;
  name: string;
  service: string;
  ownership: 'personal' | 'agency' | 'app';
  statusBar: boolean;
  light: Light;
  accountLabel: string | null;
  latencyMs: number | null;
  detail: string | null;
  lastCheckedAt: string | null;
  expectedAccount: string | null;
  accountMismatch: boolean;
  /** Per i servizi personali: account di ogni persona. */
  people: { name: string; light: Light; accountLabel: string | null }[];
  /** Per i servizi personali: ad account o location accessibili. */
  reach: string[];
}

export interface CostView {
  entry: CostEntry;
  clientName: string | null;
  userName: string | null;
  serviceName: string;
}

export interface CostsSnapshot {
  capEur: number;
  spentMonthEur: number;
  entries: CostView[];
  byService: { service: string; name: string; eur: number }[];
  aiByModel: { tier: ModelTier; inputTokens: number; outputTokens: number; eur: number }[];
  pending: { draftId: Id; title: string; eur: number; agentName: string }[];
}

export interface LearningSnapshot {
  lessons: Lesson[];
  feedback: {
    total: number;
    approvedFirstTry: number;
    edited: number;
    rejected: number;
    averageVote: number | null;
  };
  experiments: {
    id: string;
    agentName: string;
    label: string;
    status: 'in corso' | 'proposto';
    detail: string;
  }[];
}

// ---- Team ----

export interface TeamMember {
  member: Member;
  assignedClientIds: Id[];
  online: boolean;
}

export interface TeamSnapshot {
  members: TeamMember[];
  invites: { email: string; role: MemberRole }[];
  settings: WorkspaceSettings;
  devices: Device[];
  clients: { id: Id; name: string }[];
  canManage: boolean;
}

export interface Order {
  text: string;
  clientId: Id | null;
}
export interface OrderReply {
  reply: string;
  /** Lancio accodato (job, run facoltativa, stato); null se l'ordine non ha avviato nulla. */
  launch: AgentLaunchResult | null;
}

// ---- Chat della squadra ----

/** Canale con i non letti della persona collegata. */
export interface ChatChannelView {
  channel: ChatChannel;
  /** Messaggi dopo l'ultimo letto, esclusi i propri. */
  unread: number;
  /** Menzioni della persona tra i non letti. */
  mentions: number;
  lastMessageAt: string | null;
}

/** Pagina di messaggi di un canale. */
export interface ChatPage {
  /** In ordine cronologico (il più vecchio per primo). */
  messages: ChatMessage[];
  /** Ci sono messaggi più vecchi da caricare (`beforeId` = id del primo messaggio). */
  hasMore: boolean;
}

/** Quanti messaggi per pagina (il backend ne accetta al massimo 200). */
export const CHAT_PAGE_SIZE = 30;
