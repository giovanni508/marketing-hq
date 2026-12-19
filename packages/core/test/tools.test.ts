import { describe, expect, it } from 'vitest';
import {
  AgentManifest,
  CONTRACTS_VERSION,
  type McpToolPolicies,
  mcpToolName,
  toolsForRun,
} from '../src/index.ts';

const policies: McpToolPolicies = {
  ghl: {
    serverNames: ['ghl', 'Go High Level'],
    readTools: ['list_locations', 'search_operations', 'describe_operation'],
    writeTools: ['execute_operation'],
  },
  'meta-ads': {
    serverNames: ['meta-ads'],
    readTools: ['meta_ads_tools', 'meta_ads_read'],
    writeTools: ['meta_ads_write', 'meta_ads_connect'],
  },
  gmail: { serverNames: ['gmail'], readTools: [], writeTools: [] },
  higgsfield: {
    serverNames: ['higgsfield', 'Higgsfield', 'hf'],
    readTools: [],
    writeTools: ['meta_ads_write'],
    spendTools: ['generate_video', 'generate_image'],
  },
};

const manifest = AgentManifest.parse({
  contractsVersion: CONTRACTS_VERSION,
  id: 'tony-stark',
  version: '1.0.0',
  name: 'Tony Stark',
  role: 'Annunci',
  color: '#C0392B',
  station: 'officina',
  phase1: 'active',
  models: { default: 'opus', draft: 'opus', critique: 'opus', escalation: 'opus', light: 'haiku' },
  requires: { mcp: ['meta-ads'], optionalMcp: ['ghl', 'gmail'] },
  memory: { scopes: ['client'] },
  output: { folder: '03_Marketing/Ads Meta' },
  actions: [
    {
      id: 'caricamento',
      name: 'Caricamento',
      level: 'action',
      connector: 'meta-ads',
      mcpTool: 'meta_ads_write',
    },
    { id: 'invio', name: 'Invio', level: 'action', connector: 'ghl' },
    { id: 'ambiguo', name: 'Ambiguo', level: 'action', connector: 'meta-ads' },
  ],
  eval: { rubric: [{ id: 'qualita', label: 'Qualità' }] },
  cost: { maxPerRunEur: 1 },
});

