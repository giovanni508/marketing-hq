import {
  type AccountDiscovery,
  type ActivityEvent,
  AGENT_CATALOG,
  type AgentCatalogEntry,
  type AgentLaunchResult,
  afterSocialDecision,
  afterSocialExecution,
  announcePosts,
  applyResearch,
  buildWorkspaceCatalog,
  type ChatChannelKey,
  type ChatMessage,
  ChatMessageRejected,
  CLAUDE_CODE_CAPABILITY,
  type ClaudeCodeEvent,
  type ClaudeCodeSession,
  type Client,
  type ClientAccount,
  type ClientDetailsPatch,
  type ClientImport,
  type ClientImportSource,
  type ClientPlan,
  type ClientProfilePatch,
  type ClientProfileView,
  type ClientResearch,
  type ClientResearchReview,
  Collaboration,
  CostEntry,
  canDecideDraft,
  canStartFrom,
  chatChannelClientId,
  checkDraftSemantics,
  checkPublicUrl,
  clientOptionsToSave,
  composeSocialPosts,
  DEVICE_ONLINE_SECONDS,
  Device,
  DICTATION_MAX_SECONDS,
  type DiscoveryHintsInput,
  type Draft,
  type DriveClientStatus,
  decideDraft,
  defaultSocialPeriod,
  draftExecutionMode,
  draftNeedsMedia,
  draftSources,
  EDITORIAL_PLAN_ACTION,
  editorialPlanProblem,
  executionCapabilities,
  Feedback,
  folderTemplatePaths,
  HISTORY_IMPORT_LIMITS,
  type HqEvent,
  type HqStore,
  htmlToStyleText,
  type Id,
  InventoryMcpServer,
  InventorySkill,
  isResearchActive,
  isSocialAccount,
  isStyleRunOpen,
  type Job,
  type JsonObject,
  type Lesson,
  looksLikeHtml,
  MEDIA_CAPABILITY,
  type Member,
  type MemberRole,
  MemoryEntry,
  type MonthWork,
  makeEvent,
  mediaPlanOf,
  mediaResultsOf,
  mediaStillToDo,
  mergeClientOptions,
  monthFromText,
  monthName,
  type NewClientAccount,
  type NewWorkspaceInput,
  needsMailboxOwner,
  needsMetaAccount,
  nextFireOf,
  PERSON_REPLY_TYPING_MAX_SECONDS,
  PLAN_AUTOMATION,
  PLAN_NEEDS_CLIENT,
  PRESENCE_ONLINE_SECONDS,
  REEL_AUTOMATION,
  type ResearchScope,
  Run,
  type RunEvent,
  RunnerRefusal,
  type RunStationStatus,
  reconcileEditedPayload,
  recordClientDecision,
  recordSocialOutcome,
  relinkSocialPosts,
  requiredCapabilitiesFor,
  romeMonth,
  runStationStatus,
  type ScheduleReport,
  Scheduler,
  SectorNode,
  SOCIAL_POST_ACTION,
  SOCIAL_REEL_ACTION,
  SOCIAL_VISUALS_ACTION,
  type SocialItemState,
  type SocialMonth,
  type SocialMonthDeps,
  type SocialPlan,
  type SocialPostMedia,
  type SocialStep,
  STYLE_LIMITS,
  saveResearchMemory,
  scheduleOf,
  smsSendAt,
  socialAccountsFrom,
  socialAccountsOf,
  socialMediaFromFile,
  socialMonth,
  socialPostTitle,
  startingDrafts,
  TELEGRAM_ZENO_SLUG,
  type TelegramGroupRow,
  type TelegramIssuedCode,
  updateDraftPayload as updateDraftPayloadCore,
  VISUALS_AUTOMATION,
  type Workspace,
  type WorkspaceSettings,
  whenInWords,
  zonedDay,
} from '@hq/core';
import { costsSpendPolicy, estimateCost, listinoSpendPricer } from '@hq/costs';
import {
  type ClaudeLoginSessionRow,
  createAutomationStateReader,
  createClaudeCodeRepository,
  createClaudeLoginRepository,
  createClientPlansReader,
  createClientProfileRepository,
  createPlanRunRepository,
  createPlanStepsReader,
  createSocialCalendarReader,
  createStyleRepository,
  f,
  type Gateway,
  type PlanRun,
  type PlanStepInput,
  type StyleExampleRow,
  type StyleRunRow,
} from '@hq/db/supabase';
import { automationDefault, automationsOf, optionsFor, pruneOptions } from '../src/data/agent-manifests.ts';
import { CONNECTOR_META, connectorName, DEMO_REACH } from '../src/data/connectors-meta.ts';
import { OFFICINA_MAX_EVENTS, OFFICINA_MAX_RUNS, type Topic } from '../src/data/source.ts';
import type {
  ChatReplyStateView,
  ClaudeCodeOverview,
  ClaudeCodeSessionView,
  ClientSocialPlans,
  ConfirmResearchResult,
  ConnectionsMatrix,
  CreateClientResult,
  DeleteDraftsResult,
  DraftFileView,
  NewClientForm,
  RefreshConnectorsResult,
  RemoveRunsResult,
  SeenMessageCost,
  SkippedItem,
  SocialClientAnswer,
  SocialMonthsView,
  SocialPostChange,
  SocialReply,
  SocialStepResult,
  StartingDraft,
  StopAllResult,
} from '../src/data/types.ts';
import {
  type AgencySummary,
  type AgentAnimState,
  type AgentConnectorNeed,
  type AgentDetail,
  type AgentStation,
  type AutomationsOverview,
  type CaveSnapshot,
  CHAT_PAGE_SIZE,
  type ChatChannelView,
  type ChatPage,
  type ClaudeLoginView,
  type ClientAgentRow,
  type ClientDetail,
  type ClientHistoryPanel,
  type ClientImportView,
  type ClientStylePanel,
  type ClientSummary,
  type ConnectorAuthLink,
  type ConnectorView,
  type CostsSnapshot,
  type CostView,
  DataError,
  type DictationAvailability,
  type DictationInput,
  type DictationPoll,
  type DictationStart,
  type DraftDecision,
  type DraftFollowUp,
  type DraftView,
  jobIdOfQueuedRun,
  type LearningSnapshot,
  type Light,
  type NewAgencyInput,
  type NewAgencyResult,
  type NewStyleExampleInput,
  type Order,
  type OrderReply,
  type PendingInvite,
  type PlanRunView,
  type PlatformAuditEntry,
  queuedRunId,
  type RunView,
  type SavingsSnapshot,
  type Session,
  type SkillComputerView,
  type SkillsSnapshot,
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
  type UsageRow,
  type WorkspaceMembership,
} from '../src/data/types.ts';
import {
  COMPUTER_OFF_MESSAGE,
  isLiveRefreshJob,
  NO_COMPUTER_MESSAGE,
  VIEWER_MESSAGE,
} from '../src/lib/aggiorna-connettori.ts';
import { isClaudeCodeOfToday } from '../src/lib/claude-code.ts';
import { DEVICE_ONLINE_MS } from '../src/lib/connections-matrix.ts';
import { type HistoryCursor, type HistoryPage, readHistory } from '../src/lib/cronologia.ts';
import { draftDeleteCheck, isRunActive, runControl } from '../src/lib/elimina.ts';
import { canRetryExecution, type ExecutionJob, executionOf, runsByItself } from '../src/lib/esecuzione.ts';
import { defaultJob } from '../src/lib/launch.ts';
import { missingAccountText } from '../src/lib/lavori-automatici.ts';
import { slimRunEvent } from '../src/lib/officina.ts';
import { validateOptions } from '../src/lib/options.ts';
import { resumeText, teamPause } from '../src/lib/pausa.ts';
import { alignEdit, editProblem } from '../src/lib/payload-edit.ts';
import { researchMark } from '../src/lib/ricerca-cliente.ts';
import { isPostponed } from '../src/lib/run-status.ts';
import { draftSms, smsCostCovered, smsCostText } from '../src/lib/sms.ts';
import { isZenoPlan, planSteps, planStepTitle, stepInstructions } from '../src/lib/zeno-plan.ts';
import * as agencies from './agencies.ts';
import { appUrlFromEnv } from './app-url.ts';
import { cancelDictation, dictationAvailability, pollDictation, startDictation } from './dictation.ts';
import {
  connectionsFlow,
  createClientFlow,
  type GestioneEnv,
  inviteFlow,
  listInviteViews,
  revokeInviteFlow,
  writeClientDetails,
  writeClientProfile,
} from './gestione.ts';
import { isRpcMethod, parseRpcArgs, type RpcMethod } from './rpc-args.ts';
import { EVENTS_PAGE, latestRunEvents } from './run-events.ts';
import type { ServiceRuntime } from './service-runtime.ts';
import type { SimPhone } from './telegram/sim-phone.ts';
import { camelRow, numerics, parseRows, toDataError } from './util.ts';

const PRICE_EUR_PER_MTOK: Record<'opus' | 'sonnet' | 'haiku', [number, number]> = {
  opus: [14, 70],
  sonnet: [2.8, 14],
  haiku: [0.75, 3.7],
};
const tierOf = (model: string): 'opus' | 'sonnet' | 'haiku' =>
  model.includes('opus') ? 'opus' : model.includes('haiku') ? 'haiku' : 'sonnet';
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
/**
 * Riga di `memory_entries` → forma del contratto: `confidence` numerica e `author` dalle colonne `author_*` (senza, lo
 * schema scartava ogni riga e la memoria non compariva mai: serve alla memoria nata dallo storico).
 */
const memoryRowFix = (r: Record<string, unknown>): void => {
  numerics('confidence')(r);
  if (r.author === undefined)
    r.author =
      r.authorType === 'agent'
        ? { type: 'agent', agentSlug: r.authorAgentSlug }
        : r.authorType === 'person'
          ? { type: 'person', userId: r.authorUserId }
          : { type: 'system' };
};

const catalogOf = (slug: string): AgentCatalogEntry | undefined => AGENT_CATALOG.find((a) => a.slug === slug);

/** Metodi che il browser può chiamare e i loro argomenti: `./rpc-args.ts`. */
export { RPC_METHODS, type RpcMethod } from './rpc-args.ts';

/** Già consegnati al pianificatore: HQ non li sposta più. */
const SENT: readonly SocialItemState[] = ['scheduled', 'due', 'unchecked', 'published', 'not_published'];
const CHECK_FIRST = 'Non si sa se è già avvenuta: prima il Capo controlla sul servizio e dice com’è andata.';

interface Ctx {
  role: MemberRole;
  members: Member[];
  assignments: { clientId: Id; userId: Id }[];
}

type ConnectorStatuses = Awaited<ReturnType<HqStore['collaboration']['listConnectorStatus']>>;

/** Identità dal token di Supabase Auth (verificato dal server): non è un dato scelto dal browser. */
export interface SessionIdentity {
  email: string;
  name?: string | null;
  avatarColor?: string | null;
}

/**
 * Il computer rifiuta un lavoro che usa Meta se il cliente non ha un ad account agganciato (`meta_account_missing`): si
 * dice al lancio, invece di mettere in coda un lavoro che verrà saltato (decisione 536).
 */
function metaAccountBlockers(entry: AgentCatalogEntry, accounts: readonly ClientAccount[] | null): string[] {
  if (!accounts) return [];
  if (accounts.some((a) => a.service === 'meta-ads' && a.kind === 'ad_account')) return [];
  return [
    `${entry.name} lavora su Meta ma il cliente non ha un ad account agganciato: aggancialo dalla scheda del cliente e rilancia.`,
  ];
}

/**
 * Il lato server di `BackendDataSource`: lo stesso insieme di metodi di `DataSource`, ma sulle
 * letture e sulle scritture vere del DataStore. Ogni istanza lavora **come una persona** (`asUser`): le RLS e i
 * trigger di guardia del database valgono davvero. La service role resta nel runtime (worker, esecuzioni).
 */
export class BackendService {
  private readonly rt: ServiceRuntime;
  private readonly userId: string | null;
  private readonly store: HqStore;
  private readonly userGw: Gateway | null;
  private readonly identity: SessionIdentity | null;

  /**
   * `identity`: chi è la persona secondo Supabase Auth (email verificata e nome del profilo, dal JWT). Serve a chi non
   * è ancora membro di nessun workspace: senza una riga in `members` la sessione si descrive con questi dati.
   */
  constructor(rt: ServiceRuntime, userId: string | null, identity: SessionIdentity | null = null) {
    this.rt = rt;
    this.userId = userId;
    this.identity = identity;
    this.store = userId ? rt.userStore(userId) : (null as unknown as HqStore);
    // mai un gateway di servizio: senza una persona non si legge né si scrive nulla
    this.userGw = userId ? rt.gateway(userId) : null;
  }

  /** Gateway SQL **come la persona** (RLS): senza sessione rifiuta, non ripiega mai sul ruolo service. */
  private get gw(): Gateway {
    if (!this.userGw) throw new DataError('forbidden', 'Accedi per continuare.');
    return this.userGw;
  }

  /** Chiama un metodo per nome (lista bianca + argomenti validati con Zod), traducendo gli errori in `DataError`. */
  async call(method: string, args: unknown): Promise<unknown> {
    if (!isRpcMethod(method)) throw new DataError('invalid', `metodo sconosciuto: ${method}`);
    const parsed = parseRpcArgs(method, args);
    try {
      const fn = (this as unknown as Record<RpcMethod, (...a: unknown[]) => Promise<unknown>>)[method];
      return await fn.call(this, ...parsed);
    } catch (e) {
      throw toDataError(e);
    }
  }

  // ------------------------------------------------------------ infrastruttura
  private me(): string {
    if (!this.userId) throw new DataError('forbidden', 'Accedi per continuare.');
    return this.userId;
  }
  private emit(ws: Id, ...topics: Topic[]) {
    this.rt.notify.topics(ws, ...topics);
  }

  private async ctx(ws: Id): Promise<Ctx> {
    this.me();
    const mine = (await this.store.workspaces.listMine()).find((w) => w.id === ws);
    if (!mine) throw new DataError('forbidden', 'Non fai parte di questo workspace.');
    const members = await this.store.workspaces.listMembers(ws);
    const rows = await this.gw.select('client_assignments', { where: [f.eq('workspace_id', ws)] });
    return {
      role: mine.role,
      members,
      assignments: rows.map((r) => ({ clientId: r.client_id as string, userId: r.user_id as string })),
    };
  }
  private assigned(c: Ctx, clientId: Id | null, userId = this.userId): boolean {
    return clientId == null || c.assignments.some((a) => a.clientId === clientId && a.userId === userId);
  }
  private nameOf(c: Ctx, userId: Id | null | undefined): string {
    return c.members.find((m) => m.userId === userId)?.displayName ?? 'Sistema';
  }
  private async devices(ws: Id): Promise<Device[]> {
    const rows = await this.gw.select('devices', { where: [f.eq('workspace_id', ws)] });
    return parseRows(Device, rows);
  }
  /** Il computer è acceso adesso. In simulazione è un Worker di questo server: lo è sempre. */
  private isOnline(d: Device): boolean {
    return this.rt.simulated || Date.now() - new Date(d.lastSeenAt).getTime() < DEVICE_ONLINE_SECONDS * 1000;
  }
  private async myDevice(ws: Id): Promise<Device | null> {
    return (await this.devices(ws)).find((d) => d.userId === this.userId) ?? null;
  }
  private async log(
    ws: Id,
    clientId: Id | null,
    type: string,
    summary: string,
    subject: ActivityEvent['subject'],
  ) {
    await this.store.collaboration.logActivity({
      workspaceId: ws,
      clientId,
      actor: { type: 'person', userId: this.me() },
      type,
      summary,
      subject,
      payload: {},
    });
  }
  private async myName(ws: Id): Promise<string> {
    const m = (await this.store.workspaces.listMembers(ws)).find((x) => x.userId === this.userId);
    return m?.displayName ?? 'Qualcuno';
  }

  /** Lavori che partono da soli (decisione 551), con i permessi della persona: in coda finisce solo ciò che può fare. */
  private scheduler(): Scheduler {
    return new Scheduler({
      store: this.store,
      manifests: () => AGENT_CATALOG.flatMap((a) => this.rt.manifests.get(a.slug)?.manifest ?? []),
      states: createAutomationStateReader(this.gw),
      planSteps: createPlanStepsReader(this.gw),
    });
  }

  /**
   * Fa partire ciò che segue un evento, subito e anche a computer spenti: resta in coda per il primo che si accende. Il
   * feed dice cosa è partito o cosa manca al cliente; un errore qui non annulla ciò che la persona ha appena fatto.
   */
  private startAfter(ws: Id, e: HqEvent, after: string, subject: ActivityEvent['subject']) {
    return this.reportStarts(ws, () => this.scheduler().onEvent(e), after, subject);
  }

  private async reportStarts(
    ws: Id,
    start: () => Promise<ScheduleReport>,
    after: string,
    subject: ActivityEvent['subject'],
  ): Promise<ScheduleReport> {
    let report: ScheduleReport;
    try {
      report = await start();
    } catch (err) {
      report = {
        enqueued: [],
        skipped: [],
        errors: [{ automationId: '', message: err instanceof Error ? err.message : String(err) }],
      };
    }
    const who = (slug: string) => catalogOf(slug)?.hero.name ?? slug;
    const job = (id: string) => {
      const slug = id.split('.')[0] ?? '';
      return `${who(slug)} (${automationsOf(slug).find((a) => a.id === id)?.name ?? id})`;
    };
    for (const q of report.enqueued)
      await this.log(ws, q.clientId, 'automation.queued', `${after} parte ${job(q.automationId)}.`, subject);
    for (const x of report.skipped)
      if (x.reason === 'no_account')
        await this.log(
          ws,
          x.clientId,
          'automation.not_started',
          `${after} doveva partire ${job(x.automationId)}, ma al cliente manca ${missingAccountText(x.service ?? '')}.`,
          subject,
        );
    for (const x of report.errors)
      await this.log(
        ws,
        null,
        'automation.not_started',
        `${after} ${x.automationId ? `doveva partire ${job(x.automationId)}, ma` : 'un lavoro'} non è andato in coda: ${x.message}`,
        subject,
      );
    return report;
  }

  // ------------------------------------------------------------ sessione
  async getSession(): Promise<Session | null> {
    if (!this.userId) return null;
    // nessun ingresso automatico: gli inviti si accettano uno per uno (`acceptInvite`, decisione 311)
    const rows = await this.gw.select('members', { where: [f.eq('user_id', this.userId)], limit: 1 });
    const m = rows[0];
    const platformAdmin = await this.gw
      .rpc('am_i_platform_admin', {}, 'scalar')
      .then((v) => v === true)
      .catch(() => false);
    const base = {
      userId: this.userId,
      // questo servizio è il simulatore (PGlite, bot e telefono finti) oppure un servizio su Supabase: lo dice il runtime
      simulated: this.rt.simulated,
      platformAdmin,
    };
    if (m)
      return {
        ...base,
        displayName: m.display_name as string,
        email: m.email as string,
        avatarColor: (m.avatar_color as string | null) ?? null,
      };
    // nessuna riga in `members`: né invitata né membro. Resta una sessione valida (serve a dire "chiedi al Capo
    // di invitarti" con l'email con cui è entrata), senza nessun workspace
    if (!this.identity) return null;
    const email = this.identity.email.trim().toLowerCase();
    return {
      ...base,
      displayName: this.identity.name?.trim() || email.split('@')[0] || email,
      email,
      avatarColor: this.identity.avatarColor ?? null,
    };
  }

  /** I miei inviti in attesa (solo per la mia email verificata): niente dati di lavoro. */
  async listMyInvites(): Promise<PendingInvite[]> {
    this.me();
    return agencies.listMyInvites(this.gw);
  }
  async acceptInvite(inviteId: Id): Promise<void> {
    this.me();
    const ws = await agencies.acceptInvite(this.gw, inviteId);
    this.emit(ws, 'settings', 'presence', 'activity');
  }
  async declineInvite(inviteId: Id): Promise<void> {
    this.me();
    await agencies.declineInvite(this.gw, inviteId);
  }

  /** Le mie agenzie sospese dal gestore della piattaforma, con il motivo (RPC `my_suspended_workspaces`). */
  async listSuspendedAgencies(): Promise<SuspendedAgency[]> {
    this.me();
    try {
      const rows = (await this.gw.rpc('my_suspended_workspaces', {}, 'rows')) as Record<string, unknown>[];
      return rows.map((r) => ({
        id: r.id as string,
        name: r.name as string,
        suspendedAt: r.suspended_at == null ? null : String(r.suspended_at),
        reason: (r.suspended_reason as string | null) ?? null,
      }));
    } catch {
      return [];
    }
  }

  /** Accesso della demo: l'email deve essere quella di un membro del seed. Nessuna password, nessun invio. */
  async signIn(input: { method: 'magic-link' | 'google'; email: string }): Promise<Session> {
    // in produzione si entra da `/auth/*` (Google o link via email), mai da qui: un'identità scelta dal browser non esiste
    if (!this.rt.simulated || !this.rt.demoSignIn)
      throw new DataError('blocked', 'Accedi con Google o con il link via email.');
    const m = await this.rt.demoSignIn(input.email.trim().toLowerCase());
    if (!m)
      throw new DataError(
        'not_found',
        'Questa email non è stata invitata. Chiedi al Capo di invitarti nel workspace.',
      );
    return m;
  }

  async listMemberships(): Promise<WorkspaceMembership[]> {
    this.me();
    const mine = await this.store.workspaces.listMine();
    return Promise.all(
      mine.map(async ({ role, ...workspace }) => ({
        workspace,
        role,
        memberCount: (await this.store.workspaces.listMembers(workspace.id)).length,
        clientCount: (await this.store.clients.list(workspace.id)).length,
      })),
    );
  }

  async getMyRole(ws: Id): Promise<MemberRole> {
    return (await this.ctx(ws)).role;
  }

  async setPresence(ws: Id, state: { clientId: Id | null; view: string }): Promise<void> {
    const me = this.me();
    const dev = await this.myDevice(ws);
    const current = (await this.store.collaboration.listPresence(ws)).find(
      (p) => p.userId === me && p.deviceId === (dev?.id ?? null),
    );
    await this.store.collaboration.upsertPresence({
      workspaceId: ws,
      userId: me,
      deviceId: dev?.id ?? null,
      clientId: state.clientId,
      view: state.view,
      editingDraftId: current?.editingDraftId ?? null,
    });
  }

  // ------------------------------------------------------------ stato delle postazioni
  private jobOf(r: Record<string, unknown>): Job {
    const c = camelRow(r);
    return {
      ...(c as unknown as Job),
      attempts: Number(c.attempts ?? 0),
      maxAttempts: Number(c.maxAttempts ?? 3),
      priority: Number(c.priority ?? 0),
    };
  }
  private async queuedJobs(ws: Id): Promise<Job[]> {
    const rows = await this.gw.select('job_queue', {
      where: [f.eq('workspace_id', ws), f.in('status', ['queued', 'claimed', 'running'])],
      order: [{ column: 'created_at' }],
    });
    return rows.map((r) => this.jobOf(r));
  }

  private stations(
    runs: Run[],
    jobs: Job[],
    drafts: Draft[],
    now: number,
    progressOf: ReadonlyMap<Id, RunStationStatus> = new Map(),
    /** Quando riparte la squadra, se il limite di Claude è finito su tutti i computer (decisione 553). */
    resumes: string | null = null,
  ): Map<string, Omit<AgentStation, 'entry' | 'available'>> {
    const out = new Map<string, Omit<AgentStation, 'entry' | 'available'>>();
    for (const e of AGENT_CATALOG) {
      const live = runs.find((r) => r.agentSlug === e.slug && r.status === 'running');
      const queued = jobs.find(
        (j) => j.agentSlug === e.slug && (j.status === 'queued' || j.status === 'claimed') && !j.runId,
      );
      const pending = drafts.filter((d) => d.agentSlug === e.slug && d.status === 'pending').length;
      const last = runs
        .filter((r) => r.agentSlug === e.slug && r.finishedAt)
        .sort((a, b) => (b.finishedAt ?? '').localeCompare(a.finishedAt ?? ''))[0];
      const lastDelivery =
        last && (last.status === 'succeeded' || last.status === 'awaiting_approval') && last.finishedAt
          ? {
              title: clip(
                String(
                  (last.output as { summary?: string } | null | undefined)?.summary ?? 'Ultima consegna',
                ),
                70,
              ),
              at: last.finishedAt,
            }
          : null;
      let state: AgentAnimState = 'idle';
      let progress: number | null = null;
      let message: string | null = null;
      let runId: Id | null = null;
      if (live) {
        const real = progressOf.get(live.id) ?? runStationStatus([]);
        state = 'working';
        progress = real.progress;
        message = real.message;
        runId = live.id;
      } else if (queued) {
        state = 'waiting';
        message = resumes
          ? `In coda: è finito il limite di Claude, il lavoro ${resumes}.`
          : 'In coda: aspetto un computer con i connettori giusti.';
      } else if (last?.finishedAt && now - new Date(last.finishedAt).getTime() < 25_000) {
        if (isPostponed(last)) {
          state = 'waiting';
          message = clip(last.error ?? '', 120);
        } else if (last.status === 'failed') {
          state = 'error';
          message = clip(last.error ?? 'La run è fallita.', 90);
        } else if (last.status !== 'cancelled') {
          state = 'celebrate';
          message = 'Consegna pronta!';
        }
      }
      if (state === 'idle' && pending > 0) {
        state = 'waiting';
        message = `${pending} ${pending === 1 ? 'bozza aspetta' : 'bozze aspettano'} la tua approvazione.`;
      }
      out.set(e.slug, {
        state,
        progress,
        message: e.phase1 === 'active' ? message : 'In arrivo nella prossima fase.',
        lastDelivery,
        runId,
        pendingApprovals: pending,
        queued: queued ? { jobId: queued.id, since: queued.createdAt } : null,
      });
    }
    return out;
  }

  /** «riprende alle 15:00» se nessun computer acceso può lavorare perché è finito il limite di Claude. */
  private async teamResumes(ws: Id, now: number): Promise<string | null> {
    const online = (d: Device) => now - new Date(d.lastSeenAt).getTime() < DEVICE_ONLINE_SECONDS * 1000;
    const paused = teamPause(await this.devices(ws), online, now);
    return paused && resumeText(paused, now);
  }

  /** Fase e ultima frase delle run in corso, dai loro eventi (una lettura per run accesa, di solito una o due). */
  private async liveProgress(ws: Id, runs: Run[]): Promise<Map<Id, RunStationStatus>> {
    const running = runs.filter((r) => r.status === 'running');
    const entries = await Promise.all(
      running.map(async (r) => {
        const events = await latestRunEvents(this.gw, ws, r.id, { kinds: ['phase', 'text', 'score'] });
        return [r.id, runStationStatus(events)] as const;
      }),
    );
    return new Map(entries);
  }

  private async stationOf(ws: Id, entry: AgentCatalogEntry): Promise<AgentStation> {
    const now = Date.now();
    const [runs, jobs, drafts, resumes] = await Promise.all([
      this.store.runs.list(ws, { limit: 80 }),
      this.queuedJobs(ws),
      this.store.drafts.list(ws),
      this.teamResumes(ws, now),
    ]);
    const s = this.stations(runs, jobs, drafts, now, await this.liveProgress(ws, runs), resumes).get(
      entry.slug,
    );
    return { entry, available: entry.phase1 === 'active', ...(s as NonNullable<typeof s>) };
  }

