import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DeviceInventory, INVENTORY_FORBIDDEN } from '@hq/core';
import { describe, expect, it, vi } from 'vitest';
import {
  collectInventory,
  InventoryReporter,
  type InventorySnapshot,
  parseInitLine,
  parsePluginList,
  parseSkillFrontmatter,
  RunObservation,
} from '../src/inventory/index.ts';

const SECRET_BODY = 'CORPO-SEGRETO-DELLA-SKILL: token sk-live-123456 e password hunter2';

function writeSkill(dir: string, folder: string, frontmatter: string) {
  mkdirSync(join(dir, folder), { recursive: true });
  writeFileSync(join(dir, folder, 'SKILL.md'), `---\n${frontmatter}\n---\n\n# Titolo\n\n${SECRET_BODY}\n`);
}

function setup() {
  const base = mkdtempSync(join(tmpdir(), 'hq-inv-'));
  const project = join(base, 'repo', '.claude', 'skills');
  const user = join(base, 'home', '.claude', 'skills');
  const pluginRoot = join(base, 'home', '.claude', 'plugins', 'cache', 'superpowers');
  writeSkill(
    project,
    'ghl-builder',
    `name: ghl-builder\ndescription: Buone pratiche per GHL, vedi C:\\Users\\persona\\Desktop\\note.txt e scrivi a persona@agenzia.example`,
  );
  writeSkill(
    user,
    'mia-skill',
    'name: mia-skill\ndescription: >\n  Una skill\n  personale con descrizione su più righe',
  );
  writeSkill(
    join(pluginRoot, 'skills'),
    'brainstorming',
    'name: brainstorming\ndescription: "Idee prima del codice"',
  );
  const exec = vi.fn(async (_file: string, args: string[]) => {
    if (args[0] === '--version') return { stdout: '2.1.332 (Claude Code)\n', stderr: '' };
    if (args[0] === 'plugin')
      return {
        stdout: JSON.stringify([
          { id: 'superpowers@claude-plugins', version: '1.2.0', enabled: true, installPath: pluginRoot },
          { id: 'altro@mercato', version: '0.1.0', enabled: false },
        ]),
        stderr: '',
      };
    if (args[0] === 'mcp')
      return {
        stdout: [
          'Checking MCP server health…',
          '',
          'claude.ai CRM: https://services.leadconnectorhq.com/mcp/?token=SEGRETO - ! Needs authentication',
          'hq-memory: node C:\\hq\\packages\\memory\\dist\\mcp.js - ✔ Connected',
          'claude.ai Dropbox: https://mcp.dropbox.com/mcp - ✔ Connected',
        ].join('\n'),
        stderr: '',
      };
    throw new Error(`comando inatteso: ${args.join(' ')}`);
  });
  return { project, user, exec };
}

