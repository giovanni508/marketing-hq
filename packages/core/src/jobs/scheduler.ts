import { mergeClientOptions } from '../clients/options.ts';
import type {
  ActionSpec,
  AgentManifest,
  AutomationSpec,
  Draft,
  EventBus,
  HqEvent,
  Id,
  Job,
  JsonObject,
  Unsubscribe,
  WorkspaceSettings,
} from '../contracts/index.ts';
import { zonedDay } from '../defaults/time.ts';
import { defaultSocialPeriod } from '../social/flow.ts';
import { approvedPlanDraft, itemsToProduce } from '../social/month.ts';
import type { HqStore } from '../store/extensions.ts';
import {
  approvalSources,
  followsDraft,
  matchesSource,
  type PlanStepRef,
  planCovers,
  producesFiles,
} from './after-approval.ts';
import {
  type AutomationClientState,
  type AutomationStateReader,
  missingAccountFor,
  storeStateReader,
} from './automation-state.ts';
import { scheduleOf } from './schedule-spec.ts';
import { firesPerWeek, lastFireOf } from './schedule-window.ts';

/** Connettori che un computer deve avere funzionanti per eseguire l'automazione (gli altri "strumenti" sono pseudo-strumenti). */
const DEVICE_CONNECTORS = new Set([
  'google-drive',
  'ghl',
  'meta-ads',
  'gmail',
  'google-calendar',
  'google-business',
  'asana',
  'dropbox',
  'elevenlabs',
  'muapi',
  'higgsfield',
  'hq-memory',
]);

/**
 * Capacità richieste dal computer per un'automazione: `claude` più i connettori usati.
 * Con `mandatory` (i `requires.mcp` del manifest) si chiedono solo i connettori obbligatori: quelli facoltativi
 * (`requires.optionalMcp`) non devono lasciare un job in coda per sempre su computer che non li hanno.
 */
export function requiredCapabilitiesFor(tools: readonly string[], mandatory?: readonly string[]): string[] {
  const allowed = mandatory ? new Set(mandatory) : null;
  return [
    'claude',
    ...new Set(tools.filter((t) => DEVICE_CONNECTORS.has(t) && (!allowed || allowed.has(t)))),
  ];
}

/**
 * Connettori che leggono una casella personale (decisione 130): un job che li richiede va solo ai computer della
 * proprietaria della casella (`WorkspaceSettings.mailboxOwnerUserId`, `Job.targetUserId`), mai a qualunque computer
 * che li abbia collegati. Senza proprietaria il job non si mette in coda.
 */
export const MAILBOX_CONNECTORS: readonly string[] = ['gmail'];

/** True se un job con queste capacità legge una casella personale. */
export function needsMailboxOwner(requiredCapabilities: readonly string[]): boolean {
  return requiredCapabilities.some((c) => MAILBOX_CONNECTORS.includes(c));
}

/**
 * Elenco storico delle automazioni di workspace, prima che il manifest dichiarasse `scope`. Resta come
 * riferimento: lo scheduler legge `AutomationSpec.scope` (i manifest di Victor Stone e Alfred lo dichiarano).
 */
export const DEFAULT_WORKSPACE_SCOPED = (automationId: string): boolean =>
  automationId.startsWith('victor-stone.') ||
  automationId === 'alfred.lezioni-notturne' ||
  automationId === 'alfred.versioni-prompt-ab';

/** Evento (interno o esterno, es. `ghl.appointment_completed`) che può far partire automazioni. */
export interface TriggerEvent {
  /** Id univoco dell'evento: evita doppioni se arriva due volte. */
  id: string;
  name: string;
  workspaceId: Id;
  clientId: Id | null;
  payload: JsonObject;
}

export interface SkippedAutomation {
  automationId: string;
  clientId: Id | null;
  reason:
    | 'agent_off'
    | 'automation_off'
    | 'duplicate'
    | 'no_clients'
    | 'self_event'
    | 'filter'
    /** Il job legge una casella personale (Gmail) e il Capo non ha indicato di chi è (decisione 130). */
    | 'no_mailbox_owner'
    /** Del cliente si sa solo il nome: un piano sarebbe inventato, prima si completano i suoi dati (decisione 585). */
    | 'unknown_client'
    /** Il cliente non ha l'account del servizio che serve (decisione 551); quale, in `service`. */
    | 'no_account'
    /** Lo fa già il piano di Zeno da cui nasce la bozza (decisione 551). */
    | 'in_plan'
    /** Immagini e reel del mese: partono dopo il sì del cliente, non dopo l'ok interno al piano (decisione 564). */
    | 'waits_client'
    /** Il piano del mese non ha uscite di quel tipo, o sono già pronte. */
    | 'nothing_to_do'
    /** Chi usa questo computer non può lavorare su quel cliente: lo mette in coda il computer di un altro. */
    | 'not_allowed';
  service?: string;
}

export interface ScheduleReport {
  enqueued: Array<{
    automationId: string;
    agentSlug: string;
    clientId: Id | null;
    jobId: Id;
    dedupeKey: string;
  }>;
  skipped: SkippedAutomation[];
  /** Errori passeggeri (rete, database): quell'orario si riprova al giro dopo. */
  errors: Array<{ automationId: string; message: string }>;
  /** I lavori automatici dell'agenzia sono spenti. */
  off?: boolean;
}

