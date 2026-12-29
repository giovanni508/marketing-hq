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
  ClaudeCodeAgent,
  ClaudeCodePhase,
  Client,
  ClientAccount,
  ClientPlan,
  ClientProfilePatch,
  ClientResearch,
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
  MonthWork,
  NewClientInput,
  Run,
  RunEvent,
  SectorNode,
  SocialMonth,
  TelegramCodeKind,
  TelegramGroupNotify,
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
  /**
   * Il backend è il simulatore (database in memoria, bot e telefono finti). Solo con `true` compaiono le voci che
   * servono solo lì (menu "Telefono"); un backend vero lo manda `false` o non lo manda.
   */
  simulated?: boolean;
  /** Super admin di piattaforma (`am_i_platform_admin()`): solo lui vede la pagina "Agenzie". La barriera vera è nelle RPC. */
  platformAdmin?: boolean;
}

/** Un'agenzia di cui sono membro ma sospesa: la scelta del workspace spiega perché non c'è. */
export interface SuspendedAgency {
  id: Id;
  name: string;
  suspendedAt: string | null;
  reason: string | null;
}

/**
 * Invito in attesa per la mia email (decisione 311): si vede solo quanto serve a decidere, nessun dato di lavoro. Non si
 * entra in un'agenzia finché non si accetta.
 */
export interface PendingInvite {
  id: Id;
  workspaceId: Id;
  workspaceName: string;
  role: MemberRole;
  /** Chi ha invitato (nome nel team, o "Il gestore della piattaforma"). */
  invitedByName: string | null;
  createdAt: string;
  expiresAt: string;
}

/** Esito dell'accesso: sessione subito (demo), link mandato via email, oppure vai a Google. */
export type SignInResult =
  { kind: 'session'; session: Session } | { kind: 'email_sent' } | { kind: 'redirect'; url: string };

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
  /** La ricerca sul cliente: in corso, o con dati che aspettano una conferma. Null per chi non può confermarli. */
  research: 'in_corso' | 'da_confermare' | null;
  /** A che punto è il suo piano editoriale (decisione 585). Null se è in pausa o archiviato, o se non si legge. */
  plan: ClientPlan | null;
  /** Chi guarda può accendere Sole e farle scrivere il piano: Capo, o Manager che lo segue. */
  canStartPlan: boolean;
}

/** Cosa resta dopo «È tutto giusto»: quanti dati salvati e la ricerca, ora chiusa. */
export interface ConfirmResearchResult {
  saved: number;
  research: ClientResearch;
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
  /** I lavori a orario dell'agenzia sono accesi (decisione 551): da spenti, gli interruttori qui valgono per dopo. */
  automationsOn: boolean;
  /** Scritture sul cliente (es. cartella Drive): Capo, oppure Manager e Operatore assegnati. */
  canEdit: boolean;
}

// ---- Postazione agente ----

/** Una bozza approvata da cui un lavoro può partire (decisione 552). */
export interface StartingDraft {
  id: Id;
  title: string;
  agentSlug: string;
  decidedAt: string | null;
}

