import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { AgentRepository, HqStore, PromptVersionRow } from '../src/index.ts';
import {
  AgentRegistry,
  allowedToolsFor,
  loadManifests,
  renderClaudeAgentFile,
  sha256,
} from '../src/index.ts';

const FIXTURES = fileURLToPath(new URL('./fixtures/agents', import.meta.url));
const WS = '00000000-0000-4000-8000-000000000002';

/** Repository degli agenti in memoria: basta a provare la logica del registry senza database. */
function memoryAgents(): AgentRepository & { versions: PromptVersionRow[]; activeId: Map<string, string> } {
  const versions: PromptVersionRow[] = [];
  const activeId = new Map<string, string>();
  const installed = new Set<string>();
  let n = 0;
  return {
    versions,
    activeId,
    async upsertFromManifest(workspaceId, m) {
      installed.add(m.id);
      return {
        workspaceId,
        slug: m.id,
        version: m.version,
        phase1: m.phase1,
        enabled: true,
        activePromptVersionId: activeId.get(m.id) ?? null,
      };
    },
    async list() {
      return [];
    },
    async get(workspaceId, slug) {
      return installed.has(slug)
        ? {
            workspaceId,
            slug,
            version: '1',
            phase1: 'active',
            enabled: true,
            activePromptVersionId: activeId.get(slug) ?? null,
          }
        : null;
    },
    async getActivePrompt(_w, slug) {
      return versions.find((v) => v.id === activeId.get(slug)) ?? null;
    },
    async listPromptVersions(_w, slug) {
      return versions.filter((v) => v.agentSlug === slug);
    },
    async activatePromptVersion(_w, slug, id) {
      activeId.set(slug, id);
    },
    async addPromptVersion(i) {
      const row: PromptVersionRow = {
        id: `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`,
        workspaceId: i.workspaceId,
        agentSlug: i.agentSlug,
        version: versions.filter((v) => v.agentSlug === i.agentSlug).length + 1,
        body: i.body,
        origin: i.origin,
        createdAt: new Date().toISOString(),
      };
      versions.push(row);
      activeId.set(i.agentSlug, row.id);
      return row;
    },
    async getWorkspaceOptions() {
      return null;
    },
    async setWorkspaceOptions() {},
  };
}

function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'hq-registry-'));
  const agentsDir = join(dir, 'agents');
  cpSync(FIXTURES, agentsDir, { recursive: true });
  const claudeDir = join(dir, '.claude', 'agents');
  const agents = memoryAgents();
  const registry = new AgentRegistry({
    store: { agents } as unknown as HqStore,
    agentsDir,
    claudeAgentsDir: claudeDir,
    mcpServerNames: { ghl: ['ghl', 'crm'] },
  });
  return { dir, agentsDir, claudeDir, agents, registry };
}

describe('manifest', () => {
  it('legge e valida i manifest di esempio', () => {
    const { agents, problems } = loadManifests(FIXTURES);
    expect(problems).toEqual([]);
    expect(agents.map((a) => a.manifest.id)).toEqual(['clark-kent', 'tony-stark']);
    expect(agents[0]?.prompt).toContain('Clark Kent');
  });

  it('segnala manifest non validi, id diverso dalla cartella, prompt mancante, senza bloccare gli altri', () => {
    const { agentsDir } = setup();
    mkdirSync(join(agentsDir, 'rotto'));
    writeFileSync(join(agentsDir, 'rotto', 'agent.json'), '{ non json');
    mkdirSync(join(agentsDir, 'incompleto'));
    writeFileSync(join(agentsDir, 'incompleto', 'agent.json'), JSON.stringify({ id: 'incompleto' }));
    cpSync(join(agentsDir, 'clark-kent'), join(agentsDir, 'altro-nome'), { recursive: true });
    mkdirSync(join(agentsDir, 'senza-prompt'));
    const m = JSON.parse(readFileSync(join(agentsDir, 'clark-kent', 'agent.json'), 'utf8'));
    writeFileSync(
      join(agentsDir, 'senza-prompt', 'agent.json'),
      JSON.stringify({ ...m, id: 'senza-prompt', automations: [] }),
    );
    const { agents, problems } = loadManifests(agentsDir);
    expect(agents.map((a) => a.manifest.id)).toEqual(['clark-kent', 'tony-stark']);
    const msgs = problems.map((p) => p.message).join('\n');
    expect(msgs).toContain('non è JSON valido');
    expect(msgs).toContain('manifest non valido');
    expect(msgs).toContain('non coincide con la cartella');
    expect(msgs).toContain('manca prompt.md');
  });

  it('legge i descrittori dei livelli di evals/rubrica.json; senza file nessuna rubrica, file sbagliato segnalato', () => {
    const { agentsDir } = setup();
    expect(loadManifests(agentsDir).agents[0]?.rubric).toBeUndefined();
    const m = JSON.parse(readFileSync(join(agentsDir, 'clark-kent', 'agent.json'), 'utf8')) as {
      eval: { rubric: Array<{ id: string }> };
    };
    const criteri = Object.fromEntries(
      m.eval.rubric.map((c) => [c.id, { '1': `pessimo ${c.id}`, '5': `eccellente ${c.id}` }]),
    );
    mkdirSync(join(agentsDir, 'clark-kent', 'evals'));
    const file = join(agentsDir, 'clark-kent', 'evals', 'rubrica.json');
    writeFileSync(file, JSON.stringify({ agente: 'clark-kent', soglia: 4.5, nota: 'nota', criteri }));
    const loaded = loadManifests(agentsDir);
    expect(loaded.problems).toEqual([]);
    const first = m.eval.rubric[0]?.id as string;
    expect(loaded.agents[0]?.rubric?.criteri[first]?.['5']).toBe(`eccellente ${first}`);
    expect(loaded.agents[0]?.rubric?.nota).toBe('nota');

    const { [first]: _tolto, ...meno } = criteri;
    writeFileSync(file, JSON.stringify({ agente: 'clark-kent', soglia: 4.5, criteri: meno }));
    const wrong = loadManifests(agentsDir);
    expect(wrong.agents.map((a) => a.manifest.id)).toContain('clark-kent');
    expect(wrong.agents[0]?.rubric).toBeUndefined();
    expect(wrong.problems.map((x) => x.message).join('\n')).toMatch(/rubrica\.json: criteri/);
  });

  it('una cartella agents inesistente non è un errore', () => {
    expect(loadManifests(join(tmpdir(), 'non-esiste-hq'))).toEqual({ agents: [], problems: [] });
  });
});