export interface AutomationLoad {
  agentSlug: string;
  automationId: string;
  name: string;
  /** Per quanti clienti parte (1 per un lavoro di tutta l'agenzia). */
  clients: number;
  /** Uno per ogni persona con il computer acceso, ciascuno con il suo Claude: `perWeek` ne conta una. */
  perPerson?: boolean;
  perWeek: number;
}

/**
 * A che punto è il piano editoriale di un cliente per un mese: `done` = qualcuno l'ha già scritto o ci ha già provato,
 * `working` = un lavoro è in coda o in corso, `missing` = nessuno.
 */
export type PlanProgress = 'done' | 'working' | 'missing';
export type PlanProgressReader = (q: {
  workspaceId: Id;
  clientId: Id;
  period: string;
  automationId: string;
}) => Promise<PlanProgress>;

/** Come nasce il lavoro di un piano che parte da solo (`payload.trigger`): serve a ritrovarlo in coda. */
export const CLIENT_PLANS_TRIGGER = 'client_plans';

/** Un lavoro che parte da solo dopo l'ok a una bozza. */
export interface FollowUp {
  agentSlug: string;
  automationId: string;
  name: string;
  /** Servizio che manca al cliente: finché non c'è, il lavoro non parte. */
  missing: string | null;
  /** Parte quando i file generati con quella spesa sono pronti, non appena si approva (decisione 554). */
  afterFiles?: true;
  /** Parte quando il cliente approva il piano del mese, non appena lo si approva in agenzia (decisione 564). */
  afterClient?: true;
}

export interface SchedulerDeps {
  store: Pick<
    HqStore,
    'clients' | 'clientExtras' | 'jobs' | 'drafts' | 'runs' | 'workspaces' | 'social' | 'socialReader'
  > &
    Partial<Pick<HqStore, 'agents'>>;
  /** Manifest degli agenti installati (di solito `registry.list().map(a => a.manifest)`). */
  manifests: () => AgentManifest[];
  now?: () => Date;
  /** Quanto si può recuperare un orario passato (default: dipende da ogni quanto parte, vedi `CATCH_UP`). */
  catchUpMs?: number;
  /** Stato dei clienti in poche letture (`createAutomationStateReader` di @hq/db); senza, un cliente alla volta. */
  states?: AutomationStateReader;
  /** Serve a `coverPlans` (`createPlanProgressReader` di @hq/db). */
  planProgress?: PlanProgressReader;
  /** Di chi è il computer su cui gira: i lavori `perPerson` li mette in coda per sé (decisione 550). */
  userId?: Id;
  /** Passi del piano di Zeno da cui nasce una bozza: ciò che il piano fa già non riparte dopo l'ok. */
  planSteps?: (chainRunId: Id) => Promise<readonly PlanStepRef[]>;
  /** Sostituisce `AutomationSpec.scope` del manifest (solo per i test). */
  workspaceScoped?: (automationId: string) => boolean;
  /**
   * Senza override in `client_automations` vale `defaultEnabled` dell'automazione (default true): un'automazione
   * nata spenta (es. `clark-kent.richiesta-recensioni`, che invia richieste ai clienti) parte solo se qualcuno
   * la accende per quel cliente. Con false, ogni automazione è accesa salvo override di spegnimento.
   */
  respectDefaultEnabled?: boolean;
}

const empty = (): ScheduleReport => ({ enqueued: [], skipped: [], errors: [] });
const merge = (a: ScheduleReport, b: ScheduleReport): ScheduleReport => ({
  enqueued: [...a.enqueued, ...b.enqueued],
  skipped: [...a.skipped, ...b.skipped],
  errors: [...a.errors, ...b.errors],
});

function matchesFilter(filter: JsonObject | undefined, payload: JsonObject): boolean {
  if (!filter) return true;
  return Object.entries(filter).every(([k, v]) => JSON.stringify(payload[k]) === JSON.stringify(v));
}

/** Interruttore e orario del briefing si rileggono ogni tanto, non a ogni giro; e sempre prima di far partire qualcosa. */
const SETTINGS_TTL_MS = 5 * 60_000;
/** Dopo tanti errori di fila su uno stesso orario si aspetta il successivo. */
const MAX_FIRE_ERRORS = 5;

/** Eventi che seguono un ok esplicito di una persona: contano anche con i lavori automatici spenti. */
const AFTER_OK = new Set(['draft.approved']);
/** Stati di una bozza che una persona ha approvato. */
const APPROVED = new Set(['approved', 'edited', 'executed', 'failed']);

/**
 * Chiuso senza che un agente abbia mai lavorato: nessun computer l'ha preso, quello che l'ha preso non poteva farlo, o i
 * piani automatici sono stati spenti (`set_client_plans`). Uno annullato da una persona invece resta annullato.
 */
export const neverStarted = (j: Pick<Job, 'status' | 'lastError' | 'result'>): boolean =>
  j.status === 'failed'
    ? (j.lastError ?? '').startsWith('needs_device')
    : j.status === 'cancelled'
      ? j.lastError === 'client_plans_off'
      : j.status === 'succeeded' && typeof (j.result as { skipped?: unknown } | null)?.skipped === 'string';

/** Stato dei clienti letto una volta sola per giro. */
type StateCache = Map<Id | null, Promise<AutomationClientState[]>>;

