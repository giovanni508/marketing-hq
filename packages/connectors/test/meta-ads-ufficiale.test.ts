import {
  type ActionSpec,
  type AgentManifest,
  buildExpectedWriteCall,
  mcpToolName,
  toolsForRun,
} from '@hq/core';
import { describe, expect, it } from 'vitest';
import {
  findServerFor,
  getConnector,
  mapServersToConnectors,
  mcpToolPolicies,
  normalizeServerName,
  parseMcpList,
} from '../src/index.ts';

/**
 * Meta Ads ufficiale (https://mcp.facebook.com/ads): in claude.ai si chiama "META", in `claude mcp list` compare come
 * `claude.ai META` o, sul PC di Giovanni, `claude.ai https://mcp.facebook.com/ads` (decisione 376).
 */
const LIST = `Checking MCP server health…

claude.ai META: https://mcp.facebook.com/ads - ✔ Connected
claude.ai https://mcp.facebook.com/ads: https://mcp.facebook.com/ads - ✔ Connected
claude.ai Higgsfield: https://mcp.higgsfield.ai/mcp - ✔ Connected
claude.ai Meta Ads: https://mcp.facebook.com/ads - ! Needs authentication
`;
const servers = parseMcpList(LIST);
const meta = getConnector('meta-ads') as NonNullable<ReturnType<typeof getConnector>>;
const one = (line: string) => parseMcpList(line);

describe('Meta Ads ufficiale: abbinamento dei server', () => {
  it('le righe di `claude mcp list` si leggono per intero (anche con un indirizzo nel nome)', () => {
    expect(servers.map((s) => s.name)).toEqual([
      'claude.ai META',
      'claude.ai https://mcp.facebook.com/ads',
      'claude.ai Higgsfield',
      'claude.ai Meta Ads',
    ]);
  });

  it('normalizeServerName: META, Meta e l\u2019indirizzo ufficiale sono nomi di Meta Ads', () => {
    expect(normalizeServerName('claude.ai META')).toBe(normalizeServerName('Meta'));
    expect(normalizeServerName('claude.ai https://mcp.facebook.com/ads')).toBe(
      normalizeServerName('https://mcp.facebook.com/ads'),
    );
  });

  it('findServerFor abbina sia "claude.ai META" sia "claude.ai https://mcp.facebook.com/ads"', () => {
    for (const line of [
      'claude.ai META: https://mcp.facebook.com/ads - ✔ Connected',
      'claude.ai https://mcp.facebook.com/ads: https://mcp.facebook.com/ads - ✔ Connected',
    ]) {
      const found = findServerFor(meta, one(line));
      expect(found?.state, line).toBe('connected');
      expect(found?.name, line).toBe(line.split(': ')[0]);
    }
  });

  it('con più voci preferisce quella collegata; Higgsfield non diventa Meta Ads', () => {
    expect(findServerFor(meta, servers)?.state).toBe('connected');
    const m = mapServersToConnectors(servers);
    expect(m.find((x) => x.connector.id === 'meta-ads')?.server?.state).toBe('connected');
    expect(m.find((x) => x.connector.id === 'higgsfield')?.server?.name).toBe('claude.ai Higgsfield');
    expect(
      findServerFor(meta, one('claude.ai Higgsfield: https://mcp.higgsfield.ai/mcp - ✔ Connected')),
    ).toBeNull();
  });

  it('nessun altro connettore del registro rivendica "META"', () => {
    const m = mapServersToConnectors(one('claude.ai META: https://mcp.facebook.com/ads - ✔ Connected'));
    expect(m.filter((x) => x.server).map((x) => x.connector.id)).toEqual(['meta-ads']);
  });
});