describe('file per Claude Code', () => {
  it('frontmatter con nome, descrizione, modello di default e strumenti consentiti', () => {
    const { agents } = loadManifests(FIXTURES);
    const clark = agents[0]!;
    const md = renderClaudeAgentFile(clark.manifest, clark.prompt, { ghl: ['ghl', 'crm'] });
    const front = /^---\n([\s\S]*?)\n---/.exec(md)?.[1] ?? '';
    expect(front).toContain('name: clark-kent');
    expect(front).toContain('model: sonnet');
    expect(front).toContain('description: "Clark Kent: Recensioni e reputazione');
    expect(front).toMatch(/^tools: Read, Grep, Glob$/m);
    expect(md).toContain('Sei Clark Kent');
    expect(md).not.toMatch(/Bash|Write|Edit/);
  });

  it('allowedTools: mai un intero server MCP, solo gli strumenti di sola lettura elencati', () => {
    const { agents } = loadManifests(FIXTURES);
    const clark = agents[0]!.manifest;
    // senza elenco: nessuno strumento MCP (si fallisce chiusi)
    const closed = allowedToolsFor(clark, { ghl: ['ghl', 'crm'] });
    expect(closed.filter((t) => t.startsWith('mcp__'))).toEqual([]);
    // con elenco: solo quegli strumenti, su ogni nome del server; i nomi con caratteri jolly si scartano
    const open = allowedToolsFor(
      clark,
      { ghl: ['ghl', 'crm'] },
      { ghl: ['list_reviews', 'get_location', '*'] },
    );
    expect(open).toEqual(
      expect.arrayContaining([
        'mcp__ghl__list_reviews',
        'mcp__ghl__get_location',
        'mcp__crm__list_reviews',
        'mcp__crm__get_location',
      ]),
    );
    expect(open).not.toContain('mcp__ghl');
    expect(open).not.toContain('mcp__ghl__*');
    const md = renderClaudeAgentFile(clark, agents[0]!.prompt, { ghl: ['ghl'] }, { ghl: ['list_reviews'] });
    expect(md).toContain('mcp__ghl__list_reviews');
    expect(md).not.toMatch(/mcp__ghl[,\n]/);
  });

  it('allowedTools: ricerca web solo se serve', () => {
    const { agents } = loadManifests(FIXTURES);
    expect(allowedToolsFor(agents[0]!.manifest)).not.toContain('WebSearch');
    const withWeb = { ...agents[0]!.manifest, requires: { mcp: ['web'], optionalMcp: [] } };
    expect(allowedToolsFor(withWeb)).toEqual(expect.arrayContaining(['WebSearch', 'WebFetch']));
  });
});