/**
 * Scheduler: trasforma le automazioni dei manifest in job della coda.
 * Mette in coda solo per i clienti con l'agente acceso (`client_agents`), con l'automazione non
 * disattivata (`client_automations`), e solo per le automazioni con `phase1: active`.
 * Nessun doppione per la stessa finestra temporale (chiave di dedupe) né per lo stesso evento.
 *
 * Orari ed eventi partono solo se il Capo ha acceso i lavori automatici (`WorkspaceSettings.automationsOnSince`,
 * decisione 551); ciò che segue una bozza approvata parte sempre.
 */
export class Scheduler {
  private readonly d: SchedulerDeps;
  private readonly states: AutomationStateReader;
  /** Orari già trattati da questo computer: la chiave di dedupe evita comunque i doppioni, qui si evitano le letture. */
  private readonly handled = new Map<string, string>();
  private readonly fireErrors = new Map<string, number>();
  private readonly settings = new Map<Id, { at: number; value: WorkspaceSettings }>();
  /** Clienti e mesi che hanno già il loro piano: non si rileggono. */
  private readonly planned = new Set<string>();

  constructor(deps: SchedulerDeps) {
    this.d = deps;
    this.states = deps.states ?? storeStateReader(deps.store);
  }

  private now(): Date {
    return this.d.now?.() ?? new Date();
  }

  private activeAutomations(): Array<{ manifest: AgentManifest; automation: AutomationSpec }> {
    return this.d
      .manifests()
      .filter((m) => m.phase1 === 'active')
      .flatMap((m) =>
        m.automations.filter((a) => a.phase1 === 'active').map((a) => ({ manifest: m, automation: a })),
      );
  }

  private actionOf(draft: Pick<Draft, 'agentSlug' | 'actionId'>): ActionSpec | undefined {
    return this.d
      .manifests()
      .find((m) => m.id === draft.agentSlug)
      ?.actions.find((a) => a.id === draft.actionId);
  }

  private isWorkspaceScoped(a: AutomationSpec): boolean {
    return this.d.workspaceScoped ? this.d.workspaceScoped(a.id) : a.scope === 'workspace';
  }

  private isOnFor(state: AutomationClientState, a: AutomationSpec): boolean {
    return state.overrides.get(a.id) ?? (this.d.respectDefaultEnabled === false ? true : a.defaultEnabled);
  }

  /** Clienti su cui l'automazione parte e, per gli altri, il motivo. Con `only`, solo quel cliente. */
  private async eligibleClients(
    workspaceId: Id,
    manifest: AgentManifest,
    automation: AutomationSpec,
    cache: StateCache,
    only: Id | null = null,
  ): Promise<{ on: Id[]; skipped: SkippedAutomation[] }> {
    let reading = cache.get(only);
    if (!reading) {
      reading = this.states(workspaceId, only ?? undefined);
      cache.set(only, reading);
    }
    const on: Id[] = [];
    const skipped: SkippedAutomation[] = [];
    const perClient = !this.isWorkspaceScoped(automation);
    for (const state of await reading) {
      const skip = (reason: SkippedAutomation['reason'], service?: string) =>
        skipped.push({
          automationId: automation.id,
          clientId: state.clientId,
          reason,
          ...(service ? { service } : {}),
        });
      if (state.agents.get(manifest.id) !== true) {
        skip('agent_off');
        continue;
      }
      if (!this.isOnFor(state, automation)) {
        skip('automation_off');
        continue;
      }
      const missing = perClient ? missingAccountFor(manifest, automation, state) : null;
      if (missing) {
        skip('no_account', missing);
        continue;
      }
      on.push(state.clientId);
    }
    return { on, skipped };
  }

  /** Ciò che l'agenzia e il cliente hanno scelto per l'agente: vale anche per ciò che parte da solo (decisione 567). */
  private async savedOptions(workspaceId: Id, slug: string, clientId: Id | null): Promise<JsonObject> {
    const { agents } = this.d.store;
    const [agency, own] = await Promise.all([
      agents?.getWorkspaceOptions(workspaceId, slug),
      clientId ? agents?.getClientOptions?.(clientId, slug) : null,
    ]);
    return mergeClientOptions(agency ?? {}, own);
  }

