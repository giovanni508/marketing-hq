import type {
  AccountDiscovery,
  AgentLaunchResult,
  ChatChannelKey,
  ChatMessage,
  ClaudeCodeEvent,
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
  RunEvent,
  SectorNode,
  SocialPostMedia,
  Workspace,
  WorkspaceSettings,
} from '@hq/core/browser';
import { RunLive } from '@hq/core/browser';
import type { HistoryCursor, HistoryPage } from '../lib/cronologia.ts';
import {
  checkImportFiles,
  type StorageTarget,
  storageSafeNames,
  toBase64,
  uploadToImportBucket,
} from '../lib/import-upload.ts';
import { type PublicSupabase, publicSupabase } from './public-config.ts';
import { type RealtimeOptions, SupabaseRealtime } from './realtime-supabase.ts';
import type { DataSource, OfficinaListener, Topic, Unsubscribe } from './source.ts';
import type { SeenMessageCost } from './types.ts';
import {
  type AgencySummary,
  type AgentDetail,
  type AutomationsOverview,
  type CaveSnapshot,
  type ChatChannelView,
  type ChatPage,
  type ChatReplyStateView,
  type ClaudeCodeOverview,
  type ClaudeCodeSessionView,
  type ClaudeLoginView,
  type ClientDetail,
  type ClientHistoryPanel,
  type ClientSocialPlans,
  type ClientStylePanel,
  type ClientSummary,
  type ConfirmResearchResult,
  type ConnectionsMatrix,
  type ConnectorAuthLink,
  type ConnectorView,
  type CostsSnapshot,
  type CreateClientResult,
  DataError,
  type DataErrorCode,
  type DeleteDraftsResult,
  type DictationAvailability,
  type DictationInput,
  type DictationPoll,
  type DictationStart,
  type DraftDecision,
  type DraftFileView,
  type DraftView,
  type Id,
  type ImportUploadFile,
  jobIdOfQueuedRun,
  type LearningSnapshot,
  type NewAgencyInput,
  type NewAgencyResult,
  type NewClientForm,
  type NewStyleExampleInput,
  type Order,
  type OrderReply,
  type PendingInvite,
  type PlanRunView,
  type PlatformAuditEntry,
  type RefreshConnectorsResult,
  type RemoveRunsResult,
  type RunView,
  type SavingsSnapshot,
  type Session,
  type SignInResult,
  type SkillsSnapshot,
  type SocialClientAnswer,
  type SocialMonthsView,
  type SocialPostChange,
  type SocialReply,
  type SocialStepResult,
  type StopAllResult,
  type StyleExampleView,
  type StyleRunView,
  type SuspendedAgency,
  type TeamSnapshot,
  type TelegramCodeView,
  type TelegramGroupView,
  type TelegramLinkView,
  type TelegramMemberLinkView,
  type TelegramPhoneSnapshot,
  type TelegramSimChat,
  type TelegramSimInput,
  type WorkspaceMembership,
} from './types.ts';

/** Argomento della schermata → metodi che il guasto simulato (`?simulaErrore=`) fa fallire. */
const FAULT_TOPIC: Record<string, string> = {
  listMemberships: 'memberships',
  getCave: 'cave',
  listSectors: 'sectors',
  listClients: 'clients',
  getClientDetail: 'client',
  getClientProfile: 'client',
  getClientResearch: 'client',
  getAgentDetail: 'agent',
  listDrafts: 'drafts',
  listRuns: 'runs',
  getRun: 'run',
  listConnectors: 'connectors',
  getCosts: 'costs',
  getSavings: 'costs',
  listMemory: 'memory',
  getLearning: 'learning',
  getTeam: 'team',
  listChatChannels: 'chat',
  listChatMessages: 'chat',
  getChatReplyState: 'chat',
};

const PRESENCE_BEAT_MS = 20_000;

/**
 * `DataSource` del backend in modalità simulata: ogni chiamata è un `POST /api/hq/rpc` verso il livello server di
 * Next, che lavora **come la persona collegata** (cookie `hq_uid`, `asUser`: valgono le RLS). Il tempo reale arriva
 * da un solo flusso SSE (`/api/hq/events`): argomenti da ricaricare ed eventi delle run. Nessuna chiave o service
 * role nel browser.
 */
export class BackendDataSource implements DataSource {
  /** Con Supabase configurato (produzione) il tempo reale è Supabase Realtime e si accede con Google o link via email. */
  private readonly supabase: PublicSupabase | null;
  private readonly rt: SupabaseRealtime | null;
  readonly authMode: 'demo' | 'supabase';
  private readonly rtWorkspaces = new Map<Id, { refs: number; off: () => void }>();
  private fault: string | null = null;
  private es: EventSource | null = null;
  private connectedOnce = false;
  private readonly topicListeners = new Map<string, Set<() => void>>();
  private readonly runListeners = new Map<Id, Set<(e: RunEvent) => void>>();
  /** Produzione: un solo canale Realtime per run, anche se la guardano in più (chiuso quando se ne va l'ultimo). */
  private readonly rtRuns = new Map<Id, { off: () => void; refetch: Set<() => void> }>();
  /** Officina: chi ascolta, per agenzia; in produzione un solo canale degli eventi per agenzia. */
  private readonly officina = new Map<Id, { listeners: Set<OfficinaListener>; off: (() => void) | null }>();
  private presence: { ws: Id; state: { clientId: Id | null; view: string } } | null = null;
  private beat: ReturnType<typeof setInterval> | null = null;

