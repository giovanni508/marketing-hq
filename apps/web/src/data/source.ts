import type {
  AccountDiscovery,
  ActivityEvent,
  AgentLaunchResult,
  ChatChannelKey,
  ChatMessage,
  ClaudeCodeEvent,
  Client,
  ClientAccount,
  ClientDetailsPatch,
  ClientImport,
  ClientImportSource,
  ClientProfilePatch,
  ClientProfileView,
  ClientResearch,
  ClientResearchReview,
  DiscoveryHintsInput,
  DriveClientStatus,
  JsonObject,
  JsonValue,
  Lesson,
  MemberRole,
  MemoryEntry,
  NewClientAccount,
  NewWorkspaceInput,
  ResearchScope,
  RunLive,
  SocialPostMedia,
  Workspace,
  WorkspaceSettings,
} from '@hq/core/browser';
import type { HistoryCursor, HistoryPage } from '../lib/cronologia.ts';
import type {
  AgencySummary,
  AgentDetail,
  AutomationsOverview,
  CaveSnapshot,
  ChatChannelView,
  ChatPage,
  ChatReplyStateView,
  ClaudeCodeOverview,
  ClaudeCodeSessionView,
  ClaudeLoginView,
  ClientDetail,
  ClientHistoryPanel,
  ClientSocialPlans,
  ClientStylePanel,
  ClientSummary,
  ConfirmResearchResult,
  ConnectionsMatrix,
  ConnectorAuthLink,
  ConnectorView,
  CostsSnapshot,
  CreateClientResult,
  DeleteDraftsResult,
  DictationAvailability,
  DictationInput,
  DictationPoll,
  DictationStart,
  DraftDecision,
  DraftFileView,
  DraftView,
  Id,
  ImportUploadFile,
  LearningSnapshot,
  NewAgencyInput,
  NewAgencyResult,
  NewClientForm,
  NewStyleExampleInput,
  Order,
  OrderReply,
  PendingInvite,
  PlanRunView,
  PlatformAuditEntry,
  RefreshConnectorsResult,
  RemoveRunsResult,
  RunEvent,
  RunView,
  SavingsSnapshot,
  SeenMessageCost,
  Session,
  SignInResult,
  SkillsSnapshot,
  SocialClientAnswer,
  SocialMonthsView,
  SocialPostChange,
  SocialReply,
  SocialStepResult,
  StopAllResult,
  StyleExampleView,
  StyleRunView,
  SuspendedAgency,
  TeamSnapshot,
  TelegramCodeView,
  TelegramGroupView,
  TelegramLinkView,
  TelegramMemberLinkView,
  TelegramPhoneSnapshot,
  TelegramSimChat,
  TelegramSimInput,
  WorkspaceMembership,
} from './types.ts';

export type Unsubscribe = () => void;

/** Cosa riceve chi ascolta l'Officina. I messaggi `live` sono testo non controllato: si mostrano come testo semplice. */
export interface OfficinaListener {
  event(e: RunEvent): void;
  live(l: RunLive): void;
  resync(): void;
}

export const OFFICINA_MAX_RUNS = 40;
export const OFFICINA_MAX_EVENTS = 400;

/** Argomenti in tempo reale (Supabase Realtime sulle tabelle corrispondenti). */
export type Topic =
  | 'presence'
  | 'activity'
  | 'agents'
  | 'drafts'
  | 'connectors'
  | 'wall'
  | 'runs'
  | 'clients'
  | 'settings'
  | 'memory'
  | 'chat'
  /** I contatori dei non letti della persona collegata (un "letto" non avvisa gli altri). */
  | 'chatRead'
  /** Collegamenti e gruppi Telegram; nel telefono simulato anche i messaggi del bot. */
  | 'telegram'
  /** Import dello storico dei clienti (`client_imports`, `client_import_items`). */
  | 'imports'
  /** Inventario di Claude Code dei computer (`device_inventory`). */
  | 'skills'
  /** «Stile e lavori già fatti» dei clienti (`client_style_examples`, `client_style_runs`). */
  | 'style'
  /** «Passa a Claude Code»: le sessioni e la loro conversazione (`claude_code_sessions`, `claude_code_events`). */
  | 'claudeCode';

/**
 * Unico punto di accesso ai dati per la UI.
 * `FixtureDataSource` lavora su dati finti; il backend implementerà la stessa interfaccia
 * (Supabase con RLS + runner locale) senza che nessuna schermata cambi.
 * Regola: nessun import di dati fuori da questo livello.
 */