describe('Meta Ads ufficiale: nomi degli strumenti', () => {
  it('mcpToolName produce nomi validi per entrambi i server', () => {
    expect(mcpToolName('claude.ai META', 'ads_get_ad_accounts')).toBe(
      'mcp__claude_ai_META__ads_get_ad_accounts',
    );
    expect(mcpToolName('claude.ai https://mcp.facebook.com/ads', 'ads_get_ad_accounts')).toBe(
      'mcp__claude_ai_https_mcp_facebook_com_ads__ads_get_ad_accounts',
    );
    expect(mcpToolName('META', 'ads_update_entity')).toBe('mcp__META__ads_update_entity');
    for (const s of [
      'claude.ai META',
      'claude.ai https://mcp.facebook.com/ads',
      'https://mcp.facebook.com/ads',
    ])
      expect(mcpToolName(s, 'ads_get_ad_entities'), s).toMatch(/^mcp__[A-Za-z0-9_-]+__ads_get_ad_entities$/);
  });
});

describe('Meta Ads ufficiale: letture e scritture', () => {
  const p = mcpToolPolicies()['meta-ads'] as NonNullable<ReturnType<typeof mcpToolPolicies>[string]>;
  const manifest = {
    requires: { mcp: ['meta-ads'], optionalMcp: [] },
    automations: [],
  } as unknown as AgentManifest;
  const REAL = ['claude.ai META', 'claude.ai https://mcp.facebook.com/ads'];

  it('letture e scritture sono disgiunte; gli strumenti di Higgsfield stanno nel suo connettore (decisione 481)', () => {
    expect(p.readTools).toEqual(expect.arrayContaining(['ads_get_ad_accounts', 'ads_get_ad_entities']));
    expect(p.writeTools).toEqual(expect.arrayContaining(['ads_update_entity', 'ads_create_campaign']));
    expect([...p.readTools, ...p.writeTools].some((t) => t.startsWith('meta_ads'))).toBe(false);
    expect(p.readTools.length).toBeGreaterThanOrEqual(64);
    for (const t of p.readTools) expect(p.writeTools, t).not.toContain(t);
    expect(new Set(p.readTools).size).toBe(p.readTools.length);
    expect(new Set(p.writeTools).size).toBe(p.writeTools.length);
    // le letture hanno solo prefissi di lettura (nessun create/update/delete/activate…)
    for (const t of p.readTools)
      expect(t, t).not.toMatch(
        /(^|_)(create|update|delete|activate|duplicate|apply|boost|finalize|connect|disconnect)(_|$)/,
      );
    // ogni scrittura del catalogo è scritta
    for (const t of p.writeTools.filter((x) =>
      /^ads_catalog_(create|update|delete|product|event_source_(dis)?connect)/.test(x),
    ))
      expect(p.readTools).not.toContain(t);
    const hf = mcpToolPolicies().higgsfield;
    expect(hf?.writeTools).toEqual(
      expect.arrayContaining(['meta_ads_write', 'meta_ads_connect', 'meta_ads_read', 'meta_ads_tools']),
    );
    expect(hf?.spendTools).toEqual(expect.arrayContaining(['generate_image', 'ads_studio_generate']));
    expect(p.toolServerNames ?? []).toEqual([]);
  });

  it('una run di sola lettura concede le letture ufficiali e nega ogni scrittura; mai ads_get_ad_accounts', () => {
    const t = toolsForRun(manifest, mcpToolPolicies(), { realServerNames: REAL });
    expect(t.allowed).toEqual(
      expect.arrayContaining([
        'mcp__claude_ai_META__ads_insights_performance_trend',
        'mcp__claude_ai_https_mcp_facebook_com_ads__ads_get_ad_entities',
      ]),
    );
    expect(t.allowed.some((n) => n.endsWith('__ads_get_ad_accounts'))).toBe(false);
    for (const w of p.writeTools) {
      for (const s of ['claude.ai META', 'claude.ai https://mcp.facebook.com/ads']) {
        const n = mcpToolName(s, w) as string;
        expect(t.allowed, n).not.toContain(n);
        expect(t.disallowed, n).toContain(n);
      }
    }
    // Higgsfield: nessuna regressione, le sue spese restano negate
    expect(t.disallowed).toEqual(
      expect.arrayContaining([
        'mcp__claude_ai_Higgsfield__generate_video',
        'mcp__claude_ai_Higgsfield__meta_ads_write',
        'mcp__claude_ai_Higgsfield__meta_ads_read',
      ]),
    );
  });
});

