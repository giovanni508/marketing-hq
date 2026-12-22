import type { MemoryEntry } from '@hq/core/browser';
import { describe, expect, it } from 'vitest';
import { groupMemory, type Names, preview, whereLabel } from './logic';

const names: Names = { clients: new Map([['c1', 'Palestra']]), sectors: new Map([['s1', 'fitness']]) };
const entry = (p: Partial<MemoryEntry>): MemoryEntry =>
  ({ id: 'm', scope: 'team', clientId: null, sectorId: null, agentSlug: null, ...p }) as MemoryEntry;

describe('memoria', () => {
  it('raggruppa per cliente e tipo, prima i clienti', () => {
    const groups = groupMemory(
      [
        entry({ id: 'a' }),
        entry({ id: 'b', scope: 'client', clientId: 'c1' }),
        entry({ id: 'c', scope: 'sector', sectorId: 's1' }),
        entry({ id: 'd', scope: 'client', clientId: 'c1' }),
      ],
      names,
    );
    expect(groups.map((g) => [g.title, g.entries.map((e) => e.id)])).toEqual([
      ['Palestra', ['b', 'd']],
      ['Settore fitness', ['c']],
      ['Tutta la squadra', ['a']],
    ]);
  });
  it('senza nome lo dice in chiaro', () => {
    expect(whereLabel(entry({ scope: 'client', clientId: 'x' }), names)).toBe('Un cliente');
  });
  it('l’anteprima è una riga pulita: niente segni del markdown, niente a capo, mai lunghissima', () => {
    expect(
      preview(
        'Dare del **tu**.\n\n_Aggiunta del 2026-12-19 (Clark Kent)_\n\nRegole:\n- niente sconti\n- frasi brevi',
      ),
    ).toBe('Dare del tu. Aggiunta del 2026-12-19 (Clark Kent) Regole: niente sconti, frasi brevi');
    expect(preview('parola '.repeat(500)).length).toBeLessThanOrEqual(221);
    expect(preview('')).toBe('');
    expect(preview('**Tono:** caldo\n**Orari:** 9-18')).toBe('Tono: caldo, Orari: 9-18');
  });
});