  /** `options`: solo ciò che aggiunge questo lancio, oltre alle opzioni del lavoro e a quelle salvate. */
  private async enqueueFor(
    workspaceId: Id,
    manifest: AgentManifest,
    automation: AutomationSpec,
    clientIds: Array<Id | null>,
    keyPrefix: string,
    { options: extra, ...payload }: JsonObject & { options?: JsonObject },
    source: 'schedule' | 'event' | 'after_approval',
    priority: number,
    person: Id | null = null,
  ): Promise<ScheduleReport> {
    const report = empty();
    const requiredCapabilities = requiredCapabilitiesFor(automation.tools, manifest.requires.mcp);
    // casella personale: solo i computer della proprietaria; senza proprietaria nessun job (si fallisce chiusi)
    let targetUserId: Id | null = person;
    if (clientIds.length > 0 && needsMailboxOwner(requiredCapabilities)) {
      targetUserId = (await this.settingsOf(workspaceId, 60_000)).mailboxOwnerUserId ?? null;
      if (!targetUserId) {
        for (const clientId of clientIds)
          report.skipped.push({ automationId: automation.id, clientId, reason: 'no_mailbox_owner' });
        return report;
      }
    }
    for (const clientId of clientIds) {
      const dedupeKey = `${keyPrefix}:${automation.id}:${clientId ?? 'workspace'}${person ? `:${person}` : ''}`;
      try {
        const options: JsonObject = {
          ...automation.options,
          ...(await this.savedOptions(workspaceId, manifest.id, clientId)),
          ...extra,
        };
        const job = await this.d.store.jobs.enqueue({
          workspaceId,
          kind: 'automation',
          source,
          clientId,
          agentSlug: manifest.id,
          automationId: automation.id,
          payload: { ...payload, options },
          priority,
          requiredCapabilities,
          ...(targetUserId ? { targetUserId } : {}),
          dedupeKey,
        });
        if (job)
          report.enqueued.push({
            automationId: automation.id,
            agentSlug: manifest.id,
            clientId,
            jobId: job.id,
            dedupeKey,
          });
        else report.skipped.push({ automationId: automation.id, clientId, reason: 'duplicate' });
      } catch (e) {
        // un cliente non seguito da chi usa questo computer non blocca gli altri
        if ((e as { code?: unknown }).code === '42501')
          report.skipped.push({ automationId: automation.id, clientId, reason: 'not_allowed' });
        else report.errors.push({ automationId: automation.id, message: (e as Error).message });
      }
    }
    return report;
  }

  private async settingsOf(workspaceId: Id, maxAgeMs = 0): Promise<WorkspaceSettings> {
    const now = this.now().getTime();
    const known = this.settings.get(workspaceId);
    if (known && now - known.at < maxAgeMs) return known.value;
    const value = await this.d.store.workspaces.getSettings(workspaceId);
    this.settings.set(workspaceId, { at: now, value });
    return value;
  }

  /** La fanno partire i lavori a orario. Il piano editoriale no: ha la sua regola, cliente per cliente (`coverPlans`). */
  private onTheClock(
    a: AutomationSpec,
  ): a is AutomationSpec & { trigger: Extract<AutomationSpec['trigger'], { type: 'schedule' }> } {
    return a.trigger.type === 'schedule' && !a.builtin && a.socialStage !== 'plan';
  }

  /** Automazioni a orario scattate e non ancora trattate da questo computer: nessuna lettura del database. */
  private due(workspaceId: Id, now: Date, settings: WorkspaceSettings) {
    const out: Array<{
      manifest: AgentManifest;
      automation: AutomationSpec;
      fire: Date;
      next: Date | null;
      key: string;
    }> = [];
    for (const { manifest, automation } of this.activeAutomations()) {
      if (!this.onTheClock(automation)) continue;
      const last = lastFireOf(scheduleOf(automation.trigger, settings), now, this.d.catchUpMs);
      if (!last || last.overdue) continue;
      const key = `${workspaceId}:${automation.id}`;
      if (this.handled.get(key) === last.fire.toISOString()) continue;
      out.push({ manifest, automation, fire: last.fire, next: last.next, key });
    }
    return out;
  }

  /**
   * Mette in coda le automazioni a orario la cui finestra è scattata (con fuso del trigger, di solito Europe/Rome).
   * Si può chiamare spesso (es. ogni minuto): ogni orario si tratta una volta per computer, e la chiave di dedupe
   * impedisce i doppioni tra computer diversi.
   */
  async tick(workspaceId: Id): Promise<ScheduleReport> {
    const now = this.now();
    const known = await this.settingsOf(workspaceId, SETTINGS_TTL_MS);
    if (!known.automationsOnSince) return { ...empty(), off: true };
    const due = this.due(workspaceId, now, known);
    if (due.length === 0) return empty();
    // qualcosa deve partire: un interruttore appena spento vale subito
    const { automationsOnSince } = await this.settingsOf(workspaceId);
    if (!automationsOnSince) return { ...empty(), off: true };
    const since = new Date(automationsOnSince).getTime();
    let report = empty();
    const cache: StateCache = new Map();
    for (const d of due) {
      // scattato prima dell'accensione: non si recupera
      let one = empty();
      if (d.fire.getTime() >= since) {
        try {
          one = await this.runDue(workspaceId, d, cache);
        } catch (e) {
          one = { ...empty(), errors: [{ automationId: d.automation.id, message: (e as Error).message }] };
          cache.clear();
        }
      }
      const tries = one.errors.length > 0 ? (this.fireErrors.get(d.key) ?? 0) + 1 : 0;
      if (tries === 0 || tries >= MAX_FIRE_ERRORS) {
        this.handled.set(d.key, d.fire.toISOString());
        this.fireErrors.delete(d.key);
      } else this.fireErrors.set(d.key, tries);
      report = merge(report, one);
    }
    return report;
  }