describe('inventario del computer (decisioni 252-254)', () => {
  it('skill, plugin e server MCP: solo metadati, mai contenuti, percorsi, email, URL o segreti', async () => {
    const s = setup();
    const inv = await collectInventory({
      exec: s.exec,
      claudeBin: 'claude',
      projectSkillsDir: s.project,
      userSkillsDir: s.user,
    });
    const json = JSON.stringify(inv);
    expect(json).not.toContain('CORPO-SEGRETO');
    expect(json).not.toContain('sk-live');
    expect(json).not.toContain('hunter2');
    expect(json).not.toContain('SEGRETO');
    expect(json).not.toContain('services.leadconnectorhq.com');
    expect(json).not.toContain('.example');
    expect(json).not.toMatch(INVENTORY_FORBIDDEN);
    expect(inv.claudeVersion).toBe('2.1.332');

    const ghl = inv.skills.find((x) => x.name === 'ghl-builder');
    expect(ghl).toMatchObject({ origin: 'project', enabled: true });
    expect(ghl?.description).toContain('Buone pratiche per GHL');
    expect(inv.skills.find((x) => x.name === 'mia-skill')).toMatchObject({
      origin: 'user',
      description: 'Una skill personale con descrizione su più righe',
    });
    expect(inv.skills.find((x) => x.name === 'brainstorming')).toMatchObject({
      origin: 'plugin',
      plugin: 'superpowers',
      version: '1.2.0',
      enabled: true,
    });
    expect(inv.plugins).toEqual([
      { name: 'superpowers', marketplace: 'claude-plugins', version: '1.2.0', enabled: true },
      { name: 'altro', marketplace: 'mercato', version: '0.1.0', enabled: false },
    ]);
    expect(inv.mcpServers).toEqual(
      expect.arrayContaining([
        { name: 'claude.ai CRM', connectorId: 'ghl', status: 'needs_auth' },
        { name: 'claude.ai Dropbox', connectorId: 'dropbox', status: 'connected' },
        { name: 'hq-memory', connectorId: 'hq-memory', status: 'connected' },
      ]),
    );
    // ciò che esce è valido per i contratti (e quindi per il DB)
    const full = DeviceInventory.parse({
      deviceId: '00000000-0000-4000-8000-000000000001',
      workspaceId: '00000000-0000-4000-8000-000000000002',
      userId: '00000000-0000-4000-8000-000000000003',
      reportedAt: new Date().toISOString(),
      ...inv,
    });
    expect(full.skills.length).toBe(3);
  });

  it('plugin spenti nelle run: le loro skill hanno inRuns = false; le altre restano "non verificato" finché non si vede un init', async () => {
    const s = setup();
    const inv = await collectInventory({
      exec: s.exec,
      claudeBin: 'claude',
      projectSkillsDir: s.project,
      userSkillsDir: s.user,
    });
    expect(inv.skills.find((x) => x.origin === 'plugin')?.inRuns).toBe(false);
    expect(inv.skills.find((x) => x.name === 'mia-skill')?.inRuns).toBeNull();
    // le run partono in una cartella temporanea con le sole impostazioni utente: le skill del repository non ci sono
    expect(inv.skills.find((x) => x.name === 'ghl-builder')?.inRuns).toBe(false);
  });

  it('con un evento init visto, inRuns diventa vero o falso secondo ciò che Claude Code ha caricato', async () => {
    const s = setup();
    const obs = new RunObservation();
    const init = parseInitLine(
      JSON.stringify({
        type: 'system',
        subtype: 'init',
        skills: ['mia-skill', 'update-config'],
        plugins: [],
        tools: ['Read'],
      }),
    );
    expect(init).toEqual({ skills: ['mia-skill', 'update-config'], plugins: [] });
    obs.observe(init as NonNullable<typeof init>);
    const inv = await collectInventory({
      exec: s.exec,
      claudeBin: 'claude',
      projectSkillsDir: s.project,
      userSkillsDir: s.user,
      observation: obs,
    });
    expect(inv.skills.find((x) => x.name === 'mia-skill')?.inRuns).toBe(true);
    expect(inv.skills.find((x) => x.name === 'ghl-builder')?.inRuns).toBe(false);
  });

  it('init senza elenco delle skill (versione che non lo riporta): resta null', () => {
    const obs = new RunObservation();
    obs.observe(parseInitLine('{"type":"system","subtype":"init","tools":["Read"]}') as never);
    expect(obs.seen).toBe(true);
    expect(obs.inRuns('mia-skill')).toBeNull();
    expect(parseInitLine('{"type":"assistant"}')).toBeNull();
    expect(parseInitLine('non json')).toBeNull();
  });

  it('comandi che falliscono o output illeggibili: inventario vuoto, mai un errore', async () => {
    const inv = await collectInventory({
      exec: async () => {
        throw new Error('spawn claude ENOENT');
      },
      userSkillsDir: join(tmpdir(), 'hq-inesistente-xyz'),
    });
    expect(inv).toEqual({ claudeVersion: null, skills: [], plugins: [], mcpServers: [] });
    expect(parsePluginList('{non è json')).toEqual([]);
    expect(parsePluginList('{"a":1}')).toEqual([]);
  });

  it('il frontmatter non restituisce mai il corpo', () => {
    const head = parseSkillFrontmatter(`---\nname: x\ndescription: breve\n---\n${SECRET_BODY}`);
    expect(JSON.stringify(head)).not.toContain('SEGRETO');
    expect(parseSkillFrontmatter('niente frontmatter')).toEqual({ name: null, description: null });
  });
});

describe('InventoryReporter', () => {
  const snap: InventorySnapshot = { claudeVersion: '2.1.332', skills: [], plugins: [], mcpServers: [] };

  it('all’avvio e a ogni intervallo; una scrittura per riga devices; un errore non ferma le altre', async () => {
    vi.useFakeTimers();
    try {
      const a = vi.fn(async () => undefined as never);
      const b = vi.fn(async () => {
        throw new Error('permesso negato');
      });
      const c = vi.fn(async () => undefined as never);
      const errors: unknown[] = [];
      const collect = vi.fn(async () => snap);
      const r = new InventoryReporter({
        collect,
        intervalMs: 30 * 60_000,
        targets: () => [
          { deviceId: 'dA', workspaceId: 'wA', inventory: { report: a } },
          { deviceId: 'dB', workspaceId: 'wB', inventory: { report: b } },
          { deviceId: 'dC', workspaceId: 'wC', inventory: { report: c } },
        ],
        onError: (e) => errors.push(e),
      });
      r.start();
      await vi.advanceTimersByTimeAsync(10);
      expect(collect).toHaveBeenCalledTimes(1);
      expect(a).toHaveBeenCalledWith({ deviceId: 'dA', ...snap });
      expect(c).toHaveBeenCalledTimes(1);
      expect(errors).toHaveLength(1);
      await vi.advanceTimersByTimeAsync(30 * 60_000);
      expect(collect).toHaveBeenCalledTimes(2);
      r.stop();
      await vi.advanceTimersByTimeAsync(60 * 60_000);
      expect(collect).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });
});
