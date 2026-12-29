import { randomUUID } from 'node:crypto';
import { makeEvent } from '../bus/event-bus.ts';
import type { ChatService } from '../chat/service.ts';
import { currentOffers, type WithClientOffers } from '../clients/profile.ts';
import {
  type ActionLevel,
  type ActionSpec,
  type AgentManifest,
  type AgentOutputWriter,
  type AgentRunOutput,
  type AutomationSpec,
  CHAT_MESSAGES_PER_RUN_MAX,
  type ClaudeExecutor,
  type Draft,
  type DriveClient,
  type DriveLink,
  type EventBus,
  HISTORY_MEMORY_TAG,
  type HqEventOf,
  type HqEventType,
  type Id,
  isActionActive,
  isAutomationActive,
  type JsonObject,
  type JsonValue,
  type MetaConnectionProbe,
  type ModelPhase,
  type ModelTier,
  type ModelUsage,
  type Run,
  type RunContext,
  type RunEvent,
  type SocialPlan,
} from '../contracts/index.ts';
import { DEFAULT_TIME_ZONE, zonedDay } from '../defaults/time.ts';
import { type ClaudeLimit, ClaudeLimitError } from '../executor/limit.ts';
import { CLAUDE_REFUSAL_TEXT, type ClaudeLiveRequest } from '../executor/live.ts';
import { ActionGate } from '../gate/gate.ts';
import { isBrowserTool, isSensitiveFileName, renderBrowserNote } from '../guard/browser-rules.ts';
import {
  type DropboxReadRule,
  isDropboxToolName,
  normalizeDropboxScopePath,
  renderDropboxReadsNote,
} from '../guard/dropbox-scope.ts';
import { buildExpectedWriteCall } from '../guard/expected-call.ts';
import {
  type ActionGuardFiles,
  createActionGuard,
  guardSaw,
  guardStarted,
  readGuardLog,
} from '../guard/files.ts';
import {
  GHL_READ_TOOL,
  type GhlReadRule,
  ghlReadOperations,
  renderGhlReadsNote,
} from '../guard/ghl-reads.ts';
import {
  META_ACCOUNT_FIELDS,
  META_ACCOUNT_FREE_TOOLS,
  type MetaScopeRule,
  normMetaAccount,
  renderMetaScopeNote,
} from '../guard/meta-scope.ts';
import { type ActionGuardPolicy, EXECUTION_NON_MCP_TOOLS, type ExpectedWriteCall } from '../guard/policy.ts';
import { needsMetaAccount } from '../jobs/automation-state.ts';
import { MAILBOX_CONNECTORS } from '../jobs/scheduler.ts';
import { driveLinkOf, drivePath, findClientFile } from '../media/drive-path.ts';
import { mediaType } from '../media/file-type.ts';
import {
  type AdaptedMedia,
  MEDIA_START_IMAGE_MAX_BYTES,
  type MediaGenerator,
  MONTAGE_SOURCE_MAX_BYTES,
  type MontageSource,
} from '../media/generator.ts';
import {
  type MediaItemResult,
  type MediaPlan,
  type MontagePlan,
  type MontageResult,
  mediaPlanOf,
  mediaPlanText,
  mediaResendAllowed,
  mediaResultsOf,
  montageResultOf,
  needsMediaService,
} from '../media/plan.ts';
import { mediaPriceList } from '../media/prices.ts';
import {
  type McpReadTools,
  type McpServerNames,
  type McpToolPolicies,
  policiesFromMaps,
  toolsForRun,
} from '../registry/claude-agent-file.ts';
import type { LoadedAgent } from '../registry/manifests.ts';
import {
  assertSocialStage,
  chosenSocialPeriod,
  defaultSocialPeriod,
  ensureMonthlySocialPlan,
  nextMonth,
  SocialFlowError,
  type SocialStage,
} from '../social/flow.ts';
import { hasSocialPostCalls, isSocialPostPayload, socialPostIsLate } from '../social/ghl-post.ts';
import {
  afterSocialExecution,
  announcePosts,
  approvedPlanDraft,
  itemsToProduce,
  monthName,
  planInProduction,
} from '../social/month.ts';
import { recentOutcomes, SOCIAL_REPORT_AUTOMATION } from '../social/outcome.ts';
import { draftFilesOf } from '../store/draft-files.ts';
import type { HqStore } from '../store/extensions.ts';
import { cutText, wellFormed } from '../text.ts';
import { loadApprovedSource, renderApprovedSource } from './approved-source.ts';
import { type BrowserRunSupport, browserRuleFor } from './browser-payload.ts';
import { bringUploads, findUploads } from './browser-uploads.ts';
import { bringCallFiles, findCallFiles } from './call-files.ts';
import { composeRunContext, type PlaybookProvider } from './context.ts';
import { assertDraftPayload } from './draft-payload.ts';
import {
  type DriveMissReason,
  draftSheetMarkdown,
  isQuietFrequentRun,
  outputFolderFor,
  type RunDriveSummary,
  runRecapMarkdown,
  sourceLines,
  withSourcesSection,
} from './drive-records.ts';
import { draftExecutionMode } from './execution-mode.ts';
import { executionFailure, RECOVERED_NOTE, recoverExecutionOutput } from './execution-output.ts';
import { FINISH_WORK_RULES } from './finish-work.ts';
import { ghlReadsFor } from './ghl-scope.ts';
import {
  hasSituation,
  openSituation,
  readSituation,
  renderSituation,
  type SituationScope,
  situationAutomation,
  situationSummary,
} from './hq-situation.ts';
import { LiveFeed, type RunLivePublisher } from './live-feed.ts';
import { isReadableMaterial, MATERIALS_FULL_CHARS } from './materials.ts';
import { generateMedia, type MediaVerdict, mediaVerdict, reelVerdict } from './media-run.ts';
import { checkAgentOutput, isFormatIssue, parseHqOutput, replaceSources } from './output.ts';
import { loadPreviousSteps, type PreviousStepRef, renderPreviousSteps } from './previous-steps.ts';
import {
  askablePages,
  buildApprovedDraftSection,
  buildCritiquePrompt,
  buildDraftPrompt,
  buildFormatRepairPrompt,
  buildMaterialsPrompt,
  buildSourcesPrompt,
  buildSystemPrompt,
  CRITIQUE_SYSTEM,
  isExternalMemory,
  MATERIALS_SUMMARY_SYSTEM,
  type MaterialText,
  REVIEW_DATA_LIMITS,
  renderContext,
  renderExecutionContext,
  reviewDataClipped,
  SOURCES_SYSTEM,
  type TaskSpec,
} from './prompt.ts';
import { eventInput, eventResult } from './public-event.ts';
import { effectiveQualityRules, FORMAT_CRITERION, type QualityResult, runQualityCycle } from './quality.ts';
import { renderSkillsSection, type SkillSource } from './skills.ts';
import { smsSendsOf } from './sms.ts';
import { checkDraftSemantics, type SpendPricer } from './spend-check.ts';
import { inspectToolResult, type ToolResultVerdict } from './tool-result.ts';
import {
  citesResearch,
  completeSources,
  isSourcesIssue,
  mergeSourcesAnswer,
  WebResearchLog,
} from './web-research.ts';
import {
  assessBrowserPlan,
  assessWrite,
  connectorIsIdempotent,
  type WriteAssessment,
} from './write-outcome.ts';

/** Com'è andata la lettura delle cartelle del cliente su Drive prima della run (decisione 556). */
export interface MaterialsReport {
  /** File nuovi trovati. */
  added?: number;
  /** Perché l'elenco dei materiali può essere vecchio, in parole semplici. */
  problem?: string;
}

/** Quanto si aspettano le cartelle del cliente prima di partire con l'elenco che c'è già. */
export const MATERIALS_WAIT_MS = 20_000;

export interface RunnerDeps {
  store: HqStore;
  executor: ClaudeExecutor;
  /** File: tutto ciò che il runner salva passa da qui (mai da Supabase). */
  drive: DriveClient;
  bus: EventBus;
  /**
   * Dove trovare manifest e prompt di base (di solito l'`AgentRegistry`). Con `list`, l'orchestratore riceve anche lo
   * stato della squadra (accensioni, automazioni, spie, spesa).
   */
  agents: { get(slug: string): LoadedAgent | undefined; list?(): LoadedAgent[] };
  playbooks?: PlaybookProvider;
  /**
   * Scrittura degli output su Drive (`driveOutputWriter` di @hq/drive): sottocartelle `AAAA-MM`, data nel fuso
   * di Roma. Senza, i file della consegna non si salvano (lo dice un evento della run).
   */
  outputWriter?: AgentOutputWriter;
  /**
   * Aggiorna l'elenco dei materiali del cliente da Drive prima di comporre il contesto (`createMaterialsRefresher` di
   * @hq/runtime, decisione 556): senza, gli agenti vedono solo i file già nell'indice. Non ferma mai la run: oltre
   * `materialsWaitMs` si parte con l'elenco che c'è.
   */
  refreshMaterials?: (input: { workspaceId: Id; clientId: Id }) => Promise<MaterialsReport>;
  materialsWaitMs?: number;
  gate?: ActionGate;
  mcpServerNames?: McpServerNames;
  /**
   * Strumenti MCP di sola lettura per connettore. Le run producono solo bozze: nessuno strumento che
   * scrive, invia, pubblica o spende. Un connettore senza elenco non è disponibile nella run.
   */
  mcpReadTools?: McpReadTools;
  /**
   * Strumenti MCP per connettore da `packages/connectors/registry.json` (`mcpToolPolicies()`): letture concesse,
   * scritture negate (`disallowedTools`). Se presente, sostituisce `mcpServerNames` e `mcpReadTools`.
   */
  mcpTools?: McpToolPolicies;
  /**
   * Nomi reali dei server MCP (`claude mcp list`, vedi `mcpServerNamesFromCli` di @hq/connectors/node): le
   * scritture si negano anche con i nomi con cui i server compaiono davvero. Senza, valgono i nomi del registro;
   * in ogni caso la guardia delle azioni nega ogni strumento MCP non concesso.
   */
  mcpServerList?: () => Promise<readonly string[]>;
  /**
   * Stima del costo dei messaggi a pagamento (SMS di GHL, a segmento) dal listino (`estimateCost` di @hq/costs).
   * Senza, la stima è ignota e ogni invio chiede la conferma del Capo (si fallisce chiusi).
   */
  /**
   * Listino (`estimateCost` di @hq/costs) per ricalcolare il costo delle bozze di spesa dalla consegna: modello e
   * quantità del payload, non il costo dichiarato dall'agente. Senza, la stima è sconosciuta (serve la conferma del Capo).
   */
  spendPricer?: SpendPricer;
  messageCost?: (q: { service: 'ghl'; segments: number }) => { eur: number | null; unverified: boolean };
  /**
   * Controllo prima di ogni esecuzione (es. versione minima di Claude Code, `assertClaudeVersion` di @hq/runtime):
   * se lancia un errore la run non parte, prima di qualsiasi presa in carico.
   */
  preflight?: () => Promise<void>;
  /**
   * Connettori che questo runner non concede mai alle run (es. gli evals: `['gmail']`, nessuna casella vera letta
   * durante una valutazione). Si sommano alle esclusioni di ogni run.
   */
  excludeConnectors?: readonly string[];
  /**
   * Sonda del collegamento singolo del vecchio connettore Meta di Higgsfield (decisione 47). Il connettore UFFICIALE
   * (`meta-ads`, strumenti `ads_*`) non la usa: lo controlla la guardia chiamata per chiamata (`metaScope`, decisione 481).
   */
  metaConnection?: MetaConnectionProbe;
  /**
   * Skill di progetto (`.claude/skills`): il testo di `SKILL.md` delle skill del manifest entra nel prompt di sistema
   * (decisione 479), perché le run partono con `--disable-slash-commands`. Senza, nessuna skill nel prompt.
   */
  skills?: SkillSource;
  /** Cartella di lavoro dei processi Claude Code (default: cwd). */
  cwd?: string;
  /** Cambio USD → EUR per il costo (virtuale) riportato da Claude Code. */
  usdToEur?: number;
  /**
   * Lease (secondi) della presa in carico di una bozza approvata eseguita da una run. Deve coprire l'intera run:
   * se scade a metà, un secondo lancio può prendere in carico la stessa bozza e ripetere l'azione.
   * Default 3600 (il massimo ammesso da `claim_draft_execution`).
   */
  executionLeaseSeconds?: number;
  /**
   * Chat della squadra (contratti 1.2): i messaggi `chat` della consegna si pubblicano come messaggi dell'agente,
   * ripuliti (niente HTML, link esterni o testi dei clienti copiati) e al massimo 4. Senza, si ignorano.
   */
  chat?: Pick<ChatService, 'postAgent'>;
  /**
   * Chi genera immagini e video dopo l'ok a una spesa (`MuapiGenerator` di @hq/runtime, decisione 554). Senza, una bozza
   * da generare non parte e lo dice.
   */
  media?: MediaGenerator;
  /** Racconto dal vivo della run (Officina, decisione 502). Senza, il CLI parte senza il testo parziale. */
  live?: RunLivePublisher;
  /** Ogni quanto al massimo si pubblica dal vivo (default 2,5 s); la simulazione lo accorcia. */
  liveEveryMs?: number;
  /**
   * Browser del computer (Playwright MCP locale, decisioni 256-265). Senza, o con `available: false`, nessuna run ha
   * il browser: un'automazione che lo vuole prosegue senza (e lo dice), un'azione nel browser non si esegue.
   */
  browser?: BrowserRunSupport;
  now?: () => Date;
}

/** Lease di default della presa in carico nelle run che eseguono una bozza approvata. */
export const APPROVED_RUN_LEASE_SECONDS = 3600;

export interface LaunchRequest {
  workspaceId: Id;
  agentSlug: string;
  clientId: Id | null;
  /** Id dell'automazione del manifest che si sta eseguendo. */
  automationId?: string | null;
  /** Azione del manifest che dà forma alla bozza (di default quella dell'automazione). */
  actionId?: string | null;
  options?: JsonObject;
  /** Istruzioni libere di chi preme Lancia. */
  instructions?: string;
  /** Chi ha premuto Lancia (null per lo scheduler) e da quale computer. */
  launchedBy: Id | null;
  deviceId: Id | null;
  /**
   * Persona a cui appartiene il computer che esegue (nei job: chi ha preso il job, `JobHandlerContext.userId`).
   * Serve alle caselle personali: Gmail si legge solo sul computer della proprietaria. Default: `launchedBy`.
   */
  deviceUserId?: Id | null;
  jobId?: Id | null;
  /**
   * Piano di Zeno da cui nasce il lancio (passo di un piano in sequenza, decisione 464). Il DB lo ricava comunque dal
   * job (`runs.chain_run_id`); qui serve al contesto della run (`trigger: chain`).
   */
  chainRunId?: Id | null;
  /** Passi già fatti del piano (`payload.chain.steps`): il Runner ne carica i contenuti (decisione 531). */
  previousSteps?: PreviousStepRef[];
  /**
   * Bozza approvata che ha fatto partire il lavoro, o scelta da chi lo lancia (decisione 552): il Runner ne carica il
   * contenuto. Senza, per le automazioni che partono da una bozza cerca quella giusta nel piano, o l'ultima approvata
   * per il cliente. Null = nessuna.
   */
  sourceDraftId?: Id | null;
  /**
   * Esegue una bozza approvata (azione reale via MCP): la run riceve solo lo strumento di scrittura di quella
   * bozza, la prende in carico (mai due esecuzioni) e ne registra l'esito.
   */
  approvedDraftId?: Id | null;
  /**
   * Il Capo che conferma la spesa di un'esecuzione a pagamento (SMS): con il tetto mensile a 0 € l'invio parte
   * solo con questa conferma. Deve essere il Capo del workspace (verificato).
   */
  spendConfirmedBy?: Id | null;
  signal?: AbortSignal;
  /** Chiamata appena la run esiste (serve alla UI per mostrare "Live" e per lo Stop). */
  onStart?: (run: Run) => void;
}

/** `blocked`: l'agente ha consegnato `status: "blocked"` (manca un connettore, un account o un dato). */
export type LaunchOutcome = 'delivered' | 'blocked' | 'quality_failed' | 'failed' | 'cancelled';