  private async runDue(
    workspaceId: Id,
    {
      manifest,
      automation,
      fire,
      next,
    }: { manifest: AgentManifest; automation: AutomationSpec; fire: Date; next: Date | null },
    cache: StateCache,
  ): Promise<ScheduleReport> {
    const report = empty();
    const { on, skipped } = await this.eligibleClients(workspaceId, manifest, automation, cache);
    report.skipped.push(...skipped);
    const targets: Array<Id | null> = this.isWorkspaceScoped(automation) ? (on.length > 0 ? [null] : []) : on;
    if (targets.length === 0 && on.length === 0 && skipped.length === 0)
      report.skipped.push({ automationId: automation.id, clientId: null, reason: 'no_clients' });
    const payload: JsonObject = {
      fireTime: fire.toISOString(),
      // rimasto in coda fino all'orario dopo: lo fa il lavoro nuovo, questo si salta
      ...(next ? { validUntil: next.toISOString() } : {}),
      trigger: 'schedule',
    };
    const key = `schedule:${fire.toISOString()}`;
    // uno a testa: ogni computer mette in coda quello della sua persona, che lo esegue con il proprio Claude
    const person = automation.perPerson && targets.length > 0 ? (this.d.userId ?? null) : null;
    if (person && !(await this.worksOn(workspaceId, person, on))) {
      report.skipped.push({ automationId: automation.id, clientId: null, reason: 'no_clients' });
      return report;
    }
    return merge(
      report,
      await this.enqueueFor(workspaceId, manifest, automation, targets, key, payload, 'schedule', 0, person),
    );
  }

  /**
   * Un piano per ogni cliente (decisione 585): dove Sole è accesa e il piano del mese manca, lo mette in coda. Il mese è
   * quello in corso, o il prossimo dal giorno 20. Non dipende dai lavori a orario ma dal suo interruttore, e recupera da
   * sé: un cliente nuovo, un computer rimasto spento, Sole accesa dopo. Si prova una volta sola per cliente e mese; se il
   * lavoro non era mai partito si riprova, al massimo una volta al giorno. Si può chiamare spesso.
   */
  async coverPlans(workspaceId: Id): Promise<ScheduleReport> {
    const found = this.activeAutomations().find(
      ({ automation: a }) => a.socialStage === 'plan' && !a.builtin,
    );
    const { planProgress } = this.d;
    if (!found || !planProgress) return empty();
    // l'interruttore e il fuso si rileggono ogni volta: si passa di qui di rado
    const { clientPlans, timezone } = await this.settingsOf(workspaceId);
    if (!clientPlans) return { ...empty(), off: true };
    const { manifest, automation } = found;
    const now = this.now();
    const period = defaultSocialPeriod(now, timezone);
    const cache: StateCache = new Map();
    const { on, skipped } = await this.eligibleClients(workspaceId, manifest, automation, cache);
    const known = new Map((await cache.get(null))?.map((s) => [s.clientId, s.known]));
    let report: ScheduleReport = { ...empty(), skipped };
    for (const clientId of on) {
      const what = `${clientId}:${period}`;
      if (this.planned.has(what)) continue;
      if (!known.get(clientId)) {
        report.skipped.push({ automationId: automation.id, clientId, reason: 'unknown_client' });
        continue;
      }
      try {
        const progress = await planProgress({ workspaceId, clientId, period, automationId: automation.id });
        if (progress === 'working') continue;
        const prefix =
          progress === 'missing'
            ? await this.planAttempt(workspaceId, clientId, automation.id, period, zonedDay(now, timezone))
            : 'done';
        if (prefix === 'done') this.planned.add(what);
        if (prefix === 'done' || prefix === 'tomorrow') continue;
        report = merge(
          report,
          await this.enqueueFor(
            workspaceId,
            manifest,
            automation,
            [clientId],
            prefix,
            { options: { mese: period }, trigger: CLIENT_PLANS_TRIGGER },
            // come ciò che chiede una persona: se il computer si spegne aspetta che torni
            'after_approval',
            0,
          ),
        );
      } catch (e) {
        // un cliente che non si riesce a leggere non ferma gli altri: ci si riprova al giro dopo
        report.errors.push({ automationId: automation.id, message: (e as Error).message });
      }
    }
    return report;
  }

  /** La chiave del prossimo tentativo per un mese che nessuno ha ancora scritto. */
  private async planAttempt(
    workspaceId: Id,
    clientId: Id,
    automationId: string,
    period: string,
    today: string,
  ): Promise<string> {
    const first = `piano:${period}`;
    const again = `${first}:${today}`;
    const jobOf = (prefix: string) =>
      this.d.store.jobs.findByDedupeKey(workspaceId, `${prefix}:${automationId}:${clientId}`);
    const before = await jobOf(first);
    if (!before) return first;
    if (!neverStarted(before)) return 'done';
    return (await jobOf(again)) ? 'tomorrow' : again;
  }

  /** La persona lavora su almeno uno di questi clienti: il Capo su tutti, gli altri su quelli assegnati. */
  private async worksOn(workspaceId: Id, userId: Id, clientIds: readonly Id[]): Promise<boolean> {
    const { workspaces, clients } = this.d.store;
    const me = (await workspaces.listMembers(workspaceId)).find((m) => m.userId === userId);
    if (!me || me.role === 'viewer') return false;
    if (me.role === 'capo') return clientIds.length > 0;
    const theirs = await clients.list(workspaceId, { assignedTo: userId });
    return theirs.some((c) => clientIds.includes(c.id));
  }

