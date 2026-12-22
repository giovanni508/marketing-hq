import { AGENT_CATALOG } from '@hq/core/browser';
import { describe, expect, it } from 'vitest';
import type { AgentStation } from '@/data/types';
import { buildSlots } from './layout';

const stations = AGENT_CATALOG.map((entry) => ({ entry }) as AgentStation);

describe('postazioni della Caverna', () => {
  it('«in arrivo» viene dal catalogo, non da un elenco scritto a mano', () => {
    const slots = buildSlots(stations);
    expect(slots).toHaveLength(AGENT_CATALOG.length);
    expect(
      slots
        .filter((s) => s.tier === 'soon')
        .map((s) => s.slug)
        .sort(),
    ).toEqual(
      AGENT_CATALOG.filter((a) => a.phase1 !== 'active')
        .map((a) => a.slug)
        .sort(),
    );
  });

  it('un agente attivo fuori dai pilota non è «in arrivo»; uno non attivo sì', () => {
    const one = (phase1: 'active' | 'coming_soon') =>
      buildSlots([{ entry: { slug: 'wanda-maximoff', phase1 } } as AgentStation])[0]?.tier;
    expect(one('active')).toBe('system');
    expect(one('coming_soon')).toBe('soon');
  });
});
