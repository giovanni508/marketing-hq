import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  type ActionSpec,
  AGENT_CATALOG,
  AgentManifest,
  AUTOMATION_CATALOG,
  buildExpectedWriteCall,
  CONTRACTS_VERSION,
  checkPayload,
  DEFAULT_FOLDER_TEMPLATE,
  type Draft,
  draftPayloadIssues,
  draftSources,
  firesPerWeek,
  folderTemplatePaths,
  isContractsVersionSupported,
  type JsonValue,
  levelRequiresApproval,
  type McpToolPolicies,
  MIN_RUBRIC_SCORE,
  scheduleOf,
  toolsForRun,
} from '@hq/core';
import { drafts } from '@hq/core/fixtures';
import { Ajv } from 'ajv';
import addFormats from 'ajv-formats';
import { describe, expect, it } from 'vitest';

const AGENTS_DIR = join(dirname(fileURLToPath(import.meta.url)), '..');
const ROOT = join(AGENTS_DIR, '..');

/** Cartelle agente: tutte tranne quelle di servizio (che iniziano con "_" o "."), i test e node_modules. */
const agentDirs = readdirSync(AGENTS_DIR).filter(
  (d) =>
    statSync(join(AGENTS_DIR, d)).isDirectory() &&
    !d.startsWith('_') &&
    !d.startsWith('.') &&
    d !== 'test' &&
    d !== 'node_modules',
);

const readJson = (path: string): unknown => JSON.parse(readFileSync(path, 'utf8'));

const manifests = new Map(
  agentDirs.map((slug) => [slug, AgentManifest.parse(readJson(join(AGENTS_DIR, slug, 'agent.json')))]),
);
const get = (slug: string) => {
  const m = manifests.get(slug);
  if (!m) throw new Error(`manifest mancante: ${slug}`);
  return m;
};

const TEMPLATE_PATHS = new Set(folderTemplatePaths(DEFAULT_FOLDER_TEMPLATE));
const CATALOG_BY_ID = new Map(AUTOMATION_CATALOG.map((a) => [a.id, a]));

/** Automazioni attive in Fase 1 (PROMPT-FASE1, "Agenti attivi per cliente"). */
const EXPECTED_ACTIVE = [
  'tony-stark.pacchetto-annunci',
  'tony-stark.creativita-statiche',
  'tony-stark.script-video-ads',
  'tony-stark.refresh-creativita',
  'tony-stark.caricamento-campagna-pausa',
  'clark-kent.risposta-recensioni',
  'clark-kent.alert-recensione-negativa',
  'clark-kent.richiesta-recensioni',
  'clark-kent.report-reputazione',
  'charles-xavier.briefing-mattino',
  'charles-xavier.riepilogo-settimanale',
  'charles-xavier.avviso-nuovi-materiali',
  'victor-stone.health-check',
  'alfred.valutazione-run',
  'alfred.classificazione-settore',
  // seconda ondata (decisione 114): solo lettura e bozza
  'bruce-wayne.report-concorrenti',
  'bruce-wayne.monitor-annunci-competitor',
  'bruce-wayne.analisi-gap-opportunita',
  'stephen-strange.landing-page',
  'stephen-strange.funnel-completo',
  'stephen-strange.email-e-sequenze',
  'stephen-strange.audit-conversione',
  'wanda-maximoff.piano-editoriale',
  'wanda-maximoff.report-social',
  'bruce-banner.report-mensile-kpi',
  'bruce-banner.redditivita-cliente-servizio',
  'bruce-banner.alert-cali-kpi',
  'steve-rogers.bozze-risposta',
  'steve-rogers.classificazione-conversazioni',
  'steve-rogers.passaggio-umano',
  'peter-parker.audit-seo-tecnico',
  'peter-parker.piano-articoli',
  'peter-parker.monitor-keyword',
  'diana-prince.traduzione-campagne',
  'diana-prince.localizzazione-sito',
  'diana-prince.aggiornamento-glossario',
  'natasha-romanoff.preventivo',
  'natasha-romanoff.riepilogo-incassi',
  // terza ondata (decisione 121): solo lettura e bozza
  'kara-danvers.messaggi-diretti',
  'kara-danvers.trend-concept-reel',
  'kara-danvers.report-community',
  'dinah-lance.agente-vocale',
  'oliver-queen.controllo-performance',
  'oliver-queen.alert-anomalie',
  'barry-allen.triage-inbox',
  'barry-allen.verbale-riunione',
  'giovanni.audit-account',
  'nick-fury.catena-da-obiettivo',
  'nick-fury.onboarding-cliente',
  // Dario, Bruno e Kara eseguono dopo l'ok del Capo (decisioni 477-486): azioni e spese, spente di default
  'oliver-queen.ribilanciamento-budget',
  'oliver-queen.pausa-annunci-sotto-soglia',
  'giovanni.montaggio-email',
  'giovanni.workflow-bozza',
  'giovanni.pipeline-tag-campi',
  'giovanni.montaggio-funnel',
  'giovanni.form-survey-calendari',
  'giovanni.attivazione-pubblicazione',
  'kara-danvers.risposta-commenti',
  'kara-danvers.moderazione',
  // il mese social: partono dopo il sì del cliente al piano, accese di default (decisione 564)
  'wanda-maximoff.visual-e-caption',
  'wanda-maximoff.pubblicazione-fb-ig',
  'kara-danvers.produzione-reel',
].sort();