export interface DataSource {
  /** Orologio dell'applicazione (nelle fixture è simulato, con l'ora delle fixture come punto di partenza). */
  now(): Date;

  // Sessione
  getSession(): Promise<Session | null>;
  /**
   * Come si entra: `demo` = persone finte (simulazione o dati dimostrativi), `supabase` = Google e link via email
   * (produzione: niente persone finte, decisione 220).
   */
  readonly authMode: 'demo' | 'supabase';
  /** Demo: entra subito (`session`). Produzione: `email_sent` (link nella posta) o `redirect` a Google. `email` serve ai link. */
  signIn(input: { method: 'magic-link' | 'google'; email?: string }): Promise<SignInResult>;
  signOut(): Promise<void>;
  listMemberships(): Promise<WorkspaceMembership[]>;
  /** Le mie agenzie sospese, con il motivo (non compaiono in `listMemberships`). */
  listSuspendedAgencies(): Promise<SuspendedAgency[]>;
  /**
   * Inviti in attesa per la mia email (decisione 311): non si entra in un'agenzia da soli, si accetta o si rifiuta uno
   * per volta. Solo nome dell'agenzia, ruolo, chi invita e scadenza.
   */
  listMyInvites(): Promise<PendingInvite[]>;
  /** Accetta UN invito (solo se è per la mia email, non scaduto e l'agenzia è attiva): diventa membro. */
  acceptInvite(inviteId: Id): Promise<void>;
  /** Rifiuta un invito: sparisce. */
  declineInvite(inviteId: Id): Promise<void>;

  // Agenzie: solo il super admin di piattaforma (`Session.platformAdmin`); dati di servizio, mai dati di lavoro
  listAgencies(): Promise<AgencySummary[]>;
  /** Senza `capoEmail` l'agenzia è sua (ne diventa Capo); con l'email crea l'agenzia e invita il primo Capo. */
  createAgency(input: NewAgencyInput): Promise<NewAgencyResult>;
  setAgencyStatus(workspaceId: Id, status: 'active' | 'suspended', reason: string | null): Promise<void>;
  /** Entra come membro esplicito (assistenza): resta nel registro e nel feed dell'agenzia. */
  joinAgency(workspaceId: Id, role: MemberRole): Promise<void>;
  leaveAgency(workspaceId: Id): Promise<void>;
  listPlatformAudit(): Promise<PlatformAuditEntry[]>;

  // Tempo reale
  subscribe(workspaceId: Id, topic: Topic, listener: () => void): Unsubscribe;
  /** Dove sto guardando (presenza: "Filippo sta guardando questo cliente"). */
  setPresence(workspaceId: Id, state: { clientId: Id | null; view: string }): void;

  // Caverna
  getCave(workspaceId: Id, clientId: Id | null): Promise<CaveSnapshot>;
  orderToFury(workspaceId: Id, order: Order): Promise<OrderReply>;
  /** Microfono della casella ordini: pronto, simulazione o spento (con il motivo). Il testo dettato va solo nella casella. */
  getDictationStatus(workspaceId: Id): Promise<DictationAvailability>;
  /** Manda il vocale registrato alla trascrizione locale (whisper.cpp); in simulazione torna un testo d'esempio marcato. */
  startDictation(workspaceId: Id, input: DictationInput): Promise<DictationStart>;
  /** Esito della trascrizione: il testo si legge una sola volta. */
  pollDictation(workspaceId: Id, dictationId: Id): Promise<DictationPoll>;
  /** Annulla la trascrizione in corso (l'audio si cancella). */
  cancelDictation(workspaceId: Id, dictationId: Id): Promise<void>;
  getMyRole(workspaceId: Id): Promise<MemberRole>;

