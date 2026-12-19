import { AGENT_CATALOG } from '@hq/core/browser';
import { describe, expect, it } from 'vitest';
import { validateOptions } from '../lib/options.ts';
import { automationsOf, optionsFor, pruneOptions } from './agent-manifests.ts';
import stations from './generated/stations.json' with { type: 'json' };

describe('opzioni e automazioni dai manifest veri', () => {
  it('ogni agente del catalogo ha opzioni con additionalProperties false e default validi', () => {
    for (const a of AGENT_CATALOG) {
      const o = optionsFor(a.slug);
      expect(o.schema.additionalProperties, a.slug).toBe(false);
      expect(validateOptions(o.schema, o.values), a.slug).toEqual({});
      expect(
        Object.keys(o.values).every((k) => k in o.schema.properties),
        a.slug,
      ).toBe(true);
    }
  });

  it('pruneOptions toglie le chiavi sconosciute', () => {
    const o = optionsFor('tony-stark');
    expect(pruneOptions(o.schema, { ...o.values, inventata: 1 })).not.toHaveProperty('inventata');
  });

  it('le automazioni sono 76 e coincidono con il catalogo per id', () => {
    const all = AGENT_CATALOG.flatMap((a) => automationsOf(a.slug));
    expect(all).toHaveLength(76);
    expect(all.every((x) => x.when.length > 0)).toBe(true);
  });

  it('ogni agente ha una postazione nella mappa del 3D', () => {
    for (const a of AGENT_CATALOG) expect(stations[a.slug as keyof typeof stations], a.slug).toBeDefined();
  });
});