export interface LaunchResult {
  outcome: LaunchOutcome;
  run: Run;
  /** Prima bozza creata (compatibilità): tutte le bozze sono in `drafts`. */
  draft: Draft | null;
  /** Una bozza per ogni voce di `drafts` della consegna `hq-output/1`. */
  drafts: Draft[];
  quality: QualityResult | null;
  /** File salvati su Drive. */
  files: DriveLink[];
  /** La run si è fermata perché è finito il limite di Claude, senza toccare nessun servizio: si rifà più tardi. */
  limit?: ClaudeLimit;
}

/** Tag `origine:storico` e `storico:<id>` delle voci di memoria nate da un import dello storico. */
export function historyTagsOf(memory: ReadonlyArray<{ tags: readonly string[] }>): string[] {
  const out = new Set<string>();
  for (const m of memory) {
    if (!m.tags.includes(HISTORY_MEMORY_TAG)) continue;
    out.add(HISTORY_MEMORY_TAG);
    for (const t of m.tags) if (t.startsWith('storico:')) out.add(t);
  }
  return [...out];
}

export class RunnerRefusal extends Error {
  readonly code:
    | 'agent_unknown'
    | 'agent_not_active'
    | 'agent_off_for_client'
    | 'automation_unknown'
    | 'automation_not_active'
    | 'action_not_active'
    | 'no_client'
    | 'meta_account_mismatch'
    /** Meta obbligatorio ma il cliente non ha un ad account agganciato (decisione 481). */
    | 'meta_account_missing'
    | 'draft_not_executable'
    | 'spend_confirmation_required'
    | 'no_write_tool'
    /** La run legge una casella personale (Gmail) ma non gira sul computer della proprietaria (decisione 130). */
    | 'mailbox_owner_missing'
    /** La chiave anti-doppione del lancio è già di un altro job (altra persona, agente o cliente). */
    | 'launch_key_taken';
  constructor(code: RunnerRefusal['code'], message: string) {
    super(message);
    this.name = 'RunnerRefusal';
    this.code = code;
  }
}

/**
 * Fase 1 (decisioni 119 e 120, una sola regola per lanciatore, Runner, scheduler ed evals): un'automazione si lancia
 * solo se agente e automazione sono `active` nel manifest (`isAutomationActive`). Un'automazione "in arrivo" è
 * rifiutata a qualunque livello: per `action`/`spend` toccherebbe il mondo reale; per `read`/`draft` non ha ancora
 * rubrica ed evals validati, la UI la mostra "in arrivo" e lo scheduler non la programma (niente stato "spenta ma
 * lanciabile a mano").
 */
export function assertAutomationLaunchable(manifest: AgentManifest, automation: AutomationSpec): void {
  // la fa HQ senza Claude quando è il momento: lanciata a mano non saprebbe cosa preparare (decisione 564)
  if (automation.builtin && automation.actionId)
    throw new RunnerRefusal(
      'automation_not_active',
      `"${automation.name}" la fa HQ da solo quando i contenuti sono pronti: non si lancia a mano`,
    );
  if (isAutomationActive(manifest, automation)) return;
  throw new RunnerRefusal(
    'automation_not_active',
    `l'automazione "${automation.name}" di ${manifest.name} è "in arrivo" in Fase 1 (${
      automation.level === 'spend'
        ? 'spesa'
        : automation.level === 'action'
          ? 'azione reale'
          : automation.level === 'draft'
            ? 'bozza'
            : 'lettura'
    }): non si può lanciare`,
  );
}

interface UsageAcc {
  phase: ModelPhase;
  model: string;
  inputTokens: number;
  outputTokens: number;
  durationMs: number;
  costUsd: number;
}

const clip = (s: string, n: number): string => (s.length > n ? `${cutText(s, n)}…` : s);

/** La guardia delle azioni non c'è: questa non si ingoia mai, nemmeno nel giro «solo fonti». */
class GuardInactiveError extends Error {}

/**
 * Runner: compone il contesto, sceglie il modello per fase, esegue il ciclo di qualità,
 * salva run, eventi, bozze e file (su Drive). Non esegue mai azioni reali: produce bozze da approvare.
 */
export class Runner {
  private readonly d: RunnerDeps;
  private readonly active = new Map<Id, AbortController>();
  private readonly gate: ActionGate;

  constructor(deps: RunnerDeps) {
    this.d = deps;
    this.gate = deps.gate ?? new ActionGate(deps.store);
  }

  /** Run in corso su questo computer. */
  running(): Id[] {
    return [...this.active.keys()];
  }

  /** Stop: interrompe il processo Claude Code della run. */
  stop(runId: Id): boolean {
    const c = this.active.get(runId);
    if (!c) return false;
    c.abort();
    return true;
  }

  private now(): Date {
    return this.d.now?.() ?? new Date();
  }