  // Clienti
  listClients(workspaceId: Id): Promise<ClientSummary[]>;
  listSectors(workspaceId: Id): Promise<import('@hq/core/browser').SectorNode[]>;
  getClientDetail(workspaceId: Id, clientSlug: string): Promise<ClientDetail>;
  setClientAgent(workspaceId: Id, clientId: Id, agentSlug: string, enabled: boolean): Promise<void>;
  setClientAutomation(
    workspaceId: Id,
    clientId: Id,
    agentSlug: string,
    automationId: string,
    enabled: boolean,
  ): Promise<void>;
  linkDriveFolder(workspaceId: Id, clientId: Id, url: string): Promise<void>;
  /** Crea le sottocartelle mancanti dal template. */
  createDriveStructure(workspaceId: Id, clientId: Id): Promise<void>;
  /**
   * "Nuovo cliente" (decisione 221): Capo o Manager (il Manager è assegnato da sé). Stessa RPC `create_client` in
   * simulazione e in produzione. Dopo: toggle di default degli agenti, canale chat, cartelle Drive (subito o in coda).
   */
  createClient(workspaceId: Id, input: NewClientForm): Promise<CreateClientResult>;
  /**
   * «Passa a Claude Code» (decisioni 510-514): apre Claude Code sul MIO computer, con una sessione per agente. Se ho
   * già una sessione aperta riapre la finestra. Errore leggibile se il computer è spento, vecchio o senza Claude, o se
   * sono in sola lettura: niente parte ore dopo.
   */
  startClaudeCode(workspaceId: Id, input: { clientId: Id | null }): Promise<ClaudeCodeSessionView>;
  /** La mia ultima sessione e, per il Capo, quelle degli altri di oggi. */
  getClaudeCode(workspaceId: Id): Promise<ClaudeCodeOverview>;
  /**
   * La conversazione, in ordine di `seq`: solo chi ha aperto la sessione e il Capo. Senza `afterSeq` (prima lettura)
   * gli ultimi 300 messaggi e le ultime 100 righe `attivita`; con `afterSeq` (il `seq` più alto che si ha già) i primi
   * 300 eventi dopo quello: se ne tornano 300, ce ne possono essere altri.
   */
  listClaudeCodeEvents(
    workspaceId: Id,
    sessionId: Id,
    options?: { afterSeq?: number },
  ): Promise<ClaudeCodeEvent[]>;
  /** Chiude la mia sessione (o ritira la richiesta non ancora partita). */
  closeClaudeCode(workspaceId: Id, sessionId: Id): Promise<ClaudeCodeSessionView>;
  /**
   * Rileva gli account GHL e Meta di un cliente (decisioni 390-397): Capo o Manager. La ricerca la fa il computer di chi
   * chiede, con il suo Claude e in sola lettura; una nuova richiesta ritira la precedente. `clientId` null = cliente
   * ancora da creare (modulo "Nuovo cliente"). Il risultato si segue con `getAccountDiscovery` (polling leggero).
   */
  startAccountDiscovery(
    workspaceId: Id,
    input: { clientId: Id | null; hints: DiscoveryHintsInput },
  ): Promise<AccountDiscovery>;
  /** Fase e candidati di una ricerca: solo chi l'ha chiesta e il Capo. */
  getAccountDiscovery(workspaceId: Id, discoveryId: Id): Promise<AccountDiscovery>;
  cancelAccountDiscovery(workspaceId: Id, discoveryId: Id): Promise<AccountDiscovery>;
  /**
   * Cerca la pagina Facebook, l'account Instagram e l'utente dei post nella Location GoHighLevel del cliente (decisione
   * 563): Capo o Manager che lo segue. Se ce n'è uno solo per tipo si aggancia da solo; se sono di più, il risultato li
   * elenca e la persona sceglie con `linkClientAccount`. Una ricerca già aperta torna quella. Senza Location: errore
   * leggibile. Si segue con `getAccountDiscovery` e si annulla con `cancelAccountDiscovery`.
   */
  startSocialAccountSearch(workspaceId: Id, clientId: Id): Promise<AccountDiscovery>;
  /** L'ultima ricerca degli account social del cliente, o null: la leggono chi l'ha chiesta e il Capo. */
  getSocialAccountSearch(workspaceId: Id, clientId: Id): Promise<AccountDiscovery | null>;
  /**
   * Aggancia un account (Location GHL, ad account Meta, account social) a un cliente già creato: Capo o Manager
   * assegnato. Degli account social ce n'è uno per tipo: il nuovo prende il posto di quello di prima.
   */
  linkClientAccount(workspaceId: Id, clientId: Id, account: NewClientAccount): Promise<ClientAccount>;

  // La ricerca attiva del cliente (decisione 582)
  /**
   * Il computer di chi chiede cerca sul web i dati pubblici del cliente e legge in GoHighLevel il lavoro già fatto, in
   * sola lettura: Capo o Manager che lo segue. `scope: 'ghl'` rilegge solo GoHighLevel. Una ricerca già partita torna
   * quella; con un indizio nuovo ricomincia.
   */
  startClientResearch(
    workspaceId: Id,
    clientId: Id,
    input?: { scope?: ResearchScope; hint?: string | null },
  ): Promise<ClientResearch>;
  /** L'ultima ricerca del cliente, o null: la leggono il Capo e i Manager che lo seguono. */
  getClientResearch(workspaceId: Id, clientId: Id): Promise<ClientResearch | null>;
  cancelClientResearch(workspaceId: Id, clientId: Id): Promise<ClientResearch>;
  /** Salva le voci accettate in scheda, profilo e memoria. Un elenco vuoto le scarta tutte. */
  confirmClientResearch(
    workspaceId: Id,
    clientId: Id,
    review: ClientResearchReview,
  ): Promise<ConfirmResearchResult>;

