import { GHL_READ_GROUPS } from '@hq/core';
import { describe, expect, it } from 'vitest';
import { automationsOf } from '../data/agent-manifests.ts';
import { ghlReadsText } from './letture-ghl.ts';

const a = (groups: string[] | null, names = false, phase1: 'active' | 'coming_soon' = 'active') => ({
  tools: ['ghl'],
  phase1,
  ...(groups ? { ghlReads: { groups, names } } : {}),
});

describe('cosa legge un agente da GoHighLevel', () => {
  it('unisce i lavori attivi, in un ordine fisso, e dice se vede i nomi', () => {
    expect(ghlReadsText([a(['payments']), a(['deals', 'leads'])])).toBe(
      'Legge i nuovi contatti, le trattative e gli incassi. Non vede nomi, telefoni, email, indirizzi o dati delle carte.',
    );
    expect(ghlReadsText([a(['conversations'], true)])).toBe(
      'Legge le conversazioni. Vede i nomi delle persone, mai telefoni, email, indirizzi o dati delle carte.',
    );
  });

  it('un lavoro non ancora disponibile non conta', () => {
    expect(ghlReadsText([a(null), a(['payments'], true, 'coming_soon')])).toMatch(/solo come è configurato/);
    expect(ghlReadsText([a(['payments'], true, 'coming_soon')])).toBeNull();
  });

  it('chi non usa GoHighLevel non ha la frase', () => {
    expect(ghlReadsText([{ tools: ['meta-ads'], phase1: 'active' }])).toBeNull();
  });

  it('gli agenti veri: Vera gli incassi con i nomi, Gus senza nomi, Bruno solo la configurazione', () => {
    expect(ghlReadsText(automationsOf('natasha-romanoff'))).toMatch(/^Legge gli incassi\. Vede i nomi/);
    expect(ghlReadsText(automationsOf('bruce-banner'))).toMatch(/Non vede nomi/);
    expect(ghlReadsText(automationsOf('giovanni'))).toMatch(/nessun dato delle persone/);
  });

  it('ogni gruppo del core ha il suo nome', () => {
    for (const g of Object.keys(GHL_READ_GROUPS))
      expect(ghlReadsText([a([g])])).not.toMatch(/undefined|solo come/);
  });
});