  // ------------------------------------------------------------ Caverna
  async getCave(ws: Id, clientId: Id | null): Promise<CaveSnapshot> {
    const c = await this.ctx(ws);
    const now = Date.now();
    const [runs, jobs, drafts, presence, clients, feed, statuses, resumes] = await Promise.all([
      this.store.runs.list(ws, { limit: 80 }),
      this.queuedJobs(ws),
      this.store.drafts.list(ws),
      this.store.collaboration.listPresence(ws),
      this.store.clients.list(ws),
      this.store.collaboration.listActivity(ws, { limit: 14 }),
      this.store.collaboration.listConnectorStatus(ws, { userId: this.me() }),
      this.teamResumes(ws, now),
    ]);
    const st = this.stations(runs, jobs, drafts, now, await this.liveProgress(ws, runs), resumes);
    const team = c.members.map((member) => {
      const mine = presence
        .filter((p) => p.userId === member.userId)
        .sort((a, b) => b.lastSeenAt.localeCompare(a.lastSeenAt))[0];
      const online =
        member.userId === this.userId ||
        (mine != null && now - new Date(mine.lastSeenAt).getTime() < PRESENCE_ONLINE_SECONDS * 1000);
      const editing = drafts.find(
        (d) => d.lockedBy === member.userId && d.lockedUntil && new Date(d.lockedUntil).getTime() > now,
      );
      return {
        member,
        online,
        view: mine?.view ?? null,
        clientName: clients.find((x) => x.id === mine?.clientId)?.name ?? null,
        editingDraftTitle: editing?.title ?? null,
      };
    });
    const pending = drafts.filter((d) => d.status === 'pending');
    const counts: Record<Light, number> = { green: 0, yellow: 0, red: 0, grey: 0 };
    const lights = this.lights(statuses);
    for (const m of CONNECTOR_META.filter((x) => x.statusBar)) counts[lights[m.id] ?? 'grey']++;
    const today = new Date().toISOString().slice(0, 10);
    const aiToday = runs
      .filter((r) => r.createdAt.startsWith(today))
      .reduce((s, r) => s + (r.modelUsage ?? []).reduce((a, u) => a + (u.costUsd ?? 0), 0), 0);
    const offForClient = clientId
      ? (await this.store.clients.listAgentToggles(clientId))
          .filter((t) => !t.enabled)
          .map((t) => t.agentSlug)
      : [];
    const forMe = pending.filter((d) => canDecideDraft(c.role, d, this.assigned(c, d.clientId))).length;
    return {
      stations: AGENT_CATALOG.map((entry) => ({
        entry,
        available: entry.phase1 === 'active',
        ...(st.get(entry.slug) as NonNullable<ReturnType<typeof st.get>>),
      })),
      team: team.sort((a, b) => Number(b.online) - Number(a.online)),
      feed,
      wall: {
        // Metriche di Meta e GHL: dimostrative finché non ci sono i connettori reali.
        adsSpendTodayEur: 86.4,
        adsSpendDeltaPct: -4,
        newLeads: 17,
        leadsDelta: 3,
        reviews: { newCount: 3, average: 4.6, negative: 1 },
        aiCostTodayEur: Math.round(aiToday * 100) / 100,
        connectors: counts,
        demo: true,
      },
      approvalsForMe: forMe,
      approvalsTotal: pending.length,
      dailyGoal:
        pending.length > 0
          ? `Decidere le ${pending.length} bozze in attesa di approvazione.`
          : 'Nessun obiettivo impostato per oggi.',
      offForClient,
    };
  }

  // --- dettatura degli ordini (microfono della casella ordini): logica in ./dictation.ts ---
  async getDictationStatus(ws: Id): Promise<DictationAvailability> {
    const c = await this.ctx(ws);
    const d = this.rt.dictation;
    if (!d)
      return {
        state: 'off',
        reason: 'La dettatura non è ancora attiva su questa installazione: scrivi l’ordine.',
        maxSeconds: DICTATION_MAX_SECONDS,
      };
    return dictationAvailability(d, this.me(), ws, c.role);
  }
  private dictation() {
    if (!this.rt.dictation)
      throw new DataError('blocked', 'La dettatura non è ancora attiva su questa installazione.');
    return this.rt.dictation;
  }
  async startDictation(ws: Id, input: DictationInput): Promise<DictationStart> {
    const c = await this.ctx(ws);
    return startDictation(this.dictation(), this.me(), ws, c.role, input);
  }
  async pollDictation(ws: Id, id: Id): Promise<DictationPoll> {
    await this.ctx(ws);
    return pollDictation(this.dictation(), this.me(), id);
  }
  async cancelDictation(ws: Id, id: Id): Promise<void> {
    await this.ctx(ws);
    await cancelDictation(this.dictation(), this.me(), id);
  }

  /** Ordine scritto nella consolle: a Nick Fury; finché Fury è "in arrivo" lo smista una regola semplice. */
  async orderToFury(ws: Id, order: Order): Promise<OrderReply> {
    const me = this.me();
    const c = await this.ctx(ws);
    if (c.role === 'viewer') throw new DataError('forbidden', 'Il ruolo Viewer è di sola lettura.');
    // con un cliente è una catena per quel cliente, senza è un piano di workspace (decisione 133); con Zeno spento per
    // il cliente il core rifiuta con un messaggio che dice come procedere: lo si mostra così com'è
    const client = order.clientId ? await this.store.clients.get(order.clientId) : null;
    if (order.clientId && (!client || client.workspaceId !== ws))
      return { reply: 'Non trovo questo cliente: scegline uno dal selettore in alto.', launch: null };
    const device = await this.myDevice(ws);
    const launcher = this.rt.launcher(me);
    try {
      const launch = await launcher.orderToFury(
        { workspaceId: ws, clientId: order.clientId, text: order.text },
        me,
      );
      this.emit(ws, 'agents', 'runs');
      return {
        reply: client
          ? `Ricevuto. Ho passato l'ordine a Zeno per ${client.name}: è in coda, lo trovi in Live.`
          : "Ricevuto. Ho passato l'ordine a Zeno (piano di workspace): è in coda, lo trovi in Live.",
        launch,
      };
    } catch (e) {
      if (!(e instanceof RunnerRefusal && e.code === 'agent_not_active')) {
        // Zeno spento per il cliente: la regola resta, ma chi può accenderlo (come il DB: Capo o Manager assegnato)
        // riceve una proposta, che il browser mostra come pulsante con conferma
        const canEnable = c.role === 'capo' || (c.role === 'manager' && this.assigned(c, order.clientId));
        const offer =
          e instanceof RunnerRefusal && e.code === 'agent_off_for_client' && client && canEnable
            ? ({ kind: 'enable_zeno', clientId: client.id, clientName: client.name } as const)
            : null;
        return {
          reply: e instanceof Error ? e.message : 'Non sono riuscito a passare l’ordine.',
          launch: null,
          ...(offer ? { offer } : {}),
          ...(e instanceof RunnerRefusal && e.code === 'agent_off_for_client' && client
            ? { zenoOffFor: { clientId: client.id, clientName: client.name } }
            : {}),
        };
      }
    }
    // Nick Fury è "in arrivo" in Fase 1: lo smistamento lo fa questa regola, in modalità simulata.
    const route: [RegExp, string][] = [
      [/recension|review/, 'clark-kent'],
      [/annunc|ads|creativ|meta/, 'tony-stark'],
      [/briefing|agenda|mattin/, 'charles-xavier'],
    ];
    const hit = route.find(([re]) => re.test(order.text.toLowerCase()));
    if (!hit)
      return {
        reply:
          'Ricevuto. Nick Fury arriva nella prossima fase e non ho un agente attivo per questo compito: lo annoto e lo riprendo quando la squadra sarà completa.',
        launch: null,
      };
    const agent = catalogOf(hit[1]);
    try {
      const launch = await launcher.launch(
        {
          workspaceId: ws,
          agentSlug: hit[1],
          clientId: order.clientId,
          instructions: order.text,
          targetDeviceId: device?.id ?? null,
        },
        me,
      );
      this.emit(ws, 'agents', 'runs');
      return {
        reply: `Ricevuto. Nick Fury arriva nella prossima fase: intanto ho passato l'ordine a ${agent?.name}. È in coda, lo trovi in Live.`,
        launch,
      };
    } catch (e) {
      return {
        reply: `Ci ho provato con ${agent?.name}, ma non posso lanciarlo. ${e instanceof Error ? e.message : ''}`,
        launch: null,
      };
    }
  }

  // ------------------------------------------------------------ Clienti
  private async sectorNodes(ws: Id): Promise<SectorNode[]> {
    return parseRows(
      SectorNode,
      await this.gw.select('sectors', { where: [f.eq('workspace_id', ws)], order: [{ column: 'name' }] }),
    );
  }
  async listSectors(ws: Id): Promise<SectorNode[]> {
    await this.ctx(ws);
    return this.sectorNodes(ws);
  }

  async listClients(ws: Id): Promise<ClientSummary[]> {
    const c = await this.ctx(ws);
    const [clients, sectors, researches, plans] = await Promise.all([
      this.store.clients.list(ws),
      this.sectorNodes(ws),
      // un segno in più nell'elenco: se non si legge, i clienti si vedono lo stesso
      this.store.clientResearches.list(ws).catch((): ClientResearch[] => []),
      this.clientPlans(ws).catch(() => new Map<Id, ClientPlan>()),
    ]);
    const researchOf = new Map(researches.map((r) => [r.clientId, r]));
    return Promise.all(
      clients.map(async (client) => {
        const [cs, toggles, folders, accounts] = await Promise.all([
          this.store.clientExtras.listSectors(client.id),
          this.store.clients.listAgentToggles(client.id),
          this.store.clients.listDriveFolders(client.id),
          this.store.clientExtras.listAccounts(client.id),
        ]);
        return {
          client,
          sectors: cs
            .sort((a, b) => Number(b.isPrimary) - Number(a.isPrimary))
            .map((s) => sectors.find((x) => x.id === s.sectorId))
            .filter((x): x is SectorNode => !!x),
          assignees: c.assignments
            .filter((a) => a.clientId === client.id)
            .map((a) => c.members.find((m) => m.userId === a.userId))
            .filter((m): m is Member => !!m),
          enabledAgents: toggles.filter((t) => t.enabled).length,
          driveLinked: folders.some((x) => x.isRoot),
          accountsOk: accounts.filter((a) => !isSocialAccount(a)).length >= 2,
          research: researchMark(researchOf.get(client.id)),
          plan: plans.get(client.id) ?? null,
          canStartPlan: this.canLead(c, client.id),
        };
      }),
    );
  }

  /** A che punto è il piano di ogni cliente, o di uno solo, per il mese che conta adesso (decisione 585). */
  private async clientPlans(ws: Id, clientId?: Id): Promise<Map<Id, ClientPlan>> {
    const settings = await this.store.workspaces.getSettings(ws);
    return createClientPlansReader(this.gw)({ workspaceId: ws, settings, ...(clientId ? { clientId } : {}) });
  }

  private lights(statuses: { connectorId: string; light: Light }[]): Record<string, Light> {
    const out: Record<string, Light> = {};
    for (const meta of CONNECTOR_META) {
      const told = statuses.find((s) => s.connectorId === meta.id)?.light;
      // Claude: vale quello che dice il computer; senza notizie non si dà per rotto
      if (meta.ownership === 'app') out[meta.id] = 'green';
      else out[meta.id] = told ?? (meta.id === 'claude' ? 'green' : 'grey');
    }
    return out;
  }
  private async myLights(ws: Id): Promise<Record<string, Light>> {
    return this.lights(await this.store.collaboration.listConnectorStatus(ws, { userId: this.me() }));
  }

  private needs(
    entry: AgentCatalogEntry,
    lights: Record<string, Light>,
    accountServices: string[] | null,
  ): AgentConnectorNeed[] {
    const accountOnly = new Set(['ghl', 'meta-ads', 'elevenlabs']);
    const mk = (id: string, required: boolean): AgentConnectorNeed => {
      const light = lights[id] ?? 'grey';
      let reason: string | null = null;
      if (light === 'grey') reason = `${connectorName(id)} non è collegato sul tuo computer.`;
      else if (light === 'red') reason = `${connectorName(id)} risponde con un errore.`;
      else if (light === 'yellow') reason = `${connectorName(id)} è lento o da riautenticare.`;
      else if (accountServices && accountOnly.has(id) && !accountServices.includes(id))
        reason = `Nessun account ${connectorName(id)} agganciato a questo cliente.`;
      return {
        id,
        name: connectorName(id),
        required,
        light: reason && light === 'green' ? 'yellow' : light,
        reason,
      };
    };
    return [
      ...entry.connectors.required.map((x) => mk(x, true)),
      ...entry.connectors.optional.map((x) => mk(x, false)),
    ];
  }

  async getClientDetail(ws: Id, slug: string): Promise<ClientDetail> {
    const c = await this.ctx(ws);
    const client = (await this.store.clients.list(ws)).find((x) => x.slug === slug);
    if (!client) throw new DataError('not_found', 'Cliente non trovato.');
    const [settings, folders, files, accounts, cs, sectors, toggles, overrides, lights, memoryRows] =
      await Promise.all([
        this.store.workspaces.getSettings(ws),
        this.store.clients.listDriveFolders(client.id),
        this.store.clients.listDriveFiles(client.id),
        this.store.clientExtras.listAccounts(client.id),
        this.store.clientExtras.listSectors(client.id),
        this.sectorNodes(ws),
        this.store.clients.listAgentToggles(client.id),
        this.store.clients.listAutomationOverrides(client.id),
        this.myLights(ws),
        this.gw.select('memory_entries', {
          where: [f.eq('workspace_id', ws), f.eq('status', 'active')],
          order: [{ column: 'updated_at', desc: true }],
        }),
      ]);
    const root = folders.find((x) => x.isRoot) ?? null;
    const paths = folderTemplatePaths(settings.folderTemplate);
    const present = new Set(folders.filter((x) => !x.isRoot).map((x) => x.logicalPath));
    const missing = root ? paths.filter((p) => !present.has(p)) : paths;
    const assignees = c.assignments
      .filter((a) => a.clientId === client.id)
      .map((a) => c.members.find((m) => m.userId === a.userId))
      .filter((m): m is Member => !!m);
    const canToggle = c.role === 'capo' || (c.role === 'manager' && this.assigned(c, client.id));
    const canEdit = c.role === 'capo' || (c.role !== 'viewer' && this.assigned(c, client.id));
    const accountServices = accounts.map((a) => a.service);
    const agents: ClientAgentRow[] = AGENT_CATALOG.map((entry) => {
      const t = toggles.find((x) => x.agentSlug === entry.slug);
      const warn = this.needs(entry, lights, accountServices).filter((n) => n.required && n.reason);
      return {
        entry,
        enabled: t?.enabled ?? false,
        updatedByName: t?.updatedBy ? this.nameOf(c, t.updatedBy) : null,
        warnings: warn.map((n) => n.reason as string),
        automations: automationsOf(entry.slug).map((automation) => {
          const o = overrides.find((x) => x.automationId === automation.id);
          return { automation, enabled: o ? o.enabled : automationDefault(automation), overridden: !!o };
        }),
      };
    });
    const memory = parseRows(MemoryEntry, memoryRows, memoryRowFix).filter(
      (m) => m.clientId === client.id || (m.scope === 'sector' && cs.some((s) => s.sectorId === m.sectorId)),
    );
    return {
      client,
      sectors: cs
        .map((s) => ({
          sector: sectors.find((x) => x.id === s.sectorId) as SectorNode,
          confidence: s.confidence,
          isPrimary: s.isPrimary,
          confirmed: s.confirmed,
        }))
        .filter((s) => s.sector),
      accounts: accounts.map((a) => ({ ...a, light: lights[a.service] ?? 'grey' })),
      assignees,
      drive: {
        root,
        expectedFolders: paths.length,
        presentFolders: paths.length - missing.length,
        missingFolders: missing,
        access: c.members.map((m) => ({
          member: m,
          hasAccess: !!root && (m.role === 'capo' || assignees.some((a) => a.userId === m.userId)),
        })),
        recentFiles: [...files].sort((a, b) => b.modifiedAt.localeCompare(a.modifiedAt)).slice(0, 6),
      },
      memory,
      agents,
      canToggle,
      canEdit,
      automationsOn: !!settings.automationsOnSince,
    };
  }

  async setClientAgent(ws: Id, clientId: Id, slug: string, enabled: boolean): Promise<void> {
    await this.ctx(ws);
    // il trigger del DB scrive nel feed i cambi manuali
    await this.store.clients.setAgentEnabled(clientId, slug, enabled);
    this.emit(ws, 'clients', 'agents', 'activity');
  }

  async setClientAutomation(
    ws: Id,
    clientId: Id,
    slug: string,
    automationId: string,
    enabled: boolean,
  ): Promise<void> {
    await this.ctx(ws);
    await this.store.clients.setAutomationOverride({
      workspaceId: ws,
      clientId,
      agentSlug: slug,
      automationId,
      enabled,
      options: {},
    });
    this.emit(ws, 'clients', 'agents');
  }

  setAutomationEnabled(
    ws: Id,
    clientId: Id,
    slug: string,
    automationId: string,
    enabled: boolean,
  ): Promise<void> {
    return this.setClientAutomation(ws, clientId, slug, automationId, enabled);
  }

  /** Salva la cartella radice del cliente: il link (in produzione) o, nel Drive simulato, anche un nome (la cartella si crea). */
  async linkDriveFolder(ws: Id, clientId: Id, input: string): Promise<void> {
    const c = await this.ctx(ws);
    if (!(c.role === 'capo' || (c.role !== 'viewer' && this.assigned(c, clientId))))
      throw new DataError('forbidden', 'Questo cliente non è assegnato a te.');
    const folder = await this.rt.resolveDriveRoot(input.trim());
    await this.store.clients.upsertDriveFolders([
      { workspaceId: ws, clientId, driveFolderId: folder.id, logicalPath: '', url: folder.url, isRoot: true },
    ]);
    const client = await this.store.clients.get(clientId);
    await this.log(
      ws,
      clientId,
      'drive.folder_linked',
      `${await this.myName(ws)} ha collegato la cartella Drive di ${client?.name}`,
      { type: 'client', id: clientId },
    );
    this.emit(ws, 'clients', 'activity');
  }

  /** Sottocartelle del template: subito nel Drive simulato; in produzione un job per un computer con Drive. */
  async createDriveStructure(ws: Id, clientId: Id): Promise<void> {
    const c = await this.ctx(ws);
    if (!(c.role === 'capo' || (c.role !== 'viewer' && this.assigned(c, clientId))))
      throw new DataError('forbidden', 'Questo cliente non è assegnato a te.');
    const folders = await this.store.clients.listDriveFolders(clientId);
    const root = folders.find((x) => x.isRoot);
    if (!root) throw new DataError('invalid', 'Collega prima la cartella Drive del cliente.');
    await this.rt.driveStructure({
      workspaceId: ws,
      clientId,
      rootFolderId: root.driveFolderId,
      userId: this.me(),
    });
    this.emit(ws, 'clients', 'runs');
  }

  // ------------------------------------------------------------ Agenti
  /**
   * Conta il lavoro, non l'agente (decisione 585): Sole ha Meta tra i connettori obbligatori per il report, ma il piano
   * editoriale lo scrive senza.
   */
  private usesMeta(entry: AgentCatalogEntry, automationId: string | null): boolean {
    const manifest = this.rt.manifests.get(entry.slug)?.manifest;
    if (!manifest) return entry.connectors.required.includes('meta-ads');
    return needsMetaAccount(manifest, {
      automation: manifest.automations.find((a) => a.id === automationId) ?? null,
    });
  }

  private launchBlockers(
    c: Ctx,
    entry: AgentCatalogEntry,
    clientId: Id | null,
    toggleOn: boolean | null,
    needs: AgentConnectorNeed[],
    /** Il lavoro usa Meta: se no, che manchi non lo ferma. */
    meta: boolean,
  ): string[] {
    const out: string[] = [];
    if (c.role === 'viewer') out.push('Il tuo ruolo (Viewer) è di sola lettura.');
    if (entry.phase1 !== 'active') out.push(`${entry.name} è in arrivo: non è ancora attivo in Fase 1.`);
    if (clientId) {
      if (toggleOn === false) out.push(`${entry.name} è spento per questo cliente.`);
      if (!this.assigned(c, clientId) && c.role !== 'capo') out.push('Questo cliente non è assegnato a te.');
    }
    for (const n of needs)
      if (n.required && (n.light === 'grey' || n.light === 'red') && (meta || n.id !== 'meta-ads'))
        out.push(n.reason ?? `Manca ${n.name}.`);
    return out;
  }

  /** Una "run" non ancora nata: il job in coda, con lo stato `queued`. */
  private queuedRun(j: Job): Run {
    return {
      id: queuedRunId(j.id),
      workspaceId: j.workspaceId,
      agentSlug: j.agentSlug as string,
      clientId: j.clientId,
      automationId: j.automationId,
      chainRunId: null,
      jobId: j.id,
      status: 'queued',
      input: {},
      launchedBy: j.createdBy,
      deviceId: j.targetDeviceId,
      promptVersionId: null,
      modelUsage: [],
      costEstimatedEur: 0,
      costActualEur: null,
      score: null,
      attempts: 0,
      error: null,
      startedAt: null,
      finishedAt: null,
      durationMs: null,
      createdAt: j.createdAt,
    };
  }

  /** Le run tolte dalla lista (`hide_runs`, decisione 472): restano nel DB, solo la lista non le mostra. */
  private async visibleRuns(ws: Id, limit: number): Promise<Run[]> {
    const rows = await this.gw.select('runs', {
      where: [f.eq('workspace_id', ws), f.isNull('hidden_at')],
      order: [{ column: 'created_at', desc: true }],
      limit,
    });
    return parseRows(
      Run,
      rows,
      numerics('costEstimatedEur', 'costActualEur', 'score', 'attempts', 'durationMs'),
    );
  }

  private runViewOf(c: Ctx, run: Run, clients: Client[], devices: Device[]): RunView {
    return {
      run,
      agent: catalogOf(run.agentSlug) as AgentCatalogEntry,
      client: clients.find((x) => x.id === run.clientId) ?? null,
      launcherName: run.launchedBy ? this.nameOf(c, run.launchedBy) : 'Programmata',
      deviceName: devices.find((d) => d.id === run.deviceId)?.name ?? null,
      jobId: run.jobId,
      ...runControl(c.role, run, this.assigned(c, run.clientId), this.userId),
    };
  }

  private async runViews(ws: Id, c: Ctx, limit = 60): Promise<RunView[]> {
    const [runs, jobs, clients, devices] = await Promise.all([
      this.visibleRuns(ws, limit),
      this.queuedJobs(ws),
      this.store.clients.list(ws),
      this.devices(ws),
    ]);
    const viewOf = (run: Run): RunView => this.runViewOf(c, run, clients, devices);
    const queued = jobs
      .filter((j) => !j.runId && j.agentSlug && catalogOf(j.agentSlug))
      .map((j): RunView => viewOf(this.queuedRun(j)));
    return [...queued, ...runs.map(viewOf)].sort((a, b) => b.run.createdAt.localeCompare(a.run.createdAt));
  }

  async getAgentDetail(ws: Id, slug: string, clientId: Id | null): Promise<AgentDetail> {
    const c = await this.ctx(ws);
    const entry = catalogOf(slug);
    if (!entry) throw new DataError('not_found', 'Agente non trovato.');
    const [views, lights, toggles, overrides, accounts, prompt, station, settings] = await Promise.all([
      this.runViews(ws, c, 80),
      this.myLights(ws),
      clientId ? this.store.clients.listAgentToggles(clientId) : Promise.resolve([]),
      clientId ? this.store.clients.listAutomationOverrides(clientId) : Promise.resolve([]),
      clientId ? this.store.clientExtras.listAccounts(clientId) : Promise.resolve(null),
      this.store.agents.getActivePrompt(ws, slug),
      this.stationOf(ws, entry),
      this.store.workspaces.getSettings(ws),
    ]);
    const automationsOn = !!settings.automationsOnSince;
    const starting = await this.startingDraftsOf(ws, slug, clientId);
    const runs = views.filter((r) => r.run.agentSlug === slug);
    const real = runs.filter((r) => r.run.status !== 'queued');
    const agentOn = clientId ? (toggles.find((t) => t.agentSlug === slug)?.enabled ?? false) : null;
    const now = new Date();
    const automations = automationsOf(slug).map((automation) => {
      const o = clientId ? overrides.find((x) => x.automationId === automation.id) : null;
      const eff = clientId ? (agentOn ? (o ? o.enabled : automationDefault(automation)) : false) : null;
      const next =
        automation.trigger.type === 'schedule' &&
        automation.phase1 === 'active' &&
        automation.id !== PLAN_AUTOMATION &&
        (automationsOn || automation.builtin)
          ? nextFireOf(scheduleOf(automation.trigger, settings), now)
          : null;
      return {
        automation,
        enabledForClient: eff,
        lastRun: real.find((r) => r.run.automationId === automation.id)?.run ?? null,
        nextRunAt: next ? next.toISOString() : null,
        ...(starting.has(automation.id) ? { startingDrafts: starting.get(automation.id) } : {}),
      };
    });
    const scores = real.map((r) => r.run.score).filter((s): s is number => s != null);
    const usageMap = new Map<string, UsageRow>();
    for (const r of real)
      for (const u of r.run.modelUsage) {
        const tier = tierOf(u.model);
        const row = usageMap.get(tier) ?? {
          tier,
          runs: 0,
          inputTokens: 0,
          outputTokens: 0,
          durationMs: 0,
          costEur: 0,
          phases: [],
        };
        row.runs += 1;
        row.inputTokens += u.inputTokens;
        row.outputTokens += u.outputTokens;
        row.durationMs += u.durationMs;
        const [pi, po] = PRICE_EUR_PER_MTOK[tier];
        row.costEur += (u.inputTokens * pi + u.outputTokens * po) / 1_000_000;
        if (!row.phases.includes(u.phase)) row.phases.push(u.phase);
        usageMap.set(tier, row);
      }
    const o = optionsFor(slug);
    const needs = this.needs(entry, lights, accounts ? accounts.map((a) => a.service) : null);
    return {
      station,
      clientId,
      automations,
      optionsSchema: o.schema,
      optionValues: await this.agentOptions(ws, slug, clientId),
      runs: runs.slice(0, 12),
      prompt: prompt
        ? { version: `v${prompt.version}`, updatedAt: prompt.createdAt, text: prompt.body }
        : {
            version: '—',
            updatedAt: new Date().toISOString(),
            text: 'Nessun prompt installato per questo agente.',
          },
      score: {
        average: scores.length ? scores.reduce((a, b) => a + b, 0) / scores.length : null,
        count: scores.length,
      },
      usage: [...usageMap.values()],
      connectors: needs,
      // la pagina vale per tutti i lavori dell'agente: Meta la ferma solo se serve a ognuno
      launchBlockers: this.launchBlockers(
        c,
        entry,
        clientId,
        agentOn,
        needs,
        automationsOf(slug).every((a) => a.phase1 !== 'active' || this.usesMeta(entry, a.id)),
      ),
      canEditOptions: c.role !== 'viewer',
      canToggle: !!clientId && (c.role === 'capo' || (c.role === 'manager' && this.assigned(c, clientId))),
      automationsOn,
      clientPlansOn: settings.clientPlans,
    };
  }