  async launch(req: LaunchRequest): Promise<LaunchResult> {
    const { store } = this.d;
    const loaded = this.d.agents.get(req.agentSlug);
    if (!loaded) throw new RunnerRefusal('agent_unknown', `agente "${req.agentSlug}" non installato`);
    const manifest = loaded.manifest;
    if (manifest.phase1 !== 'active')
      throw new RunnerRefusal(
        'agent_not_active',
        `${manifest.name} è "in arrivo": non si può ancora lanciare`,
      );

    if (req.clientId) {
      const toggles = await store.clients.listAgentToggles(req.clientId);
      const t = toggles.find((x) => x.agentSlug === manifest.id);
      if (!t?.enabled)
        throw new RunnerRefusal(
          'agent_off_for_client',
          `${manifest.name} è spento per questo cliente: accendilo dalla scheda cliente per lanciarlo`,
        );
    }

    let automation: AutomationSpec | null = null;
    if (req.automationId) {
      automation = manifest.automations.find((a) => a.id === req.automationId) ?? null;
      if (!automation)
        throw new RunnerRefusal(
          'automation_unknown',
          `automazione "${req.automationId}" non nel manifest di ${manifest.name}`,
        );
      assertAutomationLaunchable(manifest, automation);
    }
    if (req.actionId && !isActionActive(manifest, req.actionId))
      throw new RunnerRefusal(
        'action_not_active',
        `l'azione "${req.actionId}" di ${manifest.name} non è attiva in Fase 1: non si può lanciare`,
      );
    // Esecuzione di una bozza approvata: stessa bozza, stesso agente, cliente e workspace; gate prima di tutto.
    let approved: Draft | null = null;
    let approvedAction: ActionSpec | null = null;
    if (req.approvedDraftId) {
      approved = await store.drafts.get(req.approvedDraftId);
      approvedAction = manifest.actions.find((a) => a.id === approved?.actionId) ?? null;
      if (
        !approved ||
        !approvedAction ||
        approved.agentSlug !== manifest.id ||
        approved.clientId !== req.clientId ||
        approved.workspaceId !== req.workspaceId
      )
        throw new RunnerRefusal(
          'draft_not_executable',
          'la bozza da eseguire non esiste o non è di questo agente, cliente e workspace',
        );
      if (!isActionActive(manifest, approvedAction.id))
        throw new RunnerRefusal(
          'action_not_active',
          `l'azione "${approvedAction.name}" di ${manifest.name} non è attiva in Fase 1: la bozza non si esegue`,
        );
      // schema completo dell'azione, anche dentro `mcp` (es. status "PAUSED"): si fallisce chiusi prima di tutto
      try {
        assertDraftPayload(approvedAction, approved.payload, 'esecuzione', {
          estimatedCostEur: approved.estimatedCostEur,
          pricer: this.d.spendPricer,
        });
      } catch (e) {
        throw new RunnerRefusal('draft_not_executable', (e as Error).message);
      }
      await this.gate.assertAllowed({
        workspaceId: req.workspaceId,
        agentSlug: manifest.id,
        clientId: req.clientId,
        action: { id: approvedAction.id, level: approvedAction.level, publishes: approvedAction.publishes },
        draftId: approved.id,
      });
    }
    // immagini e video li genera HQ, senza Claude: la versione di Claude Code non conta
    const mediaPlan =
      approved && approvedAction && draftExecutionMode(approvedAction, approved) === 'generate'
        ? mediaPlanOf(approvedAction.id, approved.payload)
        : null;
    if (!mediaPlan) await this.d.preflight?.();
    const actionId = approved?.actionId ?? req.actionId ?? automation?.actionId ?? null;
    const action: ActionSpec | null = actionId
      ? (manifest.actions.find((a) => a.id === actionId) ?? null)
      : null;
    const level: ActionLevel = automation?.level ?? action?.level ?? 'draft';

    // Social: nessun passaggio saltato (piano → cliente → produzione → pubblicazione). La fase la dichiara il
    // manifest (automazione o azione); un'eventuale `socialStage` nelle opzioni di chi lancia non conta.
    let { socialStage: _ignored, ...opts }: JsonObject = req.options ?? {};
    const stage: SocialStage | undefined = automation?.socialStage ?? action?.socialStage;
    if (stage === 'plan' && typeof opts.socialPlanId !== 'string' && req.clientId)
      opts = { ...opts, ...(await this.monthlyPlanOptions(req.workspaceId, req.clientId, opts)) };
    // una bozza approvata dice da sé a quale piano appartiene
    const approvedPlanId = (approved?.payload as { socialPlanId?: unknown } | null | undefined)?.socialPlanId;
    if (approved && typeof approvedPlanId === 'string') opts = { ...opts, socialPlanId: approvedPlanId };
    // immagini e reel chiesti a mano: il piano che il cliente ha già approvato, con la sua bozza
    let sourceDraftId = req.sourceDraftId;
    if (stage === 'production' && !approved && req.clientId) {
      const plan =
        typeof opts.socialPlanId === 'string'
          ? await store.socialReader.getPlan(opts.socialPlanId)
          : await planInProduction(store, { workspaceId: req.workspaceId, clientId: req.clientId });
      if (plan) {
        opts = { ...opts, socialPlanId: plan.id };
        sourceDraftId ??= (await approvedPlanDraft(store, plan))?.id;
      }
    }
    let socialPlan: SocialPlan | null = null;
    if (stage) {
      if (typeof opts.socialPlanId !== 'string')
        throw new SocialFlowError(
          'plan_required',
          stage === 'production'
            ? 'nessun piano editoriale approvato dal cliente: prima il piano, poi il suo sì'
            : `fase social "${stage}": indica il piano editoriale (opzione socialPlanId) su cui lavorare`,
        );
      socialPlan = await assertSocialStage(
        store,
        opts.socialPlanId,
        stage,
        { workspaceId: req.workspaceId, clientId: req.clientId },
        approved !== null,
      );
      if (!approved) opts = { ...opts, mese: socialPlan.period };
      // il cliente vuole cambiare qualcosa: si parte dal piano che ha visto e dalle sue parole
      if (!approved && socialPlan.status === 'client_changes_requested') {
        const seen = await store.socialReader.latestVersion(socialPlan.id);
        opts = {
          ...opts,
          modifiche_del_cliente: socialPlan.clientNotes ?? '',
          piano_precedente: JSON.parse(JSON.stringify(seen?.items ?? [])) as JsonValue,
        };
      }
    }
    // immagini e reel si confrontano con ciò che il cliente ha approvato: niente in più, niente in meno
    const socialWork =
      stage === 'production' && socialPlan && !approved
        ? {
            items: (await store.socialReader.latestVersion(socialPlan.id))?.items ?? [],
            todo: automation?.actionId ? await itemsToProduce(store, socialPlan, automation.actionId) : [],
          }
        : null;
    if (socialWork?.todo.length) opts = { ...opts, uscite_da_produrre: socialWork.todo.map((x) => x.ref) };
    // il report della settimana conta i post usciti davvero, non quelli programmati (decisione 569)
    if (automation?.id === SOCIAL_REPORT_AUTOMATION && req.clientId && !approved) {
      const recent = await recentOutcomes(store, req.clientId, this.now());
      if (recent.length > 0) opts = { ...opts, uscite_recenti: recent };
    }

    if (mediaPlan && approved && approvedAction)
      return this.launchMedia(req, { manifest, draft: approved, action: approvedAction, plan: mediaPlan });

    // Strumenti: solo letture (e, per una bozza approvata, il suo solo strumento di scrittura). Meta solo se il
    // collegamento attuale corrisponde all'ad account del cliente.
    // Situazione di HQ (decisione 550): dice su quali clienti si lavora, quindi viene prima degli account da leggere.
    const situationJob = approved ? null : situationAutomation(manifest, automation, actionId);
    const opened =
      situationJob && hasSituation(store)
        ? {
            store,
            ...(await openSituation(store, {
              workspaceId: req.workspaceId,
              agentSlug: manifest.id,
              automation: situationJob,
              clientId: req.clientId,
              runBy: req.deviceUserId ?? req.launchedBy,
              now: this.now(),
            })),
          }
        : null;
    const meta = await this.checkMeta(
      manifest,
      req.clientId,
      opened?.scope ?? null,
      needsMetaAccount(manifest, { automation, approvedAction }),
    );
    const mailbox = await this.checkMailbox(manifest, automation, req);
    const excludeConnectors = [...meta.exclude, ...mailbox.exclude, ...(this.d.excludeConnectors ?? [])];
    let realServerNames: readonly string[] = [];
    try {
      realServerNames = (await this.d.mcpServerList?.()) ?? [];
    } catch {
      realServerNames = []; // la guardia nega comunque ogni strumento MCP non concesso
    }
    const policies =
      this.d.mcpTools ?? policiesFromMaps(this.d.mcpServerNames ?? {}, this.d.mcpReadTools ?? {});
    const guarded = this.d.executor.supportsActionGuard === true;
    // Meta ufficiale: l'account si controlla chiamata per chiamata nella guardia; senza guardia, niente Meta
    if (!guarded && meta.adAccounts.length > 0 && !excludeConnectors.includes('meta-ads'))
      excludeConnectors.push('meta-ads');
    // Spesa approvata (decisione 480): prima di tutto, conferma del Capo e gate di spesa. Solo allora la run può avere
    // lo strumento di scrittura o il piano del browser di una bozza di livello `spend`.
    const spendConfirmedBy =
      approved && approvedAction?.level === 'spend' ? await this.authorizeApprovedSpend(req, approved) : null;
    // Letture GHL (execute_operation solo con operazioni GET, sulla Location del cliente): solo nelle run che
    // producono bozze, con la guardia attiva e un cliente con almeno una Location agganciata. Con la situazione di HQ,
    // le Location di tutti i suoi clienti.
    const ghlOpen = !req.approvedDraftId && guarded && !excludeConnectors.includes('ghl');
    const ghlLocations = !ghlOpen
      ? []
      : opened
        ? [...new Set(opened.scope.clients.flatMap((c) => c.locations.map((l) => l.id)))]
        : req.clientId
          ? (await store.clientExtras.listAccounts(req.clientId))
              .filter((a) => a.service === 'ghl' && a.kind === 'location')
              .map((a) => a.externalId)
          : [];
    const tools = toolsForRun(manifest, policies, {
      approvedAction,
      excludeConnectors,
      realServerNames,
      spendApproved: spendConfirmedBy !== null,
      ...(ghlLocations.length > 0 ? { guardedReads: { ghl: [GHL_READ_TOOL] } } : {}),
    });
    // Letture Meta del connettore ufficiale: solo con gli ad account del cliente, chiamata per chiamata (guardia)
    const metaTools = approved ? [] : (tools.readsByConnector['meta-ads'] ?? []);
    const metaScope: MetaScopeRule | null =
      guarded && metaTools.length > 0 && meta.adAccounts.length > 0
        ? {
            tools: metaTools,
            adAccountIds: meta.adAccounts,
            accountFields: [...META_ACCOUNT_FIELDS],
            accountFree: [...META_ACCOUNT_FREE_TOOLS],
          }
        : null;
    if (!metaScope && metaTools.length > 0)
      tools.allowed = tools.allowed.filter((t) => !metaTools.includes(t));
    // la configurazione dell'account la leggono tutti; i dati di persone solo se il lavoro li dichiara (decisione 548)
    const ghlScope = ghlReadsFor(manifest, automation, req.actionId ?? null);
    const ghlReads: GhlReadRule | null =
      tools.guardedReadNames.length > 0
        ? {
            tools: tools.guardedReadNames,
            operationIds: ghlReadOperations(ghlScope.groups),
            locationIds: ghlLocations,
            names: ghlScope.names,
          }
        : null;

    // Browser (decisioni 256-262): domini dell'automazione e del cliente nelle bozze, piano approvato nell'esecuzione.
    const browserWanted = guarded
      ? browserRuleFor({
          approved,
          approvedAction,
          automation,
          clientDomains:
            req.clientId && (automation?.browser?.clientDomains ?? false) && !approved
              ? (await store.clientExtras.listAccounts(req.clientId))
                  .filter((a) => a.service === 'web' && a.kind === 'domain')
                  .map((a) => a.externalId)
              : [],
          support: this.d.browser,
        })
      : ({ rule: null, wanted: false } as const);
    const browserRule = browserWanted.rule;
    if (approved && browserWanted.wanted && !browserRule)
      throw new RunnerRefusal(
        'no_write_tool',
        `l'azione "${approvedAction?.id}" si esegue nel browser: ${'unavailable' in browserWanted ? browserWanted.unavailable : 'non disponibile'}`,
      );
    // File da caricare (decisione 559): si trovano prima della presa in carico, così un file mancante non consuma tentativi.
    let browserPlan = approved ? (browserRule?.plan ?? null) : null;
    const { uploads, missing } = browserPlan
      ? await findUploads(store, req.clientId, browserPlan)
      : { uploads: [], missing: [] };
    if (missing.length > 0)
      throw new RunnerRefusal(
        'no_write_tool',
        `il piano carica file che non trovo nella cartella Drive del cliente: ${missing.join(', ')}`,
      );
    // un file citato con il suo indirizzo mostra il nome solo adesso: i documenti personali non si caricano
    const personal = uploads.find((u) => isSensitiveFileName(u.file.name));
    if (personal)
      throw new RunnerRefusal(
        'no_write_tool',
        `«${personal.file.name}» sembra un documento personale o un dato di pagamento: non si carica`,
      );
    const uploadRunId = uploads.length > 0 ? randomUUID() : null;

    // Esecuzione: la scrittura si concede solo se la guardia può verificarla, identica alla bozza approvata.
    let expected: ExpectedWriteCall | null = null;
    let expectedCalls: ExpectedWriteCall[] = [];
    if (approved && !browserRule) {
      const refuse = (why: string) =>
        new RunnerRefusal(
          'no_write_tool',
          `${why}: l'azione "${approvedAction?.id}" non si esegue da una run (nessuno strumento di scrittura concesso)`,
        );
      if (!tools.writeTool)
        throw refuse(
          `nessuno strumento MCP di scrittura noto per ${approvedAction?.connector ?? 'questa azione senza connettore'}`,
        );
      if (!guarded)
        throw refuse(`l'esecutore "${this.d.executor.kind}" non installa la guardia delle azioni`);
      const accounts = req.clientId ? await store.clientExtras.listAccounts(req.clientId) : [];
      const built = buildExpectedWriteCall({
        draft: approved,
        action: approvedAction ?? null,
        writeTool: tools.writeTool,
        toolNames: tools.writeToolNames,
        accounts,
        metaBudgetUnitVerified:
          approvedAction?.connector != null &&
          policies[approvedAction.connector]?.budgetUnitVerified === true,
      });
      if (!built.ok) throw refuse(`chiamata non verificabile (${built.reason})`);
      expected = built.call;
      expectedCalls = built.calls;
    }
    // Un post social (decisione 562): la data dev'essere ancora davanti e i file tra quelli del cliente. Prima della presa
    // in carico: qui un rifiuto non consuma tentativi.
    const social = approved && hasSocialPostCalls(approved.payload) ? approved.payload : null;
    if (isSocialPostPayload(social) && socialPostIsLate(social, this.now()))
      throw new RunnerRefusal(
        'no_write_tool',
        'la data del post è già passata: scegli una nuova data e approvalo di nuovo',
      );
    const callFiles = await findCallFiles(store, req.clientId, expectedCalls);
    if (callFiles.missing > 0)
      throw new RunnerRefusal(
        'no_write_tool',
        callFiles.missing === 1
          ? 'un file del post non è più nella cartella Drive del cliente'
          : `${callFiles.missing} file del post non sono più nella cartella Drive del cliente`,
      );
    const sensitive = callFiles.files.find((f) => isSensitiveFileName(f.file.name));
    if (sensitive)
      throw new RunnerRefusal(
        'no_write_tool',
        `«${sensitive.file.name}» sembra un documento personale o un dato di pagamento: non si carica`,
      );
    // SMS: si pagano a messaggio. Stima dal listino ("da verificare") e gate di spesa: con tetto 0 € serve la
    // conferma del Capo, prima della presa in carico (nessun tentativo consumato).
    const sms = approved ? smsSendsOf(expectedCalls) : null;
    let smsSpend: { segments: number; eur: number | null; confirmedBy: Id | null } | null = null;
    if (sms) {
      const est = this.d.messageCost?.({ service: 'ghl', segments: sms.segments }) ?? {
        eur: null,
        unverified: true,
      };
      const confirmedBy: Id | null =
        spendConfirmedBy ?? (await this.confirmSpendBy(req, 'la spesa degli SMS'));
      const decision = await this.gate.authorizeSpend({
        workspaceId: req.workspaceId,
        clientId: req.clientId,
        kind: 'message',
        estimatedEur: est.eur,
        unverified: est.unverified,
        confirmedBy,
      });
      if (!decision.allowed)
        throw new RunnerRefusal(
          'spend_confirmation_required',
          `l'invio di ${sms.segments} SMS è una spesa: ${decision.reason}. Serve la conferma del Capo`,
        );
      smsSpend = { segments: sms.segments, eur: est.eur, confirmedBy };
    }
    // nelle esecuzioni nessuna lettura: la chiamata è già nella bozza approvata
    // Dropbox (decisione 243): le letture concesse dal registro valgono solo con una cartella Dropbox agganciata al
    // cliente e solo dentro quella (la regola la applica la guardia); senza cartella gli strumenti non si concedono
    const dropboxTools = approved ? [] : tools.allowed.filter(isDropboxToolName);
    const dropboxFolders =
      dropboxTools.length > 0 && req.clientId
        ? (await store.clientExtras.listAccounts(req.clientId))
            .filter((a) => a.service === 'dropbox' && a.kind === 'folder')
            .map((a) => normalizeDropboxScopePath(a.externalId))
        : [];
    const dropboxReads: DropboxReadRule | null =
      dropboxTools.length > 0 && dropboxFolders.length > 0
        ? { tools: dropboxTools, folders: dropboxFolders }
        : null;
    const allowedTools = approved
      ? []
      : tools.allowed.filter((t) => !isDropboxToolName(t) || dropboxReads !== null);
    let attempt = 0;
    const idempotentWrite = connectorIsIdempotent(approvedAction?.connector);
    if (approved) {
      const claimed = await store.drafts.claimExecution(
        approved.id,
        this.d.executionLeaseSeconds ?? APPROVED_RUN_LEASE_SECONDS,
        // senza idempotenza (Meta) una presa in carico scaduta senza esito non si riprende: da verificare
        { idempotent: idempotentWrite },
      );
      if (!claimed)
        throw new RunnerRefusal(
          'draft_not_executable',
          "un'altra esecuzione di questa bozza è in corso o i tentativi sono finiti: non si duplica",
        );
      approved = claimed;
      attempt = claimed.executionAttempts ?? 0;
    }

    // Tra la presa in carico e la run: se qualcosa fallisce, la presa in carico si rilascia senza consumare il
    // tentativo (l'esecuzione non è partita).
    let guard: ActionGuardFiles | null = null;
    let active: Awaited<ReturnType<HqStore['agents']['getActivePrompt']>>;
    let run: Run;
    const startedAt = this.now();
    try {
      if (uploadRunId && browserPlan) {
        const files = this.d.browser?.files;
        if (!files) throw new Error('questo computer non sa dare file al browser degli agenti');
        browserPlan = await bringUploads({
          runId: uploadRunId,
          uploads,
          steps: browserPlan,
          drive: this.d.drive,
          files,
        });
      }
      if (guarded) {
        const policy: ActionGuardPolicy = {
          version: 1,
          draftId: approved?.id ?? null,
          mcpReadTools: allowedTools.filter((t) => t.startsWith('mcp__')),
          write: expected,
          ...(expectedCalls.length > 1 ? { writes: expectedCalls } : {}),
          metaScope,
          // esecuzione: nessuno strumento non MCP (Read, Agent, WebFetch, Workflow… non servono a eseguire)
          nonMcpTools: approved ? [...EXECUTION_NON_MCP_TOOLS] : null,
          ghlReads: approved ? null : ghlReads,
          dropboxReads,
          browser: browserRule && browserPlan ? { ...browserRule, plan: browserPlan } : browserRule,
        };
        guard = await createActionGuard(
          policy,
          undefined,
          await bringCallFiles(callFiles.files, this.d.drive),
        );
      }
      // Prompt attivo (può essere una versione promossa da Alfred) o prompt di base del file.
      active = await store.agents.getActivePrompt(req.workspaceId, manifest.id);
      run = await store.runs.create({
        ...(uploadRunId ? { id: uploadRunId } : {}),
        workspaceId: req.workspaceId,
        agentSlug: manifest.id,
        clientId: req.clientId,
        automationId: automation?.id ?? null,
        chainRunId: req.chainRunId ?? null,
        jobId: req.jobId ?? null,
        status: 'running',
        input: {
          options: opts,
          instructions: req.instructions ?? null,
          actionId,
          approvedDraftId: approved?.id ?? null,
          // il briefing di un'altra persona non sposta l'inizio della mia finestra (decisione 550)
          ...(opened && situationJob?.perPerson ? { forUserId: opened.scope.recipient?.userId ?? null } : {}),
        },
        launchedBy: req.launchedBy,
        deviceId: req.deviceId,
        promptVersionId: active?.id ?? null,
        modelUsage: [],
        costEstimatedEur: 0,
        costActualEur: null,
        score: null,
        attempts: 1,
        error: null,
        startedAt: startedAt.toISOString(),
        finishedAt: null,
        durationMs: null,
      });
      // Da qui la guardia può autorizzare la scrittura: la presa in carico non si rilascia più.
      if (approved && !(await store.drafts.beginExecution(approved.id, attempt)))
        throw new Error("la presa in carico della bozza non è più valida: l'esecuzione non parte");
    } catch (e) {
      if (approved)
        await store.drafts.releaseExecution(approved.id, attempt).catch(() => {
          /* il lease scade da solo */
        });
      await guard?.cleanup().catch(() => {});
      if (uploadRunId) await this.d.browser?.files?.clear(uploadRunId).catch(() => {});
      throw e;
    }
    const prompt = active?.body ?? loaded.prompt;
    const controller = new AbortController();
    this.active.set(run.id, controller);
    const signal = req.signal ? AbortSignal.any([req.signal, controller.signal]) : controller.signal;
    req.onStart?.(run);

    const actor = req.launchedBy
      ? ({ type: 'person', userId: req.launchedBy } as const)
      : ({ type: 'agent', agentSlug: manifest.id } as const);
    const baseRef = { runId: run.id, agentSlug: manifest.id, clientId: req.clientId };
    await this.publish('run.started', req.workspaceId, actor, {
      ...baseRef,
      automationId: automation?.id ?? null,
      deviceId: req.deviceId,
    });
    await this.activity(req, run.id, 'run.started', await this.startSummary(req, manifest.name), actor);

    let seq = 0;
    const emit = async (kind: RunEvent['kind'], message: string, data: JsonValue | null = null) => {
      try {
        await store.runs.appendEvent({
          workspaceId: req.workspaceId,
          runId: run.id,
          seq: seq++,
          kind,
          message: wellFormed(clip(message, 4000)),
          data,
        });
      } catch {
        /* lo streaming Live è solo osservabilità: non deve far fallire la run */
      }
    };

    // Esito della bozza approvata in esecuzione: si registra una volta sola, anche se la run fallisce.
    let approvedDone = false;
    // Prova dell'esecuzione: la guardia ha autorizzato la chiamata di scrittura (log) e lo stream ne riporta il
    // risultato senza errore. Solo allora la bozza è "executed", anche se poi la consegna non è valida o la run
    // fallisce (un nuovo tentativo ripeterebbe l'azione). L'"ok" dell'agente da solo non basta.
    const writeNames = new Set(tools.writeToolNames);
    const writeCalls = new Set<string>();
    const writeVerdicts = new Map<string, ToolResultVerdict>();
    const writeProof = (): WriteAssessment =>
      guard
        ? browserRule?.plan
          ? assessBrowserPlan({
              log: readGuardLog(guard.logFile),
              verdicts: writeVerdicts,
              stepKinds: browserRule.plan.map((s) => s.kind),
            })
          : assessWrite({
              log: readGuardLog(guard.logFile),
              verdicts: writeVerdicts,
              idempotent: idempotentWrite,
              expected: Math.max(1, expectedCalls.length),
              // un post programmato due volte lo vede il pubblico: se non si sa com'è andato, controlla una persona
              ...(social ? { idempotent: false, preparatory: expectedCalls.length - 1 } : {}),
            })
        : { proven: false, authorized: false, unverified: false, toolUseId: null, note: null };
    const completeApproved = async (okFromRun: boolean, runResult: JsonValue): Promise<void> => {
      if (!approved || approvedDone) return;
      approvedDone = true;
      const proof = writeProof();
      const ok = proof.proven;
      const avviso = ok
        ? !okFromRun
          ? "la chiamata di scrittura autorizzata dalla guardia è riuscita: l'azione risulta eseguita anche se la run non ha chiuso bene, e non si ritenta"
          : null
        : proof.unverified
          ? `ESITO DA VERIFICARE: ${proof.note}. Nessun nuovo tentativo finché il Capo non conferma, dopo aver controllato sul servizio, se l'azione è avvenuta`
          : proof.authorized
            ? `la chiamata autorizzata dalla guardia non ha una prova di esecuzione (${proof.note ?? 'esito negativo'}): la bozza resta ritentabile`
            : okFromRun
              ? "l'agente dichiara l'azione eseguita, ma non c'è nessuna prova (chiamata autorizzata dalla guardia e riuscita): la bozza resta ritentabile"
              : null;
      // l'id del post nel pianificatore: serve a ritrovarlo il giorno dopo la data
      const createdOnService = guard
        ? (readGuardLog(guard.logFile).find((e) => e.createdId !== undefined)?.createdId ?? null)
        : null;
      const result = JSON.parse(
        JSON.stringify({
          esito: runResult,
          prova: ok ? { toolUseId: proof.toolUseId, guardia: 'hq-action-guard' } : null,
          ...(createdOnService ? { idEsterno: createdOnService } : {}),
          ...(avviso ? { avviso } : {}),
        }),
      ) as JsonValue;
      try {
        await store.drafts.markExecuted(approved.id, {
          ok,
          executionResult: result,
          attempt,
          ...(proof.unverified ? { unverified: { note: proof.note ?? 'esito non confermato' } } : {}),
        });
        if (ok && smsSpend)
          await store.costs
            .record({
              workspaceId: req.workspaceId,
              runId: run.id,
              draftId: approved.id,
              clientId: req.clientId,
              service: 'ghl',
              model: 'sms',
              units: smsSpend.segments,
              unit: 'message',
              costEstimatedEur: smsSpend.eur ?? 0,
              costActualEur: null,
              userId: req.launchedBy,
              accountLabel: null,
              confirmedBy: smsSpend.confirmedBy,
              ...(smsSpend.eur == null ? { costUnknown: true } : {}),
            })
            .catch(() => {
              /* il registro costi non deve cambiare l'esito: l'invio è avvenuto */
            });
        if (proof.unverified)
          await this.activity(
            req,
            approved.id,
            'draft.execution_unverified',
            `Esito da verificare: ${approved.title}. ${proof.note ?? ''}`,
            actor,
            'draft',
            { attempt },
          );
        await this.publish('draft.executed', req.workspaceId, actor, {
          draftId: approved.id,
          runId: approved.runId,
          agentSlug: manifest.id,
          clientId: req.clientId,
          ok,
          driveLinks: [],
        });
        await this.activity(
          req,
          approved.id,
          'draft.executed',
          ok
            ? `Azione eseguita: ${approved.title}`
            : `Azione non riuscita: ${approved.title}${failureReason(proof.note, runResult)}`,
          actor,
          'draft',
        );
        if (ok) await this.continueSocial(req, approved.id, emit);
      } catch (e) {
        await emit('error', `Esito della bozza non registrato: ${(e as Error).message}`);
      }
    };

    // Decisioni della guardia già riportate nel Live.
    let guardSeen = 0;
    const reportGuard = async () => {
      if (!guard) return;
      const log = readGuardLog(guard.logFile);
      // le letture del browser ammesse non si ripetono nel Live (c'è già il passo): restano le negate e i passi del piano
      for (const e of log.slice(guardSeen))
        if (
          e.event === 'pre_tool_use' &&
          e.decision !== 'pass' &&
          !(e.kind === 'browser' && e.decision === 'allow' && e.browserStep === undefined)
        )
          await emit(
            'log',
            `Guardia: ${e.decision === 'allow' ? 'consentito' : 'negato'} ${e.tool}: ${e.reason}`,
            {
              guard: e.decision ?? null,
              toolUseId: e.toolUseId ?? null,
            },
          );
      guardSeen = log.length;
    };

    const feed = this.d.live
      ? new LiveFeed({
          publisher: this.d.live,
          ...(this.d.liveEveryMs !== undefined ? { everyMs: this.d.liveEveryMs } : {}),
          workspaceId: req.workspaceId,
          ...baseRef,
          now: () => this.now(),
        })
      : null;
    const usage: UsageAcc[] = [];
    // Testi esterni letti nella run (risultati degli strumenti, materiali, istruzioni e opzioni del lancio): un messaggio di
    // chat che li copia si scarta.
    const externalTexts: string[] = [];
    let externalChars = 0;
    const rememberExternal = (text: string) => {
      if (!this.d.chat || externalChars > 400_000 || text.trim() === '') return;
      externalTexts.push(text);
      externalChars += text.length;
    };
    let costUsd = 0;
    let quality: QualityResult | null = null;

    try {
      if (!approved && req.clientId) await this.refreshMaterials(req.workspaceId, req.clientId, emit);
      const ctx = await composeRunContext(
        { store, playbooks: this.d.playbooks },
        {
          runId: run.id,
          workspaceId: req.workspaceId,
          agent: { manifest, prompt, promptVersionId: active?.id ?? null },
          automation,
          clientId: req.clientId,
          options: opts,
          launchedBy: req.launchedBy,
          deviceId: req.deviceId,
          now: startedAt,
          // esecuzione: niente memoria, lezioni, playbook o materiali (contenuti non fidati)
          execution: Boolean(approved),
          teamManifests: this.d.agents.list?.().map((a) => a.manifest) ?? null,
          chainRunId: req.chainRunId ?? null,
        },
      );
      await emit(
        'log',
        `Contesto composto: ${ctx.memory.length} voci di memoria, ${ctx.lessons.length} lezioni, ${ctx.driveMaterials.length} materiali, ${ctx.playbooks.length} playbook`,
      );

      // memoria nata da testi di terzi, come i materiali (un messaggio di chat che la copia si scarta)
      for (const m of ctx.memory) if (isExternalMemory(m)) rememberExternal(`${m.title}\n${m.body}`);

      const skills = await renderSkillsSection(manifest.skills, this.d.skills);
      if (meta.note) await emit('log', meta.note);
      if (skills.missing.length > 0)
        await emit(
          'log',
          `Su questo computer mancano delle skill dell'agente: ${skills.missing.join(', ')}. Il lavoro va avanti senza.`,
        );
      if (skills.clipped.length > 0)
        await emit('log', `Skill troppo lunghe, lette solo in parte: ${skills.clipped.join(', ')}.`);
      if (mailbox.note) await emit('log', mailbox.note);
      const system = [
        buildSystemPrompt(ctx),
        ghlReads ? renderGhlReadsNote(ghlReads) : null,
        metaScope ? renderMetaScopeNote(metaScope) : null,
        skills.text,
        dropboxReads ? renderDropboxReadsNote(dropboxReads) : null,
        browserRule ? renderBrowserNote(browserRule) : null,
        !browserRule && browserWanted.wanted && !approved && 'unavailable' in browserWanted
          ? `## Browser non disponibile\nQuesta automazione userebbe il browser, ma qui non c'è: ${browserWanted.unavailable}. Se senza non puoi fare il lavoro consegna status "needs_input" e dì alla persona cosa installare o agganciare; non cercare altre strade.`
          : null,
        // sempre per ultima: è ciò che il modello legge subito prima del compito (decisione 496)
        approved ? null : FINISH_WORK_RULES,
      ]
        .filter(Boolean)
        .join('\n\n');
      // chiamate del browser viste in questa run (la consegna deve dichiararle) e screenshot già salvati
      const browserCalls = new Set<string>();
      const browserShotsSaved = new Set<string>();
      // pagine web viste nella run (decisione 490): per chiedere e completare le fonti
      const web = new WebResearchLog();
      const flushBrowserShots = async () => {
        const shots = this.d.browser?.shots;
        if (!browserRule || !shots) return;
        let list: Awaited<ReturnType<typeof shots.collect>> = [];
        try {
          list = await shots.collect(run.id);
        } catch {
          return; // solo osservabilità
        }
        for (const shot of list) {
          if (browserShotsSaved.has(shot.name)) continue;
          browserShotsSaved.add(shot.name);
          const saved = await this.saveBrowserShot({ req, ctx, manifest, run, shot }).catch(() => null);
          await emit(
            'log',
            saved
              ? `Screenshot del browser salvato nell'archivio del cliente: ${saved.name}`
              : 'Screenshot del browser non salvato (cartella Drive del cliente non collegata).',
            saved ? { browserShot: { name: saved.name, url: saved.url } } : null,
          );
        }
      };

      const mcpCalls = new Set<string>();
      /** La guardia deve essere attiva: hook partito con la sessione e ogni chiamata MCP valutata. */
      const assertGuard = (toolUseId: string | null) => {
        if (!guard) return;
        const log = readGuardLog(guard.logFile);
        if (!guardStarted(log))
          throw new GuardInactiveError(
            "guardia delle azioni non attiva: l'hook hq-action-guard non è partito (hook disattivati da impostazioni gestite o Claude Code troppo vecchio). Run fermata prima di qualsiasi azione",
          );
        if (toolUseId && !guardSaw(log, toolUseId))
          throw new GuardInactiveError(
            `guardia delle azioni non attiva: la chiamata ${toolUseId} non è passata dall'hook. Run fermata`,
          );
      };

      const runPhase = async (input: {
        phase: ModelPhase;
        model: ModelTier;
        system: string;
        prompt: string;
        tools: string[];
        label: string;
        attempt?: number;
        /** Chiamata che non deve avere nessuno strumento (giro «solo fonti»). */
        noTools?: boolean;
        /** Riceve il testo di ogni risultato di strumento (per mostrarlo poi al revisore). */
        onToolResult?: (content: string) => void;
      }): Promise<string> => {
        const disallowedTools = tools.disallowed;
        if (signal.aborted) throw new Error('run interrotta (Stop)');
        await emit('phase', `${input.label} (${input.model})`, { phase: input.phase, model: input.model });
        await this.publish('run.progress', req.workspaceId, actor, {
          ...baseRef,
          phase: input.phase,
          message: input.label,
          percent: null,
        });
        feed?.startPhase(input.phase, input.attempt ?? 1);
        const request: ClaudeLiveRequest = {
          ...(feed ? { onLive: (s) => feed.signal(s) } : {}),
          prompt: input.prompt,
          systemPrompt: input.system,
          model: input.model,
          allowedTools: input.tools,
          disallowedTools,
          ...(input.noTools ? { noTools: true } : {}),
          ...(guard ? { actionGuard: { policyFile: guard.policyFile, logFile: guard.logFile } } : {}),
          cwd: this.d.cwd ?? process.cwd(),
          meta: { runId: run.id, agentSlug: manifest.id, phase: input.phase },
        };
        let final = '';
        const collected: string[] = [];
        let phaseCost = 0;
        let phaseDuration = 0;
        const phaseUsage: UsageAcc[] = [];
        // La durata si attribuisce al primo modello usato nella fase. Si conta anche una chiamata finita in errore.
        const account = () => {
          const first = phaseUsage[0];
          if (first) {
            first.durationMs = phaseDuration;
            first.costUsd = phaseCost;
          }
          usage.push(...phaseUsage);
          costUsd += phaseCost;
        };
        for await (const ev of this.d.executor.run(request, signal)) {
          switch (ev.type) {
            case 'text':
              collected.push(ev.text);
              feed?.text(ev.text);
              await emit('text', ev.text);
              break;
            case 'tool_use':
              feed?.toolUse(ev.name, ev.id);
              // browser: nel Live solo azione, indirizzo senza query e descrizione dell'elemento (mai valori scritti)
              if (isBrowserTool(ev.name)) browserCalls.add(ev.id);
              // l'esecuzione di una bozza approvata non fa ricerche: resta com'era
              if (!approved) web.use(ev);
              await emit(
                'tool_use',
                `${ev.name}`,
                eventInput(ev.name, ev.input), // gli altri input non escono dalla run (decisione 500)
              );
              assertGuard(null);
              if (writeNames.has(ev.name) || (browserRule?.plan && isBrowserTool(ev.name)))
                writeCalls.add(ev.id);
              if (ev.name.startsWith('mcp__')) mcpCalls.add(ev.id);
              break;
            case 'tool_result':
              feed?.toolResult(ev.toolUseId);
              {
                // Gli strumenti MCP possono rispondere con un errore nel testo senza `is_error`: si legge anche quello.
                const verdict = mcpCalls.has(ev.toolUseId)
                  ? inspectToolResult(ev.content, ev.isError)
                  : ({ kind: ev.isError ? 'error' : 'ok', definite: false, reason: '' } as ToolResultVerdict);
                if (writeCalls.has(ev.toolUseId)) writeVerdicts.set(ev.toolUseId, verdict);
                rememberExternal(ev.content);
                input.onToolResult?.(ev.content);
                const failed = verdict.kind === 'error';
                // pagine viste, già pulite: l'interfaccia le mostra senza leggere l'input grezzo (decisione 493)
                const seen = web.result(ev, failed, this.now());
                await emit(
                  'tool_result',
                  browserCalls.has(ev.toolUseId)
                    ? failed
                      ? 'errore del browser'
                      : 'Pagina letta' // il contenuto delle pagine (dati di terzi) non va nel Live
                    : eventResult(ev.content, verdict, ev.isError),
                  {
                    toolUseId: ev.toolUseId,
                    ...(verdict.kind === 'ok' ? {} : { esito: verdict.kind }),
                    ...(seen?.pages.length ? { web: seen.pages } : {}),
                    ...(seen?.failed.length ? { webFailed: seen.failed } : {}),
                  },
                );
              }
              if (mcpCalls.has(ev.toolUseId)) assertGuard(ev.toolUseId);
              // la decisione della guardia va nel Live appena la chiamata torna, non a fine fase (decisione 500)
              await reportGuard().catch(() => {
                /* solo osservabilità */
              });
              break;
            case 'usage':
              phaseUsage.push({
                phase: input.phase,
                model: ev.model,
                inputTokens: ev.inputTokens,
                outputTokens: ev.outputTokens,
                durationMs: 0,
                costUsd: 0,
              });
              break;
            case 'result':
              final = ev.text;
              phaseCost = ev.costUsd ?? 0;
              phaseDuration = ev.durationMs;
              if (ev.isError) {
                // il consumo è avvenuto: resta nei costi della run
                account();
                if (ev.text === CLAUDE_REFUSAL_TEXT)
                  throw new Error(
                    `${CLAUDE_REFUSAL_TEXT} durante la fase «${input.label}». La run si chiude qui: lo stesso testo non si ritenta.`,
                  );
                if (ev.limit) throw new ClaudeLimitError(ev.limit, ev.text);
                throw new Error(ev.text || 'Claude Code ha restituito un errore');
              }
              break;
          }
        }
        await reportGuard();
        await flushBrowserShots();
        if (!final) final = collected.join('\n');
        account();
        await emit('phase', `${input.label}: completata`, {
          phase: input.phase,
          model: input.model,
          tokens: phaseUsage.reduce((s, u) => s + u.inputTokens + u.outputTokens, 0),
          durationMs: phaseDuration,
          costUsd: phaseCost,
          costEur: Math.round(phaseCost * (this.d.usdToEur ?? 0.92) * 10000) / 10000,
        });
        return final;
      };

      // Materiali del cliente: letti da Drive e dati al modello come DATO. Se sono tanti, li riassume il modello leggero.
      // Nell'esecuzione di una bozza approvata nessun materiale: solo la bozza e i dati strettamente necessari.
      const { materials, summary } = approved
        ? { materials: [], summary: null }
        : await this.prepareMaterials(ctx, runPhase);

      for (const m of materials) rememberExternal(m.text);
      // anche le istruzioni di chi lancia (spesso un'email o una recensione incollata), le opzioni e il riassunto dei materiali
      if (!approved) {
        if (req.instructions) rememberExternal(req.instructions);
        if (Object.keys(opts).length > 0) rememberExternal(JSON.stringify(opts));
        if (summary) rememberExternal(summary);
      }
      // offerte in corso del cliente e lavoro dei passi precedenti del piano (decisioni 531-532)
      let reviewContext: string;
      let sourceText = '';
      if (approved) reviewContext = renderExecutionContext(ctx);
      else {
        const reader = (store as WithClientOffers).clientOffers;
        const offers =
          reader && req.clientId
            ? currentOffers(
                await reader.offers(req.clientId),
                zonedDay(startedAt, (await store.workspaces.getSettings(req.workspaceId)).timezone),
              )
            : [];
        // il lavoro che segue un ok riceve la bozza approvata per intero (decisione 552)
        const source = await loadApprovedSource({ store, drive: this.d.drive }, automation, {
          workspaceId: req.workspaceId,
          clientId: req.clientId,
          draftId: sourceDraftId,
          planRunIds: req.chainRunId ? (req.previousSteps ?? []).map((s) => s.runId) : null,
        });
        if (source) {
          sourceText = renderApprovedSource(source);
          rememberExternal(sourceText);
          await emit('log', `Parte dalla bozza approvata «${clip(source.draft.title, 200)}».`, {
            sourceDraftId: source.draft.id,
          });
        }
        // la stessa bozza, tra i passi del piano, sarebbe un doppione tagliato
        const refs = (req.previousSteps ?? []).filter((s) => s.runId !== source?.draft.runId);
        const previous =
          req.chainRunId && refs.length > 0
            ? await loadPreviousSteps(
                { store, drive: this.d.drive },
                { workspaceId: req.workspaceId, clientId: req.clientId, chainRunId: req.chainRunId },
                refs,
              )
            : [];
        const previousText = renderPreviousSteps(previous);
        if (previousText) {
          rememberExternal(previousText);
          const unread = refs.length - previous.length;
          await emit(
            'log',
            `Ricevuto il lavoro di ${previous.length === 1 ? 'un passo precedente' : `${previous.length} passi precedenti`} del piano.${unread > 0 ? ` Di altri ${unread} non si leggono i contenuti.` : ''}`,
          );
        }
        // se HQ non si legge la run si ferma: un briefing senza dati sembrerebbe una giornata tranquilla
        let situationText = '';
        if (opened) {
          const situation = await readSituation(opened.store, req.workspaceId, opened);
          const told = renderSituation(situation, { agentSlug: manifest.id, runId: run.id });
          situationText = told.text;
          rememberExternal(told.external);
          await emit('log', situationSummary(situation));
        }
        reviewContext = [renderContext(ctx, materials, summary, offers), situationText, previousText]
          .filter(Boolean)
          .join('\n\n');
      }
      const contextMarkdown = [reviewContext, sourceText].filter(Boolean).join('\n\n');
      const rules = effectiveQualityRules(manifest.eval);
      // anche chi lancia solo l'azione (senza automazione) riceve le istruzioni dell'automazione che la usa
      const automationInstructions = (
        automation ?? manifest.automations.find((a) => a.actionId && a.actionId === action?.id)
      )?.instructions;
      const task: TaskSpec = {
        title: approved
          ? `Esecuzione della bozza approvata: ${approved.title}`
          : (automation?.name ?? action?.name ?? `Lancio manuale di ${manifest.name}`),
        ...(!approved && automationInstructions ? { automationInstructions } : {}),
        instructions: [
          approved ? null : req.instructions,
          approved ? buildApprovedDraftSection(approved, tools.writeTool, expectedCalls, browserPlan) : null,
        ]
          .filter(Boolean)
          .join('\n\n'),
        execution: Boolean(approved),
        level,
        agentSlug: manifest.id,
        automationId: automation?.id ?? null,
        // nel protocollo di consegna solo le azioni attive in Fase 1 (le altre farebbero rifare la consegna)
        actions: manifest.actions.filter((a) => isActionActive(manifest, a.id)),
        mediaPrices:
          !approved && level === 'spend' && this.d.spendPricer
            ? mediaPriceList(
                manifest.actions.map((a) => a.id),
                this.d.spendPricer,
              )
            : null,
        selfAssessment: manifest.models.critique !== null,
        rubric: manifest.eval.rubric,
        minScore: rules.minScore,
        rubricLevels: loaded.rubric ?? null,
      };
      // firma delle risposte (opzione `firma`): il runner la mette su una riga a sé nei testi delle bozze (decisione 122)
      const parseOpts = {
        manifest,
        signature: !approved && typeof opts.firma === 'string' ? opts.firma : null,
      };
      // note della normalizzazione per la consegna che le ha prodotte (vanno nel Live con la consegna finale)
      const normalizationNotes = new Map<string, string[]>();
      let sourcesAsked = false;
      const inspect = (text: string, at?: { attempt: number }) => {
        const parsed = parseHqOutput(text, { ...parseOpts, ...(at ? { attempt: at.attempt } : {}) });
        const normalized = parsed.text !== undefined ? { text: parsed.text } : {};
        if ('output' in parsed && parsed.notes) normalizationNotes.set(parsed.text ?? text, parsed.notes);
        // l'azione approvata è già avvenuta (o no) e non si ripete: un resoconto fuori formato lo riscrive il codice dai
        // fatti registrati, non fa fallire la run (decisione 549)
        const recovered = () => {
          const fixed = recoverExecutionOutput(text, {
            agent: manifest.id,
            automationId: automation?.id ?? null,
            title: approved?.title ?? manifest.name,
            proof: writeProof(),
            ...(browserRule && browserCalls.size > 0 ? { browserDomains: browserRule.domains } : {}),
          });
          normalizationNotes.set(fixed, [RECOVERED_NOTE]);
          return { issues: [], skipCritique: true, repairable: false, text: fixed };
        };
        if ('issues' in parsed) {
          if (approved) return recovered();
          return { issues: parsed.issues, repairable: parsed.issues.every(isFormatIssue), ...normalized };
        }
        const issues = checkAgentOutput(parsed.output, {
          manifest,
          automationId: automation?.id ?? null,
          execution: Boolean(approved),
          spendPricer: this.d.spendPricer,
          browserUsed: browserCalls.size > 0,
          ...(browserRule ? { browserDomains: browserRule.domains } : {}),
          ...(approved || sourcesAsked ? {} : { webPages: web.research() }),
          ...(socialWork ? { socialWork } : {}),
          ...(stage === 'plan' && socialPlan ? { socialPeriod: socialPlan.period } : {}),
        });
        if (approved && issues.length > 0) return recovered();
        // fonti già chieste e non avute: le aggiunge il codice prima del revisore, che altrimenti boccerebbe la
        // consegna e farebbe consumare un tentativo
        const pages = sourcesAsked && !approved ? web.research() : [];
        if (
          issues.length === 0 &&
          parsed.output.status === 'ok' &&
          pages.length > 0 &&
          !citesResearch(parsed.output.sources, pages)
        ) {
          const current = parsed.text ?? text;
          const completed = completeSources(parsed.output.sources, web);
          const merged = replaceSources(current, completed.sources);
          if (completed.added > 0 && merged.length <= REVIEW_DATA_LIMITS.deliverable) {
            normalizationNotes.set(merged, normalizationNotes.get(current) ?? []);
            return { issues, skipCritique: false, repairable: true, text: merged };
          }
        }
        // sull'esecuzione di una bozza già approvata non c'è revisore: l'esito è un fatto, non una consegna
        return {
          issues,
          skipCritique: parsed.output.status !== 'ok' || Boolean(approved),
          repairable: issues.every(isFormatIssue),
          ...normalized,
        };
      };

      // Revisore interno informato (decisione 118): rubrica con i descrittori dei livelli e gli stessi dati che ha visto
      // l'agente (contesto, istruzioni del lancio, risultati degli strumenti di tutti i tentativi), sempre come dato.
      const draftToolResults: string[] = [];
      const seenToolResults = new Set<string>();
      const collectToolResult = (content: string) => {
        if (content.trim() === '' || seenToolResults.has(content)) return;
        seenToolResults.add(content);
        draftToolResults.push(content);
      };
      const reviewData = {
        context: reviewContext,
        source: sourceText,
        instructions: approved ? '' : (req.instructions ?? ''),
        toolResults: draftToolResults,
      };

      // Giro «solo fonti»: la risposta si unisce in codice alla consegna già fatta. Se non si legge (o la chiamata
      // non riesce) resta la consegna di prima: le fonti non fanno mai fallire una run.
      const askSources = async (i: {
        phase: ModelPhase;
        model: ModelTier;
        attempt: number;
        previous: string;
      }): Promise<string> => {
        sourcesAsked = true;
        const pages = web.all();
        const before = parseHqOutput(i.previous, parseOpts);
        // nessun indirizzo che entri nella richiesta: niente chiamata, completa il codice
        if (!('output' in before) || askablePages(pages).length === 0) return i.previous;
        await emit('log', 'La consegna non cita le pagine web viste: chiedo solo le fonti.', {
          attempt: i.attempt,
        });
        let answer: string;
        try {
          answer = await runPhase({
            phase: i.phase,
            model: i.model,
            system: SOURCES_SYSTEM,
            prompt: buildSourcesPrompt(pages, i.previous),
            tools: [],
            noTools: true,
            label: `Fonti mancanti (tentativo ${i.attempt})`,
          });
        } catch (e) {
          if (signal.aborted || e instanceof GuardInactiveError) throw e;
          await emit('log', `Richiesta delle fonti non riuscita: ${(e as Error).message}`);
          return i.previous;
        }
        const sources = mergeSourcesAnswer(before.output.sources, answer, pages);
        if (!sources) return i.previous;
        const merged = replaceSources(i.previous, sources);
        // con le fonti in più il revisore non la leggerebbe intera: meglio la consegna di prima
        if (merged.length > REVIEW_DATA_LIMITS.deliverable) return i.previous;
        const notes = normalizationNotes.get(i.previous);
        if (notes) normalizationNotes.set(merged, notes);
        return merged;
      };

      let clipNoted = false;
      quality = await runQualityCycle({
        rubric: manifest.eval.rubric,
        minScore: rules.minScore,
        maxDeliverableChars: REVIEW_DATA_LIMITS.deliverable,
        // l'esecuzione non si ripete: un solo tentativo (un nuovo tentativo è una nuova presa in carico)
        maxAttempts: approved ? 1 : rules.maxAttempts,
        models: manifest.models,
        // con i descrittori dei livelli ogni voto sotto soglia ne cita uno (decisione 123)
        rubricLevels: loaded.rubric ?? null,
        inspect,
        draft: ({ attempt, phase, model, revision }) =>
          runPhase({
            phase,
            model,
            system,
            prompt: buildDraftPrompt(contextMarkdown, task, revision),
            tools: allowedTools,
            label: attempt === 1 ? 'Bozza' : `Revisione (tentativo ${attempt})`,
            attempt,
            onToolResult: collectToolResult,
          }),
        // un solo giro di riparazione del formato per run, senza strumenti e fuori dai tentativi (decisione 122);
        // nell'esecuzione di una bozza approvata no: l'esito è un fatto e l'esecuzione non si ripete
        ...(approved
          ? {}
          : {
              repairFormat: async ({ attempt, phase, model, previous, issues }) => {
                if (issues.every(isSourcesIssue)) return askSources({ attempt, phase, model, previous });
                await emit(
                  'log',
                  `Consegna fuori formato (${issues.length} ${issues.length === 1 ? 'errore' : 'errori'}): un giro di correzione del formato, che non consuma un tentativo.`,
                  { attempt, issues },
                );
                return runPhase({
                  phase,
                  model,
                  system,
                  prompt: buildFormatRepairPrompt(task, previous, issues, attempt),
                  tools: [],
                  label: `Correzione del formato (tentativo ${attempt})`,
                  attempt,
                });
              },
            }),
        critique: async ({ attempt, model, deliverable, previousFixes, retry }) => {
          const clipped = reviewDataClipped(reviewData);
          if (clipped.length > 0 && !clipNoted) {
            clipNoted = true;
            await emit('log', `Il revisore interno vede i dati della run tagliati: ${clipped.join('; ')}`, {
              clipped,
            });
          }
          return runPhase({
            phase: 'critique',
            model,
            system: CRITIQUE_SYSTEM,
            prompt: buildCritiquePrompt(task, deliverable, {
              data: reviewData,
              ...(previousFixes ? { previousFixes } : {}),
              ...(retry ? { retry } : {}),
            }),
            tools: [],
            attempt,
            label: retry
              ? `Autocritica con la rubrica, nuovo giudizio su ${retry.criteria.map((c) => c.id).join(', ')} (tentativo ${attempt})`
              : `Autocritica con la rubrica (tentativo ${attempt})`,
          });
        },
        onAttempt: async (rec) => {
          await emit(
            'score',
            rec.scores
              ? `Tentativo ${rec.attempt}: ${rec.passed ? 'superato' : `bocciato (${[...rec.failed, ...(rec.unjudged ?? []).map((id) => `${id} senza giudizio valido`)].join(', ')})`}`
              : `Tentativo ${rec.attempt}: nessuna autocritica prevista dal manifest`,
            {
              attempt: rec.attempt,
              scores: rec.scores,
              issues: rec.issues,
              evidence: rec.evidence ?? {},
              model: rec.model,
              passed: rec.passed,
              // la frase del revisore: la sua voce nella conversazione dell'Officina (decisione 500)
              ...(rec.summary ? { summary: clip(rec.summary, 600) } : {}),
              ...(rec.formatRepair ? { formatRepair: rec.formatRepair } : {}),
              ...(rec.suggestions ? { suggestions: rec.suggestions } : {}),
              ...(rec.unjudged ? { unjudged: rec.unjudged } : {}),
            },
          );
        },
      });

      const attempts = quality.attempts.length;
      const usageList = this.mergeUsage(usage);
      const costEur = Math.round(costUsd * (this.d.usdToEur ?? 0.92) * 10000) / 10000;

      if (!quality.passed) {
        const lastIssues = quality.failedCriteria.includes(FORMAT_CRITERION)
          ? ` Problemi della consegna: ${clip((quality.attempts.at(-1)?.issues ?? []).join('; '), 800)}`
          : '';
        const unjudged = quality.unjudgedCriteria?.length
          ? `; senza un giudizio valido del revisore: ${quality.unjudgedCriteria.join(', ')}`
          : '';
        const msg = `Qualità insufficiente dopo ${attempts} tentativi (criteri sotto ${rules.minScore}: ${quality.failedCriteria.join(', ') || 'nessuno'}${unjudged}). Nessuna consegna al Capo: serve un intervento sul prompt o sui materiali.${lastIssues}`;
        await emit('error', msg, {
          attempts: quality.attempts.map((a) => ({
            attempt: a.attempt,
            model: a.model,
            scores: a.scores,
            evidence: a.evidence ?? {},
            issues: a.issues,
            ...(a.suggestions ? { suggestions: a.suggestions } : {}),
            ...(a.unjudged ? { unjudged: a.unjudged } : {}),
          })),
        });
        const failedRun = await this.finish(run, startedAt, {
          status: 'failed',
          error: msg,
          attempts,
          usage: usageList,
          costEur,
        });
        await completeApproved(false, { errore: msg });
        await this.publish('run.failed', req.workspaceId, actor, { ...baseRef, error: msg });
        await this.activity(
          req,
          run.id,
          'run.quality_failed',
          `${manifest.name} non ha superato il controllo qualità: ${quality.failedCriteria.join(', ')}`,
          actor,
        );
        return { outcome: 'quality_failed', run: failedRun, draft: null, drafts: [], quality, files: [] };
      }

      // Consegna hq-output/1: già validata dal ciclo di qualità.
      const parsed = parseHqOutput(quality.text, parseOpts);
      if (!('output' in parsed)) throw new Error(`consegna non valida: ${parsed.issues.join('; ')}`);
      const output = parsed.output;
      for (const note of new Set([...(normalizationNotes.get(quality.text) ?? []), ...(parsed.notes ?? [])]))
        await emit('log', note);
      // il codice completa sempre le fonti (decisione 491); l'esecuzione di una bozza approvata resta com'era
      if (!approved) {
        const completed = completeSources(output.sources, web);
        output.sources = completed.sources;
        if (completed.added > 0)
          await emit(
            'log',
            `Fonti aggiunte dal sistema: ${completed.added} pagine web viste nella run che la consegna non citava.`,
          );
      }
      // di quale piano sono immagini e reel lo sa HQ: un id sbagliato li staccherebbe dal loro mese
      if (stage === 'production' && !approved)
        for (const d of output.drafts)
          if (typeof d.payload === 'object' && d.payload !== null && !Array.isArray(d.payload))
            d.payload = { ...d.payload, socialPlanId: socialPlan?.id ?? null };
      const delivered = await this.deliver({ req, ctx, manifest, automation, run, output, emit, actor });
      await this.postChat(req, manifest.id, run.id, output, emit, externalTexts);
      await completeApproved(
        output.status === 'ok',
        JSON.parse(
          JSON.stringify({
            status: output.status,
            summary: output.summary,
            data: output.report?.data ?? null,
            sources: output.sources,
            runId: run.id,
          }),
        ) as JsonValue,
      );

      // un'esecuzione è riuscita solo con la prova: l'"ok" dell'agente da solo non basta (come per la bozza)
      const proof = approved ? writeProof() : null;
      const blocked = output.status === 'blocked' || proof?.proven === false;
      const why = output.status === 'blocked' || !proof ? output.summary : executionFailure(proof);
      const finalRun = await this.finish(run, startedAt, {
        status: blocked ? 'failed' : delivered.drafts.length > 0 ? 'awaiting_approval' : 'succeeded',
        error: blocked ? why : null,
        attempts,
        usage: usageList,
        costEur,
        output: delivered.summary,
      });
      const durationMs = finalRun.durationMs ?? 0;
      await this.publish('run.finished', req.workspaceId, actor, {
        ...baseRef,
        status: finalRun.status,
        durationMs,
        costEur,
      });
      await emit(
        'log',
        delivered.drafts.length > 0
          ? `${delivered.drafts.length === 1 ? 'Bozza pronta' : `${delivered.drafts.length} bozze pronte`} in Approvazioni.`
          : blocked
            ? `Run bloccata: ${why}`
            : 'Consegna completata.',
      );
      return {
        outcome: blocked ? 'blocked' : 'delivered',
        run: finalRun,
        draft: delivered.drafts[0] ?? null,
        drafts: delivered.drafts,
        quality,
        files: delivered.files,
      };
    } catch (e) {
      const cancelled = signal.aborted;
      // finito il limite di Claude: il lavoro si rifà da capo più tardi. Un'esecuzione no, se ha già toccato il servizio
      const limit = !cancelled && e instanceof ClaudeLimitError && !writeProof().authorized ? e.limit : null;
      const message = cancelled
        ? 'Run interrotta con Stop'
        : `${(e as Error).message}${limit && req.jobId ? ' Il lavoro riparte da solo.' : ''}`;
      await emit('error', message);
      await reportGuard().catch(() => {
        /* solo osservabilità */
      });
      await completeApproved(false, { errore: message });
      const failedRun = await this.finish(run, startedAt, {
        status: cancelled ? 'cancelled' : 'failed',
        error: message,
        attempts: quality?.attempts.length ?? 1,
        usage: this.mergeUsage(usage),
        costEur: Math.round(costUsd * (this.d.usdToEur ?? 0.92) * 10000) / 10000,
      });
      if (cancelled)
        await this.publish('run.cancelled', req.workspaceId, actor, {
          ...baseRef,
          cancelledBy: req.launchedBy,
        });
      else await this.publish('run.failed', req.workspaceId, actor, { ...baseRef, error: message });
      return {
        outcome: cancelled ? 'cancelled' : 'failed',
        run: failedRun,
        draft: null,
        drafts: [],
        quality,
        files: [],
        ...(limit ? { limit } : {}),
      };
    } finally {
      feed?.close();
      this.active.delete(run.id);
      await guard?.cleanup().catch(() => {
        /* cartella temporanea: la ripulisce il sistema */
      });
      if (uploadRunId) await this.d.browser?.files?.clear(uploadRunId).catch(() => {});
    }
  }