  // Il social del mese (decisioni 564 e 566)
  /** Un mese per piano, dal più vecchio ancora utile: a che punto è ogni uscita e cosa tocca fare. */
  getSocialMonths(workspaceId: Id, clientId: Id): Promise<SocialMonthsView>;
  /** Lo stesso per tutti i clienti insieme, per la pagina «Piani» (decisione 588). Senza quelli archiviati. */
  listSocialPlans(workspaceId: Id): Promise<ClientSocialPlans[]>;
  /** Il cliente ha detto sì al piano, o vuole modifiche: Capo o Manager che lo segue. */
  recordClientDecision(workspaceId: Id, planId: Id, answer: SocialClientAnswer): Promise<SocialStepResult>;
  /** Sole scrive il piano di un mese (`AAAA-MM`) che non ce l'ha ancora. */
  startSocialPlan(workspaceId: Id, clientId: Id, month: string): Promise<SocialStepResult>;
  /** I piani già approvati che aspettano la risposta del cliente, solo per chi può registrarla. */
  listSocialReplies(workspaceId: Id): Promise<SocialReply[]>;
  /** «Riprendi»: prepara i post con i file già pronti e rilancia chi si è fermato. */
  prepareSocialMonth(workspaceId: Id, planId: Id): Promise<SocialStepResult>;
  /** Data nuova o file scelti a mano per un'uscita non ancora programmata: il post torna da approvare. */
  changeSocialPost(
    workspaceId: Id,
    planId: Id,
    itemRef: string,
    change: SocialPostChange,
  ): Promise<SocialStepResult>;
  /** Con la data già passata: è uscito o no, dove HQ non ha potuto guardare da sé (decisione 569). */
  confirmSocialPosts(workspaceId: Id, planId: Id, draftIds: Id[], out: boolean): Promise<SocialStepResult>;
  /** Foto e video della cartella Drive del cliente che un post può usare. */
  listSocialFiles(workspaceId: Id, clientId: Id): Promise<SocialPostMedia[]>;

  // Agenti
  getAgentDetail(workspaceId: Id, agentSlug: string, clientId: Id | null): Promise<AgentDetail>;
  /** Con `clientId` le opzioni diventano proprie di quel cliente e vincono su quelle dell'agenzia (decisione 533). */
  saveAgentOptions(
    workspaceId: Id,
    agentSlug: string,
    values: JsonObject,
    clientId?: Id | null,
  ): Promise<void>;
  /** Tono di voce, servizi, listino, offerte e concorrenti del cliente (decisione 532). */
  getClientProfile(workspaceId: Id, clientId: Id): Promise<ClientProfileView>;
  /** Capo o Manager del cliente; i campi assenti restano come sono. */
  updateClientProfile(workspaceId: Id, clientId: Id, patch: ClientProfilePatch): Promise<ClientProfileView>;
  /** Nome, settore, sito, note e stato: Capo o Manager del cliente (decisione 542). */
  updateClient(workspaceId: Id, clientId: Id, patch: ClientDetailsPatch): Promise<void>;
  setAutomationEnabled(
    workspaceId: Id,
    clientId: Id,
    agentSlug: string,
    automationId: string,
    enabled: boolean,
  ): Promise<void>;
  /**
   * Accoda il lancio e restituisce subito il job: la run nasce quando un computer con i connettori giusti lo prende
   * (`launch.run` è null e `launch.state` è `queued` fino ad allora). Si segue in Realtime su `runs` e `agents`.
   */
  launchAgent(
    workspaceId: Id,
    /**
     * `month` (AAAA-MM): mese del piano editoriale, se non va bene quello scelto da solo (decisione 530).
     * `sourceDraftId`: la bozza approvata da cui parte (decisione 552); null = nessuna, senza = l'ultima approvata.
     */
    input: {
      agentSlug: string;
      clientId: Id | null;
      automationId?: string;
      instructions?: string;
      month?: string;
      sourceDraftId?: Id | null;
    },
  ): Promise<AgentLaunchResult>;