  /** Per i lavori che partono da una bozza approvata: quelle che ci sono, per prima l'ultima (decisione 552). */
  private async startingDraftsOf(
    ws: Id,
    slug: string,
    clientId: Id | null,
  ): Promise<Map<string, StartingDraft[]>> {
    const out = new Map<string, StartingDraft[]>();
    if (!clientId) return out;
    await Promise.all(
      automationsOf(slug)
        .filter((a) => a.phase1 === 'active' && draftSources(a).length > 0)
        .map(async (a) => {
          const drafts = await startingDrafts(this.store, a, { workspaceId: ws, clientId });
          out.set(
            a.id,
            drafts.map((d) => ({ id: d.id, title: d.title, agentSlug: d.agentSlug, decidedAt: d.decidedAt })),
          );
        }),
    );
    return out;
  }

  async saveAgentOptions(ws: Id, slug: string, values: JsonObject, clientId?: Id | null): Promise<void> {
    const c = await this.ctx(ws);
    if (c.role === 'viewer')
      throw new DataError('forbidden', 'Il ruolo Viewer non può modificare le opzioni.');
    // solo agenti del catalogo (le opzioni stanno in `agent_options`, per workspace)
    if (!catalogOf(slug)) throw new DataError('not_found', 'Agente non trovato.');
    const pruned = pruneOptions(optionsFor(slug).schema, values);
    if (!clientId) await this.store.agents.setWorkspaceOptions(ws, slug, pruned);
    else {
      await this.clientOf(ws, clientId);
      if (!this.assigned(c, clientId) && c.role !== 'capo')
        throw new DataError('forbidden', 'Le opzioni di un cliente le cambia chi lavora su quel cliente.');
      await this.profiles().setAgentOptions(
        ws,
        clientId,
        slug,
        clientOptionsToSave(await this.workspaceOptions(ws, slug), pruned),
      );
    }
    this.emit(ws, 'agents');
  }

  private profiles() {
    return createClientProfileRepository(this.gw);
  }

  private async workspaceOptions(ws: Id, slug: string): Promise<JsonObject> {
    return (await this.store.agents.getWorkspaceOptions(ws, slug)) ?? optionsFor(slug).values;
  }

  /** Le opzioni con cui l'agente lavora: quelle dell'agenzia, con quelle proprie del cliente sopra (decisione 533). */
  private async agentOptions(ws: Id, slug: string, clientId: Id | null): Promise<JsonObject> {
    const base = await this.workspaceOptions(ws, slug);
    if (!clientId) return base;
    return mergeClientOptions(base, await this.profiles().agentOptions(clientId, slug));
  }

  private async clientOf(ws: Id, clientId: Id): Promise<Client> {
    const client = await this.store.clients.get(clientId);
    if (!client || client.workspaceId !== ws) throw new DataError('not_found', 'Cliente non trovato.');
    return client;
  }

  // ------------------------------------------------------------ Profilo del cliente (decisione 532)
  async getClientProfile(ws: Id, clientId: Id): Promise<ClientProfileView> {
    const c = await this.ctx(ws);
    const client = await this.clientOf(ws, clientId);
    return {
      clientId,
      brandVoice: client.brandVoice,
      services: client.services,
      priceList: client.priceList,
      competitors: client.competitors,
      offers: await this.profiles().offers(clientId),
      canEdit: c.role === 'capo' || (c.role === 'manager' && this.assigned(c, clientId)),
    };
  }

  async updateClientProfile(ws: Id, clientId: Id, patch: ClientProfilePatch): Promise<ClientProfileView> {
    const c = await this.ctx(ws);
    const client = await this.clientOf(ws, clientId);
    if (!(c.role === 'capo' || (c.role === 'manager' && this.assigned(c, clientId))))
      throw new DataError('forbidden', 'Il profilo lo cambia il Capo o il Manager del cliente.');
    const changed = await writeClientProfile({ gw: this.gw }, clientId, patch);
    if (changed.length > 0) {
      await this.log(
        ws,
        clientId,
        'client.profile_updated',
        `${await this.myName(ws)} ha aggiornato il profilo di ${client.name}: ${changed.join(', ')}`,
        { type: 'client', id: clientId },
      );
      this.emit(ws, 'clients', 'activity');
    }
    return this.getClientProfile(ws, clientId);
  }

  /** Nome, settore, sito, note e stato (decisione 542). L'indirizzo della scheda resta quello di prima. */
  async updateClient(ws: Id, clientId: Id, patch: ClientDetailsPatch): Promise<void> {
    const c = await this.ctx(ws);
    const client = await this.clientOf(ws, clientId);
    if (!(c.role === 'capo' || (c.role === 'manager' && this.assigned(c, clientId))))
      throw new DataError('forbidden', 'I dati del cliente li cambia il Capo o il Manager del cliente.');
    if (patch.sectorId && !(await this.listSectors(ws)).some((s) => s.id === patch.sectorId))
      throw new DataError('invalid', 'Settore non trovato in questo workspace.');
    const changed = await writeClientDetails({ gw: this.gw, store: this.store }, clientId, patch);
    if (changed.length === 0) return;
    await this.log(
      ws,
      clientId,
      'client.updated',
      `${await this.myName(ws)} ha aggiornato ${client.name}: ${changed.join(', ')}`,
      { type: 'client', id: clientId },
    );
    // il nome del cliente è anche il titolo del suo canale di chat
    this.emit(ws, 'clients', 'agents', 'activity', 'chat');
  }

  async launchAgent(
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
    const c = await this.ctx(ws);
    const me = this.me();
    const entry = catalogOf(input.agentSlug);
    if (!entry) throw new DataError('not_found', 'Agente non trovato.');
    const [lights, toggles, accounts] = await Promise.all([
      this.myLights(ws),
      input.clientId ? this.store.clients.listAgentToggles(input.clientId) : Promise.resolve([]),
      input.clientId ? this.store.clientExtras.listAccounts(input.clientId) : Promise.resolve(null),
    ]);
    // Senza un'automazione indicata: la prima a richiesta, o la prima attiva che prepara una bozza o un'azione.
    const automationId =
      input.automationId ?? defaultJob(automationsOf(entry.slug).map((automation) => ({ automation })));
    if (automationId === PLAN_AUTOMATION && !input.clientId)
      throw new DataError('blocked', PLAN_NEEDS_CLIENT);
    const meta = this.usesMeta(entry, automationId);
    const needs = this.needs(entry, lights, accounts ? accounts.map((a) => a.service) : null);
    const toggleOn = input.clientId
      ? (toggles.find((t) => t.agentSlug === entry.slug)?.enabled ?? false)
      : null;
    const blockers = [
      ...this.launchBlockers(c, entry, input.clientId, toggleOn, needs, meta),
      ...(meta ? metaAccountBlockers(entry, accounts) : []),
    ];
    if (blockers.length) throw new DataError('blocked', blockers[0] as string);
    const opt = optionsFor(entry.slug);
    const saved = await this.agentOptions(ws, entry.slug, input.clientId);
    const errs = Object.values(validateOptions(opt.schema, saved));
    if (errs.length) throw new DataError('invalid', `Opzioni non valide: ${errs[0]}`);

    if (input.sourceDraftId) {
      const automation = automationsOf(entry.slug).find((a) => a.id === automationId);
      const from = await this.store.drafts.get(input.sourceDraftId);
      if (!automation || !canStartFrom(automation, from, { workspaceId: ws, clientId: input.clientId }))
        throw new DataError('invalid', 'Questo lavoro non può partire da quella bozza: scegline un’altra.');
    }
    // «il piano di marzo» scritto a parole vale come il mese scelto nel menu
    const month =
      input.month ??
      (automationId === PLAN_AUTOMATION ? monthFromText(input.instructions, new Date()) : null);
    // Il job lo prende il computer di chi lancia: la run porta il suo nome, come richiedono le RLS di `runs`.
    const device = await this.myDevice(ws);
    const launch = await this.rt.launcher(me).launch(
      {
        workspaceId: ws,
        agentSlug: entry.slug,
        clientId: input.clientId,
        automationId,
        options: month ? { ...saved, mese: month } : saved,
        ...(input.instructions?.trim() ? { instructions: input.instructions.trim() } : {}),
        ...(input.sourceDraftId !== undefined ? { sourceDraftId: input.sourceDraftId } : {}),
        targetDeviceId: device?.id ?? null,
      },
      me,
    );
    this.emit(ws, 'agents', 'runs');
    return launch;
  }

  // ------------------------------------------------------------ Approvazioni
  private async feedbackRows(ws: Id): Promise<Feedback[]> {
    return parseRows(
      Feedback,
      await this.gw.select('feedback', { where: [f.eq('workspace_id', ws)] }),
      numerics('value'),
    );
  }

  private draftView(
    d: Draft,
    c: Ctx,
    extra: {
      clients: Client[];
      votes: Feedback[];
      spend: { capEur: number; spentMonthEur: number } | null;
      timeZone: string;
      executionJobs: ReadonlyMap<Id, ExecutionJob>;
      canGenerate: boolean;
    },
  ): DraftView {
    const agent = catalogOf(d.agentSlug) as AgentCatalogEntry;
    const canDecide = canDecideDraft(c.role, d, this.assigned(c, d.clientId));
    const lockedByOther =
      !!d.lockedBy &&
      d.lockedBy !== this.userId &&
      !!d.lockedUntil &&
      new Date(d.lockedUntil).getTime() > Date.now();
    let reason: string | null = null;
    if (!canDecide) {
      if (c.role === 'viewer') reason = 'Il ruolo Viewer è di sola lettura.';
      else if (c.role === 'operatore') reason = 'Gli Operatori preparano le bozze ma non le approvano.';
      else if (d.requiresCapo)
        reason =
          d.level === 'spend'
            ? 'Le spese le approva solo il Capo.'
            : 'Le pubblicazioni le approva solo il Capo.';
      else reason = 'Il cliente non è assegnato a te.';
    }
    const action = this.rt.manifests.get(d.agentSlug)?.manifest.actions.find((a) => a.id === d.actionId);
    // connettore, browser o generazione dei file: ci pensa il computer dopo l'ok; altrimenti passi a mano (decisioni
    // 477 e 554). Un'azione senza vie dichiarate la fa da sola soltanto la demo, se ha un gestore finto.
    const declared = draftExecutionMode(action, d);
    const executionMode: NonNullable<DraftView['executionMode']> =
      declared === 'simulated' && !this.rt.hasHandler(d.agentSlug, d.actionId) ? 'manual' : declared;
    const job = extra.executionJobs.get(d.id) ?? null;
    // nella demo connettori e browser rispondono subito, senza un lavoro in coda: conta solo un esito andato male
    const execution =
      this.rt.simulated && executionMode !== 'generate' && !job && d.status !== 'failed'
        ? null
        : executionOf(d, executionMode, job, Date.now());
    const stuck = execution?.state === 'failed' || execution?.state === 'not_started';
    // foto e video del cliente li prepara il computer: niente MuAPI, niente da pagare (decisione 565)
    const generatesPaid = executionMode === 'generate' && draftNeedsMedia(action, d);
    let spend: DraftView['spend'] = null;
    if (d.level === 'spend' && extra.spend && (executionMode !== 'generate' || generatesPaid)) {
      // anteprima coerente con il gate che deciderà all'esecuzione: tipo di spesa dall'unità dell'azione (i video
      // chiedono sempre conferma) e stima "non stimabile" se il listino non conosce il modello del payload
      const unit = action?.cost?.unit;
      const kind = unit === 'video_second' ? 'video' : unit === 'character' ? 'speech' : 'image';
      const unknown =
        !action ||
        checkDraftSemantics(action, d.payload, {
          stage: 'approvazione',
          estimatedCostEur: d.estimatedCostEur,
          pricer: listinoSpendPricer,
        }).costUnknown;
      const dec = costsSpendPolicy.decide({
        kind,
        estimatedEur: unknown ? null : d.estimatedCostEur,
        unverified: true,
        workspaceCapEur: extra.spend.capEur,
        spentThisMonthEur: extra.spend.spentMonthEur,
      });
      spend = { ...extra.spend, mode: dec.mode, reasons: dec.reasons };
    }
    // SMS (decisione 534): chi approva vede segmenti e stima, e il suo ok vale come conferma della spesa
    const sms = draftSms(d);
    let messageCost: DraftView['messageCost'] = null;
    let startsWhen: string | null = null;
    if (sms) {
      // di sera, o prima dell'ora scritta nella bozza, il computer lo tiene in coda (decisione 577); la demo manda subito
      const now = new Date();
      const at =
        this.rt.simulated || d.status === 'executed' || d.status === 'rejected'
          ? null
          : smsSendAt(d.payload, now, extra.timeZone);
      startsWhen = at && whenInWords(at, now, extra.timeZone);
      const est = estimateCost({ service: 'ghl', model: 'sms', kind: 'message', count: sms.segments });
      messageCost = { segments: sms.segments, eur: est.costEur, unverified: est.needsVerification };
      if (extra.spend) {
        const dec = costsSpendPolicy.decide({
          kind: 'message',
          estimatedEur: est.costEur,
          unverified: est.needsVerification,
          workspaceCapEur: extra.spend.capEur,
          spentThisMonthEur: extra.spend.spentMonthEur,
        });
        spend = {
          ...extra.spend,
          mode: dec.mode,
          reasons: [
            `Invio di SMS: ${smsCostText(messageCost)}.`,
            ...(startsWhen && d.status === 'pending' ? [`Se approvi adesso parte ${startsWhen}.`] : []),
            ...dec.reasons,
          ],
        };
      }
    }
    return {
      messageCost,
      startsWhen,
      draft: { ...d, title: socialPostTitle(d) },
      agent,
      client: extra.clients.find((x) => x.id === d.clientId) ?? null,
      producedBy: d.createdBy ? this.nameOf(c, d.createdBy) : agent.name,
      decidedByName: d.decidedBy ? this.nameOf(c, d.decidedBy) : null,
      lockedByName: lockedByOther ? this.nameOf(c, d.lockedBy) : null,
      lockedByOther,
      canDecide,
      cannotDecideReason: reason,
      vote: extra.votes.find((v) => v.draftId === d.id && v.givenBy === this.userId)?.value ?? null,
      spend,
      executionMode,
      canMarkDone:
        canDecide &&
        (stuck ||
          (executionMode === 'manual' &&
            (d.status === 'approved' || d.status === 'edited' || d.status === 'failed'))),
      execution,
      canRetry: canDecide && canRetryExecution(d, execution),
      canConfirmOutcome: c.role === 'capo' && execution?.state === 'unverified',
      ...(generatesPaid && !extra.canGenerate ? { needsMuapi: true } : {}),
      ...draftDeleteCheck(c.role, d, this.assigned(c, d.clientId), new Date()),
    };
  }

  private async draftExtra(ws: Id) {
    const [clients, feedback, settings, executionJobs, devices] = await Promise.all([
      this.store.clients.list(ws),
      this.feedbackRows(ws),
      this.store.workspaces.getSettings(ws),
      this.executionJobs(ws),
      this.devices(ws),
    ]);
    const spentMonthEur = await this.store.costs.monthTotalEur(ws, romeMonth(new Date()));
    return {
      clients,
      votes: feedback.filter((x) => x.type === 'vote'),
      spend: { capEur: settings.monthlySpendCapEur, spentMonthEur },
      timeZone: settings.timezone,
      executionJobs,
      // il lavoro lo prende un computer di chi approva: nella demo quello finto sa sempre generare
      canGenerate:
        this.rt.simulated ||
        devices.some((x) => x.userId === this.userId && x.capabilities.includes(MEDIA_CAPABILITY)),
    };
  }

  /** L'ultimo lavoro di esecuzione di ogni bozza approvata (chiave `execute:<id>`, poi `execute:<id>:<n>`). */
  private async executionJobs(ws: Id): Promise<Map<Id, ExecutionJob>> {
    const rows = await this.gw.select('job_queue', {
      columns: ['dedupe_key', 'status', 'last_error'],
      where: [f.eq('workspace_id', ws), f.prefix('dedupe_key', 'execute:')],
      order: [{ column: 'created_at', desc: true }],
      limit: 500,
    });
    const last = new Map<Id, ExecutionJob>();
    for (const r of rows) {
      const id = String(r.dedupe_key).split(':')[1] as Id;
      if (!last.has(id))
        last.set(id, { status: String(r.status), error: (r.last_error as string | null) ?? null });
    }
    return last;
  }

  async listDrafts(ws: Id): Promise<DraftView[]> {
    const c = await this.ctx(ws);
    const [drafts, extra] = await Promise.all([this.store.drafts.list(ws), this.draftExtra(ws)]);
    // un dato in più per chi decide: se non si legge, le bozze si vedono lo stesso
    const next = await this.scheduler()
      .followUps(
        ws,
        drafts.filter((d) => d.status === 'pending'),
      )
      .catch(() => new Map<Id, DraftFollowUp[]>());
    const order = { pending: 0, edited: 1, approved: 1, failed: 1, rejected: 2, executed: 2 } as const;
    return drafts
      .map((d) => {
        const followUps = next.get(d.id);
        return { ...this.draftView(d, c, extra), ...(followUps ? { followUps } : {}) };
      })
      .sort(
        (a, b) =>
          order[a.draft.status] - order[b.draft.status] || b.draft.createdAt.localeCompare(a.draft.createdAt),
      );
  }

  decideDraft(ws: Id, draftId: Id, decision: DraftDecision): Promise<DraftView> {
    // in serie per bozza: due approvazioni contemporanee non scrivono due feedback e due voci nel feed
    return this.rt.serial(`draft:${draftId}`, () => this.decideDraftNow(ws, draftId, decision));
  }

  private async decideDraftNow(ws: Id, draftId: Id, decision: DraftDecision): Promise<DraftView> {
    const c = await this.ctx(ws);
    const me = this.me();
    const d0 = await this.store.drafts.get(draftId);
    if (!d0 || d0.workspaceId !== ws) throw new DataError('not_found', 'Bozza non trovata.');
    const extra = await this.draftExtra(ws);
    const v = this.draftView(d0, c, extra);
    if (!v.canDecide)
      throw new DataError('forbidden', v.cannotDecideReason ?? 'Non puoi decidere questa bozza.');
    if (d0.status !== 'pending') throw new DataError('conflict', 'Questa bozza è già stata decisa.');
    if (v.lockedByOther) throw new DataError('conflict', `${v.lockedByName} sta modificando questa bozza.`);
    if (decision.action === 'edit')
      decision = { ...decision, payload: this.alignedEdit(d0.payload, decision.payload) };
    // Ciò che si approva davvero: con «modifica e approva» è il contenuto nuovo, non quello della scheda aperta. Da qui
    // vengono il costo da confermare e il modo in cui la bozza si esegue.
    const next =
      decision.action === 'edit'
        ? this.draftView(
            {
              ...d0,
              payload: reconcileEditedPayload(d0.payload, decision.payload).payload as Draft['payload'],
            },
            c,
            extra,
          )
        : v;
    const confirmSpend =
      decision.action !== 'reject' &&
      this.confirmedSms(c, next, decision.confirmCost, decision.action === 'edit');
    if (decision.action === 'reject' && !decision.reason.trim())
      throw new DataError('invalid', 'Il rifiuto richiede un motivo: serve ad Alfred per imparare.');
    if (decision.action !== 'reject' && d0.actionId === EDITORIAL_PLAN_ACTION) {
      const problem = await editorialPlanProblem(this.store, next.draft);
      if (problem) throw new DataError('invalid', `Questo piano non si può approvare: ${problem}.`);
    }

    let d: Draft;
    let verb = 'approvato';
    let fb: 'approved_first_try' | 'edited' | 'rejected' = 'approved_first_try';
    // `decideDraft` del core: schema dell'azione, controlli di contenuto (tetto di spesa, stima salvata, conteggi,
    // ribilanciamento) e pacchetto collegato, con il listino; il rifiuto passa sempre
    const decide = (input: Parameters<HqStore['drafts']['decide']>[1]) =>
      decideDraft(
        { store: this.store, agents: this.rt.manifests, spendPricer: listinoSpendPricer },
        draftId,
        input,
      );
    if (decision.action === 'approve') {
      d = await decide({ status: 'approved' });
      // una modifica salvata prima (senza approvare) resta un segnale di apprendimento: la versione approvata non è quella dell'agente
      if (d.originalPayload != null && d.diff) {
        fb = 'edited';
        verb = 'approvato (con la modifica salvata)';
      }
    } else if (decision.action === 'reject') {
      d = await decide({ status: 'rejected', reason: decision.reason.trim() });
      verb = 'rifiutato';
      fb = 'rejected';
    } else {
      // il diff unificato lo calcola il DataStore
      d = await decide({
        status: 'edited',
        payload: decision.payload as Draft['payload'],
      });
      verb = 'modificato e approvato';
      fb = 'edited';
    }
    await this.store.learning.addFeedback({
      workspaceId: ws,
      runId: d.runId,
      draftId: d.id,
      type: fb,
      value: null,
      diff: d.diff,
      reason: d.decisionReason,
      kpi: null,
      givenBy: me,
    });
    // Il bus racconta la decisione (la chat della squadra scrive "approvata" o "rifiutata"): fino a qui nessuno la pubblicava.
    const ref = { draftId: d.id, runId: d.runId, agentSlug: d.agentSlug, clientId: d.clientId };
    const actor = { type: 'person', userId: me } as const;
    const decided =
      d.status === 'rejected'
        ? makeEvent('draft.rejected', ws, actor, { ...ref, decidedBy: me, reason: d.decisionReason ?? '' })
        : makeEvent('draft.approved', ws, actor, { ...ref, decidedBy: me, edited: fb === 'edited' });
    try {
      await this.rt.publish(decided);
    } catch {
      /* il racconto in chat non blocca la decisione, già salvata */
    }
    const agent = catalogOf(d.agentSlug);
    await this.log(
      ws,
      d.clientId,
      `draft.${d.status}`,
      `${await this.myName(ws)} ha ${verb} la bozza di ${agent?.name}: ${d.title}`,
      { type: 'draft', id: d.id },
    );
    await this.socialStep(ws, d, () => afterSocialDecision(this.socialDeps(), d));
    // chi ha segnato il sì del cliente può non avere un computer HQ: chi approva la spesa cerca gli account che mancano
    if (
      d.status !== 'rejected' &&
      d.clientId &&
      (d.actionId === SOCIAL_VISUALS_ACTION || d.actionId === SOCIAL_REEL_ACTION)
    )
      await this.findSocialAccounts(d.clientId);
    if (d.status !== 'rejected')
      await this.startAfter(ws, decided, `Dopo l’ok a «${d.title}»`, { type: 'draft', id: d.id });
    // Piano di Zeno approvato: i passi partono da soli, uno dopo l'altro (decisione 463). Se non parte, la decisione resta
    // salvata e il feed dice perché: «Fai partire il piano» lo riprova.
    if (d.status !== 'rejected' && isZenoPlan(d)) {
      try {
        await this.startPlanNow(ws, d.id, 0);
      } catch (e) {
        await this.log(
          ws,
          d.clientId,
          'plan.not_started',
          `Il piano "${d.title}" non è partito: ${e instanceof Error ? e.message : String(e)}`,
          { type: 'draft', id: d.id },
        );
      }
    }
    // Esecuzione dopo l'ok: la decisione è già salvata, un errore qui va nel feed e la bozza offre «Riprova»
    if (d.status !== 'rejected')
      try {
        await this.execute(ws, d, next.executionMode, confirmSpend, next.startsWhen);
      } catch (e) {
        await this.log(
          ws,
          d.clientId,
          'draft.execution_failed',
          `Esecuzione non partita per "${d.title}": ${e instanceof Error ? e.message : String(e)}`,
          { type: 'draft', id: d.id },
        );
      }
    this.emit(ws, 'drafts', 'agents', 'wall', 'activity', 'memory', 'clients');
    return this.freshView(ws, c, draftId);
  }

  private async freshView(ws: Id, c: Ctx, draftId: Id): Promise<DraftView> {
    return this.draftView((await this.store.drafts.get(draftId)) as Draft, c, await this.draftExtra(ws));
  }

  /** La bozza su cui agire dopo la decisione, solo per chi può deciderla. */
  private async decidable(ws: Id, draftId: Id): Promise<{ c: Ctx; d: Draft; v: DraftView }> {
    const c = await this.ctx(ws);
    const d = await this.store.drafts.get(draftId);
    if (!d || d.workspaceId !== ws) throw new DataError('not_found', 'Bozza non trovata.');
    const v = this.draftView(d, c, await this.draftExtra(ws));
    if (!v.canDecide)
      throw new DataError('forbidden', v.cannotDecideReason ?? 'Non puoi decidere questa bozza.');
    return { c, d, v };
  }

  /**
   * SMS che partirà davvero: senza la conferma del Capo la run verrebbe rifiutata, quindi si chiede prima. Il Capo
   * conferma un costo preciso: se quello di adesso è più alto lo deve rivedere (decisione 539). `true` = confermato.
   */
  private confirmedSms(c: Ctx, v: DraftView, seen: SeenMessageCost | undefined, edited = false): boolean {
    const cost = v.executionMode === 'mcp' ? v.messageCost : null;
    if (this.rt.simulated || !cost) return false;
    const covered = smsCostCovered(cost, seen);
    if (c.role === 'capo' && !covered && (seen || v.spend?.mode === 'confirm'))
      throw new DataError(
        'conflict',
        edited
          ? `Con questa modifica l’invio costa ${smsCostText(cost)}: non è il costo che hai visto. Salva la modifica senza approvare, controlla il costo e poi approva.`
          : seen
            ? `Il costo è cambiato da quando hai aperto la bozza: ora ${smsCostText(cost)}. Controllala e approva di nuovo.`
            : `Questa bozza invia SMS a pagamento (${smsCostText(cost)}). Approvala dall’app, dove confermi il costo.`,
      );
    const confirmed = covered && c.role === 'capo';
    if (!confirmed && v.spend?.mode === 'confirm')
      throw new DataError(
        'forbidden',
        'Questa bozza invia SMS a pagamento: la approva il Capo, che conferma il costo.',
      );
    return confirmed;
  }

  /**
   * Fa partire l'azione approvata: in coda per un computer di chi ha dato l'ok (decisione 477), dove il runner la esegue
   * con la guardia, una volta sola. Nella demo connettori e browser hanno un gestore finto che risponde subito; i file
   * da generare passano dalla coda anche lì.
   */
  private async execute(
    ws: Id,
    d: Draft,
    mode: DraftView['executionMode'],
    confirmSpend: boolean,
    startsWhen: string | null = null,
  ): Promise<void> {
    if (!runsByItself(mode) || (this.rt.simulated && mode !== 'generate')) {
      // un post senza account collegati lo pubblica una persona, anche nella demo
      if (mode === 'manual' && d.actionId === SOCIAL_POST_ACTION) return;
      if (!this.rt.hasHandler(d.agentSlug, d.actionId)) return;
      await this.rt.executeDraft(d.id, this.me());
      await this.socialStep(ws, d, () => afterSocialExecution(this.socialDeps(), d.id));
      return;
    }
    if (!this.store.drafts.enqueueExecution) throw new Error('esecuzione non disponibile su questo server');
    const action = this.rt.manifests.get(d.agentSlug)?.manifest.actions.find((a) => a.id === d.actionId);
    const caps = executionCapabilities(action, mode, d);
    const paid = mode !== 'generate' || draftNeedsMedia(action, d);
    // la conferma di spesa non sta nei contratti del repository: si chiama la RPC direttamente
    if (confirmSpend)
      await this.gw.rpc(
        'enqueue_draft_execution',
        { p_draft_id: d.id, p_capabilities: caps, p_confirm_spend: true },
        'scalar',
        { casts: { p_draft_id: 'uuid', p_capabilities: 'text[]', p_confirm_spend: 'boolean' } },
      );
    else await this.store.drafts.enqueueExecution(d.id, caps);
    const how = {
      mcp: startsWhen
        ? `Parte ${startsWhen}, dal tuo computer se è acceso.`
        : 'La fa il tuo computer appena è acceso, con il connettore.',
      browser: 'La fa il tuo computer appena è acceso, con il browser.',
      generate: paid
        ? 'I file li genera il tuo computer con MuAPI appena è acceso, poi vanno su Drive.'
        : 'I file li prepara il tuo computer appena è acceso, con le foto e i video del cliente: nessuna spesa.',
    }[mode];
    await this.log(ws, d.clientId, 'draft.execution_queued', `Esecuzione in coda: "${d.title}". ${how}`, {
      type: 'draft',
      id: d.id,
    });
  }