  constructor(options: { supabase?: PublicSupabase | null; realtime?: Partial<RealtimeOptions> } = {}) {
    this.supabase = options.supabase === undefined ? publicSupabase() : options.supabase;
    this.authMode = this.supabase ? 'supabase' : 'demo';
    this.rt =
      this.supabase && typeof window !== 'undefined'
        ? new SupabaseRealtime({ ...options.realtime, supabase: this.supabase })
        : null;
    if (typeof window !== 'undefined') {
      const q = new URLSearchParams(window.location.search).get('simulaErrore');
      if (q) this.fault = q;
    }
  }

  now(): Date {
    return new Date();
  }

  setFault(topic: string | null): void {
    this.fault = topic;
  }

  // ------------------------------------------------------------ trasporto
  /** POST JSON a una route del server (accesso con il link via email); gli errori sono `DataError`. */
  private async post<T>(path: string, body: unknown): Promise<T> {
    let res: Response;
    try {
      res = await fetch(path, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
        credentials: 'same-origin',
      });
    } catch {
      throw new DataError(
        'offline',
        'Non riesco a raggiungere il server. Controlla la connessione e riprova.',
      );
    }
    let out: { result?: T; error?: { code: DataErrorCode; message: string } };
    try {
      out = (await res.json()) as typeof out;
    } catch {
      throw new DataError('offline', `Il server di HQ non ha risposto come previsto (codice ${res.status}).`);
    }
    if (out.error) throw new DataError(out.error.code, out.error.message);
    return out.result as T;
  }

  private async rpc<T>(method: string, ...args: unknown[]): Promise<T> {
    const topic = FAULT_TOPIC[method];
    if (this.fault && topic && (this.fault === '1' || this.fault === 'all' || this.fault === topic))
      throw new DataError(
        'offline',
        'Non riesco a raggiungere il database. Controlla la connessione e riprova.',
      );
    let res: Response;
    try {
      res = await fetch('/api/hq/rpc', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ method, args }),
        credentials: 'same-origin',
      });
    } catch {
      throw new DataError(
        'offline',
        'Non riesco a raggiungere il server. Controlla la connessione e riprova.',
      );
    }
    let body: { result?: T; error?: { code: DataErrorCode; message: string } };
    try {
      body = (await res.json()) as typeof body;
    } catch {
      throw new DataError(
        'offline',
        `Il server di HQ non ha risposto come previsto (codice ${res.status}). Se stai provando l'app online, apri l'indirizzo con ?dati=fixture per usare i dati dimostrativi.`,
      );
    }
    if (body.error) throw new DataError(body.error.code, body.error.message);
    return body.result as T;
  }

  // ------------------------------------------------------------ tempo reale (SSE)
  private ensureStream() {
    if (this.es || typeof window === 'undefined' || typeof EventSource === 'undefined') return;
    const es = new EventSource('/api/hq/events', { withCredentials: true });
    this.es = es;
    es.addEventListener('ready', () => {
      // l'Officina rilegge lo storico a ogni aggancio: tra la prima lettura e l'apertura del flusso si può aver perso
      for (const entry of this.officina.values()) for (const l of entry.listeners) l.resync();
      // dopo una riconnessione si ricarica tutto: nel frattempo si può aver perso qualche avviso
      if (this.connectedOnce) for (const set of this.topicListeners.values()) for (const l of set) l();
      this.connectedOnce = true;
    });
    es.addEventListener('topics', (ev) => {
      const m = JSON.parse((ev as MessageEvent<string>).data) as { workspaceId: string; topics: Topic[] };
      for (const t of m.topics)
        for (const [key, set] of this.topicListeners) {
          const [ws, topic] = key.split(':') as [string, string];
          if (topic === t && (m.workspaceId === '*' || m.workspaceId === ws)) for (const l of set) l();
        }
    });
    es.addEventListener('run_event', (ev) => {
      const e = JSON.parse((ev as MessageEvent<string>).data) as RunEvent;
      for (const l of this.runListeners.get(e.runId) ?? []) l(e);
      for (const l of this.officina.get(e.workspaceId)?.listeners ?? []) l.event(e);
    });
    es.addEventListener('run_live', (ev) => {
      const m = JSON.parse((ev as MessageEvent<string>).data) as { workspaceId: string; live: unknown };
      this.deliverLive(m.workspaceId, m.live);
    });
  }

  /** I messaggi dal vivo può mandarli chiunque operi nell'agenzia: si validano sempre (decisione 502). */
  private deliverLive(ws: Id, payload: unknown): void {
    const entry = this.officina.get(ws);
    if (!entry) return;
    const live = RunLive.safeParse(payload);
    if (live.success) for (const l of entry.listeners) l.live(live.data);
  }

  private maybeCloseStream() {
    if (this.topicListeners.size === 0 && this.runListeners.size === 0 && this.officina.size === 0) {
      this.es?.close();
      this.es = null;
      this.connectedOnce = false;
    }
  }

  private notify(ws: Id, topic: Topic): void {
    for (const l of this.topicListeners.get(`${ws}:${topic}`) ?? []) l();
  }

  subscribe(ws: Id, topic: Topic, listener: () => void): Unsubscribe {
    const key = `${ws}:${topic}`;
    let set = this.topicListeners.get(key);
    const rt = this.rt;
    if (!set) {
      set = new Set();
      this.topicListeners.set(key, set);
      if (rt)
        this.rtTopicOffs.set(
          key,
          rt.watchTopic(ws, topic, () => this.notify(ws, topic)),
        );
    }
    set.add(listener);
    if (rt) this.watchWorkspace(ws);
    else this.ensureStream();
    let done = false;
    return () => {
      // chiudere due volte non deve togliere il canale a un'altra schermata
      if (done) return;
      done = true;
      set.delete(listener);
      if (set.size === 0) {
        this.topicListeners.delete(key);
        this.rtTopicOffs.get(key)?.();
        this.rtTopicOffs.delete(key);
      }
      if (rt) this.unwatchWorkspace(ws);
      else this.maybeCloseStream();
    };
  }

  private readonly rtTopicOffs = new Map<string, () => void>();

  /** Un solo canale privato per workspace, finché c'è almeno una schermata in ascolto. */
  private watchWorkspace(ws: Id): void {
    const cur = this.rtWorkspaces.get(ws);
    if (cur) {
      cur.refs++;
      return;
    }
    const off = (this.rt as SupabaseRealtime).watchBroadcast(
      ws,
      (topics) => {
        for (const t of topics) this.notify(ws, t);
      },
      {
        live: (payload) => this.deliverLive(ws, payload),
        resync: () => {
          for (const l of this.officina.get(ws)?.listeners ?? []) l.resync();
        },
      },
    );
    this.rtWorkspaces.set(ws, { refs: 1, off });
  }
  private unwatchWorkspace(ws: Id): void {
    const cur = this.rtWorkspaces.get(ws);
    if (!cur) return;
    if (--cur.refs <= 0) {
      cur.off();
      this.rtWorkspaces.delete(ws);
    }
  }

  subscribeRunEvents(ws: Id, runId: Id, onEvent: (e: RunEvent) => void): Unsubscribe {
    // il flusso si apre prima di leggere lo storico: gli eventi che arrivano nel frattempo non si perdono
    const buffer: RunEvent[] = [];
    let ready = false;
    let closed = false;
    const seen = new Set<string>();
    const deliver = (e: RunEvent) => {
      if (closed || seen.has(e.id)) return;
      seen.add(e.id);
      onEvent(e);
    };
    const listener = (e: RunEvent) => (ready ? deliver(e) : buffer.push(e));
    let set = this.runListeners.get(runId);
    if (!set) {
      set = new Set();
      this.runListeners.set(runId, set);
    }
    set.add(listener);
    const queued = jobIdOfQueuedRun(runId) !== null;
    const history = () =>
      this.rpc<RunEvent[]>('listRunEvents', ws, runId)
        .then((past) => {
          for (const e of past) deliver(e);
        })
        .catch(() => {
          /* lo storico non c'è: restano gli eventi nuovi */
        })
        .finally(() => {
          ready = true;
          for (const e of buffer.splice(0)) deliver(e);
        });
    // produzione: `run_events` in Realtime filtrato per run; simulazione: il flusso SSE
    let shared = this.rt && !queued ? this.rtRuns.get(runId) : undefined;
    if (this.rt && !queued && !shared) {
      const refetch = new Set<() => void>();
      shared = {
        refetch,
        off: this.rt.watchRunEvents(
          runId,
          (e) => {
            for (const l of this.runListeners.get(runId) ?? []) l(e);
          },
          // a canale agganciato (anche dopo una caduta) si rilegge: ciò che è passato nel frattempo non si perde
          () => {
            for (const r of refetch) r();
          },
        ),
      };
      this.rtRuns.set(runId, shared);
    }
    const again = () => void history();
    shared?.refetch.add(again);
    if (!this.rt) this.ensureStream();
    if (queued) ready = true;
    else void history();
    return () => {
      if (closed) return;
      closed = true;
      set.delete(listener);
      if (set.size === 0) this.runListeners.delete(runId);
      const entry = this.rtRuns.get(runId);
      entry?.refetch.delete(again);
      if (entry && set.size === 0) {
        entry.off();
        this.rtRuns.delete(runId);
      }
      if (!this.rt) this.maybeCloseStream();
    };
  }

  // ------------------------------------------------------------ Officina (decisione 506)
  subscribeOfficina(ws: Id, on: OfficinaListener): Unsubscribe {
    let entry = this.officina.get(ws);
    if (!entry) {
      const listeners = new Set<OfficinaListener>();
      entry = { listeners, off: null };
      this.officina.set(ws, entry);
      if (this.rt)
        entry.off = this.rt.watchWorkspaceRunEvents(
          ws,
          (e) => {
            for (const l of listeners) l.event(e);
          },
          () => {
            for (const l of listeners) l.resync();
          },
        );
    }
    const mine = entry;
    mine.listeners.add(on);
    if (this.rt) this.watchWorkspace(ws);
    else this.ensureStream();
    let done = false;
    return () => {
      if (done) return;
      done = true;
      mine.listeners.delete(on);
      if (mine.listeners.size === 0) {
        mine.off?.();
        this.officina.delete(ws);
      }
      if (this.rt) this.unwatchWorkspace(ws);
      else this.maybeCloseStream();
    };
  }
  listRunEventsOf(ws: Id, runIds: Id[]): Promise<RunEvent[]> {
    return runIds.length ? this.rpc('listRunEventsOf', ws, runIds) : Promise.resolve([]);
  }
  listPlanRuns(ws: Id): Promise<PlanRunView[]> {
    return this.rpc('listPlanRuns', ws);
  }

  // ------------------------------------------------------------ sessione
  getSession(): Promise<Session | null> {
    return this.rpc('getSession');
  }
  async signIn(input: { method: 'magic-link' | 'google'; email?: string }): Promise<SignInResult> {
    if (this.authMode === 'supabase') {
      // produzione: Google (vai a `/auth/google`) o link via email; nessuna sessione si crea da qui
      if (input.method === 'google') return { kind: 'redirect', url: '/auth/google' };
      await this.post('/api/hq/auth/email', { email: (input.email ?? '').trim() });
      return { kind: 'email_sent' };
    }
    const session = await this.rpc<Session>('signIn', { method: input.method, email: input.email ?? '' });
    return { kind: 'session', session };
  }
  listSuspendedAgencies(): Promise<SuspendedAgency[]> {
    return this.rpc('listSuspendedAgencies');
  }
  listMyInvites(): Promise<PendingInvite[]> {
    return this.rpc('listMyInvites');
  }
  acceptInvite(inviteId: Id): Promise<void> {
    return this.rpc('acceptInvite', inviteId);
  }
  declineInvite(inviteId: Id): Promise<void> {
    return this.rpc('declineInvite', inviteId);
  }
  createWorkspace(input: NewWorkspaceInput): Promise<Workspace> {
    return this.rpc('createWorkspace', input);
  }
  async signOut(): Promise<void> {
    await this.rpc('signOut');
    if (this.beat) clearInterval(this.beat);
    this.beat = null;
    this.presence = null;
  }
  listMemberships(): Promise<WorkspaceMembership[]> {
    return this.rpc('listMemberships');
  }
  listAgencies(): Promise<AgencySummary[]> {
    return this.rpc('listAgencies');
  }
  createAgency(input: NewAgencyInput): Promise<NewAgencyResult> {
    return this.rpc('createAgency', input);
  }
  setAgencyStatus(ws: Id, status: 'active' | 'suspended', reason: string | null): Promise<void> {
    return this.rpc('setAgencyStatus', ws, status, reason);
  }
  joinAgency(ws: Id, role: MemberRole): Promise<void> {
    return this.rpc('joinAgency', ws, role);
  }
  leaveAgency(ws: Id): Promise<void> {
    return this.rpc('leaveAgency', ws);
  }
  listPlatformAudit(): Promise<PlatformAuditEntry[]> {
    return this.rpc('listPlatformAudit');
  }
  getMyRole(ws: Id): Promise<MemberRole> {
    return this.rpc('getMyRole', ws);
  }

  setPresence(ws: Id, state: { clientId: Id | null; view: string }): void {
    this.presence = { ws, state };
    void this.rpc('setPresence', ws, state).catch(() => {});
    if (!this.beat && typeof window !== 'undefined')
      this.beat = setInterval(() => {
        const p = this.presence;
        if (p && document.visibilityState !== 'hidden')
          void this.rpc('setPresence', p.ws, p.state).catch(() => {});
      }, PRESENCE_BEAT_MS);
  }

  // ------------------------------------------------------------ dati
  getCave(ws: Id, clientId: Id | null): Promise<CaveSnapshot> {
    return this.rpc('getCave', ws, clientId);
  }
  orderToFury(ws: Id, order: Order): Promise<OrderReply> {
    return this.rpc('orderToFury', ws, order);
  }
  getDictationStatus(ws: Id): Promise<DictationAvailability> {
    return this.rpc('getDictationStatus', ws);
  }
  startDictation(ws: Id, input: DictationInput): Promise<DictationStart> {
    return this.rpc('startDictation', ws, input);
  }
  pollDictation(ws: Id, id: Id): Promise<DictationPoll> {
    return this.rpc('pollDictation', ws, id);
  }
  async cancelDictation(ws: Id, id: Id): Promise<void> {
    await this.rpc('cancelDictation', ws, id);
  }
  listClients(ws: Id): Promise<ClientSummary[]> {
    return this.rpc('listClients', ws);
  }
  listSectors(ws: Id): Promise<SectorNode[]> {
    return this.rpc('listSectors', ws);
  }
  getClientDetail(ws: Id, slug: string): Promise<ClientDetail> {
    return this.rpc('getClientDetail', ws, slug);
  }
  setClientAgent(ws: Id, clientId: Id, slug: string, enabled: boolean): Promise<void> {
    return this.rpc('setClientAgent', ws, clientId, slug, enabled);
  }
  setClientAutomation(
    ws: Id,
    clientId: Id,
    slug: string,
    automationId: string,
    enabled: boolean,
  ): Promise<void> {
    return this.rpc('setClientAutomation', ws, clientId, slug, automationId, enabled);
  }
  linkDriveFolder(ws: Id, clientId: Id, url: string): Promise<void> {
    return this.rpc('linkDriveFolder', ws, clientId, url);
  }
  createDriveStructure(ws: Id, clientId: Id): Promise<void> {
    return this.rpc('createDriveStructure', ws, clientId);
  }
  getAgentDetail(ws: Id, slug: string, clientId: Id | null): Promise<AgentDetail> {
    return this.rpc('getAgentDetail', ws, slug, clientId);
  }
  saveAgentOptions(ws: Id, slug: string, values: JsonObject, clientId?: Id | null): Promise<void> {
    return this.rpc('saveAgentOptions', ws, slug, values, clientId ?? null);
  }
  getClientProfile(ws: Id, clientId: Id): Promise<ClientProfileView> {
    return this.rpc('getClientProfile', ws, clientId);
  }
  updateClientProfile(ws: Id, clientId: Id, patch: ClientProfilePatch): Promise<ClientProfileView> {
    return this.rpc('updateClientProfile', ws, clientId, patch);
  }
  updateClient(ws: Id, clientId: Id, patch: ClientDetailsPatch): Promise<void> {
    return this.rpc('updateClient', ws, clientId, patch);
  }
  setAutomationEnabled(
    ws: Id,
    clientId: Id,
    slug: string,
    automationId: string,
    enabled: boolean,
  ): Promise<void> {
    return this.rpc('setAutomationEnabled', ws, clientId, slug, automationId, enabled);
  }
  launchAgent(
    ws: Id,
    input: {
      agentSlug: string;
      clientId: Id | null;
      automationId?: string;
      instructions?: string;
      month?: string;
      sourceDraftId?: Id | null;
    },
  ): Promise<AgentLaunchResult> {
    return this.rpc('launchAgent', ws, input);
  }
  listDrafts(ws: Id): Promise<DraftView[]> {
    return this.rpc('listDrafts', ws);
  }
  decideDraft(ws: Id, draftId: Id, decision: DraftDecision): Promise<DraftView> {
    return this.rpc('decideDraft', ws, draftId, decision);
  }
  getDraftFiles(ws: Id, draftId: Id): Promise<DraftFileView[]> {
    return this.rpc('getDraftFiles', ws, draftId);
  }
  getPlanRun(ws: Id, draftId: Id): Promise<PlanRunView | null> {
    return this.rpc('getPlanRun', ws, draftId);
  }
  startPlan(ws: Id, draftId: Id): Promise<PlanRunView> {
    return this.rpc('startPlan', ws, draftId);
  }
  stopPlan(ws: Id, draftId: Id): Promise<PlanRunView> {
    return this.rpc('stopPlan', ws, draftId);
  }
  resumePlan(ws: Id, draftId: Id, n: number, answer?: string): Promise<PlanRunView> {
    return this.rpc('resumePlan', ws, draftId, n, answer ?? null);
  }
  markDraftDone(ws: Id, draftId: Id): Promise<DraftView> {
    return this.rpc('markDraftDone', ws, draftId);
  }
  retryDraft(ws: Id, draftId: Id, confirmCost?: SeenMessageCost): Promise<DraftView> {
    return this.rpc('retryDraft', ws, draftId, ...(confirmCost ? [confirmCost] : []));
  }
  confirmDraftOutcome(ws: Id, draftId: Id, outcome: 'executed' | 'not_executed'): Promise<DraftView> {
    return this.rpc('confirmDraftOutcome', ws, draftId, outcome);
  }
  voteDraft(ws: Id, draftId: Id, vote: number): Promise<void> {
    return this.rpc('voteDraft', ws, draftId, vote);
  }
  updateDraftPayload(
    ws: Id,
    draftId: Id,
    payload: JsonValue,
    expectedUpdatedAt?: string | null,
  ): Promise<DraftView> {
    return this.rpc('updateDraftPayload', ws, draftId, payload, expectedUpdatedAt ?? null);
  }
  lockDraft(ws: Id, draftId: Id, locked: boolean): Promise<void> {
    return this.rpc('lockDraft', ws, draftId, locked);
  }
  deleteDrafts(ws: Id, draftIds: Id[]): Promise<DeleteDraftsResult> {
    return this.rpc('deleteDrafts', ws, draftIds);
  }
  listChatChannels(ws: Id): Promise<ChatChannelView[]> {
    return this.rpc('listChatChannels', ws);
  }
  listChatMessages(
    ws: Id,
    channel: ChatChannelKey,
    options?: { beforeId?: Id | null; limit?: number },
  ): Promise<ChatPage> {
    return this.rpc('listChatMessages', ws, channel, options ?? null);
  }
  getChatReplyState(ws: Id, channel: ChatChannelKey): Promise<ChatReplyStateView> {
    return this.rpc('getChatReplyState', ws, channel);
  }
  postChatMessage(
    ws: Id,
    channel: ChatChannelKey,
    text: string,
    options?: { replyTo?: Id | null },
  ): Promise<ChatMessage> {
    return this.rpc('postChatMessage', ws, channel, text, options ?? null);
  }
  async markChatRead(ws: Id, channel: ChatChannelKey, upToMessageId?: Id | null): Promise<void> {
    await this.rpc('markChatRead', ws, channel, upToMessageId ?? null);
  }
  listRuns(ws: Id): Promise<RunView[]> {
    return this.rpc('listRuns', ws);
  }
  getRun(ws: Id, runId: Id): Promise<RunView> {
    return this.rpc('getRun', ws, runId);
  }
  stopRun(ws: Id, runId: Id): Promise<void> {
    return this.rpc('stopRun', ws, runId);
  }
  removeRuns(ws: Id, runIds: Id[]): Promise<RemoveRunsResult> {
    return this.rpc('removeRuns', ws, runIds);
  }
  stopAllRuns(ws: Id, options?: { clientId?: Id | null }): Promise<StopAllResult> {
    return this.rpc('stopAllRuns', ws, options ?? null);
  }
  listConnectors(ws: Id): Promise<ConnectorView[]> {
    return this.rpc('listConnectors', ws);
  }
  testConnector(ws: Id, id: Id): Promise<ConnectorView> {
    return this.rpc('testConnector', ws, id);
  }
  refreshMyConnectors(ws: Id): Promise<RefreshConnectorsResult> {
    return this.rpc('refreshMyConnectors', ws);
  }
  resumeMyComputers(ws: Id): Promise<void> {
    return this.rpc('resumeMyComputers', ws);
  }
  startClaudeAccountSwitch(ws: Id): Promise<ClaudeLoginView> {
    return this.rpc('startClaudeAccountSwitch', ws);
  }
  getClaudeAccountSwitch(ws: Id): Promise<ClaudeLoginView | null> {
    return this.rpc('getClaudeAccountSwitch', ws);
  }
  submitClaudeLoginCode(ws: Id, sessionId: Id, code: string): Promise<ClaudeLoginView> {
    return this.rpc('submitClaudeLoginCode', ws, sessionId, code);
  }
  cancelClaudeAccountSwitch(ws: Id, sessionId: Id): Promise<ClaudeLoginView> {
    return this.rpc('cancelClaudeAccountSwitch', ws, sessionId);
  }
  listConnectorAuthLinks(ws: Id): Promise<ConnectorAuthLink[]> {
    return this.rpc('listConnectorAuthLinks', ws);
  }
  getCosts(ws: Id): Promise<CostsSnapshot> {
    return this.rpc('getCosts', ws);
  }
  listHistory(ws: Id, query?: { clientId?: Id | null; before?: HistoryCursor | null }): Promise<HistoryPage> {
    return this.rpc('listHistory', ws, query ?? null);
  }
  getSavings(ws: Id): Promise<SavingsSnapshot> {
    return this.rpc('getSavings', ws);
  }
  // ------------------------------------------------------------ storico dei clienti e Skill
  getClientHistory(ws: Id, clientId: Id): Promise<ClientHistoryPanel> {
    return this.rpc('getClientHistory', ws, clientId);
  }
  createImport(
    ws: Id,
    clientId: Id,
    input: { title: string; sources: ClientImportSource[] },
  ): Promise<ClientImport> {
    return this.rpc('createImport', ws, clientId, input);
  }
  /**
   * Produzione (Supabase configurato): il browser carica direttamente nel bucket privato con il token della sessione.
   * Simulazione: un file alla volta dal server (nessun Storage). Poi avvia l'import.
   */
  async uploadImportFiles(
    ws: Id,
    importId: Id,
    files: ImportUploadFile[],
    onProgress?: (done: number, total: number) => void,
  ): Promise<ClientImport> {
    const problem = checkImportFiles(files);
    if (problem) throw new DataError('invalid', problem);
    const names = storageSafeNames(files.map((f) => f.name));
    const target = await this.storageTarget(ws, importId);
    for (const [i, f] of files.entries()) {
      const name = names[i] as string;
      try {
        if (target) await uploadToImportBucket(target, { name, mimeType: f.mimeType, bytes: f.bytes });
        else
          await this.rpc('uploadImportFile', ws, importId, {
            name,
            mimeType: f.mimeType,
            base64: toBase64(f.bytes),
          });
      } catch (e) {
        if (e instanceof DataError) throw e;
        throw new DataError('offline', e instanceof Error ? e.message : 'Caricamento non riuscito.');
      }
      onProgress?.(i + 1, files.length);
    }
    return this.startImport(ws, importId);
  }
  startImport(ws: Id, importId: Id): Promise<ClientImport> {
    return this.rpc('startImport', ws, importId);
  }
  cancelImport(ws: Id, importId: Id): Promise<ClientImport> {
    return this.rpc('cancelImport', ws, importId);
  }
  purgeImport(ws: Id, importId: Id): Promise<ClientImport> {
    return this.rpc('purgeImport', ws, importId);
  }
  /** Produzione: dove caricare direttamente nel bucket privato `hq-import` (token della sessione). Simulazione: `null`. */
  private async storageTarget(ws: Id, folderId: Id): Promise<StorageTarget | null> {
    if (!this.supabase) return null;
    // la route risponde `{ result: { accessToken, expiresAt } }` (come tutte le altre), non il token a nudo
    const res = await fetch('/api/hq/realtime-token', {
      credentials: 'same-origin',
      cache: 'no-store',
    }).catch(() => null);
    const body = res?.ok
      ? ((await res.json().catch(() => null)) as { result?: { accessToken?: string } } | null)
      : null;
    const accessToken = body?.result?.accessToken;
    if (!accessToken) throw new DataError('forbidden', 'Sessione scaduta: accedi di nuovo e riprova.');
    return {
      supabaseUrl: this.supabase.url,
      anonKey: this.supabase.anonKey,
      accessToken,
      workspaceId: ws,
      importId: folderId,
    };
  }
  // ------------------------------------------------------------ stile e lavori già fatti (decisioni 431-438)
  getClientStyle(ws: Id, clientId: Id): Promise<ClientStylePanel> {
    return this.rpc('getClientStyle', ws, clientId);
  }
  /** PDF e immagini: prima l'esempio (il DB controlla permessi e tetti), poi il file nel bucket; se fallisce, via l'esempio. */
  async addStyleExample(
    ws: Id,
    clientId: Id,
    input: NewStyleExampleInput,
    file?: ImportUploadFile | null,
  ): Promise<StyleExampleView> {
    const src = input.source;
    const name = src.type === 'file' ? (storageSafeNames([src.fileName])[0] as string) : null;
    const clean: NewStyleExampleInput =
      src.type === 'file' && name ? { ...input, source: { ...src, fileName: name } } : input;
    const ex: StyleExampleView = await this.rpc('addStyleExample', ws, clientId, clean);
    if (!file || src.type !== 'file' || src.content || !name) return ex;
    try {
      const target = await this.storageTarget(ws, ex.id);
      if (target) await uploadToImportBucket(target, { name, mimeType: file.mimeType, bytes: file.bytes });
      else
        await this.rpc('uploadStyleFile', ws, ex.id, {
          name,
          mimeType: file.mimeType,
          base64: toBase64(file.bytes),
        });
    } catch (e) {
      await this.removeStyleExample(ws, ex.id).catch(() => undefined);
      if (e instanceof DataError) throw e;
      throw new DataError('offline', e instanceof Error ? e.message : 'Caricamento non riuscito.');
    }
    return ex;
  }
  async removeStyleExample(ws: Id, exampleId: Id): Promise<void> {
    await this.rpc('removeStyleExample', ws, exampleId);
  }
  startStyleGuide(ws: Id, clientId: Id, input: { readGhl: boolean }): Promise<StyleRunView> {
    return this.rpc('startStyleGuide', ws, clientId, input);
  }
  cancelStyleGuide(ws: Id, runId: Id): Promise<StyleRunView> {
    return this.rpc('cancelStyleGuide', ws, runId);
  }
  listSkills(ws: Id): Promise<SkillsSnapshot> {
    return this.rpc('listSkills', ws);
  }

  listMemory(ws: Id, query?: { text?: string; scope?: MemoryEntry['scope'] }): Promise<MemoryEntry[]> {
    return this.rpc('listMemory', ws, query ?? null);
  }
  getLearning(ws: Id): Promise<LearningSnapshot> {
    return this.rpc('getLearning', ws);
  }
  decideLesson(ws: Id, lessonId: Id, status: Lesson['status']): Promise<void> {
    return this.rpc('decideLesson', ws, lessonId, status);
  }
  getTeam(ws: Id): Promise<TeamSnapshot> {
    return this.rpc('getTeam', ws);
  }
  inviteMember(ws: Id, email: string, role: MemberRole, displayName?: string | null): Promise<void> {
    return this.rpc('inviteMember', ws, email, role, displayName ?? null);
  }
  revokeInvite(ws: Id, inviteId: Id): Promise<void> {
    return this.rpc('revokeInvite', ws, inviteId);
  }
  createClient(ws: Id, input: NewClientForm): Promise<CreateClientResult> {
    return this.rpc('createClient', ws, input);
  }
  startAccountDiscovery(
    ws: Id,
    input: { clientId: Id | null; hints: DiscoveryHintsInput },
  ): Promise<AccountDiscovery> {
    return this.rpc('startAccountDiscovery', ws, input);
  }
  getAccountDiscovery(ws: Id, discoveryId: Id): Promise<AccountDiscovery> {
    return this.rpc('getAccountDiscovery', ws, discoveryId);
  }
  cancelAccountDiscovery(ws: Id, discoveryId: Id): Promise<AccountDiscovery> {
    return this.rpc('cancelAccountDiscovery', ws, discoveryId);
  }
  startSocialAccountSearch(ws: Id, clientId: Id): Promise<AccountDiscovery> {
    return this.rpc('startSocialAccountSearch', ws, clientId);
  }
  getSocialAccountSearch(ws: Id, clientId: Id): Promise<AccountDiscovery | null> {
    return this.rpc('getSocialAccountSearch', ws, clientId);
  }
  startClientResearch(
    ws: Id,
    clientId: Id,
    input: { scope?: ResearchScope; hint?: string | null } = {},
  ): Promise<ClientResearch> {
    return this.rpc('startClientResearch', ws, clientId, input);
  }
  getClientResearch(ws: Id, clientId: Id): Promise<ClientResearch | null> {
    return this.rpc('getClientResearch', ws, clientId);
  }
  cancelClientResearch(ws: Id, clientId: Id): Promise<ClientResearch> {
    return this.rpc('cancelClientResearch', ws, clientId);
  }
  confirmClientResearch(ws: Id, clientId: Id, review: ClientResearchReview): Promise<ConfirmResearchResult> {
    return this.rpc('confirmClientResearch', ws, clientId, review);
  }
  getSocialMonths(ws: Id, clientId: Id): Promise<SocialMonthsView> {
    return this.rpc('getSocialMonths', ws, clientId);
  }
  listSocialPlans(ws: Id): Promise<ClientSocialPlans[]> {
    return this.rpc('listSocialPlans', ws);
  }
  recordClientDecision(ws: Id, planId: Id, answer: SocialClientAnswer): Promise<SocialStepResult> {
    return this.rpc('recordClientDecision', ws, planId, answer);
  }
  startSocialPlan(ws: Id, clientId: Id, month: string): Promise<SocialStepResult> {
    return this.rpc('startSocialPlan', ws, clientId, month);
  }
  listSocialReplies(ws: Id): Promise<SocialReply[]> {
    return this.rpc('listSocialReplies', ws);
  }
  prepareSocialMonth(ws: Id, planId: Id): Promise<SocialStepResult> {
    return this.rpc('prepareSocialMonth', ws, planId);
  }
  changeSocialPost(ws: Id, planId: Id, ref: string, change: SocialPostChange): Promise<SocialStepResult> {
    return this.rpc('changeSocialPost', ws, planId, ref, change);
  }
  confirmSocialPosts(ws: Id, planId: Id, draftIds: Id[], out: boolean): Promise<SocialStepResult> {
    return this.rpc('confirmSocialPosts', ws, planId, draftIds, out);
  }
  listSocialFiles(ws: Id, clientId: Id): Promise<SocialPostMedia[]> {
    return this.rpc('listSocialFiles', ws, clientId);
  }
  startClaudeCode(ws: Id, input: { clientId: Id | null }): Promise<ClaudeCodeSessionView> {
    return this.rpc('startClaudeCode', ws, input);
  }
  getClaudeCode(ws: Id): Promise<ClaudeCodeOverview> {
    return this.rpc('getClaudeCode', ws);
  }
  listClaudeCodeEvents(ws: Id, sessionId: Id, options?: { afterSeq?: number }): Promise<ClaudeCodeEvent[]> {
    return this.rpc('listClaudeCodeEvents', ws, sessionId, options ?? {});
  }
  closeClaudeCode(ws: Id, sessionId: Id): Promise<ClaudeCodeSessionView> {
    return this.rpc('closeClaudeCode', ws, sessionId);
  }
  linkClientAccount(ws: Id, clientId: Id, account: NewClientAccount): Promise<ClientAccount> {
    return this.rpc('linkClientAccount', ws, clientId, account);
  }
  getConnectionsMatrix(ws: Id, clientId: Id | null): Promise<ConnectionsMatrix> {
    return this.rpc('getConnectionsMatrix', ws, clientId);
  }
  setMemberRole(ws: Id, userId: Id, role: MemberRole): Promise<void> {
    return this.rpc('setMemberRole', ws, userId, role);
  }
  setAssignments(ws: Id, userId: Id, clientIds: Id[]): Promise<void> {
    return this.rpc('setAssignments', ws, userId, clientIds);
  }
  updateSettings(
    ws: Id,
    patch: Partial<Omit<WorkspaceSettings, 'workspaceId' | 'updatedAt'>>,
  ): Promise<WorkspaceSettings> {
    return this.rpc('updateSettings', ws, patch);
  }
  getAutomations(ws: Id): Promise<AutomationsOverview> {
    return this.rpc('getAutomations', ws);
  }
  async setAutomations(ws: Id, on: boolean): Promise<void> {
    await this.rpc('setAutomations', ws, on);
  }
  async setClientPlans(ws: Id, on: boolean): Promise<void> {
    await this.rpc('setClientPlans', ws, on);
  }

  getDriveClient(ws: Id): Promise<DriveClientStatus> {
    return this.rpc('getDriveClient', ws);
  }
  setDriveClient(ws: Id, input: { clientId: string; clientSecret: string }): Promise<DriveClientStatus> {
    return this.rpc('setDriveClient', ws, input);
  }
  async clearDriveClient(ws: Id): Promise<void> {
    await this.rpc('clearDriveClient', ws);
  }

  // ------------------------------------------------------------ Bot Telegram (contratti 1.6, docs/TELEGRAM.md)
  // Collegamenti e gruppi passano dalla sessione della persona (RLS); il telefono simulato manda Update finti al bot
  // del livello server (nessun Telegram vero). Tempo reale: argomento `telegram`.
  getMyTelegramLink(ws: Id): Promise<TelegramLinkView> {
    return this.rpc('getMyTelegramLink', ws);
  }
  createTelegramUserCode(ws: Id): Promise<TelegramCodeView> {
    return this.rpc('createTelegramUserCode', ws);
  }
  async unlinkMyTelegram(ws: Id): Promise<void> {
    await this.rpc('unlinkMyTelegram', ws);
  }
  listTelegramLinks(ws: Id): Promise<TelegramMemberLinkView[]> {
    return this.rpc('listTelegramLinks', ws);
  }
  async unlinkTelegramMember(ws: Id, userId: Id): Promise<void> {
    await this.rpc('unlinkTelegramMember', ws, userId);
  }
  createTelegramGroupCode(ws: Id, clientId: Id): Promise<TelegramCodeView> {
    return this.rpc('createTelegramGroupCode', ws, clientId);
  }
  listTelegramGroups(ws: Id, clientId?: Id | null): Promise<TelegramGroupView[]> {
    return this.rpc('listTelegramGroups', ws, clientId ?? null);
  }
  async unlinkTelegramGroup(ws: Id, groupId: Id): Promise<void> {
    await this.rpc('unlinkTelegramGroup', ws, groupId);
  }
  updateTelegramGroup(
    ws: Id,
    groupId: Id,
    patch: { notify?: TelegramGroupView['notify']; ordersPerHour?: number },
  ): Promise<TelegramGroupView> {
    return this.rpc('updateTelegramGroup', ws, groupId, patch);
  }
  getTelegramPhone(ws: Id, asUserId?: Id): Promise<TelegramPhoneSnapshot> {
    return this.rpc('getTelegramPhone', ws, asUserId ?? null);
  }
  simulateTelegramNewGroup(ws: Id, input: { title: string; forum?: boolean }): Promise<TelegramSimChat> {
    return this.rpc('simulateTelegramNewGroup', ws, input);
  }
  simulateTelegramSend(ws: Id, input: TelegramSimInput, asUserId?: Id): Promise<TelegramPhoneSnapshot> {
    return this.rpc('simulateTelegramSend', ws, input, asUserId ?? null);
  }
  simulateTelegramPress(
    ws: Id,
    input: { chatId: number; messageId: number; callbackData: string },
    asUserId?: Id,
  ): Promise<TelegramPhoneSnapshot> {
    return this.rpc('simulateTelegramPress', ws, input, asUserId ?? null);
  }
}
