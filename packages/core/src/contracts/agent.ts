import { z } from 'zod';
import { BrowserDomain, BrowserScope } from './browser.ts';
import {
  ActionLevel,
  CronExpression,
  Eur,
  HexColor,
  JsonObject,
  JsonSchemaObject,
  MemoryScope,
  ModelTier,
  Phase1Status,
  Slug,
} from './common.ts';
import { LogicalPath } from './drive.ts';

/** Nome di evento dell'event bus o di una sorgente esterna, es. "client.created", "meta.ctr_drop", "drive.new_file". */
export const EventName = z.string().regex(/^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/, 'evento "dominio.nome"');

/** Quando parte un'automazione. */
export const TriggerSpec = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('schedule'),
    cron: CronExpression,
    timezone: z.string().default('Europe/Rome'),
    /**
     * L'ora la decide l'agenzia (contratti 1.13, decisione 551): `briefing` = `WorkspaceSettings.briefingTime`. Del cron
     * restano i giorni.
     */
    at: z.literal('briefing').optional(),
  }),
  z.object({
    type: z.literal('event'),
    event: EventName,
    /** Filtro facoltativo sul payload dell'evento (uguaglianza campo per campo). */
    filter: JsonObject.optional(),
  }),
  z.object({ type: z.literal('manual') }),
  z.object({
    type: z.literal('after_approval'),
    /**
     * Id dell'azione o dell'automazione la cui bozza approvata fa partire questa; una lista se può seguirne più d'una
     * (contratti 1.13): il montaggio in GHL segue sia un funnel sia una landing.
     */
    of: z.union([z.string().min(1), z.array(z.string().min(1)).min(1).max(5)]),
  }),
]);
export type TriggerSpec = z.infer<typeof TriggerSpec>;
export type TriggerType = TriggerSpec['type'];

/** Modelli per fase della run. `critique` null = nessuna autocritica (es. health-check meccanici). */
export const ModelsSpec = z.object({
  default: ModelTier,
  draft: ModelTier,
  critique: ModelTier.nullable(),
  escalation: ModelTier,
  light: ModelTier,
});
export type ModelsSpec = z.infer<typeof ModelsSpec>;

/** Stima di costo di un'azione a consumo. */
export const CostEstimateSpec = z.object({
  /** Id del connettore che addebita, es. "muapi", "higgsfield", "elevenlabs". */
  service: z.string().min(1),
  unit: z.enum(['image', 'video_second', 'character', 'minute', 'request']),
  maxEur: Eur,
});

/**
 * Fase del flusso social in tre approvazioni: piano testuale → produzione (solo con il piano approvato dal
 * cliente) → pubblicazione (solo con i contenuti approvati dal Capo). Si dichiara nel manifest, mai nelle
 * opzioni di chi lancia: il runner la fa rispettare sul piano indicato in `options.socialPlanId`.
 */
export const SocialStageEnum = z.enum(['plan', 'production', 'publish']);
export type SocialStageName = z.infer<typeof SocialStageEnum>;