  /** «Riprova» (decisione 560): non è partita o non è riuscita, e chi può approvarla la fa ripartire. */
  retryDraft(ws: Id, draftId: Id, confirmCost?: SeenMessageCost | null): Promise<DraftView> {
    return this.rt.serial(`draft:${draftId}`, async () => {
      const { c, d, v } = await this.decidable(ws, draftId);
      if (v.execution?.state === 'unverified') throw new DataError('conflict', CHECK_FIRST);
      if (!v.canRetry)
        throw new DataError(
          'conflict',
          v.execution?.state === 'failed'
            ? 'I tentativi per questa bozza sono finiti: serve una bozza nuova.'
            : 'Questa bozza non è da riprovare.',
        );
      await this.execute(
        ws,
        d,
        v.executionMode,
        this.confirmedSms(c, v, confirmCost ?? undefined),
        v.startsWhen,
      );
      this.emit(ws, 'drafts', 'agents', 'wall', 'activity');
      return this.freshView(ws, c, draftId);
    });
  }

  /**
   * Non si sapeva se era avvenuta e il Capo ha controllato sul servizio (decisione 560): «avvenuta» chiude la bozza e fa
   * partire ciò che la aspettava, «non avvenuta» la riapre a «Riprova».
   */
  confirmDraftOutcome(ws: Id, draftId: Id, outcome: 'executed' | 'not_executed'): Promise<DraftView> {
    return this.rt.serial(`draft:${draftId}`, async () => {
      const { c, d, v } = await this.decidable(ws, draftId);
      if (c.role !== 'capo') throw new DataError('forbidden', 'Com’è andata lo può dire solo il Capo.');
      if (!v.canConfirmOutcome) throw new DataError('conflict', 'L’esito di questa bozza è già noto.');
      const yes = outcome === 'executed';
      // le immagini incerte ci sono, ma altre non sono mai partite: si chiudono solo quelle, il resto torna a «Riprova»
      const results = mediaResultsOf(d.executionResult);
      const partial = yes && mediaStillToDo(results).length > 0;
      const done = await this.store.drafts.confirmExecutionOutcome(draftId, partial ? 'partial' : outcome);
      if (partial) {
        await this.log(
          ws,
          d.clientId,
          'draft.execution_failed',
          `${await this.myName(ws)} ha controllato: per "${d.title}" i file incerti ci sono, gli altri si possono rifare.`,
          { type: 'draft', id: d.id },
        );
        const doubt = results.filter((r) => r.stato === 'da-verificare' && !r.pagata);
        await this.recordSpend(ws, done, new Set(doubt.map((r) => r.id)));
        await this.socialStep(ws, d, () => afterSocialExecution(this.socialDeps(), d.id));
        this.emit(ws, 'drafts', 'agents', 'wall', 'activity');
        return this.freshView(ws, c, draftId);
      }
      await this.log(
        ws,
        d.clientId,
        yes ? 'draft.executed' : 'draft.execution_failed',
        `${await this.myName(ws)} ha controllato: "${d.title}" ${yes ? 'è andata a buon fine' : 'non è avvenuta, si può riprovare'}.`,
        { type: 'draft', id: d.id },
      );
      if (yes) await this.afterDoneByPerson(ws, done, d.executionResult);
      this.emit(ws, 'drafts', 'agents', 'wall', 'activity');
      return this.freshView(ws, c, draftId);
    });
  }

  /**
   * Una persona ha detto che l'azione è fatta: la spesa che il computer non aveva ancora registrato entra nei costi, e i
   * lavori che la aspettavano partono come dopo un'esecuzione riuscita (decisione 554).
   */
  private async afterDoneByPerson(ws: Id, d: Draft, before: unknown): Promise<void> {
    const paid = new Set(mediaResultsOf(before).flatMap((r) => (r.pagata ? [r.id] : [])));
    const plan = mediaPlanOf(d.actionId, d.payload);
    await this.recordSpend(ws, d, plan && new Set(plan.items.flatMap((i) => (paid.has(i.id) ? [] : [i.id]))));
    const ref = { draftId: d.id, runId: d.runId, agentSlug: d.agentSlug, clientId: d.clientId };
    await this.startAfter(
      ws,
      makeEvent(
        'draft.executed',
        ws,
        { type: 'person', userId: this.me() },
        { ...ref, ok: true, driveLinks: [] },
      ),
      `Con «${d.title}» fatta`,
      { type: 'draft', id: d.id },
    );
    await this.socialStep(ws, d, () => afterSocialExecution(this.socialDeps(), d.id));
  }

  // ------------------------------------------------------------ Il social del mese (decisioni 564 e 566)
  private socialDeps(): SocialMonthDeps {
    return { store: this.store, userId: this.me() };
  }

  /** Il social va avanti da sé dopo una decisione o un esito. Un errore qui non annulla ciò che la persona ha fatto. */
  private async socialStep(ws: Id, d: Draft, step: () => Promise<SocialStep>): Promise<void> {
    const subject = { type: 'draft', id: d.id } as const;
    try {
      const r = await step();
      if (r?.kind === 'posts') await this.announce(r.created);
      else if (r?.kind === 'plan')
        await this.log(
          ws,
          d.clientId,
          'social.plan_to_client',
          `Il piano di ${monthName(r.plan.period)} è pronto per il cliente: il messaggio da mandargli è nella sua scheda, sezione Social.`,
          subject,
        );
      else if (r?.kind === 'plan_refused')
        await this.log(ws, d.clientId, 'social.blocked', `«${d.title}» non va avanti: ${r.reason}.`, subject);
    } catch (e) {
      await this.log(
        ws,
        d.clientId,
        'social.blocked',
        `Il social si è fermato dopo «${d.title}»: ${e instanceof Error ? e.message : String(e)}. Si riprende dalla scheda del cliente, sezione Social.`,
        subject,
      );
    }
  }

  private announce(created: readonly Draft[]): Promise<void> {
    return announcePosts({ store: this.store, bus: { publish: (e) => this.rt.publish(e) } }, created);
  }

  private canLead(c: Ctx, clientId: Id): boolean {
    return c.role === 'capo' || (c.role === 'manager' && this.assigned(c, clientId));
  }

  /** Il calendario del cliente, un mese per volta: dal più lontano a quello passato da poco. */
  async getSocialMonths(ws: Id, clientId: Id): Promise<SocialMonthsView> {
    const c = await this.ctx(ws);
    await this.clientOf(ws, clientId);
    const [by, plans, devices] = await Promise.all([
      this.socialMonthsBy(ws, c, [clientId]),
      this.clientPlans(ws, clientId),
      this.devices(ws),
    ]);
    return this.socialView(c, clientId, by, plans, devices);
  }

  /** I piani editoriali di tutti i clienti insieme, per la pagina «Piani» (decisione 588). */
  async listSocialPlans(ws: Id): Promise<ClientSocialPlans[]> {
    const c = await this.ctx(ws);
    const clients = (await this.store.clients.list(ws)).filter((x) => x.status !== 'archived');
    const [by, plans, devices, toggles] = await Promise.all([
      this.socialMonthsBy(
        ws,
        c,
        clients.map((x) => x.id),
      ),
      this.clientPlans(ws),
      this.devices(ws),
      this.gw.select('client_agents', {
        columns: ['client_id', 'agent_slug'],
        where: [
          f.eq('workspace_id', ws),
          f.eq('enabled', true),
          f.in(
            'agent_slug',
            [PLAN_AUTOMATION, REEL_AUTOMATION].map((a) => a.split('.')[0]),
          ),
        ],
      }),
    ]);
    return clients.map((client) => ({
      client: { id: client.id, slug: client.slug, name: client.name, website: client.website },
      social: this.socialView(c, client.id, by, plans, devices),
      agentsOn: toggles.filter((t) => t.client_id === client.id).map((t) => String(t.agent_slug)),
      canTurnOn: this.canLead(c, client.id),
    }));
  }

  private socialView(
    c: Ctx,
    clientId: Id,
    by: Map<Id, { months: SocialMonth[]; accounts: ClientAccount[] }>,
    plans: Map<Id, ClientPlan>,
    devices: Device[],
  ): SocialMonthsView {
    return {
      months: by.get(clientId)?.months ?? [],
      accounts: by.get(clientId)?.accounts ?? [],
      next: plans.get(clientId) ?? null,
      computerOn: devices.some((d) => this.isOnline(d)),
      canLead: this.canLead(c, clientId),
      canPublish: c.role === 'capo',
      canPrepare: this.canLead(c, clientId) || (c.role === 'operatore' && this.assigned(c, clientId)),
    };
  }

  private async socialMonths(ws: Id, c: Ctx, clientId: Id): Promise<{ months: SocialMonth[] }> {
    return (await this.socialMonthsBy(ws, c, [clientId])).get(clientId) ?? { months: [] };
  }

  /**
   * I mesi di uno o più clienti. Piani, account, lavori in coda, versioni e post si leggono una volta per tutti; le
   * bozze solo per chi ha davvero un piano.
   */
  private async socialMonthsBy(ws: Id, c: Ctx, clientIds: readonly Id[]) {
    const only = clientIds.length === 1 ? clientIds[0] : undefined;
    const calendar = createSocialCalendarReader(this.gw);
    const [rows, proposals, extra, settings] = await Promise.all([
      calendar.rows({ workspaceId: ws, ...(only ? { clientId: only } : {}) }),
      this.store.drafts.list(ws, {
        actionId: EDITORIAL_PLAN_ACTION,
        status: ['pending'],
        ...(only ? { clientId: only } : {}),
      }),
      this.draftExtra(ws),
      this.store.workspaces.getSettings(ws),
    ]);
    const now = new Date();
    const last = romeMonth(new Date(now.getTime() - 45 * 86_400_000));
    const asked = clientIds.map((clientId) => {
      const plans = rows.plans.filter((p) => p.clientId === clientId);
      const accounts = rows.accounts.filter((a) => a.clientId === clientId);
      const linked = socialAccountsFrom(accounts);
      // il piano si scrive per un mese preciso: gli altri mesi non sono «al lavoro»
      const writing = new Set<string>();
      const taken = new Set<string>();
      const working = new Set<string>();
      for (const j of rows.jobs.filter((x) => x.clientId === clientId)) {
        if (j.automationId !== PLAN_AUTOMATION) working.add(j.automationId);
        else {
          const { mese, socialPlanId } = j.options;
          const period =
            typeof mese === 'string'
              ? mese
              : (plans.find((x) => x.id === socialPlanId)?.period ??
                defaultSocialPeriod(now, settings.timezone));
          writing.add(period);
          if (!j.queued) taken.add(period);
        }
      }
      // un mese può avere una proposta da approvare e nessun piano ancora salvato
      const proposed = proposals.flatMap((d) => {
        const month = (d.payload as { mese?: unknown } | null)?.mese;
        return d.clientId === clientId && typeof month === 'string' ? [month] : [];
      });
      const periods = [...new Set([...plans.map((p) => p.period), ...proposed, ...writing])]
        .filter((p) => /^\d{4}-\d{2}$/.test(p) && p >= last)
        .sort()
        .map((period) => ({ period, plan: plans.find((p) => p.period === period) ?? null }));
      return { clientId, accounts, linked, writing, taken, working, periods };
    });
    const [{ versions, posts }, drafts] = await Promise.all([
      calendar.content(asked.flatMap((a) => a.periods.flatMap(({ plan }) => (plan ? [plan.id] : [])))),
      Promise.all(
        asked.map((a) =>
          a.periods.length > 0 ? this.store.drafts.list(ws, { clientId: a.clientId }) : ([] as Draft[]),
        ),
      ),
    ]);
    return new Map(
      asked.map((a, i) => {
        const months = a.periods.map(({ period, plan }) =>
          socialMonth({
            plan,
            period,
            items: (plan && versions.get(plan.id)?.items) ?? [],
            drafts: drafts[i] ?? [],
            posts: plan ? posts.filter((p) => p.planId === plan.id) : [],
            accounts: a.linked,
            progress: (d) => this.draftView(d, c, extra).execution ?? null,
            working: a.writing.has(period) ? new Set([...a.working, PLAN_AUTOMATION]) : a.working,
            planQueued: !a.taken.has(period),
            now,
            timeZone: settings.timezone,
          }),
        );
        return [a.clientId, { months, accounts: a.accounts }] as const;
      }),
    );
  }

  /** Il piano su cui si lavora dalla scheda «Social», del workspace giusto. */
  private async socialPlan(ws: Id, planId: Id): Promise<SocialPlan> {
    const plan = await this.store.socialReader.getPlan(planId);
    if (!plan || plan.workspaceId !== ws) throw new DataError('not_found', 'Piano non trovato.');
    return plan;
  }

  /**
   * Cosa ha risposto il cliente al piano del mese. Con il sì partono immagini e reel (e la ricerca degli account, se
   * mancano); con le modifiche Sole riscrive il piano con le sue parole.
   */
  recordClientDecision(ws: Id, planId: Id, answer: SocialClientAnswer): Promise<SocialStepResult> {
    return this.rt.serial(`social:${planId}`, async () => {
      const c = await this.ctx(ws);
      const plan = await this.socialPlan(ws, planId);
      if (!this.canLead(c, plan.clientId))
        throw new DataError(
          'forbidden',
          'La risposta del cliente la registra il Capo o il Manager che lo segue.',
        );
      if (answer.answer === 'changes' && !answer.notes.trim())
        throw new DataError('invalid', 'Scrivi cosa vuole cambiare il cliente.');
      const already = plan.status === 'production' && answer.answer === 'yes';
      if (plan.status !== 'client_review' && plan.status !== 'client_approved' && !already)
        throw new DataError('conflict', 'Questo piano non sta aspettando la risposta del cliente.');
      await recordClientDecision(this.store, planId, answer);
      const subject = { type: 'client', id: plan.clientId } as const;
      const month = monthName(plan.period);
      const me = await this.myName(ws);
      let result: SocialStepResult;
      if (answer.answer === 'changes') {
        await this.log(
          ws,
          plan.clientId,
          'social.client_changes',
          `${me} ha segnato le modifiche del cliente al piano di ${month}.`,
          subject,
        );
        const problem = await this.restartSocial(ws, plan, PLAN_AUTOMATION);
        result = problem
          ? { ok: false, message: `Modifiche salvate, ma Sole non è partita: ${problem}` }
          : { ok: true, message: 'Modifiche salvate. Sole riscrive il piano e te lo rimanda da approvare.' };
      } else {
        if (!already)
          await this.log(
            ws,
            plan.clientId,
            'social.client_approved',
            `${me} ha segnato il sì del cliente al piano di ${month}.`,
            subject,
          );
        const report = await this.reportStarts(
          ws,
          () => this.scheduler().handlePlanApproved({ workspaceId: ws, planId }),
          `Con il sì del cliente al piano di ${month}`,
          subject,
        );
        await this.findSocialAccounts(plan.clientId);
        const off = report.skipped.filter((s) => s.reason !== 'nothing_to_do');
        result =
          off.length > 0 || report.errors.length > 0
            ? {
                ok: false,
                message: 'Il sì è salvato, ma non tutto è partito: qui sotto leggi cosa serve.',
              }
            : {
                ok: true,
                message: 'Fatto. Immagini e reel sono in preparazione: li trovi da approvare appena pronti.',
              };
      }
      this.emit(ws, 'agents', 'runs', 'activity', 'clients');
      return result;
    });
  }

  /** Gli account con cui programmare servono tra poco: se mancano si cercano adesso, senza che nessuno lo chieda. */
  private async findSocialAccounts(clientId: Id): Promise<void> {
    try {
      const a = await socialAccountsOf(this.store, clientId);
      if (a.location && !(a.user && a.channels.facebook && a.channels.instagram))
        await this.store.accountDiscoveries.enqueueSocial(clientId);
    } catch {
      // si cercano dalla scheda del cliente: il sì è già salvato
    }
  }

  /** Con un account appena agganciato, i post in attesa «a mano» si possono programmare da soli. */
  private async relinkPosts(ws: Id, clientId: Id): Promise<void> {
    try {
      const made = await relinkSocialPosts(this.socialDeps(), ws, clientId);
      await this.announce(made);
      if (made.length > 0) this.emit(ws, 'drafts');
    } catch {
      // l'account è agganciato: i post restano a mano e «Riprendi» li rifà
    }
  }

  /** Sole o Pia riprendono questo piano, sul primo computer che può; se non si può, dice perché. */
  private async restartSocial(ws: Id, plan: SocialPlan, automationId: string): Promise<string | null> {
    return this.notStarted(
      await this.scheduler().restartSocial({ workspaceId: ws, planId: plan.id, automationId }),
    );
  }

  /** Perché un lavoro del social non è in coda, in parole semplici; `null` = c'è. */
  private notStarted(r: ScheduleReport): string | null {
    if (r.errors[0]) return r.errors[0].message;
    const off = r.skipped.find((s) => s.reason !== 'duplicate');
    if (off?.reason === 'agent_off')
      return 'è un agente spento per questo cliente: accendilo dalla sua scheda.';
    if (off?.reason === 'no_account') return `al cliente manca ${missingAccountText(off.service ?? '')}.`;
    if (off || (r.enqueued.length === 0 && r.skipped.length === 0))
      return 'adesso questo lavoro non è attivo per il cliente.';
    return null;
  }

  /** I piani che il cliente sta guardando: chi li segue deve dire a HQ cosa ha risposto. */
  async listSocialReplies(ws: Id): Promise<SocialReply[]> {
    const c = await this.ctx(ws);
    if (c.role !== 'capo' && c.role !== 'manager') return [];
    const [rows, clients] = await Promise.all([
      this.gw.select('social_plans', {
        columns: ['id', 'client_id', 'period'],
        where: [f.eq('workspace_id', ws), f.eq('status', 'client_review')],
        order: [{ column: 'period' }],
      }),
      this.store.clients.list(ws),
    ]);
    return rows.flatMap((r) => {
      const client = clients.find((x) => x.id === r.client_id && x.status !== 'archived');
      return client && this.canLead(c, client.id)
        ? [
            {
              planId: String(r.id),
              period: String(r.period),
              client: { id: client.id, slug: client.slug, name: client.name },
            },
          ]
        : [];
    });
  }

  /** Sole scrive il piano di un mese che non ce l'ha ancora, sul primo computer che può. */
  startSocialPlan(ws: Id, clientId: Id, month: string): Promise<SocialStepResult> {
    return this.rt.serial(`social:${clientId}:${month}`, async () => {
      const c = await this.ctx(ws);
      await this.clientOf(ws, clientId);
      if (c.role === 'viewer' || !(c.role === 'capo' || this.assigned(c, clientId)))
        throw new DataError('forbidden', 'Ci lavora chi segue questo cliente.');
      if (month < romeMonth(new Date())) throw new DataError('invalid', 'Quel mese è già passato.');
      const name = monthName(month);
      const now = (await this.socialMonths(ws, c, clientId)).months.find((m) => m.period === month);
      if (now && now.step !== 'write') throw new DataError('conflict', `Il piano di ${name} c’è già.`);
      if (now?.writing) return { ok: true, message: `Sole sta già scrivendo il piano di ${name}.` };
      const problem = this.notStarted(
        await this.scheduler().startSocialMonth({
          workspaceId: ws,
          clientId,
          month,
          automationId: PLAN_AUTOMATION,
        }),
      );
      this.emit(ws, 'agents', 'runs', 'activity');
      return problem
        ? { ok: false, message: `Sole non è partita: ${problem}` }
        : {
            ok: true,
            message: `Sole scrive il piano di ${name}: appena è pronto lo trovi qui da approvare.`,
          };
    });
  }

  /**
   * «Riprendi»: fa ripartire ciò che si è fermato. Compone i post con i file già pronti, rifà quelli a mano se intanto gli
   * account sono stati collegati, e rilancia chi deve ancora preparare immagini o reel.
   */
  prepareSocialMonth(ws: Id, planId: Id): Promise<SocialStepResult> {
    return this.rt.serial(`social:${planId}`, async () => {
      const c = await this.ctx(ws);
      const plan = await this.socialPlan(ws, planId);
      if (c.role === 'viewer' || !(c.role === 'capo' || this.assigned(c, plan.clientId)))
        throw new DataError('forbidden', 'Ci lavora chi segue questo cliente.');
      if (plan.status === 'client_approved' && this.canLead(c, plan.clientId))
        await recordClientDecision(this.store, planId, { answer: 'yes' });
      const created = await composeSocialPosts(this.socialDeps(), planId);
      const month = async () =>
        (await this.socialMonths(ws, c, plan.clientId)).months.find((m) => m.planId === planId);
      created.push(...(await relinkSocialPosts(this.socialDeps(), ws, plan.clientId)));
      const now = await month();
      await this.announce(created);
      const wants = (reel: boolean) =>
        now?.items.some((i) => i.state === 'missing' && (i.format === 'reel') === reel) ?? false;
      const started: string[] = [];
      const problems: string[] = [];
      for (const [id, name, needed] of [
        [VISUALS_AUTOMATION, 'Sole', wants(false)],
        [REEL_AUTOMATION, 'Pia', wants(true)],
      ] as const) {
        if (!needed) continue;
        const problem = await this.restartSocial(ws, plan, id);
        if (problem) problems.push(`${name}: ${problem}`);
        else started.push(name);
      }
      this.emit(ws, 'drafts', 'agents', 'runs', 'activity');
      const said = [
        ...(created.length > 0
          ? [
              created.length === 1
                ? 'Un post è pronto da approvare.'
                : `${created.length} post sono pronti da approvare.`,
            ]
          : []),
        ...(started.length > 0
          ? [`${started.join(' e ')} ${started.length > 1 ? 'sono partite' : 'è partita'}.`]
          : []),
        ...problems,
      ];
      return {
        ok: problems.length === 0,
        message: said.length > 0 ? said.join(' ') : 'Non c’è niente da riprendere: è già tutto avviato.',
      };
    });
  }

  /** Il post nuovo prende il posto di quelli vecchi: prima nasce lui, poi si tolgono loro. */
  private async remake(
    ws: Id,
    planId: Id,
    ref: string,
    replace: Id[],
    o: { at?: string; files?: SocialPostMedia[] },
  ): Promise<Draft[]> {
    const made = await composeSocialPosts(this.socialDeps(), planId, { onlyRef: ref, replace, ...o });
    if (made.length > 0 && replace.length > 0) {
      const r = await this.deleteDrafts(ws, replace);
      if (r.skipped.length > 0)
        throw new DataError(
          'conflict',
          `Il post nuovo c’è, ma quello di prima non si è tolto (${r.skipped[0]?.reason}): eliminalo da Approvazioni, o uscirebbero tutti e due.`,
        );
    }
    return made;
  }

  /** Una data nuova o un file scelto da una persona per un'uscita non ancora programmata. Il post torna da approvare. */
  changeSocialPost(ws: Id, planId: Id, itemRef: string, change: SocialPostChange): Promise<SocialStepResult> {
    return this.rt.serial(`social:${planId}`, async () => {
      const c = await this.ctx(ws);
      const plan = await this.socialPlan(ws, planId);
      const item = (await this.socialMonths(ws, c, plan.clientId)).months
        .find((m) => m.planId === planId)
        ?.items.find((i) => i.ref === itemRef);
      if (!item) throw new DataError('not_found', 'Uscita non trovata nel piano.');
      if (!this.canLead(c, plan.clientId))
        throw new DataError('forbidden', 'Lo cambia il Capo o il Manager che segue il cliente.');
      const old = item.posts.filter((p) => p.state !== 'refused');
      if (old.length > 0 && c.role !== 'capo')
        throw new DataError('forbidden', 'Un post già preparato lo cambia solo il Capo.');
      if (old.some((p) => p.state === 'check')) throw new DataError('conflict', CHECK_FIRST);
      if (old.some((p) => p.state === 'scheduling'))
        throw new DataError('conflict', 'Il computer lo sta programmando: aspetta com’è andata.');
      const open = old.filter((p) => !SENT.includes(p.state));
      // quelli non usciti si riprogrammano: la bozza di prima resta com'è andata
      if (old.length > 0 && open.length === 0 && !old.some((p) => p.state === 'not_published'))
        throw new DataError('conflict', 'È già programmato: per spostarlo aprilo in GoHighLevel.');
      if (change.at !== undefined && Date.parse(change.at) < Date.now() + 15 * 60_000)
        throw new DataError('invalid', 'Scegli un orario almeno 15 minuti da adesso.');
      const at = change.at ?? item.at;
      let files: SocialPostMedia[] | undefined;
      if (change.fileIds?.length) {
        const known = await this.store.clients.listDriveFiles(plan.clientId);
        files = change.fileIds.map((id) => {
          const file = known.find((x) => x.driveFileId === id);
          const media = file && socialMediaFromFile(file);
          if (!media)
            throw new DataError('invalid', 'Scegli foto JPG o PNG, o video MP4, dalla cartella del cliente.');
          return media;
        });
      } else if (item.files.length > 0) files = item.files;
      const made = await this.remake(
        ws,
        planId,
        itemRef,
        open.map((p) => p.draftId),
        { at, ...(files ? { files } : {}) },
      );
      if (made.length === 0)
        throw new DataError(
          'conflict',
          'Mancano ancora i file di questa uscita: scegline uno dalla cartella del cliente.',
        );
      await this.announce(made);
      this.emit(ws, 'drafts', 'agents', 'activity');
      return { ok: true, message: 'Post aggiornato: controllalo e approvalo.' };
    });
  }