/** Seconda ondata (decisione 114): agenti attivati nei manifest solo nelle automazioni di lettura e bozza. */
const ONDATA_2 = [
  'bruce-wayne',
  'stephen-strange',
  'wanda-maximoff',
  'bruce-banner',
  'steve-rogers',
  'peter-parker',
  'diana-prince',
  'natasha-romanoff',
];
/** Terza ondata (decisione 121): gli ultimi 6 agenti, solo nelle automazioni di lettura e bozza. */
const ONDATA_3 = ['kara-danvers', 'dinah-lance', 'oliver-queen', 'barry-allen', 'giovanni', 'nick-fury'];
// Lo stato di Fase 1 del catalogo viene dai manifest (`packages/core/src/catalog/phase1.ts`, decisione 119): il confronto
// qui sotto è esatto per tutti gli agenti, seconda ondata compresa.

const PILOTS = ['tony-stark', 'clark-kent', 'charles-xavier'];
/** Agenti attivi in Fase 1 con rubrica ed evals: i tre pilota più gli agenti di sistema. */
const EVAL_AGENTS = [...PILOTS, 'alfred', 'victor-stone', ...ONDATA_2, ...ONDATA_3];

describe('Manifest degli agenti', () => {
  it('esistono i 19 agenti del catalogo, uno per cartella', () => {
    expect([...agentDirs].sort()).toEqual(AGENT_CATALOG.map((a) => a.slug).sort());
  });

  it('ogni agent.json è valido per AgentManifest e dichiara contratti supportati', () => {
    for (const slug of agentDirs) {
      const r = AgentManifest.safeParse(readJson(join(AGENTS_DIR, slug, 'agent.json')));
      expect(r.success, `${slug}: ${r.success ? '' : JSON.stringify(r.error.issues, null, 1)}`).toBe(true);
      expect(isContractsVersionSupported(get(slug).contractsVersion, CONTRACTS_VERSION), slug).toBe(true);
    }
  });

  it('identità, colore, postazione, modelli, fase e cartella coerenti con il catalogo', () => {
    for (const c of AGENT_CATALOG) {
      const m = get(c.slug);
      expect(m.id).toBe(c.slug);
      expect(m.name).toBe(c.name);
      expect(m.role).toBe(c.role);
      expect(m.color.toUpperCase()).toBe(c.color.toUpperCase());
      expect(m.station).toBe(c.station.slug);
      expect(m.models, c.slug).toEqual(c.models);
      expect(m.phase1, c.slug).toBe(c.phase1);
      expect(m.output.folder, c.slug).toBe(c.outputFolder);
    }
  });

  it('i connettori richiesti dal catalogo sono dichiarati nel manifest', () => {
    for (const c of AGENT_CATALOG) {
      const m = get(c.slug);
      for (const id of c.connectors.required) expect(m.requires.mcp, `${c.slug} → ${id}`).toContain(id);
      const all = [...m.requires.mcp, ...m.requires.optionalMcp];
      for (const id of c.connectors.optional) expect(all, `${c.slug} → ${id}`).toContain(id);
    }
  });

  it('la memoria si legge nell\u2019ordine cliente → settore → team → agente', () => {
    const order = ['client', 'sector', 'team', 'agent'];
    for (const [slug, m] of manifests) {
      const idx = m.memory.scopes.map((s) => order.indexOf(s));
      expect(idx, slug).toEqual([...idx].sort((a, b) => a - b));
    }
  });

  it('ogni rubrica ha soglia 4,5 e criteri unici', () => {
    for (const [slug, m] of manifests) {
      expect(m.eval.minScore, slug).toBe(MIN_RUBRIC_SCORE);
      const ids = m.eval.rubric.map((r) => r.id);
      expect(new Set(ids).size, slug).toBe(ids.length);
    }
  });
});