/** Azione dichiarata da un agente (lettura, bozza, azione reale, spesa). */
export const ActionSpec = z.object({
  id: Slug,
  name: z.string().min(1),
  description: z.string().default(''),
  level: ActionLevel,
  /** Connettore usato, se c'è. Il runner blocca le chiamate verso account non agganciati al cliente. */
  connector: z.string().optional(),
  /** Pubblica contenuti all'esterno (post, risposte pubbliche): la approva solo il Capo. */
  publishes: z.boolean().default(false),
  cost: CostEstimateSpec.optional(),
  /**
   * Operazione della porta che l'azione esegue dopo l'approvazione, "<connettore>.<metodo>"
   * (es. "ghl.replyToReview"). Le porte protette eseguono solo l'operazione dichiarata dalla bozza.
   */
  operation: z
    .string()
    .regex(/^[a-z0-9-]+\.[a-zA-Z]+$/, 'operazione "<connettore>.<metodo>"')
    .optional(),
  /** Strumento MCP di scrittura concesso nella run che esegue la bozza approvata (se il connettore ne ha più d'uno). */
  mcpTool: z
    .string()
    .regex(/^[A-Za-z0-9_-]+$/)
    .optional(),
  /**
   * Operazioni MCP che l'azione può eseguire da una run (GHL: `operationId`, es. "reviews.reply"; Meta e
   * Higgsfield: "<card>.<action>", es. "meta_comments.hide"). La chiamata della bozza approvata deve essere una di
   * queste: senza elenco l'azione non si esegue da una run (lo strumento generico farebbe qualsiasi operazione,
   * anche una pubblicazione o una spesa approvata come semplice azione).
   */
  mcpOperations: z.array(z.string().min(1)).optional(),
  /**
   * Chiamate di scrittura che una bozza può dichiarare (contratti 1.11, decisione 478): con più di 1 il campo `mcp` del
   * payload può essere una lista ordinata e la guardia ammette ognuna una sola volta, nell'ordine. Default 1.
   */
  maxMcpCalls: z.number().int().min(1).max(50).optional(),
  /** Fase social dell'azione, se fa parte del flusso piano → produzione → pubblicazione. */
  socialStage: SocialStageEnum.optional(),
  /** Schema del payload della bozza. */
  inputSchema: JsonSchemaObject.optional(),
  /**
   * Azione eseguita nel browser (contratti 1.8, docs/BROWSER.md): il payload porta `browser` (`BrowserPlan`) e la
   * guardia ammette solo quei passi, nei domini indicati. Livello e approvazioni restano quelli dell'azione.
   */
  browser: z.object({ domains: z.array(BrowserDomain).min(1).max(20) }).optional(),
});
export type ActionSpec = z.infer<typeof ActionSpec>;

/** True se l'approvazione spetta solo al Capo (spese e pubblicazioni). */
export function actionRequiresCapo(action: Pick<ActionSpec, 'level' | 'publishes'>): boolean {
  return action.level === 'spend' || action.publishes;
}

/**
 * Letture di GoHighLevel con dati di persone (contratti 1.13, decisione 548). Le operazioni di ogni gruppo sono in
 * `GHL_READ_GROUPS` (`guard/ghl-reads.ts`).
 */
export const GhlReadGroupEnum = z.enum([
  'leads',
  'deals',
  'appointments',
  'payments',
  'conversations',
  'contact',
  'posts',
]);

/**
 * Cosa legge da GoHighLevel un'automazione, oltre alla configurazione dell'account che tutti vedono. Senza, niente dati di
 * persone. Telefoni, email, indirizzi, note e dati delle carte non arrivano mai all'agente.
 */
export const GhlReadsSpec = z.object({
  groups: z.array(GhlReadGroupEnum).min(1),
  /** Il lavoro ha bisogno dei nomi (es. salutare chi scrive). Senza, si tolgono dalle risposte. */
  names: z.boolean().default(false),
});
export type GhlReadsSpec = z.infer<typeof GhlReadsSpec>;

export const AutomationScope = z.enum(['client', 'workspace']);
export type AutomationScope = z.infer<typeof AutomationScope>;

