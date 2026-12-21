import { type ActionSpec, type AgentManifest, toolsForRun } from '@hq/core';
import { describe, expect, it } from 'vitest';
import { findServerFor, getConnector, mcpToolPolicies, parseMcpList } from '../src/index.ts';

/**
 * Decisione 481: Meta passa dal connettore ufficiale (`ads_*`). Gli strumenti `meta_ads_*` del server "claude.ai
 * Higgsfield" non sono più del connettore `meta-ads`: stanno tra le scritture di `higgsfield`, sempre negate.
 */
describe('meta-ads: connettore ufficiale separato da Higgsfield', () => {
  const policies = mcpToolPolicies();
  const manifest = {
    requires: { mcp: ['meta-ads'], optionalMcp: [] },
    automations: [],
  } as unknown as AgentManifest;
  const action = {
    id: 'pausa-annunci',
    level: 'action',
    connector: 'meta-ads',
    mcpTool: 'ads_update_entity',
  } as unknown as ActionSpec;

  it('le letture Meta sono quelle ufficiali; meta_ads_* di Higgsfield mai concessi; ads_get_ad_accounts mai nelle run', () => {
    const t = toolsForRun(manifest, policies, {});
    expect(t.allowed).toContain('mcp__meta-ads__ads_get_ad_entities');
    expect(t.allowed.some((n) => /meta_ads_(read|tools|write)$/.test(n))).toBe(false);
    expect(t.allowed.some((n) => n.endsWith('__ads_get_ad_accounts'))).toBe(false);
    expect(t.disallowed).toEqual(
      expect.arrayContaining([
        'mcp__claude_ai_Higgsfield__meta_ads_write',
        'mcp__claude_ai_Higgsfield__meta_ads_read',
        'mcp__claude_ai_Higgsfield__generate_video',
      ]),
    );
  });

  it('con la bozza approvata passa solo lo strumento ufficiale della bozza (dalla guardia); le spese restano negate', () => {
    const t = toolsForRun(manifest, policies, {
      approvedAction: action,
      realServerNames: ['claude.ai META'],
    });
    expect(t.writeTool).toBe('ads_update_entity');
    expect(t.writeToolNames).toContain('mcp__meta-ads__ads_update_entity');
    expect(t.allowed).not.toContain('mcp__meta-ads__ads_update_entity');
    expect(t.disallowed).toEqual(
      expect.arrayContaining([
        'mcp__meta-ads__ads_activate_entity',
        'mcp__claude_ai_Higgsfield__meta_ads_write',
      ]),
    );
  });

  it('il vecchio strumento di Higgsfield non è una scrittura del connettore Meta', () => {
    const t = toolsForRun(manifest, policies, {
      approvedAction: { ...action, mcpTool: 'meta_ads_write' } as ActionSpec,
    });
    expect(t.writeTool ?? null).toBeNull();
  });

  it('le spie non cambiano: il server Higgsfield non è un collegamento "Meta Ads"', () => {
    const servers = parseMcpList(`claude.ai Higgsfield: https://mcp.higgsfield.ai/mcp - ✔ Connected\n`);
    expect(findServerFor(getConnector('meta-ads') as never, servers)).toBeNull();
    expect(findServerFor(getConnector('higgsfield') as never, servers)?.name).toBe('claude.ai Higgsfield');
  });
});