  /** I post usciti o no li segna una persona dove HQ non può guardare, o quando li ha sistemati lei (decisione 569). */
  confirmSocialPosts(ws: Id, planId: Id, draftIds: Id[], out: boolean): Promise<SocialStepResult> {
    return this.rt.serial(`social:${planId}`, async () => {
      const c = await this.ctx(ws);
      const plan = await this.socialPlan(ws, planId);
      if (!this.canLead(c, plan.clientId))
        throw new DataError('forbidden', 'Lo segna il Capo o il Manager che segue il cliente.');
      const items =
        (await this.socialMonths(ws, c, plan.clientId)).months.find((m) => m.planId === planId)?.items ?? [];
      const all = items.flatMap((i) => i.posts.map((p) => ({ ...p, itemRef: i.ref })));
      const chosen = draftIds.map((id) => all.find((p) => p.draftId === id));
      if (!chosen.every((p) => p !== undefined))
        throw new DataError('not_found', 'Post non trovato nel piano.');
      if (!chosen.every((p) => ['due', 'unchecked', 'not_published'].includes(p.state)))
        throw new DataError('conflict', 'Si segna solo un post con la data già passata.');
      let done = 0;
      for (const p of chosen) {
        const saved = await recordSocialOutcome(
          { store: this.store, actor: { type: 'person', userId: this.me() } },
          { planId, itemRef: p.itemRef, channels: p.channels },
          out
            ? { outcome: 'published', at: null, url: null, platform: null }
            : { outcome: 'failed', reason: `Lo ha segnato ${await this.myName(ws)}` },
          out ? ['scheduled', 'failed'] : ['scheduled'],
        );
        if (saved) done++;
      }
      this.emit(ws, 'drafts', 'agents', 'activity');
      const one = done === 1;
      return {
        ok: true,
        message:
          done === 0
            ? 'Era già segnato.'
            : out
              ? one
                ? 'Segnato: è uscito.'
                : `Segnati: sono usciti ${done} post.`
              : one
                ? 'Segnato: non è uscito. Puoi riprogrammarlo scegliendo una data nuova.'
                : `Segnati: ${done} post non sono usciti.`,
      };
    });
  }

  /** Foto e video nella cartella Drive del cliente che un post può usare, dai più recenti. */
  async listSocialFiles(ws: Id, clientId: Id): Promise<SocialPostMedia[]> {
    await this.ctx(ws);
    await this.clientOf(ws, clientId);
    const files = await this.store.clients.listDriveFiles(clientId);
    return files
      .sort((a, b) => (b.modifiedAt ?? '').localeCompare(a.modifiedAt ?? ''))
      .flatMap((x) => socialMediaFromFile(x) ?? [])
      .slice(0, 200);
  }

  /** La spesa che il computer non ha registrato: di alcune generazioni (`only`), o della bozza intera (`null`). */
  private async recordSpend(ws: Id, d: Draft, only: ReadonlySet<string> | null): Promise<void> {
    const me = this.me();
    const action = this.rt.manifests.get(d.agentSlug)?.manifest.actions.find((a) => a.id === d.actionId);
    const items = only && (mediaPlanOf(d.actionId, d.payload)?.items.filter((i) => only.has(i.id)) ?? []);
    if (d.level === 'spend' && action?.cost && items?.length !== 0) {
      const prices = items?.map(
        (i) =>
          listinoSpendPricer({
            service: 'muapi',
            model: i.model,
            kind: i.kind,
            count: 1,
            ...(i.seconds !== null ? { durationSeconds: i.seconds } : {}),
          }).eur,
      );
      const eur = prices
        ? prices.some((x) => x === null)
          ? null
          : prices.reduce<number>((sum, x) => sum + (x ?? 0), 0)
        : d.estimatedCostEur;
      const p = (d.payload ?? {}) as { servizio?: unknown; modello?: unknown };
      const models = new Set(items?.map((i) => i.model));
      const model = items ? (models.size === 1 ? [...models][0] : null) : p.modello;
      try {
        await this.store.costs.record({
          workspaceId: ws,
          runId: null,
          draftId: d.id,
          clientId: d.clientId,
          service: typeof p.servizio === 'string' ? p.servizio : action.cost.service,
          model: typeof model === 'string' ? model : null,
          units: items?.length ?? 1,
          unit: 'generation',
          costEstimatedEur: eur === null ? 0 : Math.round(eur * 10_000) / 10_000,
          costActualEur: null,
          userId: me,
          accountLabel: null,
          confirmedBy: d.decidedBy ?? me,
          ...(eur === null ? { costUnknown: true } : {}),
        });
      } catch (e) {
        await this.log(
          ws,
          d.clientId,
          'draft.execution_failed',
          `Spesa non registrata per "${d.title}": ${e instanceof Error ? e.message : String(e)}`,
          { type: 'draft', id: d.id },
        );
      }
    }
  }

  /** La modifica arriva anche in ciò che parte, o non si salva: la stessa regola dell'editor (decisione 544). */
  private alignedEdit(base: unknown, payload: unknown): unknown {
    const r = alignEdit(base, payload);
    const why = editProblem(r);
    if (why) throw new DataError('invalid', why);
    this.assertMcpConsistent(r.payload);
    return r.payload;
  }

  /**
   * Il testo mostrato a chi approva (`testo`) e quello della chiamata `mcp` (SMS: `params.body.message`) devono
   * coincidere: la guardia delle azioni rifiuta l'esecuzione se differiscono.
   */
  private assertMcpConsistent(payload: unknown): void {
    const p = payload as { testo?: unknown; mcp?: { params?: { body?: { message?: unknown } } } } | null;
    const msg = p?.mcp?.params?.body?.message;
    if (typeof msg === 'string' && typeof p?.testo === 'string' && msg !== p.testo)
      throw new DataError(
        'invalid',
        'Il testo dell’SMS e il testo della chiamata mcp non coincidono: la guardia delle azioni non farebbe partire l’invio. Correggi entrambi con lo stesso testo.',
      );
  }

  /**
   * Azione manuale fatta a mano ("Segna come fatto"): presa in carico atomica e esito, una volta sola, **come la
   * persona** (le funzioni del database verificano che operi sul cliente e che la presa in carico sia sua).
   */
  markDraftDone(ws: Id, draftId: Id): Promise<DraftView> {
    return this.rt.serial(`draft:${draftId}`, () => this.markDraftDoneNow(ws, draftId));
  }

  private async markDraftDoneNow(ws: Id, draftId: Id): Promise<DraftView> {
    const { c, d, v } = await this.decidable(ws, draftId);
    if (v.executionMode !== 'manual' && !runsByItself(v.executionMode))
      throw new DataError('invalid', 'Questa azione non è manuale.');
    if (d.status === 'executed') throw new DataError('conflict', 'È già stata segnata come fatta.');
    if (d.status !== 'approved' && d.status !== 'edited' && d.status !== 'failed')
      throw new DataError('conflict', 'Prima la bozza va approvata.');
    if (v.execution?.state === 'unverified') throw new DataError('conflict', CHECK_FIRST);
    if (!v.canMarkDone)
      throw new DataError('conflict', 'Ci sta pensando il tuo computer: aspetta com’è andata.');
    const me = this.me();
    const claimed = await this.store.drafts.claimExecution(draftId);
    if (!claimed) throw new DataError('conflict', 'È già stata segnata come fatta o è in corso.');
    const attempt = claimed.executionAttempts ?? 0;
    try {
      await this.store.drafts.markExecuted(draftId, {
        attempt,
        ok: true,
        executionResult: {
          manuale: true,
          confermataDa: me,
          confermataIl: new Date().toISOString(),
          // ciò che il computer aveva già generato o provato resta leggibile
          ...(d.executionResult ? { esitoPrecedente: d.executionResult } : {}),
        },
      });
    } catch (e) {
      // la presa in carico non resta appesa per 5 minuti se l'esito non si registra
      await this.store.drafts.releaseExecution(draftId, attempt).catch(() => undefined);
      throw e;
    }
    await this.log(
      ws,
      d.clientId,
      'draft.executed',
      `${await this.myName(ws)} ha segnato come fatta a mano: ${d.title}`,
      { type: 'draft', id: d.id },
    );
    await this.afterDoneByPerson(ws, d, d.executionResult);
    this.emit(ws, 'drafts', 'agents', 'wall', 'activity');
    return this.freshView(ws, c, draftId);
  }

  // ------------------------------------------------------------ Piano di Zeno in sequenza (decisioni 463-469)
  private plans() {
    return createPlanRunRepository(this.gw);
  }

  private canResumePlan(c: Ctx, clientId: Id | null): boolean {
    return c.role === 'capo' || (c.role === 'manager' && this.assigned(c, clientId));
  }

  private planView(c: Ctx, p: PlanRun): PlanRunView {
    // l'ultimo passo che ha fermato il piano: i passi vanno in ordine, quindi è quello più avanti
    const stop = p.steps.findLast((s) => s.status === 'needs_input' || s.status === 'failed');
    // il DB scrive «da approvare» quando il passo finisce: decise tutte le bozze, non aspetta più niente
    const waits = (s: PlanRun['steps'][number]) => s.drafts.some((d) => d.status === 'pending');
    const status: PlanRunView['status'] =
      p.status === 'succeeded'
        ? 'done'
        : p.status === 'awaiting_approval'
          ? p.steps.some(waits)
            ? 'awaiting_approval'
            : 'done'
          : p.status === 'failed'
            ? stop?.status === 'needs_input'
              ? 'needs_input'
              : 'failed'
            : p.status === 'cancelled'
              ? 'stopped'
              : 'running';
    const operates = c.role !== 'viewer' && (c.role === 'capo' || this.assigned(c, p.clientId));
    return {
      id: p.id,
      draftId: p.draftId,
      clientId: p.clientId,
      status,
      error: p.error,
      startedByName: p.startedBy ? this.nameOf(c, p.startedBy) : null,
      startedAt: p.startedAt,
      finishedAt: p.finishedAt,
      steps: p.steps.map((s) => ({
        position: s.position,
        n: s.n,
        agentSlug: s.agentSlug,
        automationId: s.automationId,
        title: s.title,
        state: s.status === 'awaiting_approval' && !waits(s) ? 'done' : s.status,
        reason: s.reason,
        question: s.question,
        launchable: s.launchable,
        liveId: s.runId ?? (s.jobId ? queuedRunId(s.jobId) : null),
        startedAt: s.startedAt,
        finishedAt: s.finishedAt,
        attempt: s.attempt,
        drafts: s.drafts,
      })),
      canStop: status === 'running' && operates,
      canResume:
        (status === 'failed' || status === 'stopped' || status === 'needs_input') &&
        this.canResumePlan(c, p.clientId),
    };
  }

  /**
   * I passi come li vuole `start_plan`: per ogni passo lanciabile gli stessi controlli del lancio dalla postazione (agente
   * acceso per il cliente, connettori sul mio computer, opzioni valide, casella Gmail mia), le opzioni salvate e i
   * connettori richiesti dal manifest. Un passo che non può partire si salta con il motivo (decisione 466).
   */
  private async planStepInputs(ws: Id, c: Ctx, d: Draft): Promise<PlanStepInput[]> {
    const me = this.me();
    const [lights, toggles, accounts, settings] = await Promise.all([
      this.myLights(ws),
      d.clientId ? this.store.clients.listAgentToggles(d.clientId) : Promise.resolve([]),
      d.clientId ? this.store.clientExtras.listAccounts(d.clientId) : Promise.resolve(null),
      this.store.workspaces.getSettings(ws),
    ]);
    const services = accounts ? accounts.map((a) => a.service) : null;
    const out: PlanStepInput[] = [];
    for (const s of planSteps(d.payload)) {
      const base: PlanStepInput = {
        n: s.n,
        agentSlug: s.agentSlug,
        automationId: s.automationId,
        title: planStepTitle(s),
        instructions: stepInstructions(d.title, s),
        kind: 'automation',
        options: {},
        requiredCapabilities: [],
        launchable: false,
        reason: null,
      };
      const entry = catalogOf(s.agentSlug);
      const manifest = this.rt.manifests.get(s.agentSlug)?.manifest;
      const automation = manifest?.automations.find((a) => a.id === s.automationId);
      if (!s.launchable || !entry || !manifest || !automation) {
        out.push({
          ...base,
          reason: s.notLaunchableWhy ?? 'Automazione non riconosciuta: non si lancia da qui.',
        });
        continue;
      }
      const toggleOn = d.clientId
        ? (toggles.find((t) => t.agentSlug === entry.slug)?.enabled ?? false)
        : null;
      const meta = this.usesMeta(entry, automation.id);
      const blockers = [
        ...this.launchBlockers(c, entry, d.clientId, toggleOn, this.needs(entry, lights, services), meta),
        ...(meta ? metaAccountBlockers(entry, accounts) : []),
      ];
      if (blockers.length) {
        out.push({ ...base, reason: blockers[0] as string });
        continue;
      }
      const opt = optionsFor(entry.slug);
      const saved = await this.agentOptions(ws, entry.slug, d.clientId);
      const errs = Object.values(validateOptions(opt.schema, saved));
      if (errs.length) {
        out.push({ ...base, reason: `Opzioni non valide: ${errs[0]}` });
        continue;
      }
      const caps = requiredCapabilitiesFor(automation.tools ?? manifest.requires.mcp, manifest.requires.mcp);
      if (needsMailboxOwner(caps) && settings.mailboxOwnerUserId !== me) {
        out.push({
          ...base,
          reason: `${entry.name} legge la casella Gmail di una persona precisa: lo lancia a mano la proprietaria della casella.`,
        });
        continue;
      }
      out.push({ ...base, options: saved, requiredCapabilities: caps, launchable: true });
    }
    return out;
  }

  /** Un piano finito non riparte (lo rifiuta anche il DB): i passi già fatti rifarebbero le stesse bozze. */
  private assertPlanNotFinished(p: PlanRun): void {
    if (p.status === 'succeeded' || p.status === 'awaiting_approval')
      throw new DataError('conflict', 'Il piano è già finito: per rifare un passo lancialo a mano.');
  }

  /** Avvia (o riprende da `fromPosition`) il piano approvato, come la persona: i passi li mette in coda il DB. */
  private async startPlanNow(
    ws: Id,
    draftId: Id,
    fromPosition: number,
    answer?: string | null,
  ): Promise<PlanRunView> {
    const c = await this.ctx(ws);
    const d = await this.store.drafts.get(draftId);
    if (!d || d.workspaceId !== ws || !isZenoPlan(d)) throw new DataError('not_found', 'Piano non trovato.');
    if (d.status === 'pending') throw new DataError('conflict', 'Il piano parte dopo l’approvazione.');
    if (d.status === 'rejected')
      throw new DataError('conflict', 'Il piano è stato rifiutato: nessun passo parte.');
    if (!this.canResumePlan(c, d.clientId))
      throw new DataError(
        'forbidden',
        'Il piano lo fa partire chi può approvarlo: il Capo o il Manager del cliente.',
      );
    const existing = await this.plans().get(draftId);
    if (existing && (existing.status === 'running' || existing.status === 'queued'))
      return this.planView(c, existing);
    const steps = await this.planStepInputs(ws, c, d);
    const first = steps[fromPosition];
    // alla ripresa il passo lo ha scelto una persona: se ora non può partire si dice, invece di saltarlo (e perdere la risposta)
    if (existing && first && !first.launchable)
      throw new DataError(
        'blocked',
        `Il passo ${first.n} non può partire: ${first.reason ?? 'controlla il piano'}`,
      );
    const ahead = steps.slice(fromPosition);
    if (!ahead.some((s) => s.launchable))
      throw new DataError(
        'blocked',
        `Nessun passo può partire${fromPosition > 0 ? ` dal passo ${steps[fromPosition]?.n ?? fromPosition + 1}` : ''}: ${
          ahead.find((s) => s.reason)?.reason ?? 'controlla il piano'
        }`,
      );
    if (first && answer?.trim()) first.answer = answer.trim();
    const device = await this.myDevice(ws);
    await this.plans().start(draftId, steps, device?.id ?? null, existing ? fromPosition : 0);
    this.emit(ws, 'drafts', 'runs', 'agents', 'activity', 'chat');
    const fresh = await this.plans().get(draftId);
    if (!fresh) throw new DataError('offline', 'Non sono riuscito a leggere il piano appena partito.');
    return this.planView(c, fresh);
  }

  async getDraftFiles(ws: Id, draftId: Id): Promise<DraftFileView[]> {
    await this.ctx(ws);
    return (await this.store.draftFiles?.list(ws, draftId)) ?? [];
  }

  async getPlanRun(ws: Id, draftId: Id): Promise<PlanRunView | null> {
    const c = await this.ctx(ws);
    const p = await this.plans().get(draftId);
    if (!p || p.workspaceId !== ws) return null;
    return this.planView(c, p);
  }

  async listPlanRuns(ws: Id): Promise<PlanRunView[]> {
    const c = await this.ctx(ws);
    // chi aspetta una risposta resta in vista una settimana; gli altri piani finiti, un giorno
    const day = 24 * 3600_000;
    const since = new Date(Date.now() - 7 * day).toISOString();
    return (await this.plans().list(ws, since))
      .map((p) => this.planView(c, p))
      .filter(
        (p) => p.status === 'needs_input' || !p.finishedAt || Date.now() - Date.parse(p.finishedAt) < day,
      );
  }

  startPlan(ws: Id, draftId: Id): Promise<PlanRunView> {
    return this.rt.serial(`plan:${draftId}`, async () => {
      const p = await this.plans().get(draftId);
      if (p) this.assertPlanNotFinished(p);
      if (p && p.status !== 'running' && p.status !== 'queued')
        throw new DataError('conflict', 'Il piano è già partito: riprendilo da un passo.');
      return this.startPlanNow(ws, draftId, 0);
    });
  }

  stopPlan(ws: Id, draftId: Id): Promise<PlanRunView> {
    return this.rt.serial(`plan:${draftId}`, async () => {
      const c = await this.ctx(ws);
      const p = await this.plans().get(draftId);
      if (!p || p.workspaceId !== ws) throw new DataError('not_found', 'Piano non trovato.');
      if (!this.planView(c, p).canStop && (p.status === 'running' || p.status === 'queued'))
        throw new DataError('forbidden', 'Il piano lo ferma chi lavora su questo cliente.');
      await this.plans().stop(p.id);
      this.emit(ws, 'drafts', 'runs', 'agents', 'activity', 'chat');
      return this.planView(c, (await this.plans().get(draftId)) ?? p);
    });
  }

  resumePlan(ws: Id, draftId: Id, n: number, answer?: string | null): Promise<PlanRunView> {
    return this.rt.serial(`plan:${draftId}`, async () => {
      const p = await this.plans().get(draftId);
      if (!p || p.workspaceId !== ws) throw new DataError('not_found', 'Piano non trovato.');
      if (p.status === 'running' || p.status === 'queued')
        throw new DataError(
          'conflict',
          'Il piano è in corso: fermalo prima di riprenderlo da un altro passo.',
        );
      this.assertPlanNotFinished(p);
      const step = p.steps.find((s) => s.n === n);
      if (!step) throw new DataError('invalid', `Il piano non ha un passo ${n}.`);
      return this.startPlanNow(ws, draftId, step.position, answer);
    });
  }

  async voteDraft(ws: Id, draftId: Id, vote: number): Promise<void> {
    const c = await this.ctx(ws);
    if (c.role === 'viewer') throw new DataError('forbidden', 'Il ruolo Viewer è di sola lettura.');
    if (!Number.isInteger(vote) || vote < 1 || vote > 5)
      throw new DataError('invalid', 'Il voto va da 1 a 5.');
    const d = await this.store.drafts.get(draftId);
    if (!d || d.workspaceId !== ws) throw new DataError('not_found', 'Bozza non trovata.');
    // un solo voto per persona e bozza: si sostituisce quello precedente
    await this.gw.delete('feedback', [
      f.eq('draft_id', draftId),
      f.eq('type', 'vote'),
      f.eq('given_by', this.me()),
    ]);
    await this.store.learning.addFeedback({
      workspaceId: ws,
      runId: null,
      draftId,
      type: 'vote',
      value: vote,
      diff: null,
      reason: null,
      kpi: null,
      givenBy: this.me(),
    });
    this.emit(ws, 'drafts', 'memory');
  }

  /** Lock morbido (90 s): chiamarlo di nuovo mentre si scrive lo rinnova. */
  async lockDraft(ws: Id, draftId: Id, locked: boolean): Promise<void> {
    await this.ctx(ws);
    const me = this.me();
    const dev = await this.myDevice(ws);
    const collab = new Collaboration(this.store, { workspaceId: ws, userId: me, deviceId: dev?.id ?? null });
    const d = await this.store.drafts.get(draftId);
    if (!d || d.workspaceId !== ws) throw new DataError('not_found', 'Bozza non trovata.');
    try {
      if (!locked) {
        if (d.lockedBy === me) await collab.endEditing(draftId);
      } else if (d.lockedBy === me && d.lockedUntil && new Date(d.lockedUntil).getTime() > Date.now())
        await collab.renewEditing(draftId);
      else await collab.beginEditing(draftId);
    } catch (e) {
      if (locked) {
        const who = await collab.whoIsEditing(draftId);
        if (who && who.userId !== me)
          throw new DataError('conflict', `${who.displayName} sta modificando questa bozza.`);
      }
      throw e;
    }
    this.emit(ws, 'drafts', 'presence');
  }

  /**
   * "Elimina" (decisioni 470-471): una sola RPC come la persona, `delete_drafts`, che rifà tutti i controlli (chi può,
   * mai una bozza in esecuzione, isolamento tra agenzie), annulla i job in coda e i messaggi Telegram che la citano e
   * scrive nel feed chi ha eliminato cosa, con i link Drive (i file su Drive restano).
   */
  async deleteDrafts(ws: Id, draftIds: Id[]): Promise<DeleteDraftsResult> {
    const c = await this.ctx(ws);
    if (c.role !== 'capo' && c.role !== 'manager')
      throw new DataError(
        'forbidden',
        c.role === 'viewer' ? VIEWER_MESSAGE : 'Le bozze le elimina il Capo, o il Manager sui suoi clienti.',
      );
    const rows = (await this.gw.rpc(
      'delete_drafts',
      { p_workspace_id: ws, p_ids: [...new Set(draftIds)] },
      'rows',
      { casts: { p_ids: 'uuid[]' } },
    )) as Array<{ draft_id: string; deleted: boolean; reason: string | null }>;
    const kept = rows.filter((r) => !r.deleted);
    const titles = new Map<string, string>();
    if (kept.length) {
      const left = await this.gw.select('drafts', {
        where: [
          f.eq('workspace_id', ws),
          f.in(
            'id',
            kept.map((r) => r.draft_id),
          ),
        ],
      });
      for (const r of left) titles.set(r.id as string, r.title as string);
    }
    this.emit(ws, 'drafts', 'agents', 'wall', 'activity', 'runs', 'chat');
    return {
      deleted: rows.length - kept.length,
      skipped: kept.map((r) => ({
        id: r.draft_id,
        label: titles.get(r.draft_id) ?? 'Bozza',
        reason: r.reason ?? 'Non si può eliminare.',
      })),
    };
  }

  /**
   * "Salva" senza approvare: aggiorna il contenuto di una bozza in attesa e tiene il lock di chi la sta modificando
   * (lo rinnova, non lo rilascia). Stessi controlli di una decisione: chi non può decidere (Viewer, Operatore, cliente
   * non assegnato, spesa o pubblicazione senza il Capo) non salva; un'altra persona che la sta modificando blocca.
   * Schema, controlli di spesa e scrittura sono `updateDraftPayload` del core; con `expectedUpdatedAt` una bozza cambiata
   * nel frattempo dà un conflitto.
   */
  updateDraftPayload(
    ws: Id,
    draftId: Id,
    payload: unknown,
    expectedUpdatedAt?: string | null,
  ): Promise<DraftView> {
    return this.rt.serial(`draft:${draftId}`, () =>
      this.updateDraftPayloadNow(ws, draftId, payload, expectedUpdatedAt ?? null),
    );
  }

  private async updateDraftPayloadNow(
    ws: Id,
    draftId: Id,
    payload: unknown,
    expected: string | null,
  ): Promise<DraftView> {
    const c = await this.ctx(ws);
    const me = this.me();
    const d0 = await this.store.drafts.get(draftId);
    if (!d0 || d0.workspaceId !== ws) throw new DataError('not_found', 'Bozza non trovata.');
    const extra = await this.draftExtra(ws);
    const v = this.draftView(d0, c, extra);
    if (!v.canDecide)
      throw new DataError('forbidden', v.cannotDecideReason ?? 'Non puoi modificare questa bozza.');
    if (d0.status !== 'pending')
      throw new DataError('conflict', 'Questa bozza è già stata decisa: il contenuto non si modifica.');
    if (v.lockedByOther) throw new DataError('conflict', `${v.lockedByName} sta modificando questa bozza.`);
    const aligned = this.alignedEdit(d0.payload, payload);

    // il lock: se è mio lo rinnovo, se è libero lo prendo (chi salva sta modificando); non lo rilascio mai
    const dev = await this.myDevice(ws);
    const collab = new Collaboration(this.store, { workspaceId: ws, userId: me, deviceId: dev?.id ?? null });
    try {
      if (d0.lockedBy === me && d0.lockedUntil && new Date(d0.lockedUntil).getTime() > Date.now())
        await collab.renewEditing(draftId);
      else await collab.beginEditing(draftId);
    } catch (e) {
      const who = await collab.whoIsEditing(draftId);
      if (who && who.userId !== me)
        throw new DataError('conflict', `${who.displayName} sta modificando questa bozza.`);
      throw e;
    }
    // schema, controlli di spesa e scrittura atomica sono del core; `expectedUpdatedAt` fa emergere "cambiata nel frattempo"
    // (l'updatedAt va letto prima del lock: il lock lo cambia)
    await updateDraftPayloadCore(
      { store: this.store, agents: this.rt.manifests, spendPricer: listinoSpendPricer },
      draftId,
      aligned as Draft['payload'],
      { expectedUpdatedAt: expected ?? null },
    );
    this.emit(ws, 'drafts', 'wall');
    const fresh = (await this.store.drafts.get(draftId)) as Draft;
    return this.draftView(fresh, c, extra);
  }

  // ------------------------------------------------------------ Live
  async listRuns(ws: Id): Promise<RunView[]> {
    const c = await this.ctx(ws);
    return this.withPendingDrafts(ws, await this.runViews(ws, c));
  }

  /** Le bozze ancora da decidere: dopo l'ok la run resta «in attesa di approvazione», e da sola non lo dice. */
  private async withPendingDrafts(ws: Id, views: RunView[]): Promise<RunView[]> {
    const waiting = views.filter((v) => v.run.status === 'awaiting_approval').map((v) => v.run.id);
    if (waiting.length === 0) return views;
    const rows = await this.gw.select('drafts', {
      columns: ['id', 'run_id', 'title'],
      where: [f.eq('workspace_id', ws), f.in('run_id', waiting), f.eq('status', 'pending')],
      order: [{ column: 'created_at' }],
    });
    return views.map((v) =>
      v.run.status === 'awaiting_approval'
        ? {
            ...v,
            pendingDrafts: rows
              .filter((d) => d.run_id === v.run.id)
              .map((d) => ({ id: d.id as Id, title: d.title as string })),
          }
        : v,
    );
  }

  async getRun(ws: Id, runId: Id): Promise<RunView> {
    const c = await this.ctx(ws);
    const jobId = jobIdOfQueuedRun(runId);
    let id = runId;
    if (jobId) {
      const job = await this.store.jobs.get(jobId);
      if (!job) throw new DataError('not_found', 'Run non trovata.');
      if (job.runId) id = job.runId;
      else {
        const v = (await this.runViews(ws, c)).find((x) => x.run.id === runId);
        if (v) return v;
        // rifiutato prima di cominciare (agente spento, piano già approvato): si dice perché, non che è sparito
        const why = (job.result as { skipped?: unknown } | null)?.skipped;
        if (job.workspaceId === ws && typeof why === 'string') throw new DataError('blocked', why);
        throw new DataError('not_found', 'Run non trovata.');
      }
    }
    const run = await this.store.runs.get(id);
    if (!run || run.workspaceId !== ws) throw new DataError('not_found', 'Run non trovata.');
    const [clients, devices] = await Promise.all([this.store.clients.list(ws), this.devices(ws)]);
    return this.runViewOf(c, run, clients, devices);
  }