/** Automazione di un agente (dal catalogo `docs/AUTOMAZIONI.md`). */
export const AutomationSpec = z.object({
  /** "<slug-agente>.<nome-kebab>", es. "clark-kent.risposta-recensioni". */
  id: z.string().regex(/^[a-z0-9-]+\.[a-z0-9-]+$/, 'id "<agente>.<automazione>"'),
  /** Numero nel catalogo (1..76), se proviene da AUTOMAZIONI.md. */
  number: z.number().int().positive().optional(),
  name: z.string().min(1),
  trigger: TriggerSpec,
  /** Strumenti/connettori usati, es. ["ghl"], ["meta-ads", "muapi"]. */
  tools: z.array(z.string()).default([]),
  level: ActionLevel,
  /** Cartella Drive di destinazione (sovrascrive `output.folder` dell'agente). */
  outputFolder: LogicalPath.optional(),
  /** Azione che esegue, se di livello action/spend. */
  actionId: Slug.optional(),
  options: JsonObject.default({}),
  /**
   * Istruzioni di questa automazione (contratti 1.12, decisione 497): il Runner le mette nel messaggio che assegna il
   * lavoro, sotto il nome del compito e prima di quelle di chi lancia. Per ciò che rende meglio chiesto lì che nel
   * prompt di sistema (es. la cura visiva di una pagina). Chi legge contratti più vecchi le ignora.
   */
  instructions: z.string().min(1).max(4000).optional(),
  phase1: Phase1Status.default('coming_soon'),
  /** Interruttore di default quando l'agente è acceso per un cliente. */
  defaultEnabled: z.boolean().default(false),
  /**
   * Per chi gira: `client` (default) = un job per ogni cliente con l'agente acceso; `workspace` = un solo job
   * per workspace (health-check di Victor Stone, lezioni notturne di Alfred, briefing su più clienti).
   */
  scope: AutomationScope.optional(),
  /**
   * Un lavoro per ogni persona con il computer acceso, ciascuno per i clienti che segue (contratti 1.13, decisione 550): il
   * briefing del mattino. Solo con `scope: "workspace"`.
   */
  perPerson: z.boolean().optional(),
  /** Fase social (vedi `SocialStageEnum`): la dichiara il manifest, non chi lancia. */
  socialStage: SocialStageEnum.optional(),
  /** Browser per ciò che nessun connettore fa (contratti 1.8, docs/BROWSER.md). Senza: nessuno strumento browser. */
  browser: BrowserScope.optional(),
  /** Dati di GoHighLevel che questa automazione legge (contratti 1.13, decisione 548). Senza: solo la configurazione. */
  ghlReads: GhlReadsSpec.optional(),
  /**
   * La fa già il programma, senza agente e senza consumare Claude (contratti 1.13, decisione 551): non parte a orario. A
   * mano si lancia comunque.
   */
  builtin: z.boolean().optional(),
  /**
   * Bozze approvate da cui il lavoro parte anche quando lo si lancia a mano, "<agente>.<azione>" (contratti 1.13,
   * decisione 552): il video parte dal pacchetto annunci. Un `after_approval` ha già le sue nel trigger: qui solo le altre
   * da cui può partire a mano.
   */
  startsFrom: z.array(z.string().min(1)).min(1).max(5).optional(),
});
export type AutomationSpec = z.infer<typeof AutomationSpec>;

/** Criterio della rubrica di autovalutazione (punteggio 1..5). */
export const RubricCriterion = z.object({
  id: Slug,
  label: z.string().min(1),
  description: z.string().default(''),
  weight: z.number().positive().default(1),
});
export type RubricCriterion = z.infer<typeof RubricCriterion>;

/**
 * Descrittori dei livelli 1–5 della rubrica (`agents/<slug>/evals/rubrica.json`, contratti 1.3): li usano il
 * revisore interno del runner (fase `critique`) e l'evaluatore degli evals, così giudicano con la stessa scala.
 * `criteri` ha per chiave l'id del criterio del manifest e per valore i descrittori ("1".."5").
 */
export const AgentRubricFile = z.object({
  agente: z.string(),
  soglia: z.number().min(1).max(5),
  nota: z.string().optional(),
  criteri: z.record(z.string(), z.record(z.string(), z.string())),
});
export type AgentRubricFile = z.infer<typeof AgentRubricFile>;

/** Soglia minima su ogni criterio perché una consegna arrivi al Capo. */
export const MIN_RUBRIC_SCORE = 4.5;
/** Tentativi massimi del ciclo bozza → autocritica → revisione. */
export const MAX_QUALITY_ATTEMPTS = 3;