  /**
   * Il connettore Meta lavora su un solo ad account per volta: prima della run si confronta il collegamento
   * attuale con gli ad account agganciati al cliente. Se Meta è obbligatorio e non corrisponde, la run non parte;
   * se è facoltativo, o il collegamento non si può verificare, gli strumenti Meta restano fuori dalla run.
   */
  /**
   * Caselle personali (Gmail, decisione 130): gli strumenti Gmail si concedono solo se la run gira sul computer della
   * proprietaria della casella indicata dal Capo. Se la run ha bisogno di Gmail (l'automazione lo usa, o l'agente lo
   * richiede senza automazione) e non è così, non parte; se Gmail è facoltativo (es. il briefing) si esclude.
   */
  private async checkMailbox(
    manifest: LoadedAgent['manifest'],
    automation: AutomationSpec | null,
    req: LaunchRequest,
  ): Promise<{ exclude: string[]; note: string | null }> {
    const declared = MAILBOX_CONNECTORS.filter(
      (c) => manifest.requires.mcp.includes(c) || manifest.requires.optionalMcp.includes(c),
    );
    if (declared.length === 0) return { exclude: [], note: null };
    const owner = (await this.d.store.workspaces.getSettings(req.workspaceId)).mailboxOwnerUserId ?? null;
    const runner = req.deviceUserId ?? req.launchedBy;
    if (owner && runner === owner) return { exclude: [], note: null };
    const needed = declared.filter((c) =>
      automation ? automation.tools.includes(c) : manifest.requires.mcp.includes(c),
    );
    const why = owner
      ? 'la run non gira sul computer della proprietaria della casella Gmail'
      : 'il Capo non ha indicato di chi è la casella Gmail';
    if (needed.length > 0)
      throw new RunnerRefusal(
        'mailbox_owner_missing',
        `${manifest.name} legge la casella Gmail di una persona precisa e ${why}: la run non parte`,
      );
    return { exclude: declared, note: `Gmail escluso dalla run: ${why}.` };
  }