  async listRunEvents(ws: Id, runId: Id): Promise<RunEvent[]> {
    await this.ctx(ws);
    if (jobIdOfQueuedRun(runId)) return [];
    const events = await latestRunEvents(this.gw, ws, runId, { max: 5 * EVENTS_PAGE });
    // le righe scritte prima della decisione 500 hanno ancora input e risultati grezzi: non escono dal server
    return events.map(slimRunEvent);
  }

  /** Officina (decisione 506): gli ultimi eventi di più run, senza input né risultati grezzi degli strumenti. */
  async listRunEventsOf(ws: Id, runIds: Id[]): Promise<RunEvent[]> {
    await this.ctx(ws);
    const ids = [...new Set(runIds.filter((id) => !jobIdOfQueuedRun(id)))].slice(0, OFFICINA_MAX_RUNS);
    const perRun = await Promise.all(
      ids.map(async (id) => {
        const events = await latestRunEvents(this.gw, ws, id, { max: OFFICINA_MAX_EVENTS });
        return events.map(slimRunEvent);
      }),
    );
    return perRun.flat();
  }

  async stopRun(ws: Id, runId: Id): Promise<void> {
    const c = await this.ctx(ws);
    const stopped = await this.stopOne(ws, c, runId);
    if (stopped.kind === 'run') {
      const agent = catalogOf(stopped.agentSlug);
      await this.log(
        ws,
        stopped.clientId,
        'run.cancelled',
        `${await this.myName(ws)} ha fermato la run di ${agent?.name}`,
        { type: 'run', id: stopped.id },
      );
    }
    this.emit(ws, 'runs', 'agents', 'activity');
  }

  /**
   * Ferma una run (o annulla un lancio ancora in coda) senza scrivere nel feed. Chi può: come `private.can_operate`
   * (il Capo, oppure chi ha il cliente assegnato o una run senza cliente), più chi l'ha lanciata. Dopo lo Stop il job
   * si annulla anche qui (best effort): il computer lo vede con `heartbeat_jobs`, smette, e il job non torna in coda.
   */
  private async stopOne(
    ws: Id,
    c: Ctx,
    runId: Id,
  ): Promise<{ kind: 'job' | 'run'; id: Id; agentSlug: string; clientId: Id | null }> {
    if (c.role === 'viewer') throw new DataError('forbidden', 'Il ruolo Viewer non può fermare le run.');
    const canOperate = (clientId: Id | null, launchedBy: Id | null) =>
      runControl(c.role, { status: 'running', clientId, launchedBy }, this.assigned(c, clientId), this.userId)
        .canStop;
    const jobId = jobIdOfQueuedRun(runId);
    if (jobId) {
      const job = await this.store.jobs.get(jobId);
      if (!job || job.workspaceId !== ws) throw new DataError('not_found', 'Run non trovata.');
      if (job.runId) return this.stopOne(ws, c, job.runId);
      if (!canOperate(job.clientId, job.createdBy))
        throw new DataError('forbidden', 'Questo cliente non è assegnato a te.');
      if (job.status !== 'queued' && job.status !== 'claimed' && job.status !== 'running')
        throw new DataError('conflict', 'Il lancio non è più in coda.');
      await this.store.jobs.cancel(jobId);
      return { kind: 'job', id: runId, agentSlug: job.agentSlug ?? '', clientId: job.clientId };
    }
    const run = await this.store.runs.get(runId);
    // il workspace va controllato: l'arresto in memoria (simulazione) non passa dalle RLS
    if (!run || run.workspaceId !== ws) throw new DataError('not_found', 'Run non trovata.');
    if (!canOperate(run.clientId, run.launchedBy))
      throw new DataError('forbidden', 'Questo cliente non è assegnato a te.');
    if (!isRunActive(run)) throw new DataError('conflict', 'La run non è più in corso.');
    const stopped = run.status === 'running' ? await this.rt.stopRun(run, this.me()) : false;
    if (run.jobId) {
      // il job non deve riprendere: annullato anche quando l'arresto è avvenuto in memoria (simulazione)
      const job = await this.store.jobs.get(run.jobId);
      if (job && (job.status === 'queued' || job.status === 'claimed' || job.status === 'running'))
        await this.store.jobs.cancel(run.jobId).catch(() => undefined);
    }
    if (!stopped)
      // run rimasta "in corso" dopo un riavvio del server, o mai partita: la si chiude a mano
      await this.store.runs.update(runId, { status: 'cancelled', finishedAt: new Date().toISOString() });
    return { kind: 'run', id: runId, agentSlug: run.agentSlug, clientId: run.clientId };
  }

  /**
   * "Ferma ed elimina" (decisioni 472-473): le run attive si fermano (`stopOne`), poi tutte si tolgono dalla lista con
   * `hide_runs` (il DB rifà i controlli: chi può, mai una run ancora in corso). Un lancio in coda annullato sparisce da
   * solo. Le run restano nel DB: costi ed eventi non si perdono.
   */
  async removeRuns(ws: Id, runIds: Id[]): Promise<RemoveRunsResult> {
    const c = await this.ctx(ws);
    if (c.role === 'viewer') throw new DataError('forbidden', VIEWER_MESSAGE);
    const skipped: SkippedItem[] = [];
    const toHide: Id[] = [];
    const labels = new Map<Id, string>();
    let stopped = 0;
    for (const id of [...new Set(runIds)]) {
      const jobId = jobIdOfQueuedRun(id);
      let realId: Id | null = id;
      let label = 'la run';
      let active = false;
      if (jobId) {
        const job = await this.store.jobs.get(jobId);
        if (!job || job.workspaceId !== ws) {
          skipped.push({ id, label, reason: 'Run non trovata.' });
          continue;
        }
        label = catalogOf(job.agentSlug ?? '')?.name ?? label;
        realId = job.runId;
        active = job.status === 'queued' || job.status === 'claimed' || job.status === 'running';
      } else {
        const run = await this.store.runs.get(id);
        if (!run || run.workspaceId !== ws) {
          skipped.push({ id, label, reason: 'Run non trovata.' });
          continue;
        }
        label = catalogOf(run.agentSlug)?.name ?? label;
        active = isRunActive(run);
      }
      if (active) {
        try {
          await this.stopOne(ws, c, id);
          stopped += 1;
        } catch (e) {
          skipped.push({
            id,
            label,
            reason: e instanceof Error ? e.message : 'Non sono riuscito a fermarla.',
          });
          continue;
        }
      }
      if (realId) {
        toHide.push(realId);
        labels.set(realId, label);
      }
    }
    let removed = 0;
    if (toHide.length) {
      const rows = (await this.gw.rpc('hide_runs', { p_workspace_id: ws, p_ids: toHide }, 'rows', {
        casts: { p_ids: 'uuid[]' },
      })) as Array<{ run_id: string; hidden: boolean; reason: string | null }>;
      for (const r of rows) {
        if (r.hidden) removed += 1;
        else
          skipped.push({
            id: r.run_id,
            label: labels.get(r.run_id) ?? 'la run',
            reason: r.reason ?? 'Non si può togliere.',
          });
      }
    }
    if (stopped)
      await this.log(
        ws,
        null,
        'run.cancelled',
        `${await this.myName(ws)} ha fermato ${stopped === 1 ? '1 run' : `${stopped} run`} per toglierle dalla lista`,
        null,
      );
    this.emit(ws, 'runs', 'agents', 'activity', 'wall', 'clients');
    return { stopped, removed, skipped };
  }

  /** "Ferma tutto" (decisione 474): ogni run in coda o in corso che posso fermare, anche solo di un cliente. */
  async stopAllRuns(ws: Id, options?: { clientId?: Id | null } | null): Promise<StopAllResult> {
    const c = await this.ctx(ws);
    if (c.role === 'viewer') throw new DataError('forbidden', 'Il ruolo Viewer non può fermare le run.');
    const clientId = options?.clientId ?? null;
    const views = (await this.runViews(ws, c, 200)).filter(
      (v) => v.canStop && isRunActive(v.run) && (clientId == null || v.run.clientId === clientId),
    );
    const skipped: SkippedItem[] = [];
    let stopped = 0;
    for (const v of views) {
      try {
        await this.stopOne(ws, c, v.run.id);
        stopped += 1;
      } catch (e) {
        skipped.push({
          id: v.run.id,
          label: v.agent.name,
          reason: e instanceof Error ? e.message : 'Non sono riuscito a fermarla.',
        });
      }
    }
    if (stopped) {
      const client = clientId ? views.find((v) => v.client)?.client?.name : null;
      await this.log(
        ws,
        clientId,
        'run.stopped_all',
        `${await this.myName(ws)} ha fermato tutto${client ? ` su ${client}` : ''}: ${stopped === 1 ? '1 run' : `${stopped} run`}`,
        null,
      );
    }
    this.emit(ws, 'runs', 'agents', 'activity', 'wall', 'clients');
    return { stopped, skipped };
  }

  // ------------------------------------------------------------ Chat della squadra
  /**
   * Chat come **la persona** (`chatFor`): le RLS decidono chi legge (membri del workspace, canali cliente come i
   * clienti) e chi scrive (Capo, Manager e Operatore; il Viewer no). Nessun metodo usa il ruolo service.
   */
  private async chatChannel(ws: Id, channel: ChatChannelKey): Promise<{ clientId: Id | null }> {
    const clientId = chatChannelClientId(channel);
    if (clientId) {
      // un cliente che la persona non vede (o di un altro workspace) è un canale che non esiste per lei
      const client = await this.store.clients.get(clientId);
      if (!client || client.workspaceId !== ws) throw new DataError('not_found', 'Canale non trovato.');
    }
    return { clientId };
  }

  async listChatChannels(ws: Id): Promise<ChatChannelView[]> {
    await this.ctx(ws);
    const chat = this.rt.chatFor(this.me());
    const [channels, unread] = await Promise.all([chat.channels(ws), chat.unreadCounts(ws)]);
    return channels.map((channel) => {
      const u = unread.find((x) => x.channel === channel.key);
      return {
        channel,
        unread: u?.unread ?? 0,
        mentions: u?.mentions ?? 0,
        lastMessageAt: u?.lastMessageAt ?? null,
      };
    });
  }

  async listChatMessages(
    ws: Id,
    channel: ChatChannelKey,
    options?: { beforeId?: Id | null; limit?: number | null } | null,
  ): Promise<ChatPage> {
    await this.ctx(ws);
    await this.chatChannel(ws, channel);
    const limit = options?.limit ?? CHAT_PAGE_SIZE;
    // un messaggio in più dice se ce ne sono di più vecchi, senza una seconda lettura
    const rows = await this.rt
      .chatFor(this.me())
      .list(ws, channel, { beforeId: options?.beforeId ?? null, limit: limit + 1 });
    const hasMore = rows.length > limit;
    return { messages: hasMore ? rows.slice(rows.length - limit) : rows, hasMore };
  }

  /**
   * Risposte degli agenti ai messaggi delle persone (decisioni 382-389): "sta scrivendo" = prenotata e non ancora
   * pubblicata (e non da più di PERSON_REPLY_TYPING_MAX_SECONDS: una chiamata ferma non resta appesa); `claimed` = i
   * messaggi presi in carico da un computer (se un messaggio non c'è dopo ~20 s, l'app dice che nessun computer è acceso).
   */
  async getChatReplyState(ws: Id, channel: ChatChannelKey): Promise<ChatReplyStateView> {
    await this.ctx(ws);
    await this.chatChannel(ws, channel);
    const rows = await this.rt.personRepliesFor(this.me()).state(ws, channel);
    return {
      typing: rows
        .filter((r) => !r.replied && r.ageSeconds <= PERSON_REPLY_TYPING_MAX_SECONDS)
        .map((r) => ({ messageId: r.messageId, agentSlug: r.agentSlug })),
      claimed: [...new Set(rows.map((r) => r.messageId))],
    };
  }

  async postChatMessage(
    ws: Id,
    channel: ChatChannelKey,
    text: string,
    options?: { replyTo?: Id | null } | null,
  ): Promise<ChatMessage> {
    const c = await this.ctx(ws);
    if (c.role === 'viewer')
      throw new DataError('forbidden', 'Il ruolo Viewer può leggere la chat, non scriverci.');
    await this.chatChannel(ws, channel);
    try {
      return await this.rt
        .chatFor(this.me())
        .post({ workspaceId: ws, channel, text, replyTo: options?.replyTo ?? null });
    } catch (e) {
      if (e instanceof ChatMessageRejected)
        throw new DataError(
          'invalid',
          e.reason === 'empty' ? 'Scrivi qualcosa prima di inviare.' : e.message,
        );
      throw e;
    }
  }

  async markChatRead(ws: Id, channel: ChatChannelKey, upToMessageId?: Id | null): Promise<void> {
    await this.ctx(ws);
    await this.chatChannel(ws, channel);
    await this.rt.chatFor(this.me()).markRead(ws, channel, upToMessageId ?? null);
    // un "letto" cambia solo i contatori di chi legge: avvisa le sessioni della persona, non tutto il workspace
    this.rt.notify.topicsFor(this.me(), ws, 'chatRead');
  }

  // ------------------------------------------------------------ Connessioni e costi
  private connectorView(
    id: string,
    c: Ctx,
    all: ConnectorStatuses,
    settings: WorkspaceSettings,
  ): ConnectorView {
    const meta = CONNECTOR_META.find((x) => x.id === id) as (typeof CONNECTOR_META)[number];
    const mine = all.filter((s) => s.userId === this.userId);
    const lights = this.lights(mine);
    const st = mine.find((s) => s.connectorId === id);
    // l'account atteso conta solo per i servizi dell'agenzia (oggi nessuno: ElevenLabs, MuAPI e Higgsfield sono
    // personali dalla decisione 410, ognuno con i suoi crediti)
    const expected =
      meta.ownership === 'agency' ? (settings.expectedAgencyAccounts[id]?.label ?? null) : null;
    const accountLabel = st?.accountLabel ?? null;
    const light = lights[id] ?? 'grey';
    const mismatch = !!expected && !!accountLabel && accountLabel !== expected;
    return {
      id,
      name: meta.name,
      service: meta.service,
      ownership: meta.ownership,
      statusBar: meta.statusBar,
      light: mismatch && light === 'green' ? 'yellow' : light,
      accountLabel,
      latencyMs: st?.latencyMs ?? null,
      detail: mismatch
        ? `Account diverso da quello atteso (${expected}).`
        : (st?.detail ?? (light === 'grey' ? 'Non collegato' : null)),
      lastCheckedAt: st?.lastCheckedAt ?? null,
      expectedAccount: expected,
      accountMismatch: mismatch,
      people:
        meta.ownership === 'app'
          ? []
          : c.members.map((m) => {
              const s = all.find((x) => x.userId === m.userId && x.connectorId === id);
              return {
                name: m.displayName,
                light: (s?.light ?? 'grey') as Light,
                accountLabel: s?.accountLabel ?? (s ? m.displayName : null),
              };
            }),
      reach: DEMO_REACH[id] ?? [],
    };
  }

  async listConnectors(ws: Id): Promise<ConnectorView[]> {
    const c = await this.ctx(ws);
    const [all, settings] = await Promise.all([
      this.store.collaboration.listConnectorStatus(ws),
      this.store.workspaces.getSettings(ws),
    ]);
    return CONNECTOR_META.map((m) => this.connectorView(m.id, c, all, settings));
  }

  /** Prova di un connettore: in modalità simulata conferma lo stato del computer di chi la lancia. */
  async testConnector(ws: Id, id: Id): Promise<ConnectorView> {
    const c = await this.ctx(ws);
    if (!CONNECTOR_META.some((m) => m.id === id)) throw new DataError('not_found', 'Connettore non trovato.');
    const me = this.me();
    const dev = await this.myDevice(ws);
    if (!this.rt.simulated) {
      // in produzione la prova la fa il computer della persona (job `health_check`): la spia si aggiorna da sola
      if (!dev)
        throw new DataError(
          'blocked',
          'Nessun computer tuo è collegato a questa agenzia: avvia HQ Lab sul tuo computer (pagina Collega Claude) e riprova.',
        );
      await this.store.jobs.enqueue({
        workspaceId: ws,
        kind: 'health_check',
        source: 'manual',
        payload: { connectorId: id },
        requiredCapabilities: [],
        targetDeviceId: dev.id,
        targetUserId: me,
        maxAttempts: 1,
      });
      this.emit(ws, 'runs');
      const [all, settings] = await Promise.all([
        this.store.collaboration.listConnectorStatus(ws),
        this.store.workspaces.getSettings(ws),
      ]);
      return this.connectorView(id, c, all, settings);
    }
    const own = (await this.store.collaboration.listConnectorStatus(ws, { userId: me })).find(
      (s) => s.connectorId === id,
    );
    if (own && own.light !== 'grey')
      await this.store.collaboration.upsertConnectorStatus({
        workspaceId: ws,
        userId: me,
        deviceId: own.deviceId ?? dev?.id ?? null,
        connectorId: id,
        light: 'green',
        accountLabel: own.accountLabel,
        latencyMs: 180 + (id.length % 7) * 30,
        detail: 'Test superato (simulato)',
      });
    this.emit(ws, 'connectors', 'wall');
    const [all, settings] = await Promise.all([
      this.store.collaboration.listConnectorStatus(ws),
      this.store.workspaces.getSettings(ws),
    ]);
    return this.connectorView(id, c, all, settings);
  }

  /**
   * "Aggiorna i connettori" (decisione 377): UN job `health_check` senza `connectorId` per il mio computer, che ricontrolla
   * tutto il mio Claude Code. Se ce n'è già uno in coda o in corso (e non vecchio) non ne accoda un altro.
   */
  async refreshMyConnectors(ws: Id): Promise<RefreshConnectorsResult> {
    const c = await this.ctx(ws);
    if (c.role === 'viewer') throw new DataError('forbidden', VIEWER_MESSAGE);
    const me = this.me();
    const nowMs = Date.now();
    // il computer della persona in questa agenzia: il visto più di recente
    const dev = (await this.devices(ws))
      .filter((d) => d.userId === this.userId)
      .sort((a, b) => b.lastSeenAt.localeCompare(a.lastSeenAt))[0];
    if (!dev) throw new DataError('blocked', NO_COMPUTER_MESSAGE);
    if (this.rt.simulated) {
      // simulazione: nessun computer vero, le spie si riscrivono subito (stessa luce, ora nuova)
      for (const s of await this.store.collaboration.listConnectorStatus(ws, { userId: me }))
        await this.store.collaboration.upsertConnectorStatus({
          workspaceId: ws,
          userId: me,
          deviceId: s.deviceId ?? dev.id,
          connectorId: s.connectorId,
          light: s.light,
          accountLabel: s.accountLabel,
          latencyMs: s.latencyMs,
          detail: s.detail,
        });
      this.emit(ws, 'connectors', 'wall');
      return { state: 'queued', startedAt: new Date(nowMs).toISOString() };
    }
    if (nowMs - new Date(dev.lastSeenAt).getTime() > DEVICE_ONLINE_MS)
      throw new DataError('blocked', COMPUTER_OFF_MESSAGE);
    const open = await this.gw.select('job_queue', {
      where: [
        f.eq('workspace_id', ws),
        f.eq('kind', 'health_check'),
        f.eq('target_device_id', dev.id),
        f.in('status', ['queued', 'claimed', 'running']),
      ],
      order: [{ column: 'created_at', desc: true }],
      limit: 20,
    });
    const live = open
      .map((r) => ({ status: String(r.status), createdAt: new Date(r.created_at as string).toISOString() }))
      .find((j) => isLiveRefreshJob(j, nowMs));
    if (live) return { state: 'already_running', startedAt: live.createdAt };
    const job = await this.store.jobs.enqueue({
      workspaceId: ws,
      kind: 'health_check',
      source: 'manual',
      payload: {},
      requiredCapabilities: [],
      targetDeviceId: dev.id,
      targetUserId: me,
      maxAttempts: 1,
    });
    this.emit(ws, 'runs');
    return { state: 'queued', startedAt: job?.createdAt ?? new Date(nowMs).toISOString() };
  }

  /** «Riprova adesso» (decisione 553): se il limite di Claude è ancora finito, il primo lavoro rimette la pausa. */
  async resumeMyComputers(ws: Id): Promise<void> {
    const c = await this.ctx(ws);
    if (c.role === 'viewer') throw new DataError('forbidden', VIEWER_MESSAGE);
    const mine = (await this.devices(ws)).filter((d) => d.userId === this.userId && d.pausedUntil);
    for (const d of mine) await this.store.collaboration.pauseDevice(d.id, null);
    this.emit(ws, 'connectors', 'agents');
  }

  // ------------------------------------------------------------ Account Claude del computer (decisioni 401-408)
  // Il computer di chi chiede esce dall'account e rifà l'accesso (`claude auth logout/login`); qui solo la richiesta, la
  // lettura della sessione e il codice incollato. Ruoli e proprietà li controllano le RPC del DB (stesso codice in
  // simulazione e in produzione). Il codice non torna mai indietro: solo dal DB al computer, e si cancella.
  private claudeLoginView(r: ClaudeLoginSessionRow): ClaudeLoginView {
    return {
      id: r.id,
      phase: r.phase,
      loginUrl: r.loginUrl,
      needsCode: r.needsCode,
      codePending: r.codePending,
      message: r.message,
      createdAt: r.createdAt,
      expiresAt: r.expiresAt,
      finishedAt: r.finishedAt,
    };
  }

  async startClaudeAccountSwitch(ws: Id): Promise<ClaudeLoginView> {
    const c = await this.ctx(ws);
    if (c.role === 'viewer') throw new DataError('forbidden', VIEWER_MESSAGE);
    if (this.rt.simulated) {
      // simulazione: il "computer" è un Worker sul server; il suo battito si rinnova qui (in produzione lo fa il computer vero)
      const dev = await this.myDevice(ws);
      if (dev)
        await this.store.collaboration.registerDevice({
          workspaceId: ws,
          userId: dev.userId,
          machineId: dev.machineId,
          name: dev.name,
          platform: dev.platform,
          appVersion: dev.appVersion,
          capabilities: dev.capabilities,
        });
    }
    const row = await createClaudeLoginRepository(this.gw).enqueue(ws);
    this.emit(ws, 'runs');
    return this.claudeLoginView(row);
  }

  async getClaudeAccountSwitch(ws: Id): Promise<ClaudeLoginView | null> {
    await this.ctx(ws);
    const row = await createClaudeLoginRepository(this.gw).latest(ws);
    return row ? this.claudeLoginView(row) : null;
  }

  async submitClaudeLoginCode(ws: Id, sessionId: Id, code: string): Promise<ClaudeLoginView> {
    await this.ctx(ws);
    const row = await createClaudeLoginRepository(this.gw).submitCode(sessionId, code);
    if (row.workspaceId !== ws) throw new DataError('not_found', 'Accesso non trovato.');
    return this.claudeLoginView(row);
  }

  async cancelClaudeAccountSwitch(ws: Id, sessionId: Id): Promise<ClaudeLoginView> {
    await this.ctx(ws);
    const row = await createClaudeLoginRepository(this.gw).cancel(sessionId);
    if (row.workspaceId !== ws) throw new DataError('not_found', 'Accesso non trovato.');
    this.emit(ws, 'runs');
    return this.claudeLoginView(row);
  }

  async listConnectorAuthLinks(ws: Id): Promise<ConnectorAuthLink[]> {
    await this.ctx(ws);
    return (await createClaudeLoginRepository(this.gw).listAuthLinks(ws)).map((l) => ({ ...l }));
  }

  async getCosts(ws: Id): Promise<CostsSnapshot> {
    const c = await this.ctx(ws);
    const [settings, rows, runs, clients, drafts] = await Promise.all([
      this.store.workspaces.getSettings(ws),
      this.gw.select('cost_ledger', {
        where: [f.eq('workspace_id', ws)],
        order: [{ column: 'created_at', desc: true }],
        limit: 200,
      }),
      this.store.runs.list(ws, { limit: 200 }),
      this.store.clients.list(ws),
      this.store.drafts.list(ws, { status: ['pending'] }),
    ]);
    const costs = parseRows(
      CostEntry,
      rows,
      numerics('units', 'costEstimatedEur', 'costActualEur', 'virtualCostUsd'),
    );
    const entries: CostView[] = costs.map((entry) => ({
      entry,
      clientName: clients.find((x) => x.id === entry.clientId)?.name ?? null,
      userName: entry.userId ? this.nameOf(c, entry.userId) : null,
      serviceName: connectorName(entry.service),
    }));
    const byService = new Map<string, number>();
    for (const e of costs)
      byService.set(e.service, (byService.get(e.service) ?? 0) + (e.costActualEur ?? e.costEstimatedEur));
    const ai = new Map<
      'opus' | 'sonnet' | 'haiku',
      { inputTokens: number; outputTokens: number; eur: number }
    >();
    for (const r of runs)
      for (const u of r.modelUsage) {
        const t = tierOf(u.model);
        const row = ai.get(t) ?? { inputTokens: 0, outputTokens: 0, eur: 0 };
        row.inputTokens += u.inputTokens;
        row.outputTokens += u.outputTokens;
        row.eur +=
          (u.inputTokens * PRICE_EUR_PER_MTOK[t][0] + u.outputTokens * PRICE_EUR_PER_MTOK[t][1]) / 1_000_000;
        ai.set(t, row);
      }
    // chiamate a Claude fuori dalle run (risposte tra agenti in chat, contratti 1.5): token nel registro, 0 €
    for (const e of costs) {
      if (e.service !== 'claude' || e.inputTokens == null || e.outputTokens == null) continue;
      const t = tierOf(e.model ?? 'haiku');
      const row = ai.get(t) ?? { inputTokens: 0, outputTokens: 0, eur: 0 };
      row.inputTokens += e.inputTokens;
      row.outputTokens += e.outputTokens;
      row.eur +=
        (e.inputTokens * PRICE_EUR_PER_MTOK[t][0] + e.outputTokens * PRICE_EUR_PER_MTOK[t][1]) / 1_000_000;
      ai.set(t, row);
    }
    return {
      capEur: settings.monthlySpendCapEur,
      spentMonthEur: await this.store.costs.monthTotalEur(ws, romeMonth(new Date())),
      entries,
      byService: [...byService]
        .map(([service, eur]) => ({ service, name: connectorName(service), eur }))
        .sort((a, b) => b.eur - a.eur),
      aiByModel: [...ai].map(([tier, v]) => ({ tier, ...v })),
      pending: drafts
        .filter((d) => d.estimatedCostEur)
        .map((d) => ({
          draftId: d.id,
          title: d.title,
          eur: d.estimatedCostEur as number,
          agentName: catalogOf(d.agentSlug)?.name ?? d.agentSlug,
        })),
    };
  }

  async listHistory(
    ws: Id,
    q?: { clientId?: Id | null; before?: HistoryCursor | null } | null,
  ): Promise<HistoryPage> {
    await this.ctx(ws);
    const clients = await this.store.clients.list(ws);
    return readHistory({
      before: q?.before,
      client: (id) => clients.find((c) => c.id === id) ?? null,
      read: (upTo, limit) =>
        this.store.collaboration.listActivity(ws, {
          limit,
          ...(q?.clientId ? { clientId: q.clientId } : {}),
          ...(upTo ? { until: upTo } : {}),
        }),
    });
  }

