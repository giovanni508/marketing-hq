import {
  AGENT_CATALOG,
  AUTOMATION_CATALOG,
  DROPBOX_READ_TOOLS,
  DROPBOX_WRITE_TOOLS,
  PSEUDO_TOOLS,
} from '@hq/core';
import { describe, expect, it } from 'vitest';
import { CONNECTOR_REGISTRY, mcpToolPolicies, STATUS_BAR_CONNECTORS } from '../src/index.ts';

describe('registro connettori', () => {
  it('id unici e barra di stato come da Step 7', () => {
    const ids = CONNECTOR_REGISTRY.map((c) => c.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(STATUS_BAR_CONNECTORS.map((c) => c.id).sort()).toEqual(
      [
        'claude',
        'dropbox',
        'elevenlabs',
        'ghl',
        'google-drive',
        'higgsfield',
        'hq-memory',
        'meta-ads',
        'muapi',
        'supabase',
      ].sort(),
    );
  });

  it('Higgsfield, MuAPI ed ElevenLabs sono personali come Meta, GHL e Drive: ognuno i suoi crediti (decisione 410)', () => {
    const own = (id: string) => CONNECTOR_REGISTRY.find((c) => c.id === id)?.ownership;
    for (const id of ['higgsfield', 'muapi', 'elevenlabs', 'meta-ads', 'ghl', 'google-drive', 'claude'])
      expect(own(id)).toBe('personal');
    expect(CONNECTOR_REGISTRY.filter((c) => c.ownership === 'agency')).toEqual([]);
  });

  it('ogni connettore citato da catalogo agenti e automazioni esiste nel registro', () => {
    const ids = new Set<string>([...CONNECTOR_REGISTRY.map((c) => c.id), ...PSEUDO_TOOLS]);
    for (const a of AGENT_CATALOG)
      for (const c of [...a.connectors.required, ...a.connectors.optional])
        expect(ids.has(c), `${a.slug}: ${c}`).toBe(true);
    for (const a of AUTOMATION_CATALOG)
      for (const t of a.tools) expect(ids.has(t), `${a.id}: ${t}`).toBe(true);
  });
});

describe('strumenti MCP di sola lettura (registry.json)', () => {
  it('GHL e Meta: solo letture nei readTools, le scritture separate', () => {
    const p = mcpToolPolicies();
    expect(p.ghl?.readTools).toEqual(['list_locations', 'search_operations', 'describe_operation']);
    expect(p.ghl?.writeTools).toEqual(['execute_operation']);
    expect(p['meta-ads']?.readTools).toEqual(
      expect.arrayContaining(['ads_get_ad_entities', 'ads_get_ad_accounts']),
    );
    expect(p['meta-ads']?.writeTools).toEqual(
      expect.arrayContaining(['ads_update_entity', 'ads_create_campaign']),
    );
    expect(p['meta-ads']?.spendTools).toEqual(expect.arrayContaining(['ads_activate_entity']));
    // decisione 481: niente meta_ads_* (Higgsfield) nel connettore ufficiale; unità del budget non verificata
    expect(
      [...(p['meta-ads']?.readTools ?? []), ...(p['meta-ads']?.writeTools ?? [])].some((t) =>
        t.startsWith('meta_ads'),
      ),
    ).toBe(false);
    expect(p['meta-ads']?.budgetUnitVerified).toBe(false);
    expect(p['hq-memory']?.readTools).toEqual(['memory_search', 'memory_read']);
    for (const policy of Object.values(p))
      for (const t of policy.readTools) expect(policy.writeTools, t).not.toContain(t);
  });

  it('ElevenLabs, Higgsfield e MuAPI: nessuna lettura concessa; scritture e spese note negate', () => {
    const p = mcpToolPolicies();
    expect(p.higgsfield?.writeTools).toEqual(expect.arrayContaining(['meta_ads_write', 'meta_ads_connect']));
    expect(p.higgsfield?.spendTools).toEqual(expect.arrayContaining(['generate_image', 'generate_video']));
    expect(p.higgsfield?.serverNames).toContain('Higgsfield');
    expect(p.elevenlabs?.spendTools).toEqual(
      expect.arrayContaining(['creative_generate_speech', 'creative_generate_video']),
    );
    // MuAPI non ha un server MCP con un catalogo certo: nessuno strumento elencato, nessuno concesso
    expect(p.muapi).toMatchObject({ readTools: [], writeTools: [], spendTools: [] });
    // gli strumenti Meta serviti dal server di Higgsfield (docs/CONNETTORI.md §1.1) sono negati anche lì
    expect(p.higgsfield?.writeTools).toEqual(
      expect.arrayContaining(['meta_ads_write', 'meta_ads_read', 'meta_ads_tools']),
    );
  });

  it('un connettore senza elenco certo non concede strumenti', () => {
    const p = mcpToolPolicies();
    for (const id of ['google-calendar', 'higgsfield', 'muapi', 'elevenlabs'])
      expect(p[id]?.readTools ?? [], id).toEqual([]);
  });

  it('Gmail (decisione 130): solo letture di caselle, bozze ed etichette; invio, bozze ed etichette negati', () => {
    const p = mcpToolPolicies();
    const gmail = p.gmail;
    // nomi del connettore Gmail di claude.ai (search_threads, list_drafts, list_labels, archive_thread)
    expect(gmail?.readTools).toEqual(
      expect.arrayContaining(['search_threads', 'list_labels', 'list_drafts']),
    );
    for (const t of gmail?.readTools ?? []) expect(t, t).toMatch(/^(gmail_)?(search|get|list|read)_/);
    expect(gmail?.writeTools).toEqual(
      expect.arrayContaining([
        'archive_thread',
        'create_draft',
        'send_message',
        'label_thread',
        'create_label',
      ]),
    );
    for (const t of gmail?.writeTools ?? []) expect(gmail?.readTools, t).not.toContain(t);
  });

  it('Dropbox: le letture concesse sono quelle verificate della guardia, mai una scrittura (decisione 341)', () => {
    const dbx = mcpToolPolicies().dropbox;
    expect(dbx).toBeDefined();
    expect([...(dbx?.readTools ?? [])].sort()).toEqual([...DROPBOX_READ_TOOLS].sort());
    expect([...(dbx?.writeTools ?? [])].sort()).toEqual([...DROPBOX_WRITE_TOOLS].sort());
    for (const w of dbx?.writeTools ?? []) expect(dbx?.readTools).not.toContain(w);
  });
});