  /**
   * Meta con il connettore UFFICIALE (decisione 481): la persona vede tutti gli ad account a cui ha accesso, quindi non
   * c'è un collegamento da confrontare prima della run. Servono gli ad account agganciati al cliente: la guardia
   * (`metaScope`) ammette solo le chiamate che li contengono. Senza nessun ad account, Meta obbligatorio per questo
   * lavoro (`needsMetaAccount`) = run rifiutata (`meta_account_missing`), altrimenti = escluso. Senza cliente ma con la situazione di HQ (decisione 550) valgono gli
   * ad account di tutti i clienti che ci sono dentro.
   */
  private async checkMeta(
    manifest: LoadedAgent['manifest'],
    clientId: Id | null,
    scope: SituationScope | null,
    required: boolean,
  ): Promise<{ exclude: string[]; note: string | null; adAccounts: string[] }> {
    if (![...manifest.requires.mcp, ...manifest.requires.optionalMcp].includes('meta-ads'))
      return { exclude: [], note: null, adAccounts: [] };
    if (!clientId && scope) {
      const all = [...new Set(scope.clients.flatMap((c) => c.adAccounts.map((a) => a.id)))];
      if (all.length > 0) return { exclude: [], note: null, adAccounts: all };
      return {
        exclude: ['meta-ads'],
        note: 'Nessuno dei clienti di questa run ha un ad account agganciato: strumenti Meta esclusi.',
        adAccounts: [],
      };
    }
    if (!clientId)
      return {
        exclude: ['meta-ads'],
        note: 'Run senza cliente: strumenti Meta esclusi (nessun ad account del cliente).',
        adAccounts: [],
      };
    const linked = (await this.d.store.clientExtras.listAccounts(clientId))
      .filter((a) => a.service === 'meta-ads' && a.kind === 'ad_account')
      .map((a) => normMetaAccount(a.externalId))
      .filter((a) => a !== '');
    if (linked.length > 0) return { exclude: [], note: null, adAccounts: [...new Set(linked)] };
    if (required)
      throw new RunnerRefusal(
        'meta_account_missing',
        `${manifest.name} lavora su Meta ma il cliente non ha un ad account agganciato: aggancia l'ad account al cliente (Rileva account) e rilancia.`,
      );
    return {
      exclude: ['meta-ads'],
      note: 'Il cliente non ha un ad account agganciato: strumenti Meta esclusi, questo lavoro si fa senza.',
      adAccounts: [],
    };
  }