  /**
   * Gli eventi arrivano anche da altri computer (ponte Realtime) e li può trasmettere chiunque operi nell'agenzia: agente,
   * azione e cliente si leggono dal DB, mai dal payload (decisione 110). Null se nel DB non risulta: non parte niente.
   * La chiave è ciò che è successo (la bozza, il cliente, la run), non l'id dell'evento: ripetuto con un id nuovo non rifà
   * il lavoro.
   */
  private async verified(event: TriggerEvent): Promise<{ event: TriggerEvent; key: string } | null> {
    const { store } = this.d;
    const idOf = (field: string): Id | null => {
      const v = event.payload[field];
      return typeof v === 'string' ? v : null;
    };
    const ours = <T extends { workspaceId: Id }>(row: T | null): T | null =>
      row && row.workspaceId === event.workspaceId ? row : null;
    if (event.name === 'draft.approved') {
      const id = idOf('draftId');
      const draft = id ? ours(await store.drafts.get(id).catch(() => null)) : null;
      if (!draft || !APPROVED.has(draft.status)) return null;
      return {
        key: `draft.approved:${draft.id}`,
        event: {
          ...event,
          clientId: draft.clientId,
          payload: {
            draftId: draft.id,
            runId: draft.runId,
            agentSlug: draft.agentSlug,
            actionId: draft.actionId,
            clientId: draft.clientId,
            edited: draft.status === 'edited' || event.payload.edited === true,
          },
        },
      };
    }
    if (event.name === 'client.created') {
      const id = idOf('clientId');
      const client = id ? ours(await store.clients.get(id).catch(() => null)) : null;
      if (!client) return null;
      return {
        key: `client.created:${client.id}`,
        event: {
          ...event,
          clientId: client.id,
          payload: {
            clientId: client.id,
            name: client.name,
            // chi crea il cliente di solito ne sceglie anche il settore: la classificazione serve solo se manca
            hasSector: (await store.clientExtras.listSectors(client.id)).length > 0,
          },
        },
      };
    }
    if (event.name === 'run.finished') {
      const id = idOf('runId');
      const run = id ? ours(await store.runs.get(id).catch(() => null)) : null;
      if (!run?.finishedAt) return null;
      return {
        key: `run.finished:${run.id}`,
        event: {
          ...event,
          clientId: run.clientId,
          payload: { runId: run.id, agentSlug: run.agentSlug, clientId: run.clientId, status: run.status },
        },
      };
    }
    return { event, key: `event:${event.id}` };
  }

  /** Un evento (interno o esterno) fa partire le automazioni con quel trigger, per i clienti con l'agente acceso. */
  async handleEvent(input: TriggerEvent): Promise<ScheduleReport> {
    let report = empty();
    const listening = this.activeAutomations().some(
      ({ automation: a }) => !a.builtin && a.trigger.type === 'event' && a.trigger.event === input.name,
    );
    if (!listening) return report;
    if (!AFTER_OK.has(input.name) && !(await this.settingsOf(input.workspaceId)).automationsOnSince)
      return { ...report, off: true };
    const known = await this.verified(input);
    if (!known) return report;
    const { event, key } = known;
    const cache: StateCache = new Map();
    for (const { manifest, automation } of this.activeAutomations()) {
      const trigger = automation.trigger;
      if (automation.builtin || trigger.type !== 'event' || trigger.event !== event.name) continue;
      // Un agente non si innesca con i propri eventi (es. la valutazione di Alfred non rivaluta sé stessa), salvo che il
      // filtro del trigger lo chieda esplicitamente: il glossario di Ada parte dopo le traduzioni di Ada (#41), e
      // essendo una lettura non produce bozze che lo farebbero ripartire.
      if (event.payload.agentSlug === manifest.id && trigger.filter?.agentSlug !== manifest.id) {
        report.skipped.push({ automationId: automation.id, clientId: event.clientId, reason: 'self_event' });
        continue;
      }
      if (!matchesFilter(trigger.filter, event.payload)) {
        report.skipped.push({ automationId: automation.id, clientId: event.clientId, reason: 'filter' });
        continue;
      }
      const { on, skipped } = await this.eligibleClients(
        event.workspaceId,
        manifest,
        automation,
        cache,
        event.clientId,
      );
      // Evento di un cliente: solo quel cliente. Evento senza cliente (es. run di workspace, health-check):
      // un solo job di workspace, mai uno per ogni cliente con l'agente acceso.
      const targets: Array<Id | null> = event.clientId ? on : on.length > 0 ? [null] : [];
      report.skipped.push(...skipped);
      report = merge(
        report,
        await this.enqueueFor(
          event.workspaceId,
          manifest,
          automation,
          targets,
          key,
          {
            event: event.name,
            eventId: event.id,
            eventPayload: event.payload,
            trigger: 'event',
          },
          'event',
          5,
        ),
      );
    }
    return report;
  }

  /** Dopo l'approvazione di una bozza partono le automazioni `after_approval` che la citano. */
  async handleDraftApproved(input: {
    workspaceId: Id;
    draftId: Id;
    agentSlug: string;
    actionId: string;
    clientId: Id | null;
    /** Run che ha prodotto la bozza: se è di un piano di Zeno, ciò che il piano fa già non riparte. */
    runId?: Id | null;
  }): Promise<ScheduleReport> {
    let report = empty();
    const following = this.activeAutomations().filter(
      ({ automation }) => !automation.builtin && followsDraft(automation, input),
    );
    if (following.length === 0 || !input.clientId) return report;
    const steps = await this.planStepsOf(input.runId ?? null);
    const cache: StateCache = new Map();
    for (const { manifest, automation } of following) {
      if (automation.socialStage === 'production') {
        report.skipped.push({
          automationId: automation.id,
          clientId: input.clientId,
          reason: 'waits_client',
        });
        continue;
      }
      const work = {
        agentSlug: manifest.id,
        automationId: automation.id,
        afterRunId: input.runId ?? null,
      };
      if (planCovers(steps, work)) {
        report.skipped.push({ automationId: automation.id, clientId: input.clientId, reason: 'in_plan' });
        continue;
      }
      const { on, skipped } = await this.eligibleClients(
        input.workspaceId,
        manifest,
        automation,
        cache,
        input.clientId,
      );
      report.skipped.push(...skipped);
      report = merge(
        report,
        await this.enqueueFor(
          input.workspaceId,
          manifest,
          automation,
          on,
          `after_approval:${input.draftId}`,
          { draftId: input.draftId, trigger: 'after_approval' },
          'after_approval',
          5,
        ),
      );
    }
    return report;
  }

