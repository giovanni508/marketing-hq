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

  it('con una bozza approvata si concede solo lo strumento di scrittura di quella bozza', () => {
    const action = manifest.actions.find((a) => a.id === 'caricamento')!;
    const t = toolsForRun(manifest, policies, { approvedAction: action });
    expect(t.allowed).toContain('mcp__meta-ads__meta_ads_write');
    expect(t.allowed).not.toContain('mcp__meta-ads__meta_ads_connect');
    expect(t.allowed).not.toContain('mcp__ghl__execute_operation');
    expect(t.disallowed).not.toContain('mcp__meta-ads__meta_ads_write');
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
    // con la bozza approvata la scrittura si concede con entrambi i nomi, e non resta negata
    const ok = toolsForRun(manifest, crm, { approvedAction: manifest.actions[1]! });
    expect(ok.allowed).toContain('mcp__claude_ai_CRM__execute_operation');
    expect(ok.disallowed).not.toContain('mcp__claude_ai_CRM__execute_operation');
  });
});