describe('registry: sincronizzazione e versioni del prompt', () => {
  it('genera i file e registra la prima versione del prompt', async () => {
    const { registry, claudeDir, agents } = setup();
    const report = await registry.sync(WS);
    expect(report.problems).toEqual([]);
    expect(
      report.agents.map((a) => [a.slug, a.promptVersion, a.newPromptVersion, a.claudeFileWritten]),
    ).toEqual([
      ['clark-kent', 1, true, true],
      ['tony-stark', 1, true, true],
    ]);
    expect(existsSync(join(claudeDir, 'clark-kent.md'))).toBe(true);
    expect(agents.versions).toHaveLength(2);
  });

  it('una nuova versione solo se il testo del prompt cambia (hash)', async () => {
    const { registry, agentsDir, agents } = setup();
    await registry.sync(WS);
    const again = await registry.sync(WS);
    expect(again.agents.every((a) => !a.newPromptVersion && !a.claudeFileWritten)).toBe(true);
    expect(agents.versions).toHaveLength(2);

    writeFileSync(join(agentsDir, 'clark-kent', 'prompt.md'), '# Clark Kent\n\nNuova versione del prompt.\n');
    const changed = await registry.sync(WS);
    const clark = changed.agents.find((a) => a.slug === 'clark-kent')!;
    expect(clark).toMatchObject({ promptVersion: 2, newPromptVersion: true, claudeFileWritten: true });
    expect(agents.versions.filter((v) => v.agentSlug === 'clark-kent')).toHaveLength(2);

    // Solo spazi finali: stesso testo, nessuna nuova versione.
    writeFileSync(
      join(agentsDir, 'clark-kent', 'prompt.md'),
      '# Clark Kent\n\nNuova versione del prompt.\n\n\n',
    );
    const same = await registry.sync(WS);
    expect(same.agents.find((a) => a.slug === 'clark-kent')?.newPromptVersion).toBe(false);
  });

  it('non sovrascrive una versione attiva promossa da Alfred se il file non è cambiato', async () => {
    const { registry, agents } = setup();
    await registry.sync(WS);
    const alfred = await agents.addPromptVersion({
      workspaceId: WS,
      agentSlug: 'clark-kent',
      body: 'Prompt migliorato da Alfred',
      origin: 'proposed',
    });
    await registry.sync(WS);
    expect(agents.activeId.get('clark-kent')).toBe(alfred.id);
  });

  it('sha256 è stabile', () => {
    expect(sha256('a')).toBe('ca978112ca1bbdcafac231b39a23dc4da786eff8147c4e72b9807785afee48bb');
  });
});

describe('file .claude/agents con gli strumenti del registro connettori', () => {
  it('solo letture MCP nel frontmatter, mai lo strumento che scrive', () => {
    const { agents } = loadManifests(FIXTURES);
    const clark = agents.find((a) => a.manifest.id === 'clark-kent')!;
    const text = renderClaudeAgentFile(
      clark.manifest,
      clark.prompt,
      {},
      {},
      {
        ghl: {
          serverNames: ['ghl'],
          readTools: ['list_locations', 'describe_operation'],
          writeTools: ['execute_operation'],
        },
      },
    );
    const tools = /^tools: (.*)$/m.exec(text)?.[1] ?? '';
    expect(tools).toContain('mcp__ghl__describe_operation');
    expect(tools).not.toContain('execute_operation');
  });
});

describe('playbook: layout playbooks/<settore>/<sottosettore>/', () => {
  it('trova il playbook del sottosettore dentro la cartella del settore', async () => {
    const { FsPlaybookProvider } = await import('../src/index.ts');
    const dir = mkdtempSync(join(tmpdir(), 'hq-pb-'));
    mkdirSync(join(dir, 'salute-e-benessere', 'fitness'), { recursive: true });
    writeFileSync(join(dir, 'salute-e-benessere', 'fitness', 'profilo.md'), '# Fitness');
    writeFileSync(join(dir, 'salute-e-benessere', 'settore.md'), '# Settore');
    const p = new FsPlaybookProvider(dir);
    expect((await p.load('fitness')).map((f) => f.name)).toEqual(['profilo.md']);
    expect((await p.load('salute-e-benessere')).map((f) => f.name)).toEqual(['settore.md']);
    expect(await p.load('..')).toEqual([]);
  });

  it('il playbook del repository sta sotto lo slug del settore della tassonomia', () => {
    const root = fileURLToPath(new URL('../../../playbooks/', import.meta.url));
    expect(existsSync(join(root, 'salute-e-benessere', 'fitness', 'profilo.md'))).toBe(true);
  });
});

describe('registry: cartelle di servizio', () => {
  it('salta le cartelle che iniziano con "_" o "." (es. agents/_shared) anche se contengono un agent.json', () => {
    const { agentsDir } = setup();
    mkdirSync(join(agentsDir, '_shared'));
    writeFileSync(join(agentsDir, '_shared', 'agent.json'), '{ non json');
    mkdirSync(join(agentsDir, '.bozza'));
    writeFileSync(join(agentsDir, '.bozza', 'agent.json'), '{}');
    const { agents, problems } = loadManifests(agentsDir);
    expect(problems).toEqual([]);
    expect(agents.map((a) => a.manifest.id)).toEqual(['clark-kent', 'tony-stark']);
  });
});