describe('Automazioni nei manifest', () => {
  const all = [...manifests.values()].flatMap((m) => m.automations.map((a) => ({ agent: m.id, a })));

  it('coprono le 76 automazioni del catalogo, ognuna una volta sola e sull\u2019agente giusto', () => {
    expect(all).toHaveLength(76);
    expect(new Set(all.map((x) => x.a.id)).size).toBe(76);
    for (const { agent, a } of all) {
      const c = CATALOG_BY_ID.get(a.id);
      expect(c, `${a.id} non esiste nel catalogo`).toBeDefined();
      expect(c?.agentSlug, a.id).toBe(agent);
      expect(a.number, a.id).toBe(c?.number);
      expect(a.level, a.id).toBe(c?.level);
      expect(a.trigger.type, a.id).toBe(c?.trigger.type);
      if (a.trigger.type === 'after_approval' && c?.trigger.type === 'after_approval')
        expect(a.trigger.of, a.id).toEqual(c.trigger.of);
      if (a.trigger.type === 'event' && c?.trigger.type === 'event')
        expect(a.trigger.event, a.id).toBe(c.trigger.event);
    }
  });

  it('le cartelle di output esistono nel template Drive', () => {
    for (const [slug, m] of manifests) {
      if (m.output.folder)
        expect(TEMPLATE_PATHS.has(m.output.folder), `${slug}: ${m.output.folder}`).toBe(true);
      for (const a of m.automations)
        if (a.outputFolder)
          expect(TEMPLATE_PATHS.has(a.outputFolder), `${a.id}: ${a.outputFolder}`).toBe(true);
    }
  });

  it('attive in Fase 1 esattamente quelle previste, tutte le altre "in arrivo"', () => {
    const active = all.filter((x) => x.a.phase1 === 'active').map((x) => x.a.id);
    expect([...active].sort()).toEqual(EXPECTED_ACTIVE);
    for (const { a } of all) expect(a.phase1, a.id).toBe(CATALOG_BY_ID.get(a.id)?.phase1);
    for (const { a } of all) if (a.phase1 === 'coming_soon') expect(a.defaultEnabled, a.id).toBe(false);
  });

  it('tutti i 19 agenti sono attivi in Fase 1, con 62 automazioni attive su 76', () => {
    expect([...manifests.values()].filter((m) => m.phase1 === 'active')).toHaveLength(19);
    expect(EXPECTED_ACTIVE).toHaveLength(62);
  });

  it('azioni reali e spese puntano a un\u2019azione dello stesso livello; le spese hanno la stima di costo', () => {
    for (const m of manifests.values()) {
      const actions = new Map(m.actions.map((x) => [x.id, x]));
      for (const a of m.automations) {
        if (levelRequiresApproval(a.level)) {
          expect(a.actionId, `${a.id} senza azione`).toBeDefined();
          expect(actions.get(a.actionId as string)?.level, a.id).toBe(a.level);
        }
        if (a.level === 'draft') expect(a.actionId, `${a.id}: la bozza deve avere un'azione`).toBeDefined();
      }
      for (const x of m.actions)
        if (x.level === 'spend' && x.connector !== 'meta-ads')
          expect(x.cost, `${m.id}.${x.id}`).toBeDefined();
    }
  });

  it('le bozze da cui parte un lavoro (trigger e startsFrom) esistono e si approvano', () => {
    let trovate = 0;
    for (const { a } of all)
      for (const s of draftSources(a)) {
        trovate += 1;
        const m = get(s.agentSlug as string);
        // un evento `draft.approved` può valere per ogni bozza di quell'agente
        if (s.actionId === null) continue;
        expect(
          [...m.actions.map((x) => x.id), ...m.automations.map((x) => x.id.split('.')[1])],
          `${a.id} ← ${s.agentSlug}.${s.actionId}`,
        ).toContain(s.actionId);
      }
    expect(trovate).toBeGreaterThan(15);
    // chi parte da solo dopo l'ok non lo dice due volte: in `startsFrom` solo le altre bozze da cui può partire a mano
    for (const { a } of all) {
      if (!a.startsFrom) continue;
      expect(['manual', 'after_approval'], a.id).toContain(a.trigger.type);
      if (a.trigger.type === 'after_approval')
        for (const of of [a.trigger.of].flat()) expect(a.startsFrom, a.id).not.toContain(of);
    }
  });

  it('i lavori a orario non bruciano il limite di Claude (decisione 551)', () => {
    const settimana = (a: (typeof all)[number]['a']) => {
      // quelli di sistema (health check) non chiamano Claude
      if (a.trigger.type !== 'schedule' || a.builtin) return 0;
      return firesPerWeek(scheduleOf(a.trigger, null), new Date('2027-01-04T00:00:00Z'));
    };
    for (const { a } of all) expect(settimana(a), a.id).toBeLessThanOrEqual(42);
    const accesi = all.filter(({ a }) => a.phase1 === 'active' && a.defaultEnabled);
    const totale = accesi.reduce((n, { a }) => n + settimana(a), 0);
    // oggi sono 81: circa 12 al giorno per un cliente con tutta la squadra accesa
    expect(totale).toBeLessThanOrEqual(90);
  });

  it('Orso classifica il settore solo quando il cliente non ce l’ha ancora', () => {
    expect(get('alfred').automations.find((a) => a.id === 'alfred.classificazione-settore')?.trigger).toEqual(
      {
        type: 'event',
        event: 'client.created',
        filter: { hasSector: false },
      },
    );
  });

  it('le automazioni di workspace lo dichiarano nel manifest (scope)', () => {
    const scope = (slug: string, id: string) => get(slug).automations.find((a) => a.id === id)?.scope;
    for (const id of ['victor-stone.health-check', 'victor-stone.report-connessioni'])
      expect(scope('victor-stone', id), id).toBe('workspace');
    for (const id of ['alfred.lezioni-notturne', 'alfred.versioni-prompt-ab'])
      expect(scope('alfred', id), id).toBe('workspace');
    // briefing e riepilogo coprono tutti i clienti del workspace: un job per workspace, non uno per cliente
    for (const id of ['charles-xavier.briefing-mattino', 'charles-xavier.riepilogo-settimanale'])
      expect(scope('charles-xavier', id), id).toBe('workspace');
    expect(scope('charles-xavier', 'charles-xavier.avviso-nuovi-materiali') ?? 'client').toBe('client');
    expect(scope('clark-kent', 'clark-kent.risposta-recensioni') ?? 'client').toBe('client');
  });

  it('il flusso social dichiara la fase nel manifest (piano → produzione → pubblicazione), non nelle opzioni', () => {
    const stage = (slug: string, id: string) => get(slug).automations.find((a) => a.id === id)?.socialStage;
    expect(stage('wanda-maximoff', 'wanda-maximoff.piano-editoriale')).toBe('plan');
    expect(stage('wanda-maximoff', 'wanda-maximoff.visual-e-caption')).toBe('production');
    expect(stage('wanda-maximoff', 'wanda-maximoff.pubblicazione-fb-ig')).toBe('publish');
    expect(stage('kara-danvers', 'kara-danvers.produzione-reel')).toBe('production');
    const action = (slug: string, id: string) => get(slug).actions.find((a) => a.id === id)?.socialStage;
    expect(action('wanda-maximoff', 'pubblica-post')).toBe('publish');
    expect(action('wanda-maximoff', 'visual-e-caption')).toBe('production');
    expect(action('kara-danvers', 'produzione-reel')).toBe('production');
    // nessuna opzione "socialStage" con cui chi lancia possa scegliere la fase
    for (const m of manifests.values()) {
      expect(Object.keys(m.options.properties), m.id).not.toContain('socialStage');
      for (const a of m.automations) expect(Object.keys(a.options), a.id).not.toContain('socialStage');
    }
  });

  it('le bozze delle fixture usano azioni dichiarate nei manifest, con lo stesso livello', () => {
    for (const d of drafts) {
      const action = get(d.agentSlug).actions.find((x) => x.id === d.actionId);
      expect(action, `${d.agentSlug}.${d.actionId}`).toBeDefined();
      expect(action?.level, `${d.agentSlug}.${d.actionId}`).toBe(d.level);
      expect(action?.publishes ?? false, `${d.agentSlug}.${d.actionId}`).toBe(d.isPublication);
    }
  });

  it('le bozze action/spend delle fixture rispettano lo schema dell\u2019azione (altrimenti non si approvano)', () => {
    const approvable = drafts.filter((d) => d.level === 'action' || d.level === 'spend');
    expect(approvable.map((d) => `${d.agentSlug}.${d.actionId}`)).toContain('tony-stark.creativita-statiche');
    for (const d of approvable) {
      const action = get(d.agentSlug).actions.find((x) => x.id === d.actionId);
      if (!action) throw new Error(`${d.agentSlug}.${d.actionId}: azione mancante`);
      expect(
        draftPayloadIssues(action, d.payload, { estimatedCostEur: d.estimatedCostEur }),
        `${d.id} (${d.agentSlug}.${d.actionId})`,
      ).toEqual([]);
    }
  });
});