  // Approvazioni
  listDrafts(workspaceId: Id): Promise<DraftView[]>;
  decideDraft(workspaceId: Id, draftId: Id, decision: DraftDecision): Promise<DraftView>;
  /** Il piano di Zeno partito da questa bozza (null se non è mai partito). */
  getPlanRun(workspaceId: Id, draftId: Id): Promise<PlanRunView | null>;
  /** File di testo della bozza, in ordine (vuoto per le bozze senza file o più vecchie dell'Officina). */
  getDraftFiles(workspaceId: Id, draftId: Id): Promise<DraftFileView[]>;
  /**
   * Fa partire il piano approvato (di norma parte da solo all'approvazione: serve se allora non è partito). I passi vanno
   * da soli, uno dopo l'altro; le bozze dei passi tornano in Approvazioni.
   */
  startPlan(workspaceId: Id, draftId: Id): Promise<PlanRunView>;
  /** Ferma il piano: il passo al lavoro si annulla, i successivi non partono. */
  stopPlan(workspaceId: Id, draftId: Id): Promise<PlanRunView>;
  /** Riprende un piano fermo o fallito dal passo `n` (numero del piano). */
  resumePlan(workspaceId: Id, draftId: Id, n: number, answer?: string): Promise<PlanRunView>;
  /** Azione fatta a mano: chiude come eseguita la bozza approvata, manuale o non riuscita da sola. */
  markDraftDone(workspaceId: Id, draftId: Id): Promise<DraftView>;
  /** "Riprova" (decisione 560): rimette in coda l'esecuzione di una bozza non partita o non riuscita. */
  retryDraft(workspaceId: Id, draftId: Id, confirmCost?: SeenMessageCost): Promise<DraftView>;
  /** Il Capo ha controllato sul servizio se un'esecuzione dall'esito ignoto è avvenuta. */
  confirmDraftOutcome(workspaceId: Id, draftId: Id, outcome: 'executed' | 'not_executed'): Promise<DraftView>;
  voteDraft(workspaceId: Id, draftId: Id, vote: number): Promise<void>;
  /**
   * "Salva" senza approvare: aggiorna il contenuto di una bozza in attesa (stessi controlli di una decisione: chi non
   * può decidere non salva, un altro che la sta modificando blocca) e tiene il lock di chi salva. Non cambia lo stato.
   */
  updateDraftPayload(
    workspaceId: Id,
    draftId: Id,
    payload: JsonValue,
    /** `updatedAt` della bozza aperta: se nel frattempo è cambiata il salvataggio è un conflitto. */
    expectedUpdatedAt?: string | null,
  ): Promise<DraftView>;
  /** Lock morbido "Michele sta modificando": dura `DRAFT_LOCK_SECONDS` (90 s), va rinnovato mentre si scrive. */
  lockDraft(workspaceId: Id, draftId: Id, locked: boolean): Promise<void>;
  /**
   * "Elimina" (decisioni 470-471): toglie davvero le bozze indicate, in attesa o già decise (al massimo
   * `DRAFT_DELETE_MAX` per chiamata). Capo tutte; Manager quelle dei clienti assegnati, mai spese e pubblicazioni
   * (come chi decide). Mai una bozza in esecuzione. Quelle rimaste tornano in `skipped` con il motivo. I file su Drive
   * restano; feed: chi ha eliminato cosa, con i link.
   */
  deleteDrafts(workspaceId: Id, draftIds: Id[]): Promise<DeleteDraftsResult>;

  // Live
  listRuns(workspaceId: Id): Promise<RunView[]>;
  getRun(workspaceId: Id, runId: Id): Promise<RunView>;
  /** Restituisce gli eventi già avvenuti e poi quelli nuovi, man mano. */
  subscribeRunEvents(workspaceId: Id, runId: Id, onEvent: (e: RunEvent) => void): Unsubscribe;
  stopRun(workspaceId: Id, runId: Id): Promise<void>;

  // Officina (decisione 506): un solo ascolto per agenzia, contato per riferimenti
  /**
   * Eventi di tutte le run dell'agenzia e messaggi dal vivo. `resync` chiede di rileggere lo storico: all'aggancio e
   * dopo una caduta di rete. Senza storico: quello si legge con `listRunEventsOf`.
   */
  subscribeOfficina(workspaceId: Id, on: OfficinaListener): Unsubscribe;
  /**
   * Gli eventi di più run (al massimo `OFFICINA_MAX_RUNS`, gli ultimi `OFFICINA_MAX_EVENTS` di ciascuna, in ordine),
   * senza input né risultati grezzi degli strumenti.
   */
  listRunEventsOf(workspaceId: Id, runIds: Id[]): Promise<RunEvent[]>;
  /** I piani di Zeno in corso, in coda e finiti nelle ultime 24 ore. */
  listPlanRuns(workspaceId: Id): Promise<PlanRunView[]>;
  /**
   * "Ferma ed elimina" (decisioni 472-473): le run in coda o in corso si fermano (come `stopRun`, il computer smette e
   * il job non riparte), quelle finite si tolgono dalla lista. Restano nel DB: costi, eventi e memoria non si perdono.
   * Al massimo `RUN_REMOVE_MAX` per chiamata. Capo tutte; Manager e Operatore le proprie e i clienti assegnati.
   */
  removeRuns(workspaceId: Id, runIds: Id[]): Promise<RemoveRunsResult>;
  /** "Ferma tutto" (decisione 474): ferma ogni run in coda o in corso che posso fermare (o solo quelle di un cliente). */
  stopAllRuns(workspaceId: Id, options?: { clientId?: Id | null }): Promise<StopAllResult>;