export interface AutomationRow {
  automation: AutomationCatalogEntry & { startsFrom?: string[]; builtin?: boolean };
  /** Con un cliente selezionato: stato effettivo per quel cliente. */
  enabledForClient: boolean | null;
  lastRun: Run | null;
  nextRunAt: string | null;
  /**
   * Con un cliente: le bozze approvate da cui può partire, per prima l'ultima. Assente se il lavoro non parte da una
   * bozza.
   */
  startingDrafts?: StartingDraft[];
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
  /** Il cliente a cui si riferiscono interruttori, opzioni e blocchi (null = tutta l'agenzia). */
  clientId: Id | null;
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
  /** I lavori a orario dell'agenzia sono accesi (decisione 551). */
  automationsOn: boolean;
  /** «Un piano per ogni cliente» è acceso (decisione 585): il piano di Sole non dipende dai lavori a orario. */
  clientPlansOn: boolean;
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
   * Come si esegue l'azione dopo l'approvazione: `mcp` = la run esegue la chiamata approvata, `generate` = il computer
   * genera immagini e video (decisione 554), `manual` = da fare a mano (`mcpOperations: []` nel manifest), `simulated` =
   * azione simulata dell'app (porte finte), `none` = nessuna azione.
   */
  executionMode?: 'mcp' | 'browser' | 'generate' | 'manual' | 'simulated' | 'none';
  /**
   * "Segna come fatto", solo per chi può approvarla: un'azione manuale approvata, o una che doveva partire da sola e non
   * è andata, se poi l'ha fatta una persona.
   */
  canMarkDone?: boolean;
  /** A che punto è l'esecuzione di una bozza approvata che parte da sola (decisione 560). */
  execution?: DraftExecution | null;
  /** "Riprova": non è partita o non è riuscita, e chi guarda può approvarla. */
  canRetry?: boolean;
  /** Non si sa se è avvenuta: il Capo controlla sul servizio e dice com'è andata. */
  canConfirmOutcome?: boolean;
  /** Si genera con MuAPI, che non risulta collegato su nessun computer di chi guarda. */
  needsMuapi?: boolean;
  /**
   * "Elimina" (decisione 470): chi può decidere la bozza (Capo; Manager sui clienti assegnati, non spese e
   * pubblicazioni), mai mentre è in esecuzione. `cannotDeleteReason` dice perché no.
   */
  canDelete?: boolean;
  cannotDeleteReason?: string | null;
  /** Lavori che partono da soli dopo l'ok (decisione 551); solo per le bozze da decidere. */
  followUps?: DraftFollowUp[];
  /** SMS che la bozza invierà: segmenti e stima dal listino (null = prezzo non a listino). */
  messageCost?: { segments: number; eur: number | null; unverified: boolean } | null;
  /** SMS che non può partire subito: quando parte, a parole («alle 11:00», «domani alle 09:00»). Decisione 577. */
  startsWhen?: string | null;
  /** Per le bozze di spesa e per gli SMS: cosa dice la regola di spesa (tetto del workspace, speso, conferma richiesta). */
  spend?: {
    capEur: number;
    spentMonthEur: number;
    mode: 'autonomous' | 'confirm';
    reasons: string[];
  } | null;
}

export interface DraftExecution {
  /** `not_started` = nessun computer l'ha presa; `unverified` = potrebbe essere avvenuta, non si rifà da sola. */
  state: 'queued' | 'running' | 'not_started' | 'failed' | 'unverified';
  /** Perché non è partita o non è riuscita, o cosa controllare. */
  note: string | null;
}

/** Il social di un cliente come lo mostra la sua scheda (decisione 566). */
export interface SocialMonthsView {
  months: SocialMonth[];
  /** Il mese che conta adesso: se il suo piano parte da solo, o cosa lo ferma (decisione 585). */
  next: ClientPlan | null;
  /** C'è un computer HQ acceso: senza, ciò che è in coda aspetta. */
  computerOn: boolean;
  /** Gli account GoHighLevel del cliente: la Location e quelli del pianificatore social da cui escono i post. */
  accounts: ClientAccount[];
  /** Può segnare la risposta del cliente (Capo, o Manager che lo segue). */
  canLead: boolean;
  /** Può approvare e cambiare i post (Capo). */
  canPublish: boolean;
  /** Può far preparare ciò che manca. */
  canPrepare: boolean;
}

/** Un cliente nella pagina «Piani», con tutti i suoi mesi (decisione 588). */
export interface ClientSocialPlans {
  client: { id: Id; slug: string; name: string; website: string | null };
  social: SocialMonthsView;
  /** Slug degli agenti accesi per questo cliente. */
  agentsOn: string[];
  /** Chi guarda può accendere e spegnere gli agenti di questo cliente. */
  canTurnOn: boolean;
}

/** Un piano mostrato al cliente: qualcuno deve dire a HQ cosa ha risposto. */
export interface SocialReply {
  planId: Id;
  period: string;
  client: { id: Id; slug: string; name: string };
}

export type SocialClientAnswer = { answer: 'yes' } | { answer: 'changes'; notes: string };

export interface SocialPostChange {
  at?: string;
  fileIds?: string[];
}

/** Com'è andata, già scritta per chi legge. `ok: false` = salvato, ma qualcosa non è partito. */
export interface SocialStepResult {
  ok: boolean;
  message: string;
}

export interface DraftFollowUp {
  agentSlug: string;
  automationId: string;
  name: string;
  /** Servizio che manca al cliente (`ghl`, `meta-ads`): finché non c'è, il lavoro non parte. */
  missing: string | null;
  /** Aspetta i file della bozza (immagini, video): parte quando sono pronti, non subito dopo l'ok. */
  afterFiles?: true;
  /** Aspetta il sì del cliente al piano del mese (decisione 564). */
  afterClient?: true;
}

/**
 * File di testo di una bozza, per l'anteprima prima di approvare (decisione 505). `content` è testo scritto
 * dall'agente: un `text/html` si mostra solo in un iframe isolato (`sandbox` senza script né stessa origine).
 */
export interface DraftFileView {
  name: string;
  mime: 'text/html' | 'text/markdown' | 'text/plain' | 'text/csv' | 'application/json';
  content: string;
  position: number;
}
export type DraftFile = DraftFileView;