  /**
   * Conferma di spesa (SMS e bozze di livello `spend`): vale solo se a darla è chi lancia (lancio diretto) o chi ha
   * messo in coda il job (si rilegge il job), e deve essere il Capo. Null se la richiesta non porta una conferma.
   */
  private async confirmSpendBy(req: LaunchRequest, what: string): Promise<Id | null> {
    if (!req.spendConfirmedBy) return null;
    const sameAsLauncher = req.launchedBy
      ? req.spendConfirmedBy === req.launchedBy
      : req.jobId != null && (await spendConfirmedByJob(this.d.store, req, req.spendConfirmedBy));
    if (!sameAsLauncher)
      throw new RunnerRefusal(
        'spend_confirmation_required',
        `${what} la conferma solo chi lancia, e deve essere il Capo`,
      );
    const who = await this.d.store.clientExtras.memberAccess(
      req.workspaceId,
      req.spendConfirmedBy,
      req.clientId,
    );
    if (who?.role !== 'capo')
      throw new RunnerRefusal('spend_confirmation_required', `${what} la conferma solo il Capo`);
    return req.spendConfirmedBy;
  }

  /** Spesa approvata (decisione 480): conferma del Capo e tetto, prima di qualunque presa in carico. */
  private async authorizeApprovedSpend(req: LaunchRequest, draft: Draft): Promise<Id> {
    const confirmedBy = await this.confirmSpendBy(req, 'la spesa');
    if (!confirmedBy)
      throw new RunnerRefusal(
        'spend_confirmation_required',
        'una spesa approvata si esegue solo con la conferma del Capo che l’ha approvata',
      );
    const decision = await this.gate.authorizeSpend({
      workspaceId: req.workspaceId,
      clientId: req.clientId,
      kind: 'other',
      estimatedEur: draft.estimatedCostEur ?? null,
      unverified: true,
      confirmedBy,
    });
    if (!decision.allowed)
      throw new RunnerRefusal('spend_confirmation_required', `spesa non autorizzata: ${decision.reason}`);
    return confirmedBy;
  }

  /**
   * Genera le immagini o i video di una spesa approvata (decisione 554): le voci esatte della bozza, senza Claude, con
   * l'account di chi ha approvato. Ogni file va subito nella cartella del cliente; la bozza è eseguita solo se ci sono
   * tutti, altrimenti si può riprovare e riparte da ciò che manca.
   */
  private async launchMedia(
    req: LaunchRequest,
    p: { manifest: AgentManifest; draft: Draft; action: ActionSpec; plan: MediaPlan },
  ): Promise<LaunchResult> {
    const { store, media, outputWriter, drive } = this.d;
    const { manifest, action, plan } = p;
    const what = mediaPlanText(plan);
    const paid = needsMediaService(plan);
    if (!media)
      throw new RunnerRefusal(
        'no_write_tool',
        `questo computer non sa generare ${what}: serve MuAPI installato e collegato (Collega Claude)`,
      );
    const folders = req.clientId ? await store.clients.listDriveFolders(req.clientId) : [];
    const rootFolderId = folders.find((f) => f.isRoot)?.driveFolderId ?? null;
    if (!outputWriter || !rootFolderId || !req.clientId)
      throw new RunnerRefusal(
        'no_write_tool',
        `manca la cartella Drive del cliente: ${what} non si generano finché non c'è dove salvarli`,
      );
    // prima di pagare le clip: un computer che non sa montare le lascerebbe a metà
    if (plan.montage && !(media.montage && (await media.canMontage?.())))
      throw new RunnerRefusal(
        'no_write_tool',
        'questo computer non sa montare i video: manca il programma ffmpeg',
      );
    const clientId = req.clientId;
    // solo foto e video del cliente: niente da pagare, basta l'ok già dato
    const confirmedBy = paid ? await this.authorizeApprovedSpend(req, p.draft) : req.launchedBy;
    const claimed = await store.drafts.claimExecution(
      p.draft.id,
      this.d.executionLeaseSeconds ?? APPROVED_RUN_LEASE_SECONDS,
      { idempotent: false },
    );
    if (!claimed)
      throw new RunnerRefusal(
        'draft_not_executable',
        "un'altra esecuzione di questa bozza è in corso o i tentativi sono finiti: non si duplica",
      );
    const attempt = claimed.executionAttempts ?? 0;
    const startedAt = this.now();
    let run: Run;
    try {
      run = await store.runs.create({
        workspaceId: req.workspaceId,
        agentSlug: manifest.id,
        clientId,
        automationId: null,
        chainRunId: req.chainRunId ?? null,
        jobId: req.jobId ?? null,
        status: 'running',
        input: { options: {}, instructions: null, actionId: action.id, approvedDraftId: claimed.id },
        launchedBy: req.launchedBy,
        deviceId: req.deviceId,
        promptVersionId: null,
        modelUsage: [],
        costEstimatedEur: 0,
        costActualEur: null,
        score: null,
        attempts: 1,
        error: null,
        startedAt: startedAt.toISOString(),
        finishedAt: null,
        durationMs: null,
      });
      if (!(await store.drafts.beginExecution(claimed.id, attempt)))
        throw new Error("la presa in carico della bozza non è più valida: l'esecuzione non parte");
    } catch (e) {
      await store.drafts.releaseExecution(claimed.id, attempt).catch(() => {
        /* il lease scade da solo */
      });
      throw e;
    }

    const controller = new AbortController();
    this.active.set(run.id, controller);
    const signal = req.signal ? AbortSignal.any([req.signal, controller.signal]) : controller.signal;
    req.onStart?.(run);
    const actor = req.launchedBy
      ? ({ type: 'person', userId: req.launchedBy } as const)
      : ({ type: 'agent', agentSlug: manifest.id } as const);
    const baseRef = { runId: run.id, agentSlug: manifest.id, clientId };
    let seq = 0;
    const emit = async (kind: RunEvent['kind'], message: string, data: JsonValue | null = null) => {
      await store.runs
        .appendEvent({
          workspaceId: req.workspaceId,
          runId: run.id,
          seq: seq++,
          kind,
          message: wellFormed(clip(message, 4000)),
          data,
        })
        .catch(() => {
          /* il Live è solo osservabilità */
        });
    };
    const saved: DriveLink[] = [];
    const previous = mediaResultsOf(claimed.executionResult);
    const previousMontage = montageResultOf(claimed.executionResult);
    let montage: MontageResult | null = previousMontage;
    let spentEur = 0;
    // l'ultima fotografia scritta sulla bozza: se il giro si interrompe, l'esito parte da qui
    let results: MediaItemResult[] = previous;
    let verdict: MediaVerdict;
    try {
      await this.publish('run.started', req.workspaceId, actor, {
        ...baseRef,
        automationId: null,
        deviceId: req.deviceId,
      });
      await this.activity(
        req,
        run.id,
        'run.started',
        `${manifest.name} ${paid ? 'genera' : 'prepara'} ${what}`,
        actor,
      );
      await emit('phase', paid ? `Genero ${what} con MuAPI` : `Preparo ${what} con i file del cliente`, {
        phase: 'draft',
      });
      const timeZone = await store.workspaces.getSettings(req.workspaceId).then(
        (s) => s.timezone,
        () => DEFAULT_TIME_ZONE,
      );
      const base = outputFolderFor(
        manifest,
        manifest.automations.find((a) => a.actionId === action.id),
      );
      // i file di un mese di social stanno insieme, nella cartella del mese in cui escono
      const planId = (claimed.payload as { socialPlanId?: unknown } | null)?.socialPlanId;
      const month =
        typeof planId === 'string'
          ? ((await store.socialReader.getPlan(planId).catch(() => null))?.period ?? null)
          : null;
      const folder = month ? `${base}/${month}` : base;
      const write = (title: string, content: Uint8Array, extension: 'png' | 'jpg' | 'mp4') =>
        outputWriter.write({
          workspaceId: req.workspaceId,
          clientId,
          rootFolderId,
          agentSlug: manifest.id,
          // l'inizio dell'id della bozza distingue due generazioni dello stesso giorno
          title: `${title} ${claimed.id.slice(0, 6)}`,
          content,
          folder,
          extension,
          runId: run.id,
          draftId: claimed.id,
          date: this.now(),
          timeZone,
        });
      const clientFile = async (ref: string, maxBytes: number) => {
        const file = await findClientFile(store, clientId, ref);
        if (!file) throw new Error(`"${ref}" non è tra i file di questo cliente su Drive`);
        if (!drive.readBytes) throw new Error('questo Drive non fa scaricare i file');
        return drive.readBytes(file.driveFileId, { maxBytes });
      };
      /** Le clip appena scaricate, per non rileggerle da Drive al momento di montarle. */
      const fresh = new Map<string, Uint8Array>();
      results = await generateMedia({
        draftId: claimed.id,
        items: plan.items,
        previous,
        resend: mediaResendAllowed(claimed.executionResult),
        signal,
        generator: media,
        checkpoint: async (now) => {
          results = now;
          const mark = () =>
            store.drafts.saveExecutionProgress(
              claimed.id,
              attempt,
              JSON.parse(JSON.stringify({ generazioni: now, inCorso: true })) as JsonValue,
            );
          // un colpo di rete non deve fermare un pacchetto intero
          await mark().catch(() => new Promise((r) => setTimeout(r, 1000)).then(mark));
        },
        startImage: async (item) => {
          const photo = await clientFile(item.startImage ?? '', MEDIA_START_IMAGE_MAX_BYTES);
          // la foto esce verso il servizio: un documento non deve passare per foto
          const type = mediaType(photo.bytes);
          if (type === null || type === 'mp4')
            throw new Error(`"${photo.name}" non è un'immagine PNG, JPG o WebP`);
          return photo;
        },
        save: async (item, out) => {
          const name =
            item.name ?? `${item.kind === 'image' ? 'Creatività' : 'Video'} ${item.id.replaceAll('_', ' ')}`;
          const link = await write(name, out.content, out.extension);
          if (plan.montage) fresh.set(item.id, out.content);
          saved.push(link);
          return link;
        },
        paid: async (item) => {
          const eur =
            this.d.spendPricer?.({
              service: plan.service,
              model: item.model,
              kind: item.kind,
              count: 1,
              ...(item.seconds !== null ? { durationSeconds: item.seconds } : {}),
            }).eur ?? null;
          spentEur += eur ?? 0;
          await store.costs
            .record({
              workspaceId: req.workspaceId,
              runId: run.id,
              draftId: claimed.id,
              clientId,
              service: plan.service,
              model: item.model,
              units: 1,
              unit: 'generation',
              costEstimatedEur: eur ?? 0,
              costActualEur: null,
              userId: req.launchedBy ?? confirmedBy,
              accountLabel: null,
              confirmedBy,
              ...(eur == null ? { costUnknown: true } : {}),
            })
            .catch((e: unknown) => emit('error', `Spesa non registrata: ${(e as Error).message}`));
        },
        onStart: (item) =>
          emit(
            'log',
            item.adapt ? `Preparo la foto di ${item.label}` : `Genero ${item.label} con ${item.model}`,
          ),
        onDone: (item, r) =>
          r.file
            ? emit('log', `File salvato su Drive: ${r.file.nome}`, {
                driveFile: { name: r.file.nome, url: r.file.url },
              })
            : emit('error', `${item.label}: ${r.motivo ?? r.stato}`),
      });
      verdict = mediaVerdict(plan.items, results);
      if (plan.montage) {
        if (verdict.ok && montage?.stato !== 'salvata')
          montage = await this.buildReel(plan.montage, {
            media,
            signal,
            emit,
            clip: async (id) => {
              const name = `${id}.mp4`;
              const content = fresh.get(id);
              if (content) return { name, bytes: content };
              const file = results.find((r) => r.id === id)?.file;
              if (!file?.id || !drive.readBytes) throw new Error(`la ${id.replace('-', ' ')} non è su Drive`);
              return drive.readBytes(file.id, { maxBytes: MONTAGE_SOURCE_MAX_BYTES });
            },
            file: (ref) => clientFile(ref, MONTAGE_SOURCE_MAX_BYTES),
            save: async (name, out) => {
              const link = await write(name, out.content, out.extension);
              saved.push(link);
              return link;
            },
          });
        verdict = reelVerdict(verdict, montage);
      }
    } catch (e) {
      // il ciclo registra ogni voce da sé: qui arriva solo un errore di HQ, e una spesa potrebbe essere partita
      const why = (e as Error).message;
      const doubt = results.some((r) => r.stato === 'da-verificare');
      verdict = { ok: false, unverified: doubt ? why : null, summary: `Generazione interrotta: ${why}` };
      await emit('error', verdict.summary);
    } finally {
      this.active.delete(run.id);
    }

    const { ok, unverified, summary } = verdict;
    const cancelled = !ok && signal.aborted;
    const spesaEur = Math.round(spentEur * 10_000) / 10_000;
    // un esito da verificare non registra i link dei file già salvati: li riporta il tentativo dopo
    const links = new Map<string, DriveLink>();
    for (const l of [
      ...claimed.driveLinks,
      ...[...previous, ...(previousMontage ? [previousMontage] : [])].flatMap((r) =>
        r.file ? [driveLinkOf(r.file)] : [],
      ),
      ...saved,
    ])
      if (!links.has(l.fileId)) links.set(l.fileId, l);
    try {
      const done = await store.drafts.markExecuted(claimed.id, {
        ok,
        attempt,
        executionResult: JSON.parse(
          JSON.stringify({
            esito: { summary, runId: run.id },
            generazioni: results,
            ...(montage ? { montaggio: montage } : {}),
            spesaEur,
          }),
        ) as JsonValue,
        driveLinks: [...links.values()],
        ...(unverified ? { unverified: { note: unverified } } : {}),
      });
      if (unverified)
        await this.activity(
          req,
          done.id,
          'draft.execution_unverified',
          `Esito da verificare: ${done.title}. ${unverified}`,
          actor,
          'draft',
          { attempt },
        );
      await this.publish('draft.executed', req.workspaceId, actor, {
        draftId: done.id,
        runId: done.runId,
        agentSlug: manifest.id,
        clientId,
        ok,
        driveLinks: saved,
      });
      await this.activity(
        req,
        done.id,
        'draft.executed',
        ok ? `${summary}: ${done.title}` : `Generazione non completata: ${done.title}. ${clip(summary, 300)}`,
        actor,
        'draft',
      );
      await this.continueSocial(req, done.id, emit);
    } catch (e) {
      await emit('error', `Esito della bozza non registrato: ${(e as Error).message}`);
    }
    const finalRun = await this.finish(run, startedAt, {
      status: ok ? 'succeeded' : cancelled ? 'cancelled' : 'failed',
      error: ok ? null : summary,
      attempts: 1,
      usage: [],
      costEur: spesaEur,
      output: JSON.parse(
        JSON.stringify({
          status: ok ? 'ok' : 'blocked',
          summary,
          draftIds: [],
          files: saved.map((f) => ({ name: f.name, url: f.url, logicalPath: f.logicalPath })),
          drive: { saved: saved.length, notSaved: [], reason: null, error: null, skipped: null },
        }),
      ) as JsonObject,
    });
    await emit('log', `${summary}.`);
    if (cancelled)
      await this.publish('run.cancelled', req.workspaceId, actor, {
        ...baseRef,
        cancelledBy: req.launchedBy,
      });
    else if (!ok) await this.publish('run.failed', req.workspaceId, actor, { ...baseRef, error: summary });
    else
      await this.publish('run.finished', req.workspaceId, actor, {
        ...baseRef,
        status: finalRun.status,
        durationMs: finalRun.durationMs ?? 0,
        costEur: spesaEur,
      });
    return {
      outcome: ok ? 'delivered' : cancelled ? 'cancelled' : 'blocked',
      run: finalRun,
      draft: null,
      drafts: [],
      quality: null,
      files: saved,
    };
  }