  // Chat della squadra (tempo reale: argomento `chat`)
  /** `#squadra` e un canale per cliente visibile, con non letti e menzioni della persona collegata. */
  listChatChannels(workspaceId: Id): Promise<ChatChannelView[]>;
  /** Gli ultimi messaggi del canale (o quelli prima di `beforeId`), in ordine cronologico. */
  listChatMessages(
    workspaceId: Id,
    channel: ChatChannelKey,
    options?: { beforeId?: Id | null; limit?: number },
  ): Promise<ChatPage>;
  /** Risposte degli agenti ai messaggi delle persone: chi sta scrivendo e quali messaggi sono stati presi in carico. */
  getChatReplyState(workspaceId: Id, channel: ChatChannelKey): Promise<ChatReplyStateView>;
  /** Messaggio di una persona (non Viewer). Una menzione di agente crea solo una proposta: non lancia nulla. */
  postChatMessage(
    workspaceId: Id,
    channel: ChatChannelKey,
    text: string,
    options?: { replyTo?: Id | null },
  ): Promise<ChatMessage>;
  /** Segna letto il canale (fino al messaggio indicato, o fino ad adesso). */
  markChatRead(workspaceId: Id, channel: ChatChannelKey, upToMessageId?: Id | null): Promise<void>;

  // Connessioni e costi
  listConnectors(workspaceId: Id): Promise<ConnectorView[]>;
  testConnector(workspaceId: Id, connectorId: Id): Promise<ConnectorView>;
  /**
   * "Aggiorna i connettori" (decisione 377): accoda UN job `health_check` per tutti i connettori del MIO computer in
   * questa agenzia (senza `connectorId`). Se ce n'è già uno in coda o in corso per il mio computer non ne accoda un
   * altro. Errore leggibile se non ho un computer collegato (o è spento) o se sono in sola lettura.
   */
  refreshMyConnectors(workspaceId: Id): Promise<RefreshConnectorsResult>;
  /** «Riprova adesso» (decisione 553): toglie ai MIEI computer la pausa messa quando finisce il limite di Claude. */
  resumeMyComputers(workspaceId: Id): Promise<void>;
  /**
   * "Cambia account Claude" (decisioni 401-408): accoda, per il MIO computer, il cambio dell'account di Claude Code.
   * Il computer esce dall'account attuale e riporta l'indirizzo di accesso di claude.ai. Errore chiaro se il computer è
   * spento. Una sola sessione aperta per persona: la nuova ritira la precedente.
   */
  startClaudeAccountSwitch(workspaceId: Id): Promise<ClaudeLoginView>;
  /** La mia ultima sessione di cambio account in questa agenzia (null = mai fatto). Polling leggero finché è aperta. */
  getClaudeAccountSwitch(workspaceId: Id): Promise<ClaudeLoginView | null>;
  /** Il codice che claude.ai mostra: passa solo dal DB al computer e si cancella appena usato. */
  submitClaudeLoginCode(workspaceId: Id, sessionId: Id, code: string): Promise<ClaudeLoginView>;
  cancelClaudeAccountSwitch(workspaceId: Id, sessionId: Id): Promise<ClaudeLoginView>;
  /** Indirizzi "Autorizza" dei miei connettori di claude.ai da autorizzare (solo i miei). */
  listConnectorAuthLinks(workspaceId: Id): Promise<ConnectorAuthLink[]>;
  /**
   * Chi della squadra può eseguire ciascun agente (decisione 229): per ogni persona e computer cosa è collegato e,
   * con un cliente, chi può lanciare cosa adesso. Mai token. `clientId` null = solo la vista per persona.
   */
  getConnectionsMatrix(workspaceId: Id, clientId: Id | null): Promise<ConnectionsMatrix>;
  getCosts(workspaceId: Id): Promise<CostsSnapshot>;
  /** Le cose fatte, dalla più recente (decisione 581; tempo reale: argomento `activity`). */
  listHistory(
    workspaceId: Id,
    query?: { clientId?: Id | null; before?: HistoryCursor | null },
  ): Promise<HistoryPage>;
  /** Quanto sarebbe costata una squadra di persone (decisione 583). Solo il Capo. */
  getSavings(workspaceId: Id): Promise<SavingsSnapshot>;