/**
 * Le spese restano fuori dalle run: `ads_activate_entity`, `ads_boost_ig_post` e `ads_apply_recommendation` sono
 * spese nel registro (mai concesse). Le altre scritture passano solo dalla guardia con la chiamata attesa: le forme
 * verificabili sono `ads_update_entity` (solo PAUSED; budget spento finché l'unità non è verificata) e
 * `ads_create_campaign` (in pausa, senza budget), decisioni 481-484.
 */
describe('Meta Ads ufficiale: azioni che possono spendere', () => {
  const SPENDING = [
    'ads_update_entity',
    'ads_activate_entity',
    'ads_create_campaign',
    'ads_create_ad_set',
    'ads_create_ads',
    'ads_create_creative',
    'ads_boost_ig_post',
    'ads_duplicate_entity',
    'ads_apply_recommendation',
  ];
  const manifest = {
    requires: { mcp: ['meta-ads'], optionalMcp: [] },
    automations: [],
  } as unknown as AgentManifest;
  const action = (tool: string, level: 'action' | 'spend' = 'action') =>
    ({ id: 'x', level, connector: 'meta-ads', mcpTool: tool, mcpOperations: ['x'] }) as unknown as ActionSpec;
  const REAL = ['claude.ai META', 'claude.ai https://mcp.facebook.com/ads'];
  const policies = mcpToolPolicies();

  // attivazione, boost e raccomandazioni sono spese (decisione 481): mai nemmeno con una bozza di livello azione
  const SPEND_ONLY = ['ads_activate_entity', 'ads_boost_ig_post', 'ads_apply_recommendation'];
  it('sono scritture o spese note del connettore', () => {
    for (const t of SPENDING)
      expect(
        SPEND_ONLY.includes(t) ? policies['meta-ads']?.spendTools : policies['meta-ads']?.writeTools,
        t,
      ).toContain(t);
  });

  it('con la bozza approvata lo strumento non è mai pre-autorizzato: lo decide solo la guardia', () => {
    for (const tool of SPENDING) {
      const t = toolsForRun(manifest, policies, { approvedAction: action(tool), realServerNames: REAL });
      const name = mcpToolName('claude.ai META', tool) as string;
      if (SPEND_ONLY.includes(tool)) {
        expect(t.writeTool ?? null, tool).toBeNull();
        expect(t.disallowed, tool).toContain(name);
        continue;
      }
      expect(t.writeTool, tool).toBe(tool);
      expect(t.allowed, tool).not.toContain(name);
      expect(t.writeToolNames, tool).toContain(name);
    }
  });

  it('a livello "spend" nessuno strumento di scrittura è concesso nella run', () => {
    for (const tool of SPENDING) {
      const t = toolsForRun(manifest, policies, {
        approvedAction: action(tool, 'spend'),
        realServerNames: REAL,
      });
      expect(t.writeTool, tool).toBeNull();
      expect(t.writeToolNames, tool).toEqual([]);
      expect(t.disallowed, tool).toContain(mcpToolName('claude.ai META', tool));
    }
  });

  it('la guardia fallisce chiusa: nessuna chiamata attesa per ads_* (nessuna forma verificabile)', () => {
    for (const tool of SPENDING) {
      const r = buildExpectedWriteCall({
        draft: { id: '00000000-0000-4000-8000-00000000d001', payload: { mcp: { x: 1 } } } as never,
        action: { id: 'x', mcpOperations: ['x'], inputSchema: { type: 'object', properties: {} } },
        writeTool: tool,
        toolNames: [mcpToolName('claude.ai META', tool) as string],
        accounts: [{ service: 'meta-ads', kind: 'ad_account', externalId: 'act_1' }] as never,
      });
      expect(r, tool).toMatchObject({ ok: false, reason: /forma verificabile/ });
    }
  });
});