/** Stato di un passo del piano di Zeno in sequenza (decisione 465). */
export type PlanStepState =
  | 'waiting'
  | 'queued'
  | 'running'
  | 'done'
  | 'awaiting_approval'
  | 'skipped'
  /** L'agente ha fatto una domanda: il piano è fermo finché non si riprende, con o senza risposta. */
  | 'needs_input'
  | 'failed'
  | 'stopped';

/** Un piano di Zeno partito dopo l'approvazione: i passi vanno da soli, uno dopo l'altro (decisioni 463-469). */
export interface PlanRunView {
  id: Id;
  draftId: Id;
  clientId: Id | null;
  /** In corso, finito (con o senza bozze da approvare), fallito o fermato. */
  status: 'running' | 'done' | 'awaiting_approval' | 'needs_input' | 'failed' | 'stopped';
  error: string | null;
  startedByName: string | null;
  startedAt: string | null;
  finishedAt: string | null;
  steps: Array<{
    position: number;
    n: number;
    agentSlug: string;
    automationId: string | null;
    title: string;
    state: PlanStepState;
    reason: string | null;
    /** Le domande dell'agente: la risposta si passa a `resumePlan(ws, draftId, n, answer)`. */
    question: string | null;
    launchable: boolean;
    /** Dove seguire il passo nel Live: la run, o il job ancora in coda. */
    liveId: Id | null;
    /** Quando il passo è stato messo in coda (non quando il computer l'ha preso) e quando è finito. */
    startedAt: string | null;
    finishedAt: string | null;
    /** Quante volte è stato rimesso in coda da «Riprendi»; 0 alla prima. */
    attempt: number;
    drafts: Array<{ id: Id; title: string; status: Draft['status'] }>;
  }>;
  /** Chi guarda può fermarlo (chi lavora sul cliente) o riprenderlo (chi può approvare il piano). */
  canStop: boolean;
  canResume: boolean;
}

/** Il costo di un invio come lo ha visto chi approva: `DraftView.messageCost`, rimandato com'è. */
export interface SeenMessageCost {
  segments: number;
  /** null = il prezzo non è a listino. */
  eur: number | null;
  unverified?: boolean;
}

export type DraftDecision =
  /**
   * `confirmCost`: chi approva conferma la spesa che ha visto (decisioni 534 e 539). Se il contenuto approvato costa di
   * più, la decisione è rifiutata (`conflict`) con il costo nuovo nel messaggio.
   */
  | { action: 'approve'; confirmCost?: SeenMessageCost }
  | { action: 'reject'; reason: string }
  | { action: 'edit'; payload: unknown; confirmCost?: SeenMessageCost };