/** Manifest `agents/<slug>/agent.json`. */
export const AgentManifest = z
  .object({
    /** Versione dei contratti supportata dal manifest. */
    contractsVersion: z.string().regex(/^\d+\.\d+\.\d+$/),
    id: Slug,
    version: z.string().regex(/^\d+\.\d+\.\d+$/),
    name: z.string().min(1),
    role: z.string().min(1),
    color: HexColor,
    station: Slug,
    phase1: Phase1Status,
    models: ModelsSpec,
    /** JSON Schema delle opzioni: la UI genera il form. */
    options: JsonSchemaObject.default({ type: 'object', properties: {} }),
    requires: z
      .object({
        mcp: z.array(z.string()).default([]),
        optionalMcp: z.array(z.string()).default([]),
      })
      .default({ mcp: [], optionalMcp: [] }),
    /**
     * Skill di Claude Code che il prompt dell'agente usa (contratti 1.8, sezione "Skill"): solo per mostrarle e per
     * avvisare se mancano sul computer; non concede strumenti. Facoltativo: i manifest 1.3 restano validi.
     */
    skills: z.array(z.string().min(1).max(120)).max(30).optional(),
    memory: z.object({
      /** Livelli letti (in ordine di priorità: cliente → settore → team → agente). */
      scopes: z.array(MemoryScope).min(1),
      /** Livelli su cui scrive; di default gli stessi. */
      writes: z.array(MemoryScope).optional(),
    }),
    output: z.object({ folder: LogicalPath.nullable() }),
    actions: z.array(ActionSpec).default([]),
    automations: z.array(AutomationSpec).default([]),
    /** Cron di default per l'esecuzione pianificata dell'agente (facoltativo). */
    schedule: CronExpression.optional(),
    eval: z.object({
      rubric: z.array(RubricCriterion).min(1),
      /** Mai sotto 4,5: al Capo arriva solo ciò che supera 4,5 su ogni criterio. */
      minScore: z.number().min(MIN_RUBRIC_SCORE).max(5).default(MIN_RUBRIC_SCORE),
      /** Al massimo 3 tentativi, poi si segnala il problema. */
      maxAttempts: z.number().int().min(1).max(MAX_QUALITY_ATTEMPTS).default(MAX_QUALITY_ATTEMPTS),
    }),
    cost: z.object({ maxPerRunEur: Eur }),
  })
  .superRefine((m, ctx) => {
    const actionIds = new Set<string>();
    for (const [i, a] of m.actions.entries()) {
      if (actionIds.has(a.id))
        ctx.addIssue({ code: 'custom', path: ['actions', i, 'id'], message: `azione duplicata: ${a.id}` });
      actionIds.add(a.id);
    }
    const autoIds = new Set<string>();
    for (const [i, a] of m.automations.entries()) {
      if (!a.id.startsWith(`${m.id}.`))
        ctx.addIssue({
          code: 'custom',
          path: ['automations', i, 'id'],
          message: `l'id deve iniziare con "${m.id}."`,
        });
      if (autoIds.has(a.id))
        ctx.addIssue({
          code: 'custom',
          path: ['automations', i, 'id'],
          message: `automazione duplicata: ${a.id}`,
        });
      autoIds.add(a.id);
      if (a.actionId && !actionIds.has(a.actionId))
        ctx.addIssue({
          code: 'custom',
          path: ['automations', i, 'actionId'],
          message: `azione inesistente: ${a.actionId}`,
        });
      if (a.ghlReads && !a.tools.includes('ghl'))
        ctx.addIssue({
          code: 'custom',
          path: ['automations', i, 'ghlReads'],
          message: 'letture di GoHighLevel senza "ghl" tra gli strumenti',
        });
      if (a.perPerson && a.scope !== 'workspace')
        ctx.addIssue({
          code: 'custom',
          path: ['automations', i, 'perPerson'],
          message: 'un lavoro per persona riguarda più clienti: serve "scope": "workspace"',
        });
      if (a.phase1 === 'active' && m.phase1 !== 'active')
        ctx.addIssue({
          code: 'custom',
          path: ['automations', i, 'phase1'],
          message: 'automazione attiva su un agente "coming_soon"',
        });
    }
  });
export type AgentManifest = z.infer<typeof AgentManifest>;
export type AgentManifestInput = z.input<typeof AgentManifest>;

/** Un'automazione si lancia in Fase 1 solo se l'agente e l'automazione sono `active` nel manifest. */
export function isAutomationActive(
  manifest: Pick<AgentManifest, 'phase1'>,
  automation: Pick<AutomationSpec, 'phase1'> | null | undefined,
): boolean {
  return manifest.phase1 === 'active' && automation?.phase1 === 'active';
}

/**
 * Un'azione è attiva in Fase 1 se l'agente è attivo e almeno un'automazione attiva la usa (`actionId`); un'azione
 * che nessuna automazione dichiara segue l'agente. Un'azione usata solo da automazioni "in arrivo" (es. gli SMS di
 * `natasha-romanoff.solleciti-insoluti`) non si lancia, non diventa bozza e non si esegue.
 */
export function isActionActive(
  manifest: Pick<AgentManifest, 'phase1' | 'actions' | 'automations'>,
  actionId: string,
): boolean {
  if (manifest.phase1 !== 'active') return false;
  if (!manifest.actions.some((a) => a.id === actionId)) return false;
  const users = manifest.automations.filter((a) => a.actionId === actionId);
  return users.length === 0 || users.some((a) => a.phase1 === 'active');
}