  // Memoria e apprendimento
  listMemory(
    workspaceId: Id,
    query?: { text?: string; scope?: MemoryEntry['scope'] },
  ): Promise<MemoryEntry[]>;
  getLearning(workspaceId: Id): Promise<LearningSnapshot>;
  decideLesson(workspaceId: Id, lessonId: Id, status: Lesson['status']): Promise<void>;

  // Team e workspace
  getTeam(workspaceId: Id): Promise<TeamSnapshot>;
  /** Il Capo invita un'email con un ruolo (e, se vuole, un nome), solo in questo workspace. Nessuna email parte da HQ. */
  inviteMember(workspaceId: Id, email: string, role: MemberRole, displayName?: string | null): Promise<void>;
  /** Il Capo revoca un invito in attesa. */
  revokeInvite(workspaceId: Id, inviteId: Id): Promise<void>;
  /** Nuova agenzia (solo il gestore della piattaforma): chi crea ne diventa Capo. */
  createWorkspace(input: NewWorkspaceInput): Promise<Workspace>;
  setMemberRole(workspaceId: Id, userId: Id, role: MemberRole): Promise<void>;
  setAssignments(workspaceId: Id, userId: Id, clientIds: Id[]): Promise<void>;
  updateSettings(
    workspaceId: Id,
    patch: Partial<Omit<WorkspaceSettings, 'workspaceId' | 'updatedAt'>>,
  ): Promise<WorkspaceSettings>;

  // Lavori a orario (decisione 551; tempo reale: argomenti `settings`, `agents`, `clients`)
  getAutomations(workspaceId: Id): Promise<AutomationsOverview>;
  /** Solo il Capo. Da spenti si annullano anche quelli già in coda; ciò che segue un ok parte comunque. */
  setAutomations(workspaceId: Id, on: boolean): Promise<void>;
  /** «Un piano per ogni cliente» (decisione 585), solo il Capo. Da spento si annullano i piani in coda che nessuno ha chiesto. */
  setClientPlans(workspaceId: Id, on: boolean): Promise<void>;

  // Google Drive dell'agenzia: il client OAuth "App desktop" (decisioni 364-371; tempo reale: argomenti `settings`, `activity`)
  /** Tutti i membri: configurato sì/no e ID mascherato (il Capo anche l'ID intero); il secret non torna mai indietro. */
  getDriveClient(workspaceId: Id): Promise<DriveClientStatus>;
  /** Solo il Capo: salva ID client e client secret (validati) e scrive nel registro. */
  setDriveClient(
    workspaceId: Id,
    input: { clientId: string; clientSecret: string },
  ): Promise<DriveClientStatus>;
  /** Solo il Capo: toglie la configurazione. */
  clearDriveClient(workspaceId: Id): Promise<void>;

  // Storico dei clienti (docs/IMPORT-E-CONNETTORI.md §2; tempo reale: argomento `imports`)
  getClientHistory(workspaceId: Id, clientId: Id): Promise<ClientHistoryPanel>;
  /** Crea l'import (Capo o Manager assegnato); con sole sorgenti Drive/Dropbox parte subito. */
  createImport(
    workspaceId: Id,
    clientId: Id,
    input: { title: string; sources: ClientImportSource[] },
  ): Promise<ClientImport>;
  /** Carica i file dell'import (simulazione: dal server; produzione: direttamente nel bucket privato) e lo avvia. */
  uploadImportFiles(
    workspaceId: Id,
    importId: Id,
    files: ImportUploadFile[],
    onProgress?: (done: number, total: number) => void,
  ): Promise<ClientImport>;
  startImport(workspaceId: Id, importId: Id): Promise<ClientImport>;
  cancelImport(workspaceId: Id, importId: Id): Promise<ClientImport>;
  /** Toglie da HQ memoria e nomi dei file di un import chiuso. */
  purgeImport(workspaceId: Id, importId: Id): Promise<ClientImport>;