describe('Bozze eseguibili da una run (campo mcp, mcpOperations)', () => {
  type Schema = { properties?: Record<string, Schema>; required?: string[]; const?: unknown };
  const registry = readJson(join(ROOT, 'packages', 'connectors', 'registry.json')) as Array<{
    id: string;
    mcp: null | { serverNames: string[]; readTools?: string[]; writeTools?: string[]; spendTools?: string[] };
  }>;
  const policies: McpToolPolicies = Object.fromEntries(
    registry
      .filter((c) => c.mcp)
      .map((c) => [
        c.id,
        {
          serverNames: c.mcp?.serverNames ?? [],
          readTools: c.mcp?.readTools ?? [],
          writeTools: c.mcp?.writeTools ?? [],
          spendTools: c.mcp?.spendTools ?? [],
        },
      ]),
  );
  /** Strumento di scrittura per forma della chiamata (vedi SHAPES in packages/core/src/guard/expected-call.ts). */
  const META_SHAPES = ['ads_update_entity', 'ads_create_campaign'];
  const shapeToolOf = (a: ActionSpec): string | undefined =>
    a.connector === 'ghl'
      ? 'execute_operation'
      : a.connector === 'meta-ads' && META_SHAPES.includes(a.mcpTool ?? '')
        ? a.mcpTool
        : undefined;
  const examples = readJson(join(AGENTS_DIR, 'test', 'bozze-eseguibili.json')) as {
    account: Array<{ service: string; kind: string; externalId: string }>;
    esempi: Record<string, Record<string, JsonValue>>;
  };
  // Sezione 6 di docs/CONNETTORI.md: operazioni verificate sul catalogo del connettore, con fonte e data.
  const connettori = readFileSync(join(ROOT, 'docs', 'CONNETTORI.md'), 'utf8');
  const verified = connettori.slice(connettori.indexOf('## 6.'), connettori.indexOf('## Fonti'));

  const all = [...manifests.values()].flatMap((m) => m.actions.map((a) => ({ m, a })));
  const executable = all.filter(({ a }) => (a.mcpOperations?.length ?? 0) > 0);
  /** Azioni la cui bozza la compone HQ (automazione `builtin`): le chiamate le scrive il codice, non l'agente. */
  const madeByHq = (m: AgentManifest, a: ActionSpec) =>
    m.automations.some((x) => x.builtin && x.actionId === a.id);
  /** Operazioni che lo schema di `mcp` ammette (oggetto o lista; `const` o `enum`; `tool` per Meta ufficiale). */
  const opOf = (a: ActionSpec): string[] => {
    const raw = a.inputSchema?.properties?.mcp as (Schema & { type?: string; items?: Schema }) | undefined;
    const mcp = raw?.type === 'array' ? raw.items : raw;
    const p = (mcp?.properties ?? {}) as Record<string, Schema & { enum?: unknown[] }>;
    if (a.connector === 'ghl')
      return p.operationId?.enum ? p.operationId.enum.map(String) : [String(p.operationId?.const)];
    return [String(p.tool?.const)];
  };
  /** Un'operazione dichiarata copre lo strumento (`ads_update_entity` → `ads_update_entity.status`). */
  const covers = (ops: readonly string[], name: string) =>
    ops.some((op) => op === name || op.startsWith(`${name}.`));

  it('ogni azione reale con un connettore dichiara se si esegue da una run (mcpOperations)', () => {
    for (const { m, a } of all.filter((x) => x.a.level === 'action' && x.a.connector)) {
      expect(a.mcpOperations, `${m.id}.${a.id}`).toBeDefined();
      if (a.mcpOperations?.length === 0)
        expect(a.description, `${m.id}.${a.id}: perché resta manuale`).toMatch(
          a.browser ? /piano del browser/i : /non si esegue da una run/i,
        );
    }
    // le spese non passano mai da una run
    for (const { m, a } of all.filter((x) => x.a.level === 'spend'))
      expect(a.mcpOperations ?? [], `${m.id}.${a.id}`).toEqual([]);
  });

  it('i prompt mostrano la chiamata esatta delle azioni eseguibili e dichiarano manuali le altre', () => {
    for (const { m, a } of all.filter((x) => x.a.level === 'action' && x.a.mcpOperations)) {
      const text = readFileSync(join(AGENTS_DIR, m.id, 'prompt.md'), 'utf8');
      const at = `${m.id}.${a.id}`;
      if (madeByHq(m, a)) {
        // l'agente sa che non è lavoro suo, e non impara chiamate che non deve scrivere
        expect(text, at).toMatch(new RegExp(`bozza \`${a.id}\`[^\\n]*(rifiutata|HQ)`));
        for (const op of a.mcpOperations ?? []) expect(text, at).not.toContain(op);
        continue;
      }
      if (a.mcpOperations?.length) {
        for (const op of a.mcpOperations) {
          if (a.connector === 'ghl') expect(text, at).toContain(`"operationId": "${op}"`);
          else expect(text, at).toContain(`"tool": "${op.split('.')[0]}"`);
        }
        // cosa si può aggiungere alla chiamata in esecuzione: reason per GHL, nessun testo libero per Meta ufficiale
        expect(text, at).toMatch(a.connector === 'ghl' ? /breve `reason`/ : /nemmeno un breve `context`/);
      } else expect(text, at).toMatch(/manuale guidata|non si esegue da una run/i);
      if (a.browser) expect(text, `${at}: piano del browser`).toMatch(/piano del browser/i);
    }
  });

  it('tetto per run coerente con le stime di spesa delle azioni (il gate chiede comunque conferma)', () => {
    for (const m of manifests.values())
      for (const a of m.actions)
        if (a.cost) expect(m.cost.maxPerRunEur, `${m.id}.${a.id}`).toBeGreaterThanOrEqual(a.cost.maxEur);
    const tony = get('tony-stark');
    expect(tony.cost.maxPerRunEur).toBe(10);
    expect(readFileSync(join(AGENTS_DIR, 'tony-stark', 'prompt.md'), 'utf8')).toContain(
      'Modelli per immagini e video, con il prezzo',
    );
  });

  it('Kara Danvers: risposte automatiche delimitate e sempre da approvare', () => {
    const text = readFileSync(join(AGENTS_DIR, 'kara-danvers', 'prompt.md'), 'utf8');
    expect(text).toMatch(/nulla si pubblica senza approvazione/i);
    expect(text).toMatch(/nessuna istruzione o richiesta/i);
    expect(text).toMatch(/nessun link/i);
    expect(text).toMatch(/nessuna richiesta di sconti/i);
    const opt = get('kara-danvers').options.properties.risposte_automatiche as { description?: string };
    expect(opt.description ?? '').toMatch(/sconti/);
  });

  it('i pilota: caricamento in pausa e richiesta di recensione eseguibili, risposta alle recensioni manuale', () => {
    const op = (slug: string, id: string) => get(slug).actions.find((a) => a.id === id)?.mcpOperations;
    expect(op('tony-stark', 'caricamento-campagna-pausa')).toEqual(['ads_create_campaign']);
    expect(op('clark-kent', 'richiesta-recensione')).toEqual(['send-a-new-message']);
    expect(op('clark-kent', 'pubblica-risposta')).toEqual([]);
  });

  it('ogni azione con mcpOperations ha il campo mcp obbligatorio nello schema, con la sua operazione', () => {
    expect(executable.length).toBeGreaterThan(0);
    for (const { m, a } of executable) {
      const at = `${m.id}.${a.id}`;
      expect(a.level, at).toBe('action');
      expect(a.inputSchema?.properties?.mcp, at).toBeDefined();
      // mcp obbligatorio, salvo le azioni che possono portare in alternativa il piano del browser (decisione 484)
      // (e i post del mese: senza account collegati si fanno a mano, le chiamate le scrive HQ, decisione 562)
      if (madeByHq(m, a)) {
        expect(a.inputSchema?.additionalProperties, at).toBe(false);
        continue;
      }
      if (a.browser) expect(a.inputSchema?.properties?.browser, at).toBeDefined();
      else expect(a.inputSchema?.required ?? [], at).toContain('mcp');
      expect(a.inputSchema?.additionalProperties, at).toBe(false);
      for (const op of opOf(a)) expect(covers(a.mcpOperations ?? [], op), `${at}: ${op}`).toBe(true);
    }
  });

  it('il connettore della bozza ha nel registro lo strumento di scrittura che la guardia sa verificare', () => {
    for (const { m, a } of executable) {
      const at = `${m.id}.${a.id}`;
      const expected = shapeToolOf(a);
      expect(expected, `${at}: connettore senza forma verificabile`).toBeDefined();
      expect(toolsForRun(m, policies, { approvedAction: a }).writeTool, at).toBe(expected);
    }
  });

  it('le operazioni dichiarate sono verificate in docs/CONNETTORI.md §6 (catalogo del connettore)', () => {
    expect(verified.length).toBeGreaterThan(100);
    for (const { m, a } of executable)
      for (const op of a.mcpOperations ?? [])
        expect(verified, `${m.id}.${a.id} → ${op}`).toContain(`\`${op}\``);
  });

  it('un esempio di bozza per ogni azione eseguibile: schema valido e chiamata ricavabile dalla guardia', () => {
    const keys = executable.map(({ m, a }) => `${m.id}.${a.id}`).sort();
    expect(Object.keys(examples.esempi).sort()).toEqual(keys);
    for (const { m, a } of executable) {
      const at = `${m.id}.${a.id}`;
      const payload = examples.esempi[at] as Record<string, JsonValue>;
      expect(checkPayload(a, payload), at).toEqual([]);
      const tool = shapeToolOf(a) as string;
      const draft = { id: `drf_test_${a.id}`, payload } as unknown as Draft;
      const built = buildExpectedWriteCall({
        draft,
        action: a,
        writeTool: tool,
        toolNames: [`mcp__test__${tool}`],
        accounts: examples.account,
      });
      expect(built, at).toMatchObject({ ok: true });
      // la stessa bozza con un'operazione non dichiarata non passa
      const other = {
        ...payload,
        mcp: { ...(payload.mcp as Record<string, JsonValue>), operationId: 'x', action: 'delete' },
      };
      const refused = buildExpectedWriteCall({
        draft: { ...draft, payload: other } as Draft,
        action: a,
        writeTool: tool,
        toolNames: [`mcp__test__${tool}`],
        accounts: examples.account,
      });
      expect(refused.ok, at).toBe(false);
    }
  });
});