  /**
   * Il cliente ha approvato il piano del mese (decisione 564): partono immagini e reel, dalla bozza del piano approvata.
   * Solo ciò che serve: un piano senza reel non sveglia Pia. Rifarlo non crea doppioni.
   */
  async handlePlanApproved(input: { workspaceId: Id; planId: Id }): Promise<ScheduleReport> {
    let report = empty();
    const { store } = this.d;
    const plan = await store.socialReader.getPlan(input.planId);
    if (!plan || plan.workspaceId !== input.workspaceId) return report;
    const draft = await approvedPlanDraft(store, plan);
    if (!draft) return report;
    const cache: StateCache = new Map();
    for (const { manifest, automation } of this.activeAutomations()) {
      if (automation.builtin || automation.socialStage !== 'production' || !followsDraft(automation, draft))
        continue;
      const todo = await itemsToProduce(store, plan, automation.actionId ?? '');
      if (todo.length === 0) {
        report.skipped.push({
          automationId: automation.id,
          clientId: plan.clientId,
          reason: 'nothing_to_do',
        });
        continue;
      }
      const { on, skipped } = await this.eligibleClients(
        plan.workspaceId,
        manifest,
        automation,
        cache,
        plan.clientId,
      );
      report.skipped.push(...skipped);
      report = merge(
        report,
        await this.enqueueFor(
          plan.workspaceId,
          manifest,
          automation,
          on,
          `after_approval:${draft.id}`,
          {
            options: { socialPlanId: plan.id },
            draftId: draft.id,
            trigger: 'after_approval',
          },
          'after_approval',
          5,
        ),
      );
    }
    return report;
  }

  /**
   * Una persona fa ripartire un lavoro del social dalla scheda del cliente (decisione 566): Sole riscrive il piano con le
   * modifiche del cliente, o qualcuno prepara ciò che manca. Come dopo un ok lo prende il primo computer che può, e
   * aspetta se sono spenti; conta l'agente acceso, non l'interruttore del lavoro. Due clic ravvicinati fanno un lavoro.
   */
  async restartSocial(input: { workspaceId: Id; planId: Id; automationId: string }): Promise<ScheduleReport> {
    const plan = await this.d.store.socialReader.getPlan(input.planId);
    if (!plan || plan.workspaceId !== input.workspaceId) return empty();
    return this.personStarts(plan.workspaceId, plan.clientId, input.automationId, plan.id, {
      socialPlanId: plan.id,
    });
  }

  /** Lo stesso per un mese che non ha ancora un piano: lo scrive chi ha `automationId`. */
  startSocialMonth(input: {
    workspaceId: Id;
    clientId: Id;
    month: string;
    automationId: string;
  }): Promise<ScheduleReport> {
    const { workspaceId, clientId, month, automationId } = input;
    return this.personStarts(workspaceId, clientId, automationId, `${clientId}:${month}`, { mese: month });
  }

  private async personStarts(
    workspaceId: Id,
    clientId: Id,
    automationId: string,
    what: string,
    options: JsonObject,
  ): Promise<ScheduleReport> {
    const found = this.activeAutomations().find(
      ({ automation: a }) => a.id === automationId && !a.builtin && a.socialStage,
    );
    if (!found) return empty();
    const { manifest, automation } = found;
    const { on, skipped } = await this.eligibleClients(
      workspaceId,
      manifest,
      automation,
      new Map(),
      clientId,
    );
    const off = skipped.some((s) => s.reason === 'automation_off');
    const report = await this.enqueueFor(
      workspaceId,
      manifest,
      automation,
      off ? [clientId] : on,
      `social:${what}:${Math.floor(this.now().getTime() / 60_000)}`,
      { options, trigger: 'person' },
      'after_approval',
      5,
    );
    return off ? report : merge({ ...empty(), skipped }, report);
  }