  /**
   * Il montaggio di un reel (decisione 565): legge le scene nell'ordine approvato, le unisce sul computer e salva il video
   * finito accanto alle clip. Un errore non butta via le clip: si riprova solo questo.
   */
  private async buildReel(
    plan: MontagePlan,
    io: {
      media: MediaGenerator;
      signal: AbortSignal;
      emit: (kind: RunEvent['kind'], message: string, data?: JsonValue | null) => Promise<void>;
      clip(id: string): Promise<{ name: string; bytes: Uint8Array }>;
      file(ref: string): Promise<{ name: string; bytes: Uint8Array }>;
      save(name: string, out: AdaptedMedia): Promise<DriveLink>;
    },
  ): Promise<MontageResult> {
    const failed = (motivo: string): MontageResult => ({ stato: 'non-riuscita', file: null, motivo });
    if (!io.media.montage) return failed('questo computer non sa montare i video');
    await io.emit('log', `Monto il reel: ${plan.scenes.length} scene`);
    try {
      const scenes: MontageSource[] = [];
      for (const s of plan.scenes) {
        let media: MontageSource['media'];
        try {
          if ('background' in s.source) media = s.source;
          else media = await ('clip' in s.source ? io.clip(s.source.clip) : io.file(s.source.file));
        } catch (e) {
          throw new Error(`scena ${s.number} non leggibile: ${(e as Error).message}`);
        }
        scenes.push({ seconds: s.seconds, text: s.text, media });
      }
      const out = await io.media.montage({ size: plan.size, scenes, signal: io.signal });
      const link = await io.save(plan.name, out);
      await io.emit('log', `Reel salvato su Drive: ${link.name}`, {
        driveFile: { name: link.name, url: link.url },
      });
      return {
        stato: 'salvata',
        file: { id: link.fileId, nome: link.name, url: link.url, percorso: drivePath(link) },
        motivo: out.note ?? null,
      };
    } catch (e) {
      const why = io.signal.aborted ? 'fermato con Stop' : (e as Error).message;
      await io.emit('error', `Reel non montato: ${why}`);
      return failed(why);
    }
  }

  /**
   * Il social va avanti da sé (decisione 564): file pronti → post da approvare, post programmato → calendario. Mai
   * bloccante: ciò che non riesce qui si rifà dalla scheda Social del cliente.
   */
  private async continueSocial(
    req: LaunchRequest,
    draftId: Id,
    emit: (kind: RunEvent['kind'], message: string, data?: JsonValue | null) => Promise<void>,
  ): Promise<void> {
    const { store, bus } = this.d;
    try {
      const step = await afterSocialExecution(
        { store, userId: req.launchedBy ?? req.deviceUserId ?? null },
        draftId,
      );
      if (step?.kind !== 'posts' || step.created.length === 0) return;
      const n = step.created.length;
      await emit('log', n === 1 ? '1 post pronto in Approvazioni.' : `${n} post pronti in Approvazioni.`);
      await announcePosts({ store, bus }, step.created, this.now());
    } catch (e) {
      await emit(
        'error',
        `Post non preparati: ${(e as Error).message}. Si preparano dalla scheda Social del cliente.`,
      );
    }
  }

  /**
   * Piano editoriale del mese (decisione 530): chi lancia a mano o da un piano di Zeno non sa l'id, quindi la bozza del
   * piano si trova o si crea qui. Senza una scelta: mese corrente, o il prossimo dal giorno 20; se quello è già oltre
   * la fase di piano, il mese dopo.
   */
  private async monthlyPlanOptions(workspaceId: Id, clientId: Id, opts: JsonObject): Promise<JsonObject> {
    const { store } = this.d;
    const timeZone = (await store.workspaces.getSettings(workspaceId)).timezone;
    const chosen = chosenSocialPeriod(opts, this.now(), timeZone);
    let period = chosen ?? defaultSocialPeriod(this.now(), timeZone);
    let ensured = await ensureMonthlySocialPlan(store, { workspaceId, clientId, period });
    if (!ensured.ok && !chosen) {
      period = nextMonth(period);
      ensured = await ensureMonthlySocialPlan(store, { workspaceId, clientId, period });
    }
    if (!ensured.ok)
      throw new SocialFlowError(
        'stage_not_ready',
        ensured.plan.status === 'cancelled'
          ? `Il piano editoriale di ${monthName(period)} è stato annullato. Scegli un altro mese.`
          : `Il piano editoriale di ${monthName(period)} c'è già ed è stato approvato: non si riscrive. Scegli un altro mese.`,
      );
    return { socialPlanId: ensured.plan.id, mese: period, periodo: period };
  }

  // ---------------------------------------------------------------------------

  private mergeUsage(list: UsageAcc[]): ModelUsage[] {
    const merged = new Map<string, ModelUsage>();
    for (const u of list) {
      const key = `${u.phase}|${u.model}`;
      const cur = merged.get(key);
      if (cur) {
        cur.inputTokens += u.inputTokens;
        cur.outputTokens += u.outputTokens;
        cur.durationMs += u.durationMs;
        cur.costUsd = Math.round(((cur.costUsd ?? 0) + u.costUsd) * 1_000_000) / 1_000_000;
      } else {
        merged.set(key, {
          phase: u.phase,
          model: u.model,
          inputTokens: u.inputTokens,
          outputTokens: u.outputTokens,
          durationMs: u.durationMs,
          costUsd: u.costUsd,
        });
      }
    }
    return [...merged.values()];
  }

  private async finish(
    run: Run,
    startedAt: Date,
    f: {
      status: Run['status'];
      error: string | null;
      attempts: number;
      usage: ModelUsage[];
      costEur: number;
      output?: JsonObject;
    },
  ): Promise<Run> {
    const finishedAt = this.now();
    return this.d.store.runs.update(run.id, {
      ...(f.output ? { output: f.output } : {}),
      status: f.status,
      error: f.error,
      attempts: f.attempts,
      modelUsage: f.usage,
      costEstimatedEur: f.costEur,
      costActualEur: f.costEur,
      finishedAt: finishedAt.toISOString(),
      durationMs: Math.max(0, finishedAt.getTime() - startedAt.getTime()),
    });
  }

  private async publish<T extends HqEventType>(
    type: T,
    workspaceId: Id,
    actor: HqEventOf<T>['actor'],
    payload: HqEventOf<T>['payload'],
  ): Promise<void> {
    try {
      await this.d.bus.publish(makeEvent(type, workspaceId, actor, payload, this.now()));
    } catch {
      /* un sottoscrittore difettoso non deve fermare la run */
    }
  }

  /**
   * Messaggi `chat` della consegna nel canale della run (cliente o `#squadra`): i primi 4, ripuliti, con chiave
   * anti-doppione per run. Un messaggio che copia un testo esterno si scarta (lo dice il Live). Mai bloccante.
   */
  private async postChat(
    req: LaunchRequest,
    agentSlug: string,
    runId: Id,
    output: AgentRunOutput,
    emit: (kind: RunEvent['kind'], message: string, data?: JsonValue | null) => Promise<void>,
    externalTexts: readonly string[],
  ): Promise<void> {
    const chat = this.d.chat;
    if (!chat || output.chat.length === 0) return;
    const kept = output.chat.slice(0, CHAT_MESSAGES_PER_RUN_MAX);
    if (output.chat.length > kept.length)
      await emit('log', `Chat: tenuti i primi ${kept.length} messaggi su ${output.chat.length}.`);
    for (const [i, m] of kept.entries()) {
      try {
        const out = await chat.postAgent({
          workspaceId: req.workspaceId,
          clientId: req.clientId,
          agentSlug,
          kind: m.kind,
          text: m.text,
          mentions: m.mentions,
          runId,
          dedupeKey: `run:${runId}:chat:${i + 1}`,
          externalTexts,
        });
        if (out.status === 'rejected')
          await emit(
            'log',
            out.reason === 'copied_external'
              ? `Chat: messaggio ${i + 1} scartato perché copia un testo esterno (va riassunto, non citato).`
              : `Chat: messaggio ${i + 1} vuoto dopo la ripulitura.`,
          );
        else if (out.changes.length > 0)
          await emit('log', `Chat: messaggio ${i + 1} ripulito (${out.changes.join(', ')}).`);
      } catch (e) {
        await emit('log', `Chat: messaggio ${i + 1} non pubblicato: ${(e as Error).message}`);
      }
    }
  }

  /** Copia in HQ dei file di testo della bozza (decisione 505): un errore non fa fallire la consegna. */
  private async saveDraftFiles(
    workspaceId: Id,
    draftId: Id,
    files: AgentRunOutput['drafts'][number]['files'],
    emit: (kind: RunEvent['kind'], message: string, data?: JsonValue | null) => Promise<void>,
  ): Promise<void> {
    const repo = this.d.store.draftFiles;
    if (!repo || files.length === 0) return;
    const { rows, skipped } = draftFilesOf(files);
    if (skipped.length > 0)
      await emit('log', `File troppo grandi per l'anteprima in HQ: ${skipped.join(', ')}.`);
    if (rows.length === 0) return;
    try {
      await repo.add(workspaceId, draftId, rows);
    } catch (e) {
      await emit('log', `Anteprima dei file non salvata in HQ: ${clip((e as Error).message, 300)}`);
    }
  }

  private async startSummary(req: LaunchRequest, agentName: string): Promise<string> {
    if (!req.launchedBy) return `${agentName} è partito in automatico`;
    try {
      const members = await this.d.store.workspaces.listMembers(req.workspaceId);
      const who = members.find((m) => m.userId === req.launchedBy)?.displayName ?? 'Qualcuno';
      return `${who} ha lanciato ${agentName}`;
    } catch {
      return `Qualcuno ha lanciato ${agentName}`;
    }
  }

  private async activity(
    req: LaunchRequest,
    subjectId: string,
    type: string,
    summary: string,
    actor: { type: 'person'; userId: string } | { type: 'agent'; agentSlug: string },
    subjectType = 'run',
    payload: JsonObject = {},
  ): Promise<void> {
    try {
      await this.d.store.collaboration.logActivity({
        workspaceId: req.workspaceId,
        clientId: req.clientId,
        actor,
        type,
        summary,
        subject: { type: subjectType, id: subjectId },
        payload,
      });
    } catch {
      /* il feed è best effort */
    }
  }

  /** L'elenco dei materiali del cliente aggiornato da Drive, senza far aspettare la run più del dovuto. */
  private async refreshMaterials(
    workspaceId: Id,
    clientId: Id,
    emit: (type: 'log', message: string) => Promise<unknown>,
  ): Promise<void> {
    if (!this.d.refreshMaterials) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<MaterialsReport>((resolve) => {
      timer = setTimeout(
        () => resolve({ problem: 'Drive ci mette troppo a rispondere' }),
        this.d.materialsWaitMs ?? MATERIALS_WAIT_MS,
      );
    });
    try {
      const r = await Promise.race([this.d.refreshMaterials({ workspaceId, clientId }), late]);
      if (r.problem)
        await emit(
          'log',
          `Cartella del cliente su Drive non riletta (${clip(r.problem, 200)}): uso l'elenco dei file che ho già.`,
        );
      else if (r.added)
        await emit(
          'log',
          r.added === 1
            ? 'Trovato 1 file nuovo nella cartella del cliente.'
            : `Trovati ${r.added} file nuovi nella cartella del cliente.`,
        );
    } catch (e) {
      await emit(
        'log',
        `Cartella del cliente su Drive non riletta (${clip((e as Error).message, 200)}): uso l'elenco dei file che ho già.`,
      );
    } finally {
      clearTimeout(timer);
    }
  }

  /** Legge i materiali da Drive. Oltre la soglia li riassume il modello leggero (fase `light`). */
  private async prepareMaterials(
    ctx: RunContext,
    runPhase: (i: {
      phase: ModelPhase;
      model: ModelTier;
      system: string;
      prompt: string;
      tools: string[];
      label: string;
    }) => Promise<string>,
  ): Promise<{ materials: MaterialText[]; summary: string | null }> {
    const materials: MaterialText[] = [];
    for (const m of ctx.driveMaterials) {
      if (!isReadableMaterial(m)) continue;
      try {
        const text = await this.d.drive.readText(m.driveFileId);
        if (text?.trim()) materials.push({ name: m.name, logicalPath: m.logicalPath, url: m.url, text });
      } catch {
        /* file non leggibile: resta nell'elenco dei materiali */
      }
    }
    const total = materials.reduce((s, m) => s + m.text.length, 0);
    if (total > MATERIALS_FULL_CHARS) {
      const summary = await runPhase({
        phase: 'light',
        model: ctx.agent.models.light,
        system: MATERIALS_SUMMARY_SYSTEM,
        prompt: buildMaterialsPrompt(materials),
        tools: [],
        label: 'Riassunto dei materiali di Drive',
      });
      return { materials, summary };
    }
    return { materials, summary: null };
  }