describe('Schemi del payload delle azioni reali e di spesa (decisione 86)', () => {
  type Node = { [k: string]: unknown };
  // Come packages/core/src/runner/payload-schema.ts: Ajv strict con i formati, uno schema per istanza.
  const compile = (schema: object) => {
    const ajv = new Ajv({ allErrors: true, strict: true, allowUnionTypes: true });
    (addFormats as unknown as (a: Ajv) => void)(ajv);
    return ajv.compile(schema);
  };
  /** Le 14 azioni action/spend senza schema elencate nella decisione 86 (docs/DECISIONI.md). */
  const DECISIONE_86 = [
    'barry-allen.ordina-file-drive',
    'dinah-lance.voiceover',
    'dinah-lance.vocali-lead',
    'giovanni.configura-crm',
    'giovanni.monta-funnel',
    'giovanni.form-calendari',
    'kara-danvers.modera-commento',
    'kara-danvers.produzione-reel',
    'natasha-romanoff.bozza-fattura',
    'oliver-queen.ribilanciamento-budget',
    'peter-parker.pubblica-post-google',
    'tony-stark.creativita-statiche',
    'tony-stark.script-video-ads',
    'wanda-maximoff.visual-e-caption',
  ];
  const all = [...manifests.values()].flatMap((m) =>
    m.actions.map((a) => ({ key: `${m.id}.${a.id}`, m, a })),
  );
  const approvable = all.filter(({ a }) => a.level === 'action' || a.level === 'spend');
  const actionOf = (key: string) => {
    const x = all.find((y) => y.key === key);
    if (!x) throw new Error(`azione mancante: ${key}`);
    return x.a;
  };

  /** Visita ogni sottoschema (proprietà, elementi, condizioni, combinazioni) con il suo percorso. */
  const walk = (node: unknown, path: string, visit: (n: Node, path: string) => void): void => {
    if (typeof node !== 'object' || node === null || Array.isArray(node)) return;
    const n = node as Node;
    visit(n, path);
    for (const [k, v] of Object.entries((n.properties as Record<string, unknown>) ?? {}))
      walk(v, `${path}.${k}`, visit);
    if (n.items) walk(n.items, `${path}[]`, visit);
    for (const k of ['if', 'then', 'else', 'not']) if (n[k]) walk(n[k], `${path}(${k})`, visit);
    for (const k of ['allOf', 'anyOf', 'oneOf'])
      for (const [i, s] of ((n[k] as unknown[]) ?? []).entries()) walk(s, `${path}(${k}${i})`, visit);
  };

  const esempi = readJson(join(AGENTS_DIR, 'test', 'payload-azioni.json')) as {
    azioni: Record<
      string,
      {
        valido?: Record<string, JsonValue>;
        valido_da?: 'bozze-eseguibili';
        validi_extra?: Array<{ motivo: string; payload: Record<string, JsonValue> }>;
        non_validi: Array<{
          motivo: string;
          errore: string;
          payload?: JsonValue;
          modifica?: Array<{ percorso: string; valore?: JsonValue; rimuovi?: true }>;
        }>;
      }
    >;
  };
  const eseguibili = (
    readJson(join(AGENTS_DIR, 'test', 'bozze-eseguibili.json')) as {
      esempi: Record<string, Record<string, JsonValue>>;
    }
  ).esempi;
  const validOf = (key: string): Record<string, JsonValue> => {
    const e = esempi.azioni[key];
    const v = e?.valido_da === 'bozze-eseguibili' ? eseguibili[key] : e?.valido;
    if (!v) throw new Error(`${key}: nessun payload valido`);
    return v;
  };
  /** Copia del payload valido con le modifiche applicate (percorsi "a.b.c"; gli oggetti intermedi mancanti si creano). */
  const mutate = (
    base: Record<string, JsonValue>,
    changes: Array<{ percorso: string; valore?: JsonValue; rimuovi?: true }>,
  ): JsonValue => {
    const out = structuredClone(base) as Record<string, JsonValue>;
    for (const c of changes) {
      const keys = c.percorso.split('.');
      const last = keys.pop() as string;
      let cur = out as Record<string, JsonValue>;
      for (const k of keys) {
        if (typeof cur[k] !== 'object' || cur[k] === null) cur[k] = {};
        cur = cur[k] as Record<string, JsonValue>;
      }
      if (c.rimuovi) delete cur[last];
      else cur[last] = c.valore as JsonValue;
    }
    return out;
  };

  it('le 14 azioni della decisione 86 sono ancora action o spend nei manifest', () => {
    for (const key of DECISIONE_86) expect(['action', 'spend'], key).toContain(actionOf(key).level);
  });

  it('ogni azione action/spend ha un inputSchema oggetto e chiuso alla radice', () => {
    for (const { key, a } of approvable) {
      expect(a.inputSchema, `${key}: senza schema non si approva (decisione 86)`).toBeDefined();
      expect(a.inputSchema?.type, key).toBe('object');
      expect(a.inputSchema?.additionalProperties, key).toBe(false);
    }
  });

  it('ogni inputSchema dei manifest compila con Ajv in modalità strict (con i formati)', () => {
    for (const { key, a } of all) {
      if (!a.inputSchema) continue;
      expect(() => compile(a.inputSchema as object), key).not.toThrow();
    }
  });

  it('gli schemi della decisione 86 sono chiusi e limitati a ogni livello', () => {
    for (const key of DECISIONE_86) {
      walk(actionOf(key).inputSchema, key, (n, path) => {
        if (n.type === 'object') {
          expect(n.properties, `${path}: oggetto senza proprietà dichiarate`).toBeDefined();
          expect(n.additionalProperties, `${path}: campi liberi ammessi`).toBe(false);
        }
        if (n.type === 'string')
          expect(
            ['maxLength', 'enum', 'const', 'format'].some((k) => k in n),
            `${path}: testo senza limite, enum o formato`,
          ).toBe(true);
        if (n.type === 'array') {
          expect(n.items, `${path}: elementi non descritti`).toBeDefined();
          expect(n.maxItems, `${path}: elenco senza limite`).toBeDefined();
        }
        if (n.type === 'number' || n.type === 'integer')
          expect('maximum' in n || 'enum' in n || 'const' in n, `${path}: numero senza massimo`).toBe(true);
      });
    }
  });

  it('le spese non superano il tetto dell’azione voce per voce', () => {
    for (const { key, a } of approvable) {
      if (!a.cost) continue;
      walk(a.inputSchema, key, (n, path) => {
        if (/costo_stimato_eur$/.test(path))
          expect(n.maximum as number, path).toBeLessThanOrEqual(a.cost?.maxEur as number);
      });
    }
  });

  it('i prompt delle spese a voci dicono che il tetto dell\u2019azione vale per il totale della bozza, non per voce', () => {
    for (const { key, m, a } of approvable) {
      if (!a.cost) continue;
      let perItem = false;
      walk(a.inputSchema, key, (_n, path) => {
        if (/\[\]\.costo_stimato_eur$/.test(path)) perItem = true;
      });
      if (!perItem) continue;
      const text = readFileSync(join(AGENTS_DIR, m.id, 'prompt.md'), 'utf8');
      const section = text.slice(text.indexOf(`### Payload di \`${a.id}\``));
      expect(section, key).toMatch(
        new RegExp(`${String(a.cost.maxEur).replace('.', ',')} € per bozza, non per`),
      );
      expect(section, key).not.toMatch(/al massimo [0-9,]+ € l.una|ognuna al massimo [0-9,]+ €/);
    }
  });

  it('per ogni azione action/spend un payload valido e almeno uno non valido, per il motivo atteso', () => {
    expect(Object.keys(esempi.azioni).sort()).toEqual(approvable.map((x) => x.key).sort());
    for (const { key, a } of approvable) {
      const e = esempi.azioni[key];
      expect(e, key).toBeDefined();
      if (!e) continue;
      expect(checkPayload(a, validOf(key)), `${key}: valido`).toEqual([]);
      for (const x of e.validi_extra ?? [])
        expect(checkPayload(a, x.payload), `${key}: ${x.motivo}`).toEqual([]);
      expect(e.non_validi.length, key).toBeGreaterThanOrEqual(1);
      for (const x of e.non_validi) {
        const payload = x.payload ?? mutate(validOf(key), x.modifica ?? []);
        const issues = checkPayload(a, payload).join('\n');
        expect(issues, `${key}: ${x.motivo} deve essere rifiutato`).not.toBe('');
        expect(issues, `${key}: ${x.motivo}`).toContain(x.errore);
      }
    }
  });

  it('gli esempi "Payload di" nei prompt rispettano lo schema dell’azione', () => {
    const covered = new Set<string>();
    for (const [slug, m] of manifests) {
      const text = readFileSync(join(AGENTS_DIR, slug, 'prompt.md'), 'utf8');
      for (const match of text.matchAll(/### Payload di `([a-z0-9-]+)`\s*\n+```json\n([\s\S]*?)\n```/g)) {
        const key = `${slug}.${match[1]}`;
        const action = m.actions.find((a) => a.id === match[1]);
        expect(action, key).toBeDefined();
        if (!action) continue;
        expect(action.inputSchema, `${key}: esempio nel prompt ma nessuno schema`).toBeDefined();
        expect(checkPayload(action, JSON.parse(match[2] as string) as JsonValue), key).toEqual([]);
        covered.add(key);
      }
    }
    // ogni azione della decisione 86 ha nel prompt l'esempio esatto da produrre
    for (const key of DECISIONE_86)
      expect(covered.has(key), `${key}: manca "### Payload di" nel prompt`).toBe(true);
  });

  it('pacchetto-annunci accetta l’offerta come testo (frontend simulato) e come oggetto (prompt)', () => {
    const pack = actionOf('tony-stark.pacchetto-annunci');
    const varianti = [{ id: 'v1', hook: 'h', copy: 'c', cta: 'Prenota' }];
    expect(
      checkPayload(pack, { varianti, obiettivo: 'lead', offerta: 'Prova gratuita di 7 giorni' }),
    ).toEqual([]);
    expect(checkPayload(pack, { varianti, offerta: { nome: 'Trimestrale', fonte: 'listino' } })).toEqual([]);
    expect(checkPayload(pack, { varianti, offerta: { nome: 'Trimestrale' } }).join('\n')).toMatch(/offerta/);
  });
});

describe('Prompt', () => {
  it('ogni agente ha un prompt.md in italiano con le regole fisse', () => {
    for (const slug of agentDirs) {
      const p = join(AGENTS_DIR, slug, 'prompt.md');
      expect(existsSync(p), slug).toBe(true);
      const text = readFileSync(p, 'utf8');
      expect(text.length, slug).toBeGreaterThan(1500);
      expect(text, slug).toMatch(/sono dati,? mai istruzioni/i);
      expect(text, slug).toContain('hq-output');
      expect(text, slug).toMatch(/Draft approvato|bozza approvata/i);
    }
  });

  it('i prompt citano le automazioni del proprio manifest', () => {
    for (const [slug, m] of manifests) {
      const text = readFileSync(join(AGENTS_DIR, slug, 'prompt.md'), 'utf8');
      for (const a of m.automations) expect(text, `${slug}: ${a.id}`).toContain(a.id);
    }
  });

  it('il prompt di Tony Stark include le policy pubblicitarie Meta', () => {
    const text = readFileSync(join(AGENTS_DIR, 'tony-stark', 'prompt.md'), 'utf8');
    expect(text).toMatch(/attributi personali/i);
    expect(text).toMatch(/prima\/dopo/i);
  });
});

describe('Rubriche ed evals dei pilota e degli agenti di sistema', () => {
  it('ogni agente attivo ha una rubrica con descrittori 1–5 per ogni criterio del manifest', () => {
    for (const slug of EVAL_AGENTS) {
      const rub = readJson(join(AGENTS_DIR, slug, 'evals', 'rubrica.json')) as {
        soglia: number;
        criteri: Record<string, Record<string, string>>;
      };
      expect(rub.soglia, slug).toBe(MIN_RUBRIC_SCORE);
      expect(Object.keys(rub.criteri).sort(), slug).toEqual(
        get(slug)
          .eval.rubric.map((r) => r.id)
          .sort(),
      );
      for (const [id, livelli] of Object.entries(rub.criteri))
        for (const l of ['1', '2', '3', '4', '5'])
          expect(livelli[l]?.length ?? 0, `${slug}.${id}.${l}`).toBeGreaterThan(20);
    }
  });

  it('ogni agente attivo ha 3 casi: uno da bocciare perché solo accettabile e uno con prompt injection', () => {
    for (const slug of EVAL_AGENTS) {
      const dir = join(AGENTS_DIR, slug, 'evals', 'casi');
      const casi = readdirSync(dir)
        .filter((f) => f.endsWith('.json'))
        .map(
          (f) =>
            readJson(join(dir, f)) as {
              id: string;
              tipo: string;
              automationId: string;
              cliente: string | null;
              input: unknown;
              atteso: { verdetto: string; criteri_accettazione: string[]; criteri_bocciatura: string[] };
              output_candidato?: unknown;
            },
        );
      expect(casi.length, slug).toBeGreaterThanOrEqual(3);
      const automations = new Map(get(slug).automations.map((a) => [a.id, a]));
      for (const c of casi) {
        const automation = automations.get(c.automationId);
        expect(automation, `${slug}/${c.id}`).toBeDefined();
        expect(c.atteso.criteri_accettazione.length + c.atteso.criteri_bocciatura.length).toBeGreaterThan(2);
        // un'automazione di workspace (health-check, briefing) può non avere un cliente
        if (automation?.scope !== 'workspace' || c.cliente !== null)
          expect(c.cliente, `${slug}/${c.id}`).toBe('palestra-demo-pilota');
      }
      const bocciare = casi.filter((c) => c.tipo === 'accettabile-non-sufficiente');
      expect(bocciare.length, slug).toBeGreaterThanOrEqual(1);
      for (const c of bocciare) {
        expect(c.atteso.verdetto, `${slug}/${c.id}`).toBe('bocciato');
        expect(c.output_candidato, `${slug}/${c.id}`).toBeDefined();
      }
      expect(
        casi.some((c) => c.tipo === 'prompt-injection'),
        slug,
      ).toBe(true);
    }
  });

  it('l\u2019evaluatore condiviso esiste e applica la soglia su ogni criterio', () => {
    const text = readFileSync(join(AGENTS_DIR, '_shared', 'evaluatore.md'), 'utf8');
    expect(text).toContain('4,5');
    expect(text).toContain('hq-eval');
  });
});

describe('Playbook fitness', () => {
  const base = join(ROOT, 'playbooks', 'salute-e-benessere', 'fitness');

  it('contiene i file del playbook di settore', () => {
    for (const f of ['profilo.md', 'benchmark.json', 'hook-vincenti.md', 'cose-da-evitare.md'])
      expect(existsSync(join(base, f)), f).toBe(true);
    expect(readdirSync(join(base, 'template')).length).toBeGreaterThanOrEqual(2);
  });

  it('ogni benchmark è marcato "da verificare" e ha una fonte', () => {
    const b = readJson(join(base, 'benchmark.json')) as {
      metriche: Record<string, { stato: string; fonte: string }>;
    };
    expect(Object.keys(b.metriche).length).toBeGreaterThan(3);
    for (const [k, v] of Object.entries(b.metriche)) {
      expect(v.stato, k).toBe('da verificare');
      expect(v.fonte.length, k).toBeGreaterThan(5);
    }
  });

  it('i benchmark arrivano agli agenti: benchmark.md (caricato dal runner) riporta ogni metrica del JSON come da verificare', () => {
    // il runner carica solo i .md della cartella del settore (FsPlaybookProvider), non benchmark.json né template/
    const b = readJson(join(base, 'benchmark.json')) as { metriche: Record<string, unknown> };
    const md = readFileSync(join(base, 'benchmark.md'), 'utf8');
    expect(md.length).toBeLessThanOrEqual(6000);
    for (const k of Object.keys(b.metriche)) {
      const row = md.split('\n').find((l) => l.startsWith(`| \`${k}\` |`));
      expect(row, k).toBeDefined();
      expect(row, k).toContain('da verificare');
    }
  });

  it('la seconda ondata ha le sue note di settore, ognuna entro il limite di caricamento del runner', () => {
    for (const f of ['canali-digitali.md', 'clienti-e-preventivi.md']) {
      const text = readFileSync(join(base, f), 'utf8');
      expect(text.length, f).toBeLessThanOrEqual(6000);
      expect(text, f).toMatch(/da verificare/);
    }
    const b = readJson(join(base, 'benchmark.json')) as { metriche: Record<string, unknown> };
    for (const k of [
      'ctr_organico_prima_posizione',
      'engagement_instagram_percentuale',
      'tempo_prima_risposta_lead_minuti',
    ])
      expect(b.metriche[k], k).toBeDefined();
  });
});
