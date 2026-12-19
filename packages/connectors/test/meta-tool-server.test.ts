import { type ActionSpec, type AgentManifest, toolsForRun } from '@hq/core';
import { describe, expect, it } from 'vitest';
import { findServerFor, getConnector, mcpToolPolicies, parseMcpList } from '../src/index.ts';

/**
 * Gli strumenti `meta_ads_*` sono serviti dal server "claude.ai Higgsfield" (docs/CONNETTORI.md §1.1), che la voce
 * `meta-ads` del registro non elenca tra i suoi server: `toolServerNames` li fa contare per i nomi degli strumenti
 * senza cambiare le spie.
 */
describe('meta-ads: strumenti serviti dal server Higgsfield', () => {
  const policies = mcpToolPolicies();
  const manifest = {
    requires: { mcp: ['meta-ads'], optionalMcp: [] },
    automations: [],
  } as unknown as AgentManifest;
  const action = {
    id: 'pausa-annunci',
    level: 'action',
    connector: 'meta-ads',
    mcpTool: 'meta_ads_write',
  } as unknown as ActionSpec;

  it('le letture Meta sono concesse anche sul server Higgsfield; le altre sue funzioni (spese) no', () => {
    const t = toolsForRun(manifest, policies, {});
    expect(t.allowed).toEqual(
      expect.arrayContaining([
        'mcp__meta-ads__meta_ads_read',
        'mcp__claude_ai_Higgsfield__meta_ads_read',
        'mcp__claude_ai_Higgsfield__meta_ads_tools',
      ]),
    );
    expect(t.allowed.some((n) => n.includes('Higgsfield') && /generate_|publish_/.test(n))).toBe(false);
    expect(t.disallowed).toEqual(
      expect.arrayContaining([
        'mcp__claude_ai_Higgsfield__meta_ads_write',
        'mcp__claude_ai_Higgsfield__generate_video',
      ]),
    );
  });

  it('con la bozza approvata la scrittura Meta passa sul server Higgsfield (solo dalla guardia); le spese restano negate', () => {
    const t = toolsForRun(manifest, policies, {
      approvedAction: action,
      realServerNames: ['claude.ai Higgsfield'],
    });
    expect(t.writeToolNames).toEqual(
      expect.arrayContaining(['mcp__meta-ads__meta_ads_write', 'mcp__claude_ai_Higgsfield__meta_ads_write']),
    );
    expect(t.disallowed).not.toContain('mcp__claude_ai_Higgsfield__meta_ads_write');
    // le altre scritture e le spese dello stesso server restano negate; meta_ads_connect (login) pure
    expect(t.disallowed).toEqual(
      expect.arrayContaining([
        'mcp__claude_ai_Higgsfield__generate_video',
        'mcp__claude_ai_Higgsfield__meta_ads_connect',
        'mcp__claude_ai_Higgsfield__publish_project',
      ]),
    );
    expect(t.allowed).not.toContain('mcp__claude_ai_Higgsfield__meta_ads_write');
  });

  it('le spie non cambiano: il server Higgsfield non è un collegamento "Meta Ads"', () => {
    const servers = parseMcpList(`claude.ai Higgsfield: https://mcp.higgsfield.ai/mcp - ✔ Connected\n`);
    expect(findServerFor(getConnector('meta-ads') as never, servers)).toBeNull();
    expect(findServerFor(getConnector('higgsfield') as never, servers)?.name).toBe('claude.ai Higgsfield');
  });
});