  /**
   * Cosa parte da solo approvando ciascuna di queste bozze, detto a chi decide prima di premere. Le bozze da cui non
   * parte niente non compaiono; ciò che fa già il piano da cui nascono nemmeno.
   */
  async followUps(
    workspaceId: Id,
    drafts: ReadonlyArray<Pick<Draft, 'id' | 'runId' | 'clientId' | 'agentSlug' | 'actionId'>>,
  ): Promise<Map<Id, FollowUp[]>> {
    const out = new Map<Id, FollowUp[]>();
    const after = this.activeAutomations()
      .filter((x) => !x.automation.builtin)
      .map((x) => ({ ...x, sources: approvalSources(x.automation) }));
    const work = drafts
      .map((draft) => ({ draft, next: after.filter((x) => matchesSource(x.sources, draft)) }))
      .filter((w) => w.draft.clientId !== null && w.next.length > 0);
    if (work.length === 0) return out;
    const states = new Map((await this.states(workspaceId)).map((s) => [s.clientId, s]));
    for (const { draft, next } of work) {
      const state = states.get(draft.clientId as Id);
      const on = next.filter(
        (x) => state?.agents.get(x.manifest.id) === true && this.isOnFor(state, x.automation),
      );
      if (!state || on.length === 0) continue;
      const steps = await this.planStepsOf(draft.runId);
      const list = on
        .filter(
          (x) =>
            !planCovers(steps, {
              agentSlug: x.manifest.id,
              automationId: x.automation.id,
              afterRunId: draft.runId,
            }),
        )
        .map((x) => ({
          agentSlug: x.manifest.id,
          automationId: x.automation.id,
          name: x.automation.name,
          missing: missingAccountFor(x.manifest, x.automation, state),
          ...(producesFiles(this.actionOf(draft)) ? { afterFiles: true as const } : {}),
          ...(x.automation.socialStage === 'production' ? { afterClient: true as const } : {}),
        }));
      if (list.length > 0) out.set(draft.id, list);
    }
    return out;
  }

  private async planStepsOf(runId: Id | null): Promise<readonly PlanStepRef[]> {
    if (!runId || !this.d.planSteps) return [];
    const chainRunId = (await this.d.store.runs.get(runId))?.chainRunId;
    return chainRunId ? this.d.planSteps(chainRunId) : [];
  }

  /**
   * Tutto ciò che parte da un evento del bus: le automazioni `event` e, per una bozza approvata, quelle
   * `after_approval`; se la bozza genera file, quando sono pronti. Lo chiamano il computer (dal bus) e il servizio web
   * (subito dopo la decisione, così il lavoro è in coda anche a computer spenti).
   */
  async onEvent(e: HqEvent): Promise<ScheduleReport> {
    const payload = e.payload as Record<string, unknown>;
    let report = await this.handleEvent({
      id: e.id,
      name: e.type,
      workspaceId: e.workspaceId,
      clientId: typeof payload.clientId === 'string' ? payload.clientId : null,
      payload: payload as JsonObject,
    });
    if (e.type === 'draft.approved' || (e.type === 'draft.executed' && e.payload.ok)) {
      const draft = await this.d.store.drafts.get(e.payload.draftId);
      const ready = producesFiles(draft ? this.actionOf(draft) : null)
        ? draft?.status === 'executed'
        : e.type === 'draft.approved' && APPROVED.has(draft?.status ?? '');
      if (draft && draft.workspaceId === e.workspaceId && ready)
        report = merge(
          report,
          await this.handleDraftApproved({
            workspaceId: e.workspaceId,
            draftId: draft.id,
            agentSlug: draft.agentSlug,
            actionId: draft.actionId,
            clientId: draft.clientId,
            runId: draft.runId,
          }),
        );
    }
    return report;
  }

  /** Collega lo scheduler al bus: `client.created`, `drive.new_file`, `draft.approved` ecc. fanno partire le automazioni. */
  attachBus(
    bus: EventBus,
    onError?: (e: unknown) => void,
    onReport?: (r: ScheduleReport) => void,
  ): Unsubscribe {
    return bus.subscribeAll(async (e: HqEvent) => {
      try {
        const report = await this.onEvent(e);
        onReport?.(report);
      } catch (err) {
        onError?.(err);
      }
    });
  }

  /**
   * Quanti lavori a orario partirebbero in una settimana con gli agenti accesi adesso, dal più frequente. Serve a dire
   * al Capo quanto consumerà prima che accenda.
   */
  async weeklyLoad(workspaceId: Id): Promise<{ perWeek: number; items: AutomationLoad[] }> {
    const now = this.now();
    const settings = await this.settingsOf(workspaceId);
    const cache: StateCache = new Map();
    const items: AutomationLoad[] = [];
    for (const { manifest, automation } of this.activeAutomations()) {
      if (!this.onTheClock(automation)) continue;
      const { on } = await this.eligibleClients(workspaceId, manifest, automation, cache);
      if (on.length === 0) continue;
      const clients = this.isWorkspaceScoped(automation) ? 1 : on.length;
      items.push({
        agentSlug: manifest.id,
        automationId: automation.id,
        name: automation.name,
        clients,
        ...(automation.perPerson ? { perPerson: true } : {}),
        perWeek: firesPerWeek(scheduleOf(automation.trigger, settings), now) * clients,
      });
    }
    items.sort((a, b) => b.perWeek - a.perWeek || a.automationId.localeCompare(b.automationId));
    return { perWeek: items.reduce((n, i) => n + i.perWeek, 0), items };
  }

  /** Job "heartbeat" leggero: tiene vivo il progetto gratuito e controlla la dimensione del DB. Uno ogni 5 minuti. */
  async ensureHeartbeat(workspaceId: Id): Promise<boolean> {
    const bucket = Math.floor(this.now().getTime() / (5 * 60_000));
    const job = await this.d.store.jobs.enqueue({
      workspaceId,
      kind: 'heartbeat',
      source: 'system',
      clientId: null,
      requiredCapabilities: [],
      dedupeKey: `heartbeat:${bucket}`,
      priority: -10,
    });
    return job !== null;
  }
}
