import { AGENT_CATALOG, AUTOMATION_CATALOG, PSEUDO_TOOLS } from '@hq/core';
import { describe, expect, it } from 'vitest';
import { CONNECTOR_REGISTRY, STATUS_BAR_CONNECTORS } from '../src/index.ts';

describe('registro connettori', () => {
  it('id unici e barra di stato come da Step 7', () => {
    const ids = CONNECTOR_REGISTRY.map((c) => c.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(STATUS_BAR_CONNECTORS.map((c) => c.id).sort()).toEqual(
      [
        'claude',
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

  it("Higgsfield, MuAPI ed ElevenLabs sono account dell'agenzia; Meta, GHL e Drive personali", () => {
    const own = (id: string) => CONNECTOR_REGISTRY.find((c) => c.id === id)?.ownership;
    for (const id of ['higgsfield', 'muapi', 'elevenlabs']) expect(own(id)).toBe('agency');
    for (const id of ['meta-ads', 'ghl', 'google-drive', 'claude']) expect(own(id)).toBe('personal');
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