export interface RunView {
  run: Run;
  agent: AgentCatalogEntry;
  client: Client | null;
  launcherName: string;
  deviceName: string | null;
  /** Job della coda da cui nasce la run. Se la run non esiste ancora (`run.status === 'queued'`) l'id della run è `job_<jobId>`. */
  jobId?: Id | null;
  /**
   * Fermare ed eliminare (decisioni 473-474): Capo tutto; Manager e Operatore le proprie run e quelle dei clienti
   * assegnati (come `stopRun`); Viewer mai. `canStop` vale solo per una run in coda o in corso.
   */
  canStop?: boolean;
  canRemove?: boolean;
  /**
   * Solo per una run «in attesa di approvazione»: le sue bozze ancora da decidere. Vuoto: sono tutte decise (lo stato
   * della run non cambia dopo la decisione).
   */
  pendingDrafts?: Array<{ id: Id; title: string }>;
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

/** Per il risparmio del mese (decisione 583): i conti li fa `monthSavings` del core, uguale per la pagina e le prove. */
export interface SavingsSnapshot {
  /** Il mese in corso e quelli prima con qualcosa dentro, dal più recente. */
  months: MonthWork[];
  /** Stipendi cambiati dal Capo, per slug. */
  salaries: Record<string, number>;
  claudeMonthlyEur: number | null;
  /** Oggi, `AAAA-MM-GG` nel fuso dell'agenzia. */
  today: string;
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

/** Invito in attesa (decisione 219): lo vede e lo revoca solo il Capo. Nessuna email parte da HQ. */
export interface InviteView {
  id: Id;
  email: string;
  role: MemberRole;
  /** Nome con cui la persona comparirà nel team, se il Capo lo ha scritto. */
  displayName: string | null;
  invitedByName: string | null;
  createdAt: string;
  expiresAt: string;
}

export interface TeamSnapshot {
  members: TeamMember[];
  invites: InviteView[];
  settings: WorkspaceSettings;
  devices: Device[];
  clients: { id: Id; name: string }[];
  canManage: boolean;
}

/** Lavori a orario dell'agenzia (decisione 551): l'interruttore e quanto farebbero con gli agenti accesi adesso. */
export interface AutomationsOverview {
  /** Da quando sono accesi; null = spenti (ciò che segue un ok parte comunque). */
  onSince: string | null;
  /** «Un piano per ogni cliente»: Sole scrive da sé quello che manca (decisione 585). */
  clientPlans: boolean;
  /** Quanti lavori in una settimana. */
  perWeek: number;
  /** Dal più frequente. */
  items: Array<{
    agentSlug: string;
    automationId: string;
    name: string;
    when: string;
    /** Per quanti clienti (1 per un lavoro di tutta l'agenzia). */
    clients: number;
    /** Uno per ogni persona con il computer acceso: `perWeek` ne conta una. */
    perPerson?: boolean;
    perWeek: number;
  }>;
  /** Solo il Capo accende e spegne. */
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
  /**
   * Zeno è spento per il cliente e chi ordina può accenderlo (Capo, Manager assegnato): la casella ordini propone
   * "Accendi Zeno per <cliente>" (dopo conferma accende e rimanda l'ordine). Assente = nessuna proposta.
   */
  offer?: { kind: 'enable_zeno'; clientId: Id; clientName: string } | null;
  /** L'ordine non è partito perché Zeno è spento per il cliente (con o senza `offer`): il testo resta nella casella. */
  zenoOffFor?: { clientId: Id; clientName: string } | null;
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

/**
 * Stato delle risposte degli agenti ai messaggi delle persone in un canale (decisioni 382-389): chi sta scrivendo e
 * quali messaggi hanno già una risposta prenotata da un computer.
 */
export interface ChatReplyStateView {
  /** Risposte prenotate e non ancora pubblicate: "sta scrivendo…". */
  typing: Array<{ messageId: Id; agentSlug: string }>;
  /** Messaggi di persone con una prenotazione (da un computer acceso), anche se la risposta è già in chat. */
  claimed: Id[];
}

/** Quanti messaggi per pagina (il backend ne accetta al massimo 200). */
export const CHAT_PAGE_SIZE = 30;

// ---- Bot Telegram (contratti 1.6, docs/TELEGRAM.md) ----

/** Il mio collegamento a Telegram nel workspace. */
export interface TelegramLinkView {
  linked: boolean;
  telegramUsername: string | null;
  telegramFirstName: string | null;
  linkedAt: string | null;
  /** Nome del bot senza `@` (null se il bot non è configurato: la UI dice come attivarlo). */
  botUsername: string | null;
  /** Posso generare un codice (non Viewer). */
  canLink: boolean;
}

/** Codice appena generato: si mostra una volta sola, scade in 15 minuti. */
export interface TelegramCodeView {
  kind: TelegramCodeKind;
  code: string;
  expiresAt: string;
  /**
   * Link pronto: `https://t.me/<bot>?start=<codice>` (persona, chat privata) o `https://t.me/<bot>?startgroup=<codice>`
   * (gruppo: aggiunge il bot e manda il codice). Null se il bot non è configurato.
   */
  deepLink: string | null;
  /** Comando da scrivere a mano: `/start <codice>` o `/collega <codice>`. */
  command: string;
}

/** Collegamento di un membro (pagina Team): il Capo li vede tutti, gli altri solo il proprio. */
export interface TelegramMemberLinkView {
  userId: Id;
  displayName: string;
  telegramUsername: string | null;
  linkedAt: string;
  lastSeenAt: string | null;
  /** Il proprio, o il Capo per chiunque (telefono perso). */
  canUnlink: boolean;
}

/** Gruppo (o topic) legato a un cliente. */
export interface TelegramGroupView {
  id: Id;
  clientId: Id;
  clientName: string;
  title: string | null;
  /** Topic di un supergruppo (non tutto il gruppo). */
  isTopic: boolean;
  notify: TelegramGroupNotify;
  ordersPerHour: number;
  linkedByName: string | null;
  linkedAt: string;
  /** Capo, o Manager assegnato al cliente: scollega e cambia le impostazioni. */
  canManage: boolean;
}

/** Pulsante di un messaggio del bot nel telefono simulato. */
export interface TelegramSimButton {
  text: string;
  /** `hq:<token>` per i pulsanti di azione; null per i link. */
  callbackData: string | null;
  url: string | null;
}

/** Messaggio nel telefono simulato (Fase 1: nessun Telegram vero). */
export interface TelegramSimMessage {
  messageId: number;
  from: { kind: 'bot' } | { kind: 'person'; name: string; me: boolean };
  text: string | null;
  /** Vocale finto: durata (il testo trascritto lo decide chi lo manda, come farebbe whisper). */
  voiceSeconds: number | null;
  buttons: TelegramSimButton[][];
  replyToMessageId: number | null;
  forwarded: boolean;
  sentAt: string;
  editedAt: string | null;
}

/** Chat del telefono simulato: la privata con il bot e i gruppi finti. */
export interface TelegramSimChat {
  chatId: number;
  type: 'private' | 'group' | 'supergroup';
  title: string;
  /** Topic (supergruppi con i Topic); null = tutto il gruppo. */
  threadId: number | null;
  /** Cliente legato (null = non legato). */
  linkedClientId: Id | null;
  messages: TelegramSimMessage[];
}

/** Il telefono simulato della persona collegata all'app (un account Telegram finto per ogni persona del seed). */
export interface TelegramPhoneSnapshot {
  botUsername: string;
  me: { telegramUserId: number; firstName: string };
  chats: TelegramSimChat[];
  /** Un computer del workspace ha il trascrittore (finto) acceso: i vocali diventano proposte. */
  transcriberOnline: boolean;
  /**
   * Presente solo con il bot VERO acceso (`HQ_TELEGRAM=real`): il telefono simulato non c'è, `chats` è vuoto e la
   * pagina dice di usare Telegram. `problem` spiega perché non funziona (mai il token).
   */
  realBot?: {
    state: 'connecting' | 'active' | 'problem';
    botUsername: string | null;
    problem: string | null;
  };
  /**
   * Solo dopo `simulateTelegramPress`: il testo che Telegram mostrerebbe come avviso al tocco ("Scaduto.", "Già usato.",
   * "Non è tuo.", …); null se il bot risponde in silenzio.
   */
  toast?: string | null;
}

/** Cosa manda il telefono simulato: un testo (anche inoltrato o in risposta) o un vocale finto. */
export type TelegramSimInput =
  | {
      chatId: number;
      threadId?: number | null;
      text: string;
      replyToMessageId?: number | null;
      /** Simula un messaggio inoltrato (`forward_origin`): non diventa mai un ordine. */
      forwarded?: boolean;
    }
  | {
      chatId: number;
      threadId?: number | null;
      voice: { seconds: number; transcript: string };
      /** Simula un vocale inoltrato (`forward_origin`): non diventa mai un ordine. */
      forwarded?: boolean;
    };

// ---- Dettatura degli ordini (microfono nella casella degli ordini della Caverna) ----

/** Il pulsante del microfono: pronto, simulazione (testo d'esempio marcato, nessun ascolto) o spento con il motivo. */
export interface DictationAvailability {
  state: 'ready' | 'simulated' | 'off';
  /** Perché è spento (o cosa è la simulazione); null se pronto. */
  reason: string | null;
  maxSeconds: number;
}
/** Un vocale appena registrato: in simulazione torna subito il testo d'esempio, altrimenti l'id da seguire. */
export type DictationStart =
  { kind: 'started'; dictationId: Id } | { kind: 'simulated'; text: string; note: string };
export type DictationPoll =
  { status: 'transcribing' } | { status: 'done'; text: string } | { status: 'failed'; message: string };
export interface DictationInput {
  /** Audio registrato dal browser (`MediaRecorder`), in base64. */
  audioBase64: string;
  mimeType: string;
  seconds: number;
}

// ---- Agenzie (super admin di piattaforma, docs/PRODUZIONE.md §8) ----

/** Una riga dell'elenco del super admin: SOLO dati di servizio, mai dati di lavoro (decisione 234). */
export interface AgencySummary {
  id: Id;
  slug: string;
  name: string;
  status: 'active' | 'suspended';
  createdAt: string;
  suspendedAt: string | null;
  suspendedReason: string | null;
  members: number;
  clients: number;
  pendingInvites: number;
  capoEmails: string[];
  lastSignInAt: string | null;
  lastActivityAt: string | null;
  devicesOnline: number;
  /** Il super admin è già membro (è entrato per assistenza, o l'ha creata per sé). */
  iAmMember: boolean;
}

export interface NewAgencyInput {
  name: string;
  /** Indirizzo (minuscole, numeri, trattini); se manca si ricava dal nome. */
  slug?: string;
  /** Vuota o assente = l'agenzia è del super admin, che ne diventa Capo; con un'email si invita il primo Capo. */
  capoEmail?: string;
  capoName?: string;
}

export interface NewAgencyResult {
  agency: { id: Id; slug: string; name: string };
  /** Presente solo se si è invitato un Capo: testo pronto da copiare e se l'email è partita da sola. */
  invite: { email: string; text: string; emailSent: boolean } | null;
}

export type PlatformAuditAction =
  | 'workspace.created'
  | 'workspace.suspended'
  | 'workspace.reactivated'
  | 'workspace.joined'
  | 'workspace.left'
  | 'capo.invited';

export interface PlatformAuditEntry {
  id: Id;
  at: string;
  action: PlatformAuditAction;
  actorUserId: Id | null;
  /** Nome dell'agenzia (se esiste ancora). */
  workspaceName: string | null;
  workspaceId: Id | null;
  targetEmail: string | null;
  detail: Record<string, unknown>;
}

/** Un'agenzia di cui sono membro ma sospesa: la scelta del workspace spiega perché non c'è. */
export interface SuspendedAgency {
  id: Id;
  name: string;
  suspendedAt: string | null;
  reason: string | null;
}

// ---------------------------------------------------------------------------
// Storico dei clienti e sezione "Skill" (docs/IMPORT-E-CONNETTORI.md §2 e §4)
// ---------------------------------------------------------------------------

/** Un import dello storico con ciò che la persona può vedere. Mai testi di file o chat: solo metadati e contatori. */
export interface ClientImportView {
  import: import('@hq/core/browser').ClientImport;
  /** Nomi dei file: solo Capo e Manager assegnato (RLS); per gli altri `null`. */
  items: import('@hq/core/browser').ClientImportItem[] | null;
  requestedByName: string;
  /** Import in coda: "in attesa del computer di <persona>". */
  waitingForComputerOf: string | null;
  canCancel: boolean;
  canPurge: boolean;
}

export interface ClientHistoryPanel {
  imports: ClientImportView[];
  /** Chi può importare (Capo, o Manager assegnato). */
  canImport: boolean;
  /** Cartelle del cliente da cui si può leggere. */
  sources: { drive: { folderId: string; label: string } | null; dropbox: { path: string } | null };
}

/** File caricato dal browser per un import (nella simulazione passa dal server; in produzione va direttamente nel bucket). */
export interface ImportUploadFile {
  name: string;
  mimeType: string;
  size: number;
  bytes: Uint8Array;
}

// ---------------------------------------------------------------------------
// «Stile e lavori già fatti» del cliente (decisioni 431-438)
// ---------------------------------------------------------------------------

/** Un esempio di lavoro già fatto (landing, email, altro). Il testo completo non viaggia: solo un'anteprima. */
export interface StyleExampleView {
  id: Id;
  kind: import('@hq/core/browser').StyleExampleKind;
  origin: import('@hq/core/browser').StyleExampleOrigin;
  title: string;
  note: string | null;
  url: string | null;
  /** Prime righe del testo (incollato, letto da un file o da GHL), senza HTML; `null` se non c'è testo. */
  preview: string | null;
  fileName: string | null;
  fileBytes: number | null;
  createdByName: string;
  createdAt: string;
  canRemove: boolean;
}

export interface StyleRunView {
  id: Id;
  phase: import('@hq/core/browser').StyleRunPhase;
  readGhl: boolean;
  examplesTotal: number;
  examplesRead: number;
  ghlStatus: import('@hq/core/browser').StyleGhlStatus | null;
  ghlFound: number;
  error: string | null;
  requestedByName: string;
  /** In coda: "in attesa del computer di <persona>". */
  waitingForComputerOf: string | null;
  cancelRequested: boolean;
  canCancel: boolean;
  createdAt: string;
  updatedAt: string;
  finishedAt: string | null;
}

export interface ClientStylePanel {
  examples: StyleExampleView[];
  /** L'ultima preparazione della guida (aperta o chiusa), o `null`. */
  run: StyleRunView | null;
  /** La guida attiva nella memoria del cliente (Markdown), o `null`. */
  guide: { title: string; body: string; updatedAt: string } | null;
  /** Aggiunge esempi: Capo, o Manager/Operatore assegnato. */
  canAdd: boolean;
  /** Prepara la guida e chiede la lettura da GHL: Capo, o Manager assegnato. */
  canManage: boolean;
  /** Il cliente ha una Location GoHighLevel collegata. */
  hasGhlLocation: boolean;
  maxExamples: number;
}

/** Nuovo esempio dalla scheda. Un file di testo/HTML/.eml arriva come `content`; PDF e immagini come `file` (bucket). */
export interface NewStyleExampleInput {
  kind: import('@hq/core/browser').StyleExampleKind;
  title: string;
  note?: string | null;
  source:
    | { type: 'link'; url: string }
    | { type: 'testo'; content: string }
    | { type: 'file'; fileName: string; mimeType: string; size: number; content?: string | null };
}

export interface SkillComputerView {
  deviceId: Id;
  deviceName: string;
  userId: Id;
  userName: string;
  online: boolean;
  /** Ultimo inventario riportato; `null` = il computer non l'ha ancora riportato. */
  inventory: import('@hq/core/browser').DeviceInventory | null;
  /**
   * Vista ridotta (decisione 319): l'inventario completo lo leggono solo il proprietario del computer e il Capo. Per
   * gli altri `inventory` ha solo skill e connettori dichiarati dai manifest degli agenti, e qui c'è il NUMERO del
   * resto ("altri N"). `null` = si vede tutto.
   */
  hidden?: { skills: number; plugins: number; mcpServers: number } | null;
}

export interface SkillsSnapshot {
  computers: SkillComputerView[];
  /** Per nome di skill: gli agenti (nome) il cui manifest la dichiara. */
  usedBy: Record<string, string[]>;
  /** Skill dichiarate da un agente che nessun computer acceso ha. */
  missing: { skill: string; agents: string[] }[];
}

// ---- Nuovo cliente (decisioni 221-222, 276) ----

/** Dati del modulo "Nuovo cliente": i campi di `NewClientInput` senza il workspace (lo mette il livello dati). */
export type NewClientForm = Omit<NewClientInput, 'workspaceId'> & {
  /** Tono di voce, servizi, listino, offerte e concorrenti, già alla creazione (decisione 532). */
  profile?: ClientProfilePatch;
};

/**
 * Esito della creazione. `drive`: `none` = nessuna cartella indicata (si collega dalla scheda); `done` = sottocartelle
 * create subito (simulazione); `queued` = job `drive_sync` in coda, lo prende un computer con Drive (produzione);
 * `failed` = il cliente c'è ma le sottocartelle no (si rifanno dalla scheda).
 */
export interface CreateClientResult {
  client: Client;
  /** Gli agenti accesi di default (il DB li crea alla nascita del cliente), per il riepilogo. */
  enabledAgents: { slug: string; name: string }[];
  /** Il canale di chat del cliente esiste da sé (decisione 99). */
  chatChannel: string;
  drive: 'none' | 'done' | 'queued' | 'failed';
  /** Solo se il modulo aveva un profilo: `failed` = il cliente c'è, il profilo si riscrive dalla scheda. */
  profile?: 'saved' | 'failed';
}

// ---- Connessioni: chi può eseguire cosa (decisione 229, 278) ----

export type WhoState =
  /** Può partire adesso: computer acceso, persona che opera sul cliente, connettori richiesti. */
  | 'ready'
  /** Ha tutto, ma il suo computer è spento: parte appena lo accende. */
  | 'device_off'
  /** Computer acceso, ma il limite di Claude è finito: riprende da solo a un'ora precisa (decisione 553). */
  | 'paused'
  /** Mancano connettori sul suo computer. */
  | 'missing_connectors'
  /** Non ha nessun computer collegato a HQ. */
  | 'no_device'
  /** Manager o Operatore non assegnato al cliente. */
  | 'not_assigned'
  /** Viewer: sola lettura. */
  | 'cannot_operate';

export interface ConnectionsPerson {
  userId: Id;
  name: string;
  role: MemberRole;
  avatarColor: string | null;
  devices: {
    id: Id;
    name: string;
    platform: Device['platform'];
    online: boolean;
    lastSeenAt: string;
    /** È finito il limite di Claude: fino a quest'ora non prende lavori (decisione 553); null = nessuna pausa. */
    pausedUntil: string | null;
  }[];
  /** Cosa è collegato: solo etichetta e spia, mai token né account completi. */
  connectors: { id: string; name: string; light: Light; accountLabel: string | null }[];
  /** Ora dell'ultimo controllo dei connettori di questa persona (la più recente delle sue spie); null = mai. */
  lastCheckedAt: string | null;
}

/** Una cosa che non si è potuta eliminare o fermare, con il motivo in parole semplici. */
export interface SkippedItem {
  id: Id;
  /** Titolo della bozza o nome dell'agente della run. */
  label: string;
  reason: string;
}

/** Esito di "Elimina" sulle bozze (decisione 470). */
export interface DeleteDraftsResult {
  deleted: number;
  skipped: SkippedItem[];
}

/** Esito di "Ferma ed elimina" sulle run (decisione 472): le attive si fermano, le finite si tolgono dalla lista. */
export interface RemoveRunsResult {
  stopped: number;
  removed: number;
  skipped: SkippedItem[];
}

/** Esito di "Ferma tutto" (decisione 474). */
export interface StopAllResult {
  stopped: number;
  skipped: SkippedItem[];
}

/** Esito di "Aggiorna i connettori" (decisione 377). */
export interface RefreshConnectorsResult {
  /** `queued`: ho accodato il controllo; `already_running`: ce n'era già uno in coda o in corso per il tuo computer. */
  state: 'queued' | 'already_running';
  /** Da quando il controllo è in coda (ISO). */
  startedAt: string;
}

/**
 * Cambio dell'account Claude di un computer, dall'app (decisioni 401-408). Solo ciò che serve a mostrarlo: fase, indirizzo
 * pubblico di claude.ai e "serve il codice". Il codice incollato non torna mai indietro.
 */
export type ClaudeLoginPhase =
  'in_coda' | 'avvio' | 'attesa_browser' | 'attesa_codice' | 'verifica' | 'fatto' | 'errore' | 'annullato';

export interface ClaudeLoginView {
  id: Id;
  phase: ClaudeLoginPhase;
  /** `https://claude.ai/oauth/authorize…`: pubblico, scade in pochi minuti. */
  loginUrl: string | null;
  /** Claude Code ha chiesto "Paste code here": l'app mostra il campo del codice. */
  needsCode: boolean;
  /** Il codice è stato incollato e il computer non l'ha ancora preso. */
  codePending: boolean;
  /** Frase per la persona (esito o cosa fare). */
  message: string | null;
  createdAt: string;
  expiresAt: string;
  finishedAt: string | null;
}

/** Indirizzo con cui autorizzare un connettore di claude.ai (vale per il MIO Claude Code); `url` null = ripiego con le istruzioni. */
export interface ConnectorAuthLink {
  serverName: string;
  connectorId: string | null;
  url: string | null;
}

export interface WhoCanRun {
  userId: Id;
  name: string;
  state: WhoState;
  /** Computer che conta per il giudizio (il più adatto della persona), se ne ha. */
  deviceName: string | null;
  /** Connettori richiesti che mancano sul computer scelto. */
  missing: { id: string; name: string }[];
  /** Frase chiara per la persona che legge. */
  message: string;
}

export interface ConnectionsAgentRow {
  agentSlug: string;
  agentName: string;
  heroName: string;
  color: string;
  enabled: boolean;
  /** Connettori richiesti (oltre a Claude Code). */
  required: { id: string; name: string }[];
  /** Problemi del cliente (non delle persone), es. "nessun account Meta Ads agganciato". */
  clientIssues: string[];
  people: WhoCanRun[];
  /** Quante persone potrebbero lanciarlo adesso. */
  readyCount: number;
  /** Il riassunto in una frase. */
  summary: string;
}

export interface ConnectionsMatrix {
  client: { id: Id; name: string } | null;
  people: ConnectionsPerson[];
  agents: ConnectionsAgentRow[];
}

// ------------------------------------------------------------ «Passa a Claude Code» (decisioni 510-514)

/** Una sessione di Claude Code come la mostra l'app. La conversazione è un canale a parte (`listClaudeCodeEvents`). */
export interface ClaudeCodeSessionView {
  id: Id;
  phase: ClaudeCodePhase;
  /** Frase per la persona scritta dal computer o dal server (quanti agenti si sono aperti, cosa è andato storto). */
  message: string | null;
  /** La cartella sul computer, dopo l'apertura. */
  folder: string | null;
  clientId: Id | null;
  deviceName: string | null;
  /**
   * Il computer HQ è acceso (segni di vita negli ultimi 2 minuti); null = nessun computer. Da spento gli stati degli
   * agenti sono gli ultimi arrivati.
   */
  deviceOnline: boolean | null;
  requestedByName: string;
  /** true = aperta da me: solo in questo caso si può riaprire o chiudere. */
  mine: boolean;
  agents: ClaudeCodeAgent[];
  createdAt: string;
  /** L'ultimo clic sul bottone: da qui si contano i 3 minuti. */
  requestedAt: string;
  openedAt: string | null;
  /** Quando è arrivato l'ultimo evento: il computer può essere spento, non dire «dal vivo» senza guardare qui. */
  lastEventAt: string | null;
  closedAt: string | null;
}

export interface ClaudeCodeOverview {
  /** La mia ultima sessione in questa agenzia (null = mai aperta). */
  mine: ClaudeCodeSessionView | null;
  /** Solo per il Capo: le sessioni degli altri usate oggi o ancora aperte, dalla più recente. */
  others: ClaudeCodeSessionView[];
}
