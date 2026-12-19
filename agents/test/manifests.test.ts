import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  AGENT_CATALOG,
  AgentManifest,
  AUTOMATION_CATALOG,
  CONTRACTS_VERSION,
  DEFAULT_FOLDER_TEMPLATE,
  folderTemplatePaths,
  isContractsVersionSupported,
  levelRequiresApproval,
  MIN_RUBRIC_SCORE,
} from '@hq/core';
import { drafts } from '@hq/core/fixtures';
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
].sort();

const PILOTS = ['tony-stark', 'clark-kent', 'charles-xavier'];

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
        expect(a.trigger.of, a.id).toBe(c.trigger.of);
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

describe('Rubriche ed evals dei pilota', () => {
  it('ogni pilota ha una rubrica con descrittori 1–5 per ogni criterio del manifest', () => {
    for (const slug of PILOTS) {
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

  it('ogni pilota ha 3 casi: uno da bocciare perché solo accettabile e uno con prompt injection', () => {
    for (const slug of PILOTS) {
      const dir = join(AGENTS_DIR, slug, 'evals', 'casi');
      const casi = readdirSync(dir)
        .filter((f) => f.endsWith('.json'))
        .map(
          (f) =>
            readJson(join(dir, f)) as {
              id: string;
              tipo: string;
              automationId: string;
              cliente: string;
              input: unknown;
              atteso: { verdetto: string; criteri_accettazione: string[]; criteri_bocciatura: string[] };
              output_candidato?: unknown;
            },
        );
      expect(casi.length, slug).toBeGreaterThanOrEqual(3);
      const automations = new Set(get(slug).automations.map((a) => a.id));
      for (const c of casi) {
        expect(automations.has(c.automationId), `${slug}/${c.id}`).toBe(true);
        expect(c.cliente, `${slug}/${c.id}`).toBe('palestra-demo-pilota');
        expect(c.atteso.criteri_accettazione.length + c.atteso.criteri_bocciatura.length).toBeGreaterThan(2);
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
});