describe('strumenti delle run', () => {
  it('nelle bozze solo strumenti di lettura; tutte le scritture note sono negate', () => {
    const t = toolsForRun(manifest, policies);
    expect(t.allowed).toEqual(
      expect.arrayContaining([
        'Read',
        'mcp__meta-ads__meta_ads_read',
        'mcp__ghl__describe_operation',
        'mcp__Go_High_Level__search_operations',
      ]),
    );
    expect(t.allowed.some((x) => x.includes('execute_operation') || x.includes('meta_ads_write'))).toBe(
      false,
    );
    expect(t.allowed.some((x) => x.includes('gmail'))).toBe(false);
    expect(t.disallowed).toEqual(
      expect.arrayContaining(['mcp__ghl__execute_operation', 'mcp__meta-ads__meta_ads_write']),
    );
  });

  it('con una bozza approvata la scrittura non è mai pre-autorizzata: la concede solo la guardia (hook)', () => {
    const action = manifest.actions.find((a) => a.id === 'caricamento')!;
    const t = toolsForRun(manifest, policies, { approvedAction: action });
    // non in allowedTools: senza l'"allow" dell'hook Claude Code la nega (nessuno risponde ai permessi)
    expect(t.allowed.some((x) => x.includes('meta_ads_write'))).toBe(false);
    expect(t.writeToolNames).toEqual(
      expect.arrayContaining(['mcp__meta-ads__meta_ads_write', 'mcp__claude_ai_meta-ads__meta_ads_write']),
    );
    expect(t.disallowed).not.toContain('mcp__meta-ads__meta_ads_write');
    expect(t.disallowed).toContain('mcp__meta-ads__meta_ads_connect');
    expect(t.disallowed).toContain('mcp__ghl__execute_operation');
    expect(t.writeTool).toBe('meta_ads_write');
    // un solo strumento di scrittura nel connettore: si deduce
    expect(toolsForRun(manifest, policies, { approvedAction: manifest.actions[1]! }).writeTool).toBe(
      'execute_operation',
    );
    // più strumenti e nessuna indicazione nel manifest: nessuno (si fallisce chiusi)
    expect(toolsForRun(manifest, policies, { approvedAction: manifest.actions[2]! }).writeTool).toBeNull();
  });

  it('un connettore escluso (es. collegamento Meta non verificato) non concede letture', () => {
    const t = toolsForRun(manifest, policies, { excludeConnectors: ['meta-ads'] });
    expect(t.allowed.some((x) => x.includes('meta_ads'))).toBe(false);
    expect(t.disallowed).toContain('mcp__meta-ads__meta_ads_write');
  });

  it('connettori di claude.ai ("claude.ai CRM"): scritture negate e letture concesse anche con quel nome', () => {
    const crm: McpToolPolicies = { ...policies, ghl: { ...policies.ghl!, serverNames: ['CRM'] } };
    expect(mcpToolName('claude.ai CRM', 'execute_operation')).toBe('mcp__claude_ai_CRM__execute_operation');
    expect(mcpToolName('claude.ai Google Drive', 'search')).toBe('mcp__claude_ai_Google_Drive__search');
    const t = toolsForRun(manifest, crm);
    expect(t.disallowed).toEqual(
      expect.arrayContaining(['mcp__CRM__execute_operation', 'mcp__claude_ai_CRM__execute_operation']),
    );
    expect(t.allowed).toContain('mcp__claude_ai_CRM__list_locations');
    expect(t.allowed.some((x) => x.includes('execute_operation'))).toBe(false);
    // con la bozza approvata la scrittura è candidata con entrambi i nomi (la decide la guardia) e non è negata
    const ok = toolsForRun(manifest, crm, { approvedAction: manifest.actions[1]! });
    expect(ok.writeToolNames).toContain('mcp__claude_ai_CRM__execute_operation');
    expect(ok.disallowed).not.toContain('mcp__claude_ai_CRM__execute_operation');
  });

  it('nomi reali da `claude mcp list`: letture e divieti anche con il nome con cui il server compare davvero', () => {
    const real = ['claude.ai Higgsfield', 'claude.ai GHL', 'plugin:marketing:gmail', 'novamira-x'];
    const t = toolsForRun(manifest, policies, { realServerNames: real });
    // "claude.ai GHL" è il connettore ghl (nome normalizzato), con le maiuscole con cui compare
    expect(t.allowed).toContain('mcp__claude_ai_GHL__list_locations');
    expect(t.disallowed).toContain('mcp__claude_ai_GHL__execute_operation');
    // Higgsfield: scritture e spese negate con il nome reale (prima "higgsfield" minuscolo non le copriva)
    expect(t.disallowed).toEqual(
      expect.arrayContaining([
        'mcp__claude_ai_Higgsfield__meta_ads_write',
        'mcp__claude_ai_Higgsfield__generate_video',
      ]),
    );
    // un server che nessun connettore rivendica non concede nulla
    expect(t.allowed.some((x) => x.includes('novamira'))).toBe(false);
  });

  it('gli strumenti che spendono non si concedono mai a una run, nemmeno con una bozza approvata', () => {
    const spender = AgentManifest.parse({
      ...manifest,
      requires: { mcp: ['higgsfield'], optionalMcp: [] },
      actions: [
        {
          id: 'video',
          name: 'Video',
          level: 'spend',
          connector: 'higgsfield',
          mcpTool: 'generate_video',
          cost: { service: 'higgsfield', unit: 'video_second', maxEur: 5 },
        },
      ],
    });
    const t = toolsForRun(spender, policies, { approvedAction: spender.actions[0]! });
    expect(t.writeTool).toBeNull();
    expect(t.writeToolNames).toEqual([]);
    expect(t.disallowed).toContain('mcp__hf__generate_video');
  });
});