  async getSavings(ws: Id): Promise<SavingsSnapshot> {
    await this.requireCapo(ws);
    const [settings, rows] = await Promise.all([
      this.store.workspaces.getSettings(ws),
      this.gw.rpc('savings_by_month', { p_workspace_id: ws, p_months: 6 }, 'rows') as Promise<
        { month: string; agent_slug: string | null; runs: number | string; eur: number | string }[]
      >,
    ]);
    const today = zonedDay(new Date(), settings.timezone);
    const months = new Map<string, MonthWork>([
      [today.slice(0, 7), { month: today.slice(0, 7), runs: {}, spentEur: 0 }],
    ]);
    for (const r of rows) {
      const m = months.get(r.month) ?? { month: r.month, runs: {}, spentEur: 0 };
      months.set(r.month, m);
      if (r.agent_slug) m.runs[r.agent_slug] = Number(r.runs);
      else m.spentEur += Number(r.eur);
    }
    return {
      months: [...months.values()].sort((a, b) => b.month.localeCompare(a.month)),
      salaries: settings.agentSalaries,
      claudeMonthlyEur: settings.claudeMonthlyEur,
      today,
    };
  }

  // ------------------------------------------------------------ Memoria e apprendimento
  async listMemory(ws: Id, q?: { text?: string; scope?: MemoryEntry['scope'] }): Promise<MemoryEntry[]> {
    await this.ctx(ws);
    const rows = await this.gw.select('memory_entries', {
      where: [f.eq('workspace_id', ws), f.eq('status', 'active')],
      order: [{ column: 'updated_at', desc: true }],
    });
    const t = q?.text?.trim().toLowerCase();
    return parseRows(MemoryEntry, rows, memoryRowFix).filter(
      (m) =>
        (!q?.scope || m.scope === q.scope) &&
        (!t || `${m.title} ${m.body} ${m.tags.join(' ')}`.toLowerCase().includes(t)),
    );
  }

  async getLearning(ws: Id): Promise<LearningSnapshot> {
    await this.ctx(ws);
    const [lessons, feedback] = await Promise.all([
      this.store.learning.listLessons(ws),
      this.feedbackRows(ws),
    ]);
    const votes = feedback.filter((x) => x.type === 'vote' && x.value != null).map((x) => x.value as number);
    return {
      lessons,
      feedback: {
        total: feedback.length,
        approvedFirstTry: feedback.filter((x) => x.type === 'approved_first_try').length,
        edited: feedback.filter((x) => x.type === 'edited').length,
        rejected: feedback.filter((x) => x.type === 'rejected').length,
        averageVote: votes.length ? votes.reduce((a, b) => a + b, 0) / votes.length : null,
      },
      // gli esperimenti sui prompt non hanno ancora una tabella: nessuno in modalità simulata
      experiments: [],
    };
  }

  async decideLesson(ws: Id, lessonId: Id, status: Lesson['status']): Promise<void> {
    const c = await this.ctx(ws);
    // la stessa regola del database (RLS su `lessons`): valgono per tutta l’agenzia
    if (c.role !== 'capo') throw new DataError('forbidden', 'Le regole degli agenti le decide il Capo.');
    if (status === 'proposed') throw new DataError('invalid', 'Una lezione si può solo attivare o ritirare.');
    const lesson = (await this.store.learning.listLessons(ws)).find((l) => l.id === lessonId);
    if (!lesson) throw new DataError('not_found', 'Lezione non trovata.');
    if (lesson.status === 'retired')
      throw new DataError(
        'conflict',
        'Una lezione ritirata non si riattiva: se serve, Alfred la propone di nuovo.',
      );
    await this.store.learning.decideLesson(lessonId, status);
    await this.log(
      ws,
      lesson.clientId,
      `lesson.${status}`,
      `${await this.myName(ws)} ha ${status === 'active' ? 'attivato' : 'ritirato'} una lezione di Alfred`,
      { type: 'lesson', id: lessonId },
    );
    this.emit(ws, 'memory', 'activity');
  }

  // ------------------------------------------------------------ Team
  async getTeam(ws: Id): Promise<TeamSnapshot> {
    const c = await this.ctx(ws);
    const [settings, devices, clients, presence] = await Promise.all([
      this.store.workspaces.getSettings(ws),
      this.devices(ws),
      this.store.clients.list(ws),
      this.store.collaboration.listPresence(ws),
    ]);
    const now = Date.now();
    return {
      members: c.members.map((member) => ({
        member,
        assignedClientIds: c.assignments.filter((a) => a.userId === member.userId).map((a) => a.clientId),
        online:
          member.userId === this.userId ||
          presence.some(
            (p) =>
              p.userId === member.userId &&
              now - new Date(p.lastSeenAt).getTime() < PRESENCE_ONLINE_SECONDS * 1000,
          ),
      })),
      invites: await listInviteViews(this.gestione(c), ws),
      settings,
      devices,
      clients: clients.map((x) => ({ id: x.id, name: x.name })),
      canManage: c.role === 'capo',
    };
  }

  private async requireCapo(ws: Id): Promise<Ctx> {
    const c = await this.ctx(ws);
    if (c.role !== 'capo')
      throw new DataError('forbidden', 'Solo il Capo può modificare team e impostazioni.');
    return c;
  }

  async inviteMember(ws: Id, email: string, role: MemberRole, displayName?: string | null): Promise<void> {
    await inviteFlow(this.gestione(await this.ctx(ws)), ws, email, role, displayName);
    this.emit(ws, 'settings');
  }

  /** Nuova agenzia: la crea solo il gestore della piattaforma (la RPC lo verifica); chi crea ne diventa Capo. */
  async createWorkspace(input: NewWorkspaceInput): Promise<Workspace> {
    this.me();
    return this.store.workspaces.create({ ...input, catalog: buildWorkspaceCatalog() });
  }

  // ------------------------------------------------------------ Gestione: inviti, nuovo cliente, connessioni (F3-F5)
  async revokeInvite(ws: Id, inviteId: Id): Promise<void> {
    await revokeInviteFlow(this.gestione(await this.ctx(ws)), ws, inviteId);
    this.emit(ws, 'settings');
  }

  async createClient(ws: Id, input: NewClientForm): Promise<CreateClientResult> {
    const res = await createClientFlow(this.gestione(await this.ctx(ws)), ws, input);
    const { id, name } = res.client;
    const created = makeEvent(
      'client.created',
      ws,
      { type: 'person', userId: this.me() },
      { clientId: id, name },
    );
    await this.rt.publish(created).catch(() => {});
    await this.startAfter(ws, created, `Con il nuovo cliente ${name}`, { type: 'client', id });
    this.emit(ws, 'clients', 'agents', 'activity', 'chat');
    return res;
  }

  // ------------------------------------------------------------ Rilevamento account GHL e Meta (decisioni 390-397)
  // La ricerca la fa il computer di chi chiede (job `account_discovery`, Claude Code in sola lettura); qui solo la
  // richiesta e la lettura dello stato. Ruoli e agenzia li controllano le RPC del DB (stesso codice in simulazione e produzione).
  async startAccountDiscovery(
    ws: Id,
    input: { clientId: Id | null; hints: DiscoveryHintsInput },
  ): Promise<AccountDiscovery> {
    await this.ctx(ws);
    return this.store.accountDiscoveries.enqueue({
      workspaceId: ws,
      clientId: input.clientId,
      hints: input.hints,
    });
  }

  async getAccountDiscovery(ws: Id, discoveryId: Id): Promise<AccountDiscovery> {
    await this.ctx(ws);
    const d = await this.store.accountDiscoveries.get(discoveryId);
    if (!d || d.workspaceId !== ws) throw new DataError('not_found', 'Ricerca non trovata.');
    return d;
  }

  async cancelAccountDiscovery(ws: Id, discoveryId: Id): Promise<AccountDiscovery> {
    await this.getAccountDiscovery(ws, discoveryId);
    return this.store.accountDiscoveries.cancel(discoveryId);
  }

  // ------------------------------------------------------------ «Passa a Claude Code» (decisioni 510-514)
  // La finestra la apre il computer di chi clicca (job `claude_code_session`); qui solo richiesta, lettura e chiusura.
  // Chi può cosa lo decidono le RPC e le RLS del DB, uguali in simulazione e in produzione.
  private claudeCodeView(c: Ctx, s: ClaudeCodeSession, devices: Device[]): ClaudeCodeSessionView {
    const { workspaceId: _ws, requestedBy, deviceId, jobId: _job, updatedAt: _upd, ...rest } = s;
    const device = devices.find((d) => d.id === deviceId);
    return {
      ...rest,
      deviceName: device?.name ?? null,
      deviceOnline: device ? this.isOnline(device) : null,
      requestedByName: this.nameOf(c, requestedBy),
      mine: requestedBy === this.userId,
    };
  }

  async startClaudeCode(ws: Id, input: { clientId: Id | null }): Promise<ClaudeCodeSessionView> {
    const c = await this.ctx(ws);
    if (this.rt.simulated && c.role !== 'viewer') {
      // simulazione: il computer è un Worker sul server; battito e capacità si rinnovano qui
      const dev = await this.myDevice(ws);
      if (dev)
        await this.store.collaboration.registerDevice({
          workspaceId: ws,
          userId: dev.userId,
          machineId: dev.machineId,
          name: dev.name,
          platform: dev.platform,
          appVersion: dev.appVersion,
          capabilities: [...new Set([...dev.capabilities, 'claude', CLAUDE_CODE_CAPABILITY])],
        });
    }
    const row = await createClaudeCodeRepository(this.gw).start(ws, input.clientId);
    this.emit(ws, 'claudeCode', 'runs');
    return this.claudeCodeView(c, row, await this.devices(ws));
  }

  async getClaudeCode(ws: Id): Promise<ClaudeCodeOverview> {
    const c = await this.ctx(ws);
    const repo = createClaudeCodeRepository(this.gw);
    const me = this.userId;
    const now = new Date();
    // «oggi» nel fuso dell'agenzia comincia al massimo 25 ore fa (il giorno in cui torna l'ora solare)
    const since = new Date(now.getTime() - 25 * 3_600_000).toISOString();
    const [mine, others, devices, settings] = await Promise.all([
      me ? repo.latestOf(ws, me) : null,
      me && c.role === 'capo' ? repo.listOthers(ws, me, since) : [],
      this.devices(ws),
      this.store.workspaces.getSettings(ws),
    ]);
    return {
      mine: mine ? this.claudeCodeView(c, mine, devices) : null,
      others: others
        .filter((s) => isClaudeCodeOfToday(s, now, settings.timezone))
        .map((s) => this.claudeCodeView(c, s, devices)),
    };
  }

  private async claudeCodeSession(ws: Id, sessionId: Id): Promise<ClaudeCodeSession> {
    const s = await createClaudeCodeRepository(this.gw).get(sessionId);
    if (!s || s.workspaceId !== ws) throw new DataError('not_found', 'Sessione di Claude Code non trovata.');
    return s;
  }

  async listClaudeCodeEvents(
    ws: Id,
    sessionId: Id,
    options: { afterSeq?: number } = {},
  ): Promise<ClaudeCodeEvent[]> {
    await this.ctx(ws);
    await this.claudeCodeSession(ws, sessionId);
    return createClaudeCodeRepository(this.gw).listEvents(sessionId, options);
  }

  async closeClaudeCode(ws: Id, sessionId: Id): Promise<ClaudeCodeSessionView> {
    const c = await this.ctx(ws);
    const repo = createClaudeCodeRepository(this.gw);
    // prima l'agenzia: non si chiude una sessione di un'altra chiamando da qui
    const before = await repo.get(sessionId);
    if (before && before.workspaceId !== ws)
      throw new DataError('not_found', 'Sessione di Claude Code non trovata.');
    const row = await repo.close(sessionId);
    this.emit(ws, 'claudeCode', 'runs');
    return this.claudeCodeView(c, row, await this.devices(ws));
  }

  /** Pagina Facebook, Instagram e utente dei post, dentro la Location del cliente (decisione 563). */
  async startSocialAccountSearch(ws: Id, clientId: Id): Promise<AccountDiscovery> {
    await this.ctx(ws);
    await this.clientOf(ws, clientId);
    return this.store.accountDiscoveries.enqueueSocial(clientId);
  }

  async getSocialAccountSearch(ws: Id, clientId: Id): Promise<AccountDiscovery | null> {
    await this.ctx(ws);
    await this.clientOf(ws, clientId);
    return this.store.accountDiscoveries.latestSocial(clientId);
  }

  async linkClientAccount(ws: Id, clientId: Id, account: NewClientAccount): Promise<ClientAccount> {
    await this.ctx(ws);
    await this.clientOf(ws, clientId);
    const row = await this.store.clientExtras.linkAccount(clientId, account);
    if (isSocialAccount(row)) await this.relinkPosts(ws, clientId);
    // collegata la Location si legge subito cosa c'è già (decisione 582): se non parte, il collegamento resta buono
    if (row.service === 'ghl' && row.kind === 'location')
      await this.store.clientResearches.enqueue({ clientId, scope: 'ghl' }).catch(() => null);
    this.emit(ws, 'clients', 'agents', 'connectors', 'activity');
    return row;
  }

  // ------------------------------------------------------------ Ricerca attiva del cliente (decisione 582)
  // La fa il computer di chi chiede (job `client_research`, in sola lettura). Il lavoro letto in GoHighLevel va da solo
  // nella memoria del cliente; i dati del web si salvano solo quando una persona dice che sono giusti.
  async startClientResearch(
    ws: Id,
    clientId: Id,
    input: { scope?: ResearchScope; hint?: string | null } = {},
  ): Promise<ClientResearch> {
    await this.ctx(ws);
    await this.clientOf(ws, clientId);
    const row = await this.store.clientResearches.enqueue({ clientId, ...input });
    this.emit(ws, 'clients');
    return row;
  }

  async getClientResearch(ws: Id, clientId: Id): Promise<ClientResearch | null> {
    await this.ctx(ws);
    await this.clientOf(ws, clientId);
    return this.store.clientResearches.get(clientId);
  }

  async cancelClientResearch(ws: Id, clientId: Id): Promise<ClientResearch> {
    await this.ctx(ws);
    await this.clientOf(ws, clientId);
    const row = await this.store.clientResearches.cancel(clientId);
    this.emit(ws, 'clients');
    return row;
  }

  async confirmClientResearch(
    ws: Id,
    clientId: Id,
    review: ClientResearchReview,
  ): Promise<ConfirmResearchResult> {
    const c = await this.ctx(ws);
    const client = await this.clientOf(ws, clientId);
    if (!this.canLead(c, clientId))
      throw new DataError('forbidden', 'I dati del cliente li conferma il Capo o il Manager del cliente.');
    const row = await this.store.clientResearches.get(clientId);
    if (!row) throw new DataError('not_found', 'Ricerca non trovata.');
    if (row.requestId !== review.requestId || isResearchActive(row.phase))
      throw new DataError('conflict', 'Nel frattempo è partita una nuova ricerca: guarda quella.');
    if (row.webReviewedAt) throw new DataError('conflict', 'Questi dati li ha già controllati qualcuno.');
    const { timezone } = await this.store.workspaces.getSettings(ws);
    let out: ReturnType<typeof applyResearch>;
    try {
      out = applyResearch(client, row.web?.findings ?? [], review, zonedDay(new Date(), timezone));
    } catch (e) {
      throw new DataError('invalid', `Controlla i dati: ${(e as Error).message}.`);
    }
    if (Object.keys(out.details).length > 0)
      await writeClientDetails({ gw: this.gw, store: this.store }, clientId, out.details);
    if (Object.keys(out.profile).length > 0) await writeClientProfile({ gw: this.gw }, clientId, out.profile);
    if (out.memory)
      await saveResearchMemory(
        this.store.memory,
        'web',
        { workspaceId: ws, clientId, author: { type: 'person', userId: this.me() } },
        out.memory,
      );
    // per ultimo: se qualcosa non si è salvato, i dati restano lì da confermare
    const research = await this.store.clientResearches.review(clientId, review.requestId);
    const me = await this.myName(ws);
    await this.log(
      ws,
      clientId,
      'client.research_confirmed',
      out.accepted === 0
        ? `${me} ha scartato i dati trovati sul web per ${client.name}`
        : `${me} ha confermato ${out.accepted === 1 ? '1 dato trovato' : `${out.accepted} dati trovati`} sul web per ${client.name}`,
      { type: 'client', id: clientId },
    );
    this.emit(ws, 'clients', 'activity', 'memory');
    return { saved: out.accepted, research };
  }

  async getConnectionsMatrix(ws: Id, clientId: Id | null): Promise<ConnectionsMatrix> {
    return connectionsFlow(this.gestione(await this.ctx(ws)), ws, clientId, Date.now());
  }

  /** Ciò che `gestione.ts` chiede al servizio. Ganci del Drive: simulato (subito); in produzione un job `drive_sync`. */
  private gestione(ctx: Ctx): GestioneEnv {
    return {
      store: this.store,
      gw: this.gw,
      userId: this.me(),
      ctx,
      drive: {
        // simulazione: link o nome (la cartella si crea); produzione: solo un link https di una cartella Drive
        resolve: (raw) => this.rt.resolveDriveRoot(raw),
        rpcSavesLink: !this.rt.simulated,
        // simulazione: sottocartelle subito; produzione: job `drive_sync` per un computer con Drive. Il permesso
        // l'ha già controllato la creazione (Capo, o Manager che si assegna da sé).
        ensureStructure: async (ws, clientId, rootFolderId) => {
          const r = await this.rt.driveStructure({
            workspaceId: ws,
            clientId,
            rootFolderId,
            userId: this.me(),
          });
          this.emit(ws, 'runs');
          return r.mode;
        },
      },
    };
  }

  async setMemberRole(ws: Id, userId: Id, role: MemberRole): Promise<void> {
    const c = await this.requireCapo(ws);
    const m = c.members.find((x) => x.userId === userId);
    if (!m) throw new DataError('not_found', 'Persona non trovata.');
    if (m.role === 'capo' && c.members.filter((x) => x.role === 'capo').length === 1 && role !== 'capo')
      throw new DataError('conflict', 'Serve almeno un Capo nel workspace.');
    await this.gw.update('members', [f.eq('workspace_id', ws), f.eq('user_id', userId)], { role });
    this.emit(ws, 'settings', 'presence');
  }

  async setAssignments(ws: Id, userId: Id, clientIds: Id[]): Promise<void> {
    await this.requireCapo(ws);
    await this.gw.delete('client_assignments', [f.eq('workspace_id', ws), f.eq('user_id', userId)]);
    if (clientIds.length)
      await this.gw.insert(
        'client_assignments',
        clientIds.map((clientId) => ({ workspace_id: ws, client_id: clientId, user_id: userId })),
      );
    this.emit(ws, 'settings', 'clients');
  }

  async updateSettings(
    ws: Id,
    patch: Partial<Omit<WorkspaceSettings, 'workspaceId' | 'updatedAt'>>,
  ): Promise<WorkspaceSettings> {
    await this.requireCapo(ws);
    if (
      patch.monthlySpendCapEur != null &&
      (!Number.isFinite(patch.monthlySpendCapEur) || patch.monthlySpendCapEur < 0)
    )
      throw new DataError('invalid', 'Il tetto di spesa non può essere negativo.');
    const s = await this.store.workspaces.updateSettings(ws, patch);
    await this.log(
      ws,
      null,
      'settings.updated',
      `${await this.myName(ws)} ha aggiornato le impostazioni del workspace`,
      null,
    );
    this.emit(ws, 'settings', 'wall', 'activity');
    return s;
  }

  // ------------------------------------------------------------ Lavori a orario (decisione 551)
  async getAutomations(ws: Id): Promise<AutomationsOverview> {
    const c = await this.ctx(ws);
    const [settings, load] = await Promise.all([
      this.store.workspaces.getSettings(ws),
      this.scheduler().weeklyLoad(ws),
    ]);
    return {
      onSince: settings.automationsOnSince ?? null,
      clientPlans: settings.clientPlans,
      perWeek: load.perWeek,
      items: load.items.map((i) => ({
        ...i,
        when: automationsOf(i.agentSlug).find((a) => a.id === i.automationId)?.when ?? '',
      })),
      canManage: c.role === 'capo',
    };
  }

  async setAutomations(ws: Id, on: boolean): Promise<void> {
    await this.requireCapo(ws);
    const { automationsOnSince } = await this.store.workspaces.getSettings(ws);
    if (!!automationsOnSince === on) return;
    // l'ora la dà il server: ciò che era in programma prima di adesso non si recupera
    await this.store.workspaces.updateSettings(ws, {
      automationsOnSince: on ? new Date().toISOString() : null,
    });
    let dropped = 0;
    if (!on) {
      const queued = await this.gw.select('job_queue', {
        columns: ['id'],
        where: [
          f.eq('workspace_id', ws),
          f.eq('status', 'queued'),
          f.eq('kind', 'automation'),
          f.eq('source', 'schedule'),
        ],
      });
      for (const j of queued)
        await this.store.jobs.cancel(j.id as string).then(
          () => dropped++,
          () => {
            /* preso da un computer proprio adesso: finisce il suo lavoro */
          },
        );
    }
    await this.log(
      ws,
      null,
      'automations.toggled',
      `${await this.myName(ws)} ha ${on ? 'acceso' : 'spento'} i lavori a orario${dropped ? ` (annullati ${dropped} in attesa)` : ''}`,
      null,
    );
    this.emit(ws, 'settings', 'agents', 'clients', 'runs', 'activity');
  }

  /** «Un piano per ogni cliente» (decisione 585). Spento, i piani in coda che nessuno ha chiesto si annullano. */
  async setClientPlans(ws: Id, on: boolean): Promise<void> {
    await this.requireCapo(ws);
    const { clientPlans } = await this.store.workspaces.getSettings(ws);
    if (clientPlans === on) return;
    const dropped = Number(await this.gw.rpc('set_client_plans', { p_workspace_id: ws, p_on: on }, 'scalar'));
    await this.log(
      ws,
      null,
      'automations.toggled',
      `${await this.myName(ws)} ha ${on ? 'acceso' : 'spento'} «Un piano per ogni cliente»${dropped ? ` (annullati ${dropped} in attesa)` : ''}`,
      null,
    );
    this.emit(ws, 'settings', 'agents', 'clients', 'runs', 'activity');
  }

  // ------------------------------------------------------------ Google Drive dell'agenzia (decisioni 364-371)
  // Il client OAuth "App desktop" dell'agenzia: lo scrive solo il Capo, tutti ne vedono lo stato. Il secret non torna mai
  // al browser; i valori interi li legge solo il computer di chi opera, con la RPC del DB. Stesso codice in simulazione
  // (PGlite) e in produzione (Supabase): le RPC `*_workspace_drive_client` controllano ruolo e agenzia.
  async getDriveClient(ws: Id): Promise<DriveClientStatus> {
    await this.ctx(ws);
    return this.store.driveClients.status(ws);
  }

  async setDriveClient(
    ws: Id,
    input: { clientId: string; clientSecret: string },
  ): Promise<DriveClientStatus> {
    await this.requireCapo(ws);
    const st = await this.store.driveClients.set({ workspaceId: ws, ...input });
    this.emit(ws, 'settings', 'activity');
    return st;
  }

  async clearDriveClient(ws: Id): Promise<void> {
    await this.requireCapo(ws);
    await this.store.driveClients.clear(ws);
    this.emit(ws, 'settings', 'activity');
  }

  // ------------------------------------------------------------ Bot Telegram (contratti 1.6, docs/TELEGRAM.md)
  // Lato delle persone: sessione della persona (RLS e controlli nelle funzioni del DB). Il bot vero e proprio vive in
  // `./telegram/` e agisce COME la persona passando da qui (`orderForTelegram`, `decideDraft`).

  private tg() {
    // il bot gira solo sul processo che lo ospita (simulazione, o bot vero sul computer): su Vercel non c'è (§11)
    if (!this.rt.telegram)
      throw new DataError(
        'blocked',
        'Telegram non è ancora attivo su questa installazione: il bot arriverà con le Edge Function.',
      );
    return this.rt.telegram;
  }
  private tgRepo() {
    return this.tg().repoFor(this.me());
  }
  /** Con il bot vero non attivo non si crea un codice (consumerebbe uno dei 10 all'ora e non servirebbe a nulla). */
  private assertBotReady(): void {
    const tg = this.tg();
    if (!tg.botUsername)
      throw new DataError(
        'offline',
        tg.real?.status().problem ?? 'Il bot Telegram non è ancora collegato: riprova tra un momento.',
      );
  }
  private codeView(c: TelegramIssuedCode): TelegramCodeView {
    const bot = this.tg().botUsername;
    if (!bot)
      throw new DataError(
        'offline',
        this.tg().real?.status().problem ?? 'Il bot Telegram non è ancora collegato: riprova tra un momento.',
      );
    return {
      kind: c.kind,
      code: c.code,
      expiresAt: c.expiresAt,
      deepLink: `https://t.me/${bot}?${c.kind === 'user' ? 'start' : 'startgroup'}=${c.code}`,
      command: c.kind === 'user' ? `/start ${c.code}` : `/collega ${c.code}`,
    };
  }
  private groupView(g: TelegramGroupRow, c: Ctx): TelegramGroupView {
    return {
      id: g.id,
      clientId: g.clientId,
      clientName: g.clientName,
      title: g.title,
      isTopic: g.messageThreadId !== null,
      notify: g.notify,
      ordersPerHour: g.ordersPerHour,
      linkedByName: g.linkedByName,
      linkedAt: g.linkedAt,
      canManage: c.role === 'capo' || (c.role === 'manager' && this.assigned(c, g.clientId)),
    };
  }

  async getMyTelegramLink(ws: Id): Promise<TelegramLinkView> {
    const c = await this.ctx(ws);
    if (!this.rt.telegram)
      return {
        linked: false,
        telegramUsername: null,
        telegramFirstName: null,
        linkedAt: null,
        botUsername: null,
        canLink: false,
      };
    const link = await this.tgRepo().getMyLink(ws);
    return {
      linked: link !== null,
      telegramUsername: link?.telegramUsername ?? null,
      telegramFirstName: link?.telegramFirstName ?? null,
      linkedAt: link?.linkedAt ?? null,
      botUsername: this.tg().botUsername,
      canLink: c.role !== 'viewer',
    };
  }

  async createTelegramUserCode(ws: Id): Promise<TelegramCodeView> {
    const c = await this.ctx(ws);
    if (c.role === 'viewer')
      throw new DataError(
        'forbidden',
        'Il ruolo Viewer non collega Telegram: dal bot non potrebbe fare nulla.',
      );
    this.assertBotReady();
    const code = await this.tgRepo().createUserCode(ws);
    this.tg().changed();
    return this.codeView(code);
  }

  async unlinkMyTelegram(ws: Id): Promise<void> {
    await this.ctx(ws);
    await this.tgRepo().unlinkUser(ws, this.me());
    this.tg().changed();
  }

  async listTelegramLinks(ws: Id): Promise<TelegramMemberLinkView[]> {
    const c = await this.ctx(ws);
    if (!this.rt.telegram) return [];
    const links = await this.tgRepo().listLinks(ws);
    return links.map((l) => ({
      userId: l.userId,
      displayName: this.nameOf(c, l.userId),
      telegramUsername: l.telegramUsername,
      linkedAt: l.linkedAt,
      lastSeenAt: l.lastSeenAt,
      canUnlink: l.userId === this.userId || c.role === 'capo',
    }));
  }