  // «Stile e lavori già fatti» (decisioni 431-438; tempo reale: argomento `style`)
  /** Esempi, ultima preparazione e guida attiva. Capo o assegnati al cliente; gli altri un pannello vuoto. */
  getClientStyle(workspaceId: Id, clientId: Id): Promise<ClientStylePanel>;
  /**
   * Aggiunge un esempio (Capo, o Manager/Operatore assegnato). Con `file` (PDF, immagini) carica anche i byte:
   * simulazione dal server, produzione direttamente nel bucket privato; se il caricamento fallisce l'esempio sparisce.
   */
  addStyleExample(
    workspaceId: Id,
    clientId: Id,
    input: NewStyleExampleInput,
    file?: ImportUploadFile | null,
  ): Promise<StyleExampleView>;
  /** Toglie un esempio (e il suo file): Capo o Manager del cliente, o chi l'ha aggiunto. */
  removeStyleExample(workspaceId: Id, exampleId: Id): Promise<void>;
  /** Prepara (o rigenera) la guida sul computer di chi la chiede; `readGhl` legge prima da GHL. Capo o Manager. */
  startStyleGuide(workspaceId: Id, clientId: Id, input: { readGhl: boolean }): Promise<StyleRunView>;
  cancelStyleGuide(workspaceId: Id, runId: Id): Promise<StyleRunView>;

  // Sezione "Skill": inventario dei computer della squadra, solo metadati (argomento `skills`)
  listSkills(workspaceId: Id): Promise<SkillsSnapshot>;

  // Bot Telegram (contratti 1.6, docs/TELEGRAM.md; tempo reale: argomento `telegram`)
  /** Il mio collegamento nel workspace (e il nome del bot, se configurato). */
  getMyTelegramLink(workspaceId: Id): Promise<TelegramLinkView>;
  /** Codice monouso (15 minuti) per collegare il mio account: `/start <codice>` al bot. Non Viewer. */
  createTelegramUserCode(workspaceId: Id): Promise<TelegramCodeView>;
  /** Scollega il mio account Telegram. */
  unlinkMyTelegram(workspaceId: Id): Promise<void>;
  /** Collegamenti dei membri (Team): il Capo li vede tutti, gli altri il proprio. */
  listTelegramLinks(workspaceId: Id): Promise<TelegramMemberLinkView[]>;
  /** Il Capo scollega l'account di un membro (telefono perso, account rubato). */
  unlinkTelegramMember(workspaceId: Id, userId: Id): Promise<void>;
  /** Codice monouso per legare un gruppo al cliente (`/collega <codice>`): Capo, o Manager assegnato. */
  createTelegramGroupCode(workspaceId: Id, clientId: Id): Promise<TelegramCodeView>;
  /** Gruppi legati (tutti, o quello di un cliente). */
  listTelegramGroups(workspaceId: Id, clientId?: Id | null): Promise<TelegramGroupView[]>;
  /** Scollega un gruppo: Capo, o Manager assegnato al cliente. */
  unlinkTelegramGroup(workspaceId: Id, groupId: Id): Promise<void>;
  /** Notifiche (`orders` | `all`) e tetto orario degli ordini di un gruppo. */
  updateTelegramGroup(
    workspaceId: Id,
    groupId: Id,
    patch: { notify?: TelegramGroupView['notify']; ordersPerHour?: number },
  ): Promise<TelegramGroupView>;

  // Telefono simulato (solo HQ_MODE=simulated: altrimenti `DataError` "blocked"). Un account Telegram finto per
  // ogni persona del seed; il bot risponde come quello vero (stesso servizio, trasporto in memoria).
  /** `asUserId`: l'account finto di un altro membro del workspace (solo in simulazione); default, la persona collegata all'app. */
  getTelegramPhone(workspaceId: Id, asUserId?: Id): Promise<TelegramPhoneSnapshot>;
  /** Crea un gruppo finto (o un supergruppo con i Topic) in cui c'è il bot. */
  simulateTelegramNewGroup(
    workspaceId: Id,
    input: { title: string; forum?: boolean },
  ): Promise<TelegramSimChat>;
  /** Manda un testo o un vocale finto come l'account Telegram finto della persona collegata. */
  simulateTelegramSend(
    workspaceId: Id,
    input: TelegramSimInput,
    asUserId?: Id,
  ): Promise<TelegramPhoneSnapshot>;
  /** Preme un pulsante di un messaggio del bot. */
  simulateTelegramPress(
    workspaceId: Id,
    input: { chatId: number; messageId: number; callbackData: string },
    asUserId?: Id,
  ): Promise<TelegramPhoneSnapshot>;

  /** Solo per la demo: simula un guasto del backend su una schermata (stati di errore). */
  setFault(topic: string | null): void;
}

export type { ActivityEvent, Client };