  /**
   * Applica la consegna `hq-output/1`: una bozza per ogni voce di `drafts` (livello e pubblicazione dal manifest,
   * costo stimato della voce), file e report su Drive tramite `outputWriter`, avvisi e domande nel feed, memoria e
   * proposte di lezione scritte dal runner. Restituisce l'esito da salvare nella run (senza il contenuto dei file).
   */
  /** Screenshot del browser nella cartella Drive del cliente (`99_Archivio/Browser/AAAA-MM`). Null se non c'è dove salvarlo. */
  private async saveBrowserShot(p: {
    req: LaunchRequest;
    ctx: RunContext;
    manifest: LoadedAgent['manifest'];
    run: Run;
    shot: { name: string; data: Uint8Array };
  }): Promise<{ name: string; url: string } | null> {
    const saver = this.d.browser?.shots;
    const rootFolderId = p.ctx.client?.driveRootFolderId ?? null;
    if (!saver || !rootFolderId || !p.req.clientId) return null;
    return saver.save({
      workspaceId: p.req.workspaceId,
      clientId: p.req.clientId,
      rootFolderId,
      agentSlug: p.manifest.id,
      runId: p.run.id,
      name: p.shot.name,
      data: p.shot.data,
      date: this.now(),
    });
  }

  private async deliver(p: {
    req: LaunchRequest;
    ctx: RunContext;
    manifest: LoadedAgent['manifest'];
    automation: AutomationSpec | null;
    run: Run;
    output: AgentRunOutput;
    emit: (kind: RunEvent['kind'], message: string, data?: JsonValue | null) => Promise<void>;
    actor: { type: 'person'; userId: Id } | { type: 'agent'; agentSlug: string };
  }): Promise<{ drafts: Draft[]; files: DriveLink[]; summary: JsonObject }> {
    const { req, ctx, manifest, automation, run, output, emit, actor } = p;
    const { store } = this.d;
    const files: DriveLink[] = [];
    // ogni output e ogni bozza lasciano un file su Drive (decisioni 447-452); se non si può, la run va avanti e
    // l'app mostra l'avviso rosso (summary.drive)
    const drive: RunDriveSummary = { saved: 0, notSaved: [], reason: null, error: null, skipped: null };
    const missed = (title: string, reason: DriveMissReason, error: string | null = null) => {
      drive.notSaved.push(title);
      drive.reason ??= reason;
      if (error && !drive.error) drive.error = error;
    };
    const defaultFolder = outputFolderFor(manifest, automation);
    const clientName = ctx.client?.profile.name ?? null;

    let rootFolderId = ctx.client?.driveRootFolderId ?? null;
    let timeZone: string = DEFAULT_TIME_ZONE;
    try {
      const settings = await store.workspaces.getSettings(req.workspaceId);
      timeZone = settings.timezone;
      if (!req.clientId) rootFolderId = settings.driveRootFolderId ?? null;
    } catch {
      /* senza impostazioni si usa il fuso di Roma */
    }
    const write = async (f: {
      folder: string;
      title: string;
      format: 'md' | 'html' | 'json' | 'csv';
      content: string;
    }): Promise<DriveLink | null> => {
      if (!this.d.outputWriter) {
        missed(f.title, 'no_writer');
        await emit('log', `Nessuna scrittura su Drive configurata: "${f.title}" resta solo in HQ.`);
        return null;
      }
      if (!rootFolderId) {
        missed(f.title, 'no_folder');
        await emit(
          'log',
          `Cartella Drive ${req.clientId ? 'del cliente' : 'del workspace'} non collegata: "${f.title}" resta solo in HQ.`,
        );
        return null;
      }
      try {
        const link = await this.d.outputWriter.write({
          workspaceId: req.workspaceId,
          clientId: req.clientId,
          rootFolderId,
          agentSlug: manifest.id,
          title: f.title,
          content: f.content,
          folder: f.folder,
          extension: f.format,
          runId: run.id,
          date: this.now(),
          timeZone,
        });
        files.push(link);
        drive.saved++;
        await emit('log', `File salvato su Drive: ${link.name}`, {
          driveFile: { name: link.name, url: link.url },
        });
        return link;
      } catch (e) {
        missed(f.title, 'error', clip((e as Error).message, 300));
        await emit('error', `Salvataggio su Drive non riuscito: ${(e as Error).message}`);
        return null;
      }
    };

    const drafts: Draft[] = [];
    for (const d of output.drafts) {
      const action = manifest.actions.find((a) => a.id === d.actionId);
      if (!action) continue; // già escluso dal controllo della consegna
      // costo della bozza: ricalcolato in codice (listino se conosce le voci, altrimenti somma dei costi per voce)
      let estimatedCostEur = d.estimatedCostEur;
      let rationale = d.rationale;
      if (action.level === 'spend') {
        const sem = checkDraftSemantics(action, d.payload, {
          stage: 'creazione',
          estimatedCostEur: d.estimatedCostEur,
          pricer: this.d.spendPricer,
        });
        if (sem.costEur != null) estimatedCostEur = sem.costEur;
        if (sem.costUnknown)
          rationale = `${rationale}\n\nStima non verificabile con il listino (modello fuori listino o a crediti): serve sempre la conferma del Capo.`;
      }
      const links: DriveLink[] = [];
      for (const f of d.files) {
        const link = await write(f);
        if (link) links.push(link);
      }
      // scheda della bozza (decisione 447): accanto ai suoi file, altrimenti nella cartella degli output
      const sheet = await write({
        folder: d.files[0]?.folder ?? defaultFolder,
        title: `Bozza – ${clip(d.title, 120)}`,
        format: 'md',
        content: draftSheetMarkdown({
          title: d.title,
          agentName: manifest.name,
          clientName,
          actionName: action.name,
          level: action.level,
          isPublication: action.publishes,
          rationale,
          estimatedImpact: d.estimatedImpact,
          estimatedCostEur,
          payload: d.payload,
          files: links,
          sources: sourceLines(output.sources),
          createdAt: this.now(),
          timeZone,
        }),
      });
      if (sheet) links.unshift(sheet);
      const draft = await store.drafts.create({
        workspaceId: req.workspaceId,
        runId: run.id,
        clientId: req.clientId,
        agentSlug: manifest.id,
        actionId: action.id,
        // livello e pubblicazione vengono dal manifest, mai dalla consegna
        level: action.level,
        isPublication: action.publishes,
        title: clip(d.title, 200),
        rationale,
        estimatedImpact: d.estimatedImpact,
        estimatedCostEur,
        payload: d.payload,
        originalPayload: null,
        diff: null,
        status: 'pending',
        decisionReason: null,
        createdBy: req.launchedBy,
        executedAt: null,
        executionResult: null,
        driveLinks: links,
        lockedBy: null,
        lockedUntil: null,
      });
      drafts.push(draft);
      await this.saveDraftFiles(req.workspaceId, draft.id, d.files, emit);
      await emit('log', `Bozza creata: «${draft.title}»`, {
        draft: { id: draft.id, title: draft.title, actionId: draft.actionId, level: draft.level },
      });
      await this.publish('draft.created', req.workspaceId, actor, {
        draftId: draft.id,
        runId: run.id,
        agentSlug: manifest.id,
        clientId: req.clientId,
        title: draft.title,
        requiresCapo: draft.requiresCapo,
      });
      await this.activity(
        req,
        draft.id,
        'draft.created',
        `${manifest.name} ha preparato una bozza: ${draft.title}`,
        actor,
        'draft',
      );
    }

    // report e resoconto (decisione 449): il report va nella sua cartella o in quella degli output; una run riuscita
    // senza report lascia un resoconto. Le run di controllo frequenti senza novità non scrivono nulla.
    const quiet = isQuietFrequentRun({ automation, drafts: drafts.length, alerts: output.alerts.length });
    let reportLink: DriveLink | null = null;
    if (output.report && (output.report.folder || !quiet)) {
      const r = output.report;
      reportLink = await write({
        folder: r.folder ?? defaultFolder,
        title: r.title,
        format: r.format,
        content: r.format === 'md' ? withSourcesSection(r.content, output.sources) : r.content,
      });
    } else if (!output.report && output.status === 'ok' && !quiet) {
      const what = clip(`Resoconto – ${automation?.name ?? `Lavoro di ${manifest.name}`}`, 150);
      reportLink = await write({
        folder: defaultFolder,
        title: what,
        format: 'md',
        content: runRecapMarkdown({
          agentName: manifest.name,
          clientName,
          what,
          summary: output.summary,
          alerts: output.alerts,
          questions: output.questions,
          sources: sourceLines(output.sources),
          drafts: drafts.map((d) => ({ title: d.title, link: d.driveLinks[0] ?? null })),
          at: this.now(),
          timeZone,
        }),
      });
    }
    if (quiet && !output.report?.folder) drive.skipped = 'quiet';

    for (const a of output.alerts)
      await this.activity(
        req,
        run.id,
        'agent.alert',
        `${manifest.name}: ${a.title}${a.body ? ` — ${clip(a.body, 300)}` : ''}`,
        actor,
        'run',
        { severity: a.severity, link: a.link },
      );
    for (const w of output.warnings) {
      await emit('log', `Avvertenza (${w.type}): ${w.detail}`, { source: w.source });
      if (w.type === 'prompt_injection')
        await this.activity(
          req,
          run.id,
          'agent.injection_detected',
          `${manifest.name} ha ignorato istruzioni arrivate da un contenuto esterno${w.source ? ` (${clip(w.source, 120)})` : ''}`,
          actor,
        );
    }
    if (output.status === 'needs_input')
      await this.activity(
        req,
        run.id,
        'run.needs_input',
        `${manifest.name} ha bisogno di una scelta: ${clip(output.questions.join(' · '), 400)}`,
        actor,
        'run',
        { questions: output.questions },
      );

    // se la run ha letto memoria nata dallo storico, quella che scrive ne eredita origine e tag dell'import: resta dato
    // esterno e si cancella insieme allo storico
    const inheritedTags = historyTagsOf(ctx.memory);
    await this.applyMemory(req, manifest, run, output, emit, inheritedTags);

    const summary = JSON.parse(
      JSON.stringify({
        schema: output.schema,
        status: output.status,
        summary: output.summary,
        report: output.report
          ? {
              title: output.report.title,
              folder: output.report.folder,
              format: output.report.format,
              // il contenuto resta in HQ se non va su Drive o se l'agente non gli ha dato una cartella (lo si legge
              // nella run come prima; la copia su Drive è in più)
              content: reportLink && output.report.folder ? null : output.report.content,
              data: output.report.data,
              link: reportLink,
            }
          : null,
        alerts: output.alerts,
        questions: output.questions,
        warnings: output.warnings,
        sources: output.sources,
        costEstimate: output.costEstimate,
        selfAssessment: output.selfAssessment,
        draftIds: drafts.map((d) => d.id),
        files: files.map((f) => ({ name: f.name, url: f.url, logicalPath: f.logicalPath })),
        drive,
      }),
    ) as JsonObject;
    return { drafts, files, summary };
  }

  /** Memoria e proposte di lezione della consegna: solo sui livelli che il manifest consente, mai alla cieca. */
  private async applyMemory(
    req: LaunchRequest,
    manifest: LoadedAgent['manifest'],
    run: Run,
    output: AgentRunOutput,
    emit: (kind: RunEvent['kind'], message: string, data?: JsonValue | null) => Promise<void>,
    inheritedTags: readonly string[] = [],
  ): Promise<void> {
    const { store } = this.d;
    const writable = manifest.memory.writes ?? manifest.memory.scopes;
    const author = { type: 'agent' as const, agentSlug: manifest.id };
    let sectorId: Id | null | undefined;
    let clientName: string | null | undefined;
    const sector = async (): Promise<Id | null> => {
      if (sectorId !== undefined) return sectorId;
      sectorId = null;
      if (req.clientId) {
        const list = await store.clientExtras.listSectors(req.clientId);
        sectorId = (list.find((s) => s.isPrimary) ?? list[0])?.sectorId ?? null;
      }
      return sectorId;
    };
    const nameOfClient = async (): Promise<string | null> => {
      if (clientName !== undefined) return clientName;
      clientName = req.clientId ? ((await store.clients.get(req.clientId))?.name ?? null) : null;
      return clientName;
    };
    const refs = async (scope: AgentRunOutput['memoryWrites'][number]['scope']) => ({
      clientId: scope === 'client' ? req.clientId : null,
      sectorId: scope === 'sector' ? await sector() : null,
      agentSlug: scope === 'agent' ? manifest.id : null,
    });
    const missing = (scope: string, r: { clientId: Id | null; sectorId: Id | null }) =>
      (scope === 'client' && !r.clientId) || (scope === 'sector' && !r.sectorId);

    for (const m of output.memoryWrites) {
      try {
        if (!writable.includes(m.scope)) {
          await emit(
            'log',
            `Memoria "${m.title}" non scritta: il livello ${m.scope} non è tra quelli dell'agente.`,
          );
          continue;
        }
        const r = await refs(m.scope);
        if (missing(m.scope, r)) {
          await emit(
            'log',
            `Memoria "${m.title}" non scritta: manca il ${m.scope === 'client' ? 'cliente' : 'settore'}.`,
          );
          continue;
        }
        if (m.scope === 'sector') {
          const name = await nameOfClient();
          if (name && `${m.title} ${m.body}`.toLowerCase().includes(name.toLowerCase())) {
            await emit(
              'log',
              `Memoria di settore "${m.title}" non scritta: cita il cliente (solo pattern anonimi).`,
            );
            continue;
          }
        }
        if (m.mode === 'append') {
          const found = await store.memory.search({
            workspaceId: req.workspaceId,
            text: m.title,
            scopes: [m.scope],
            ...(r.clientId ? { clientId: r.clientId } : {}),
            ...(r.sectorId ? { sectorId: r.sectorId } : {}),
            ...(r.agentSlug ? { agentSlug: r.agentSlug } : {}),
            includeArchived: false,
            limit: 10,
          });
          const same = found.find((e) => e.title.trim().toLowerCase() === m.title.trim().toLowerCase());
          if (same) {
            await store.memory.append(same.id, m.body);
            continue;
          }
        }
        await store.memory.write({
          workspaceId: req.workspaceId,
          scope: m.scope,
          ...r,
          title: m.title,
          body: m.body,
          author,
          runId: run.id,
          confidence: m.confidence,
          expiresAt: null,
          tags: [...new Set([...m.tags, ...inheritedTags])],
        });
      } catch (e) {
        await emit('error', `Memoria "${m.title}" non scritta: ${(e as Error).message}`);
      }
    }

    for (const l of output.lessonProposals) {
      try {
        const r = await refs(l.scope);
        if (missing(l.scope, r)) continue;
        await store.learning.proposeLesson({
          workspaceId: req.workspaceId,
          scope: l.scope,
          ...r,
          text: l.text,
          evidence: [
            ...l.evidence,
            { kind: 'run', ref: run.id, summary: `Run ${run.id} di ${manifest.name}` },
          ],
          proposedBy: author,
        });
      } catch (e) {
        await emit('error', `Proposta di lezione non registrata: ${(e as Error).message}`);
      }
    }
  }
}

/**
 * La conferma di spesa di un lancio senza persona viene dal job: il job esiste nel workspace, per lo stesso agente e
 * la stessa bozza, l'ha messo in coda il Capo che conferma e la conferma è nel suo payload (`createRunnerHandler`).
 */
async function spendConfirmedByJob(
  store: HqStore,
  req: Pick<LaunchRequest, 'workspaceId' | 'agentSlug' | 'jobId' | 'approvedDraftId'>,
  confirmedBy: Id,
): Promise<boolean> {
  if (!req.jobId) return false;
  const job = await store.jobs.get(req.jobId).catch(() => null);
  if (!job) return false;
  const p = (job.payload ?? {}) as { spendConfirmedBy?: unknown; approvedDraftId?: unknown };
  return (
    job.workspaceId === req.workspaceId &&
    job.agentSlug === req.agentSlug &&
    job.createdBy === confirmedBy &&
    p.spendConfirmedBy === confirmedBy &&
    (p.approvedDraftId ?? null) === (req.approvedDraftId ?? null)
  );
}

/** Motivo breve dell'esito negativo per il feed (« : motivo»), dalla prova o dall'errore della run. */
function failureReason(note: string | null, runResult: JsonValue): string {
  const fromRun =
    runResult && typeof runResult === 'object' && !Array.isArray(runResult)
      ? ((runResult as Record<string, unknown>).errore ?? (runResult as Record<string, unknown>).summary)
      : null;
  const why = note ?? (typeof fromRun === 'string' ? fromRun : null);
  if (!why) return '';
  const t = why.replace(/\s+/g, ' ').trim();
  return `. Motivo: ${t.length > 300 ? `${t.slice(0, 300)}…` : t}`;
}