  async unlinkTelegramMember(ws: Id, userId: Id): Promise<void> {
    await this.ctx(ws);
    await this.tgRepo().unlinkUser(ws, userId);
    this.tg().changed();
  }

  async createTelegramGroupCode(ws: Id, clientId: Id): Promise<TelegramCodeView> {
    await this.ctx(ws);
    const client = await this.store.clients.get(clientId);
    if (!client || client.workspaceId !== ws) throw new DataError('not_found', 'Cliente non trovato.');
    this.assertBotReady();
    const code = await this.tgRepo().createGroupCode(clientId);
    return this.codeView(code);
  }

  async listTelegramGroups(ws: Id, clientId?: Id | null): Promise<TelegramGroupView[]> {
    const c = await this.ctx(ws);
    if (!this.rt.telegram) return [];
    const rows = await this.tgRepo().listGroups(ws, { clientId: clientId ?? null });
    return rows.map((g) => this.groupView(g, c));
  }

  async unlinkTelegramGroup(ws: Id, groupId: Id): Promise<void> {
    await this.ctx(ws);
    const mine = (await this.tgRepo().listGroups(ws)).find((g) => g.id === groupId);
    if (!mine) throw new DataError('not_found', 'Gruppo non trovato.');
    await this.tgRepo().unlinkGroup(groupId);
    // l'avviso "Gruppo scollegato" è già in coda (lo mette la funzione del DB)
    this.tg().changed();
    await this.tg().drain();
  }

  async updateTelegramGroup(
    ws: Id,
    groupId: Id,
    patch: { notify?: TelegramGroupView['notify']; ordersPerHour?: number },
  ): Promise<TelegramGroupView> {
    const c = await this.ctx(ws);
    const mine = (await this.tgRepo().listGroups(ws)).find((g) => g.id === groupId);
    if (!mine) throw new DataError('not_found', 'Gruppo non trovato.');
    await this.tgRepo().updateGroup(groupId, patch);
    const fresh = (await this.tgRepo().listGroups(ws)).find((g) => g.id === groupId) as TelegramGroupRow;
    this.tg().changed();
    return this.groupView(fresh, c);
  }

  /**
   * Ordine a Zeno da Telegram (dopo "Vai"), COME la persona che ha premuto: stessi controlli di `orderToFury` della
   * consolle, con la chiave anti-doppione `telegram:order:<proposta>`. Non è un metodo del browser (non è in `RPC_ARGS`).
   */
  async orderForTelegram(
    ws: Id,
    order: { clientId: Id; text: string; dedupeKey: string },
  ): Promise<{ ok: true; jobId: Id } | { ok: false; reason: string; refusal?: 'agent_off_for_client' }> {
    const me = this.me();
    const c = await this.ctx(ws);
    if (c.role === 'viewer') return { ok: false, reason: 'Il ruolo Viewer è di sola lettura.' };
    const client = await this.store.clients.get(order.clientId);
    if (!client || client.workspaceId !== ws) return { ok: false, reason: 'Cliente non trovato.' };
    if (c.role !== 'capo' && !this.assigned(c, order.clientId))
      return { ok: false, reason: 'Non sei assegnato a questo cliente.' };
    try {
      // sul computer di chi ha premuto Vai: la run nasce con le sue RLS (`launched_by`), un altro computer la rifiuterebbe
      const device = await this.myDevice(ws);
      const launch = await this.rt.launcher(me).orderToFury(
        {
          workspaceId: ws,
          clientId: order.clientId,
          text: order.text,
          dedupeKey: order.dedupeKey,
          targetDeviceId: device?.id ?? null,
        },
        me,
      );
      this.emit(ws, 'agents', 'runs');
      return { ok: true, jobId: launch.job.id };
    } catch (e) {
      const reason = e instanceof Error ? e.message : 'Non sono riuscito a passare l’ordine.';
      // Zeno spento per il cliente: il bot può offrire [Accendi Zeno] (decisione 204; il DB lo ricontrolla)
      if (e instanceof RunnerRefusal && e.code === 'agent_off_for_client')
        return { ok: false, reason, refusal: 'agent_off_for_client' };
      return { ok: false, reason };
    }
  }

  /**
   * Accende Zeno per un cliente da Telegram (dopo [Accendi Zeno] e [Sì]), COME la persona: lo stesso `setClientAgent`
   * di "Accendi Zeno per <cliente>" nella casella ordini (decisione 200), con il ruolo controllato prima (Capo, o
   * Manager assegnato) e le RLS di `client_agents` come vera barriera. Solo Zeno, mai spegnere. Non è un metodo del
   * browser (non è in `RPC_ARGS`).
   */
  async enableZenoForTelegram(ws: Id, clientId: Id): Promise<{ ok: true } | { ok: false; reason: string }> {
    const c = await this.ctx(ws);
    const client = await this.store.clients.get(clientId);
    if (!client || client.workspaceId !== ws) return { ok: false, reason: 'Cliente non trovato.' };
    if (!(c.role === 'capo' || (c.role === 'manager' && this.assigned(c, clientId))))
      return { ok: false, reason: 'Solo il Capo o il Manager del cliente.' };
    try {
      await this.setClientAgent(ws, clientId, TELEGRAM_ZENO_SLUG, true);
      return { ok: true };
    } catch (e) {
      return { ok: false, reason: e instanceof DataError ? e.message : toDataError(e).message };
    }
  }

  // --- telefono simulato (solo modalità simulata: questo servizio esiste solo lì) ---

  /** Persona con il cui account finto si usa il telefono: la propria, o un altro membro del workspace. */
  private async phoneUser(ws: Id, asUserId?: Id): Promise<Id> {
    const c = await this.ctx(ws);
    if (!asUserId || asUserId === this.userId) return this.me();
    if (!c.members.some((m) => m.userId === asUserId))
      throw new DataError('forbidden', 'Questa persona non fa parte del workspace.');
    return asUserId;
  }

  /** Il telefono simulato; con il bot vero non c'è (si scrive da Telegram). */
  private phone(): SimPhone {
    const phone = this.tg().phone;
    if (!phone)
      throw new DataError(
        'blocked',
        'Il bot vero è attivo: usa Telegram sul telefono, non il telefono simulato.',
      );
    return phone;
  }

  /** Un computer del workspace dichiara `transcriber` ed è stato visto da meno di 2 minuti. */
  private async transcriberOnline(ws: Id): Promise<boolean> {
    const fresh = Date.now() - 120_000;
    return (await this.devices(ws)).some(
      (d) => d.capabilities.includes('transcriber') && new Date(d.lastSeenAt).getTime() > fresh,
    );
  }

  async getTelegramPhone(ws: Id, asUserId?: Id): Promise<TelegramPhoneSnapshot> {
    const uid = await this.phoneUser(ws, asUserId);
    const real = this.tg().real?.status();
    if (real)
      return {
        botUsername: real.botUsername ?? '',
        me: { telegramUserId: 0, firstName: '' },
        chats: [],
        transcriberOnline: await this.transcriberOnline(ws),
        realBot: real,
      };
    return this.phone().snapshot(ws, uid);
  }

  async simulateTelegramNewGroup(
    ws: Id,
    input: { title: string; forum?: boolean },
  ): Promise<TelegramSimChat> {
    await this.phoneUser(ws);
    const chat = this.phone().newGroup(ws, input);
    this.tg().changed();
    return chat;
  }

  async simulateTelegramSend(ws: Id, input: TelegramSimInput, asUserId?: Id): Promise<TelegramPhoneSnapshot> {
    const uid = await this.phoneUser(ws, asUserId);
    const tg = this.tg();
    const phone = this.phone();
    await phone.send(ws, uid, input);
    await tg.drain();
    tg.changed();
    return phone.snapshot(ws, uid);
  }

  async simulateTelegramPress(
    ws: Id,
    input: { chatId: number; messageId: number; callbackData: string },
    asUserId?: Id,
  ): Promise<TelegramPhoneSnapshot> {
    const uid = await this.phoneUser(ws, asUserId);
    const tg = this.tg();
    const phone = this.phone();
    const queryId = await phone.press(ws, uid, input);
    // la risposta al tocco parte per prima: il testo (Scaduto, Già usato, Non è tuo…) torna a chi ha premuto
    await tg.drain();
    tg.changed();
    return { ...(await phone.snapshot(ws, uid)), toast: phone.toastOf(queryId) };
  }

  // --- storico dei clienti e sezione "Skill" (B6, F6, F7; docs/IMPORT-E-CONNETTORI.md §2 e §4) ---

  /** Chi può operare sul cliente: Capo, o Manager/Operatore assegnato (mai Viewer). */
  private canOperateOn(c: Ctx, clientId: Id): boolean {
    return (
      c.role === 'capo' || ((c.role === 'manager' || c.role === 'operatore') && this.assigned(c, clientId))
    );
  }
  private canManageClient(c: Ctx, clientId: Id): boolean {
    return c.role === 'capo' || (c.role === 'manager' && this.assigned(c, clientId));
  }

  async getClientHistory(ws: Id, clientId: Id): Promise<ClientHistoryPanel> {
    const c = await this.ctx(ws);
    const client = await this.store.clients.get(clientId);
    if (!client || client.workspaceId !== ws) throw new DataError('not_found', 'Cliente non trovato.');
    const manage = this.canManageClient(c, clientId);
    // lo storico lo vede chi può operare sul cliente (il Viewer e chi non è assegnato no); l'altra agenzia mai (RLS)
    if (!this.canOperateOn(c, clientId))
      return { imports: [], canImport: false, sources: { drive: null, dropbox: null } };
    const [imports, folders, accounts] = await Promise.all([
      this.store.imports.list(ws, { clientId, limit: 20 }),
      this.store.clients.listDriveFolders(clientId),
      this.store.clientExtras.listAccounts(clientId),
    ]);
    const views: ClientImportView[] = await Promise.all(
      imports.map(async (imp) => {
        const open = imp.status === 'uploading' || imp.status === 'queued' || imp.status === 'running';
        return {
          import: imp,
          items: manage && imp.status !== 'purged' ? await this.store.imports.listItems(imp.id) : null,
          requestedByName: this.nameOf(c, imp.createdBy),
          waitingForComputerOf: imp.status === 'queued' ? this.nameOf(c, imp.createdBy) : null,
          canCancel: open && !imp.cancelRequestedAt && (manage || imp.createdBy === this.userId),
          canPurge:
            manage && (imp.status === 'done' || imp.status === 'failed' || imp.status === 'cancelled'),
        };
      }),
    );
    const root = folders.find((x) => x.isRoot);
    const dbx = accounts.find((a) => a.service === 'dropbox' && a.kind === 'folder');
    return {
      imports: views,
      canImport: manage,
      sources: {
        drive: root ? { folderId: root.driveFolderId, label: 'Cartella Drive del cliente' } : null,
        dropbox: dbx ? { path: dbx.externalId } : null,
      },
    };
  }

  async createImport(
    ws: Id,
    clientId: Id,
    input: { title: string; sources: ClientImportSource[] },
  ): Promise<ClientImport> {
    const c = await this.ctx(ws);
    if (!this.canManageClient(c, clientId))
      throw new DataError('forbidden', 'Importa lo storico solo il Capo o il Manager del cliente.');
    const imp = await this.store.imports.create({
      clientId,
      title: input.title.trim(),
      sources: input.sources,
    });
    this.emit(ws, 'imports');
    return imp;
  }

  /** Simulazione: un file alla volta (tetto 2 MB). In produzione il browser carica direttamente nel bucket privato. */
  async uploadImportFile(
    ws: Id,
    importId: Id,
    file: { name: string; mimeType: string; base64: string },
  ): Promise<void> {
    await this.ctx(ws);
    const uploads = this.rt.importUploads;
    if (!uploads)
      throw new DataError(
        'blocked',
        'In produzione i file si caricano direttamente nel bucket privato dal browser, non da qui.',
      );
    const imp = await this.store.imports.get(importId);
    if (!imp || imp.workspaceId !== ws) throw new DataError('not_found', 'Import non trovato.');
    if (imp.createdBy !== this.userId || imp.status !== 'uploading')
      throw new DataError('forbidden', "Si caricano file solo nel proprio import, prima dell'avvio.");
    const name = [...file.name]
      .map((ch) => (ch === '/' || ch === '\\' || ch.charCodeAt(0) < 32 ? '_' : ch))
      .join('')
      .trim()
      .slice(0, 200);
    if (!name) throw new DataError('invalid', 'Nome del file non valido.');
    const bytes = new Uint8Array(Buffer.from(file.base64, 'base64'));
    if (bytes.length > 2 * 1024 * 1024)
      throw new DataError(
        'invalid',
        'In simulazione i file sono al massimo 2 MB (in produzione 50 MB per file).',
      );
    const have = await uploads.list(ws, importId);
    if (have.length >= HISTORY_IMPORT_LIMITS.maxFilesPerImport)
      throw new DataError(
        'invalid',
        `Al massimo ${HISTORY_IMPORT_LIMITS.maxFilesPerImport} file per import.`,
      );
    if (have.reduce((n, f) => n + f.size, 0) + bytes.length > 300 * 1024 * 1024)
      throw new DataError('invalid', 'Oltre 300 MB per import: dividi in più import.');
    uploads.put(ws, importId, name, bytes, file.mimeType || null);
  }

  async startImport(ws: Id, importId: Id): Promise<ClientImport> {
    await this.ctx(ws);
    const imp = await this.store.imports.start(importId);
    this.emit(ws, 'imports');
    return imp;
  }

  async cancelImport(ws: Id, importId: Id): Promise<ClientImport> {
    await this.ctx(ws);
    const imp = await this.store.imports.cancel(importId);
    // annullato (subito): i file caricati non devono restare, né in simulazione né nel bucket di produzione. Se è solo
    // "annullamento richiesto" li toglie il computer che sta leggendo, a import chiuso.
    if (imp.status === 'cancelled') await this.clearImportFiles(ws, importId);
    this.emit(ws, 'imports');
    return imp;
  }

  async purgeImport(ws: Id, importId: Id): Promise<ClientImport> {
    await this.ctx(ws);
    const imp = await this.store.imports.purge(importId);
    // un import fallito (computer sparito) può aver lasciato file nel bucket: si ripulisce comunque
    await this.clearImportFiles(ws, importId);
    this.emit(ws, 'imports', 'memory', 'activity', 'drafts');
    return imp;
  }

  /** File caricati per un import: tolti dal Drive simulato (simulazione) o dal bucket `hq-import` (produzione). Non blocca mai. */
  private async clearImportFiles(ws: Id, importId: Id): Promise<void> {
    try {
      const sim = this.rt.importUploads;
      if (sim)
        await sim.remove(
          ws,
          importId,
          (await sim.list(ws, importId)).map((f) => f.name),
        );
      else await this.rt.importBucket?.clear(ws, importId);
    } catch (e) {
      console.warn('[hq] file dell’import non cancellati:', (e as Error).message);
    }
  }

  // --- «Stile e lavori già fatti» (decisioni 431-438): esempi, lettura da GHL e guida di stile del cliente ---

  private styleRepo() {
    return createStyleRepository(this.gw);
  }

  private styleExampleView(c: Ctx, ex: StyleExampleRow): StyleExampleView {
    const raw = ex.content ?? '';
    const text = raw ? (looksLikeHtml(raw) ? htmlToStyleText(raw, 600).text : raw) : '';
    const preview = text.replace(/\s+/g, ' ').trim().slice(0, 280);
    return {
      id: ex.id,
      kind: ex.kind,
      origin: ex.origin,
      title: ex.title,
      note: ex.note,
      url: ex.url,
      preview: preview || null,
      fileName: ex.fileName,
      fileBytes: ex.fileBytes,
      createdByName: ex.origin === 'ghl' ? 'GoHighLevel' : this.nameOf(c, ex.createdBy),
      createdAt: ex.createdAt,
      canRemove:
        this.canManageClient(c, ex.clientId) ||
        (ex.createdBy === this.userId && this.canOperateOn(c, ex.clientId)),
    };
  }

  private styleRunView(c: Ctx, r: StyleRunRow): StyleRunView {
    const open = isStyleRunOpen(r.phase);
    return {
      id: r.id,
      phase: r.phase,
      readGhl: r.readGhl,
      examplesTotal: r.examplesTotal,
      examplesRead: r.examplesRead,
      ghlStatus: r.ghlStatus,
      ghlFound: r.ghlFound,
      error: r.error,
      requestedByName: this.nameOf(c, r.requestedBy),
      waitingForComputerOf: r.phase === 'in_coda' ? this.nameOf(c, r.requestedBy) : null,
      cancelRequested: r.cancelRequestedAt !== null,
      canCancel:
        open &&
        !r.cancelRequestedAt &&
        (this.canManageClient(c, r.clientId) || r.requestedBy === this.userId),
      createdAt: r.createdAt,
      updatedAt: r.updatedAt,
      finishedAt: r.finishedAt,
    };
  }

  async getClientStyle(ws: Id, clientId: Id): Promise<ClientStylePanel> {
    const c = await this.ctx(ws);
    const client = await this.store.clients.get(clientId);
    if (!client || client.workspaceId !== ws) throw new DataError('not_found', 'Cliente non trovato.');
    const empty: ClientStylePanel = {
      examples: [],
      run: null,
      guide: null,
      canAdd: false,
      canManage: false,
      hasGhlLocation: false,
      maxExamples: STYLE_LIMITS.maxExamplesPerClient,
    };
    // la sezione la vede il Capo o chi è assegnato al cliente (anche il Viewer, in sola lettura); l'altra agenzia mai
    if (c.role !== 'capo' && !this.assigned(c, clientId)) return empty;
    const repo = this.styleRepo();
    const [examples, run, guide, accounts] = await Promise.all([
      repo.listExamples(clientId),
      repo.latestRun(clientId),
      repo.currentGuide(clientId),
      this.store.clientExtras.listAccounts(clientId),
    ]);
    return {
      ...empty,
      examples: examples.map((ex) => this.styleExampleView(c, ex)),
      run: run ? this.styleRunView(c, run) : null,
      guide: guide ? { title: guide.title, body: guide.body, updatedAt: guide.updatedAt } : null,
      canAdd: this.canOperateOn(c, clientId),
      canManage: this.canManageClient(c, clientId),
      hasGhlLocation: accounts.some((a) => a.service === 'ghl' && a.kind === 'location'),
    };
  }

  /** Il file (PDF, immagine) di un esempio si carica a parte: `uploadStyleFile` (simulazione) o il bucket (produzione). */
  async addStyleExample(ws: Id, clientId: Id, input: NewStyleExampleInput): Promise<StyleExampleView> {
    const c = await this.ctx(ws);
    const client = await this.store.clients.get(clientId);
    if (!client || client.workspaceId !== ws) throw new DataError('not_found', 'Cliente non trovato.');
    const src = input.source;
    // il DB ricontrolla; qui si toglie il frammento (#…) e si spiega meglio cosa non va nell'indirizzo
    const link = src.type === 'link' ? checkPublicUrl(src.url.trim()) : null;
    if (link && !link.ok) throw new DataError('invalid', link.reason);
    const row = await this.styleRepo().addExample({
      clientId,
      kind: input.kind,
      origin: src.type,
      title: input.title.trim(),
      note: input.note?.trim() || null,
      url: link?.ok ? link.url : null,
      content: src.type === 'testo' ? src.content : src.type === 'file' ? (src.content ?? null) : null,
      fileName: src.type === 'file' ? src.fileName : null,
      fileBytes: src.type === 'file' && !src.content ? src.size : null,
      mimeType: src.type === 'file' ? src.mimeType || null : null,
    });
    this.emit(ws, 'style', 'activity');
    return this.styleExampleView(c, row);
  }

  /** Simulazione: il file di un esempio appena aggiunto (tetto 2 MB). In produzione va direttamente nel bucket privato. */
  async uploadStyleFile(
    ws: Id,
    exampleId: Id,
    file: { name: string; mimeType: string; base64: string },
  ): Promise<void> {
    await this.ctx(ws);
    const uploads = this.rt.importUploads;
    if (!uploads)
      throw new DataError(
        'blocked',
        'In produzione i file si caricano direttamente nel bucket privato dal browser, non da qui.',
      );
    const ex = await this.styleRepo().getExample(exampleId);
    if (!ex || ex.workspaceId !== ws) throw new DataError('not_found', 'Esempio non trovato.');
    // come le policy del bucket: solo nel proprio esempio di tipo file, appena aggiunto, con lo stesso nome
    if (
      ex.origin !== 'file' ||
      ex.content !== null ||
      ex.createdBy !== this.userId ||
      ex.fileName !== file.name ||
      Date.now() - Date.parse(ex.createdAt) > 60 * 60 * 1000
    )
      throw new DataError('forbidden', 'Si carica il file solo nel proprio esempio appena aggiunto.');
    if ((await uploads.list(ws, exampleId)).length > 0)
      throw new DataError('conflict', 'Il file di questo esempio è già stato caricato.');
    const bytes = new Uint8Array(Buffer.from(file.base64, 'base64'));
    if (bytes.length === 0 || bytes.length > 2 * 1024 * 1024)
      throw new DataError(
        'invalid',
        'In simulazione i file sono al massimo 2 MB (in produzione 20 MB per esempio).',
      );
    uploads.put(ws, exampleId, file.name, bytes, file.mimeType || null);
  }

  async removeStyleExample(ws: Id, exampleId: Id): Promise<void> {
    await this.ctx(ws);
    const row = await this.styleRepo().removeExample(exampleId);
    if (row.workspaceId !== ws) throw new DataError('not_found', 'Esempio non trovato.');
    if (row.origin === 'file' && !row.content) await this.clearImportFiles(ws, row.id);
    this.emit(ws, 'style');
  }

  async startStyleGuide(ws: Id, clientId: Id, input: { readGhl: boolean }): Promise<StyleRunView> {
    const c = await this.ctx(ws);
    const run = await this.styleRepo().enqueue(clientId, input.readGhl);
    if (run.workspaceId !== ws) throw new DataError('not_found', 'Cliente non trovato.');
    this.emit(ws, 'style', 'runs');
    return this.styleRunView(c, run);
  }

  async cancelStyleGuide(ws: Id, runId: Id): Promise<StyleRunView> {
    const c = await this.ctx(ws);
    const run = await this.styleRepo().cancel(runId);
    if (run.workspaceId !== ws) throw new DataError('not_found', 'Preparazione non trovata.');
    this.emit(ws, 'style', 'runs');
    return this.styleRunView(c, run);
  }

  async listSkills(ws: Id): Promise<SkillsSnapshot> {
    const c = await this.ctx(ws);
    // cosa dichiarano i manifest: skill e connettori. Dei computer altrui un collega vede tutte le skill (decisione
    // 430) e, dei connettori, solo questi
    const usedBy: Record<string, string[]> = {};
    const wanted = new Set<string>();
    for (const entry of AGENT_CATALOG) {
      const manifest = this.rt.manifests.get(entry.slug)?.manifest;
      for (const skill of manifest?.skills ?? []) {
        const list = usedBy[skill] ?? [];
        list.push(entry.name);
        usedBy[skill] = list;
        wanted.add(skill);
      }
      for (const mcp of [...(manifest?.requires.mcp ?? []), ...(manifest?.requires.optionalMcp ?? [])])
        wanted.add(mcp);
    }
    // riga completa: la legge solo il proprietario del computer e il Capo (RLS, decisione 319); per gli altri,
    // la RPC `device_inventory_overview` dà tutte le skill, i connettori che i manifest dichiarano e il NUMERO del resto
    const [devices, inventories, overview] = await Promise.all([
      this.devices(ws),
      this.store.inventory.list(ws),
      this.gw.rpc(
        'device_inventory_overview',
        { p_workspace_id: ws, p_names: [...wanted] },
        'rows',
      ) as Promise<Record<string, unknown>[]>,
    ]);
    const now = Date.now();
    const computers: SkillComputerView[] = devices.map((d) => {
      const base = {
        deviceId: d.id,
        deviceName: d.name,
        userId: d.userId,
        userName: this.nameOf(c, d.userId),
        online: now - new Date(d.lastSeenAt).getTime() < DEVICE_ONLINE_SECONDS * 1000,
      };
      const full = inventories.find((i) => i.deviceId === d.id);
      if (full) return { ...base, inventory: full, hidden: null };
      const row = overview.find((r) => r.device_id === d.id);
      if (!row) return { ...base, inventory: null, hidden: null };
      const skills = (Array.isArray(row.skills) ? row.skills : []).flatMap((s) => {
        const p = InventorySkill.safeParse(s);
        return p.success ? [p.data] : [];
      });
      const mcpServers = (Array.isArray(row.mcp_servers) ? row.mcp_servers : []).flatMap((m) => {
        const p = InventoryMcpServer.safeParse(m);
        return p.success ? [p.data] : [];
      });
      return {
        ...base,
        inventory: {
          deviceId: d.id,
          workspaceId: ws,
          userId: d.userId,
          claudeVersion: null,
          skills,
          plugins: [],
          mcpServers,
          reportedAt: new Date(String(row.reported_at)).toISOString(),
        },
        hidden: {
          skills: Number(row.skills_other ?? 0),
          plugins: Number(row.plugins_other ?? 0),
          mcpServers: Number(row.mcp_other ?? 0),
        },
      };
    });
    const missing = Object.entries(usedBy)
      .filter(
        ([skill]) =>
          !computers.some((x) => x.online && x.inventory?.skills.some((s) => s.name === skill && s.enabled)),
      )
      .map(([skill, agents]) => ({ skill, agents }));
    return { computers, usedBy, missing };
  }

  // ------------------------------------------------------------ agenzie (super admin di piattaforma, agencies.ts)
  listAgencies(): Promise<AgencySummary[]> {
    return agencies.listAgencies(this.gw);
  }
  async createAgency(input: NewAgencyInput): Promise<NewAgencyResult> {
    const out = await agencies.createAgency(this.gw, input, {
      displayName: await this.agencyAdminName(),
      appUrl: appUrlFromEnv(process.env),
      // in simulazione il mailer è finto; in produzione l'email parte dall'Edge Function (non ancora: testo da copiare)
      mailer: this.rt.simulated ? agencies.simulatedMailer : agencies.noMailer,
    });
    return out;
  }
  async setAgencyStatus(ws: Id, status: 'active' | 'suspended', reason: string | null): Promise<void> {
    await agencies.setAgencyStatus(this.gw, ws, status, reason);
    this.emit(ws, 'activity', 'settings');
  }
  async joinAgency(ws: Id, role: MemberRole): Promise<void> {
    await agencies.joinAgency(this.gw, ws, role, await this.agencyAdminName());
    this.emit(ws, 'activity', 'presence', 'settings');
  }
  async leaveAgency(ws: Id): Promise<void> {
    await agencies.leaveAgency(this.gw, ws);
    this.emit(ws, 'activity', 'presence', 'settings');
  }
  listPlatformAudit(): Promise<PlatformAuditEntry[]> {
    return agencies.listPlatformAudit(this.gw);
  }
  /** Il nome con cui il super admin compare nelle agenzie: quello di una sua membership, altrimenti l'indirizzo email. */
  private async agencyAdminName(): Promise<string> {
    const rows = await this.gw.select('members', { where: [f.eq('user_id', this.me())], limit: 1 });
    const name = rows[0]?.display_name;
    return typeof name === 'string' && name ? name : 'Gestore della piattaforma';
  }
}
