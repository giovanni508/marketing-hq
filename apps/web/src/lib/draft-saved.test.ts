import { describe, expect, it } from 'vitest';
import { clearDecidedSaved, draftEditKey, readSaved, writeSaved } from './draft-saved';

const memory = () => {
  const m = new Map<string, string>();
  return {
    m,
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
  };
};

describe('copia locale delle modifiche alle bozze', () => {
  it('la chiave è per persona: due persone sullo stesso browser non si leggono', () => {
    expect(draftEditKey('u1', 'd1')).toBe('hq.draft-edit.u1.d1');
    const s = memory();
    writeSaved('u1', 'd1', 'versione di Giovanni', s);
    expect(readSaved('u1', 'd1', s)).toBe('versione di Giovanni');
    expect(readSaved('u2', 'd1', s)).toBeNull();
  });

  it('quando la bozza è decisa da chiunque la copia si toglie; quelle in attesa restano', () => {
    const s = memory();
    writeSaved('u1', 'd1', 'a', s);
    writeSaved('u1', 'd2', 'b', s);
    writeSaved('u1', 'd3', 'c', s);
    clearDecidedSaved(
      'u1',
      [
        { id: 'd1', status: 'approved' },
        { id: 'd2', status: 'pending' },
        { id: 'd3', status: 'rejected' },
      ],
      s,
    );
    expect([...s.m.keys()]).toEqual(['hq.draft-edit.u1.d2']);
  });

  it('le copie con la chiave vecchia (senza persona) si tolgono, anche per le bozze in attesa', () => {
    const s = memory();
    s.setItem('hq.draft-edit.d1', 'copia di chi ha usato il browser prima');
    s.setItem('hq.draft-edit.d2', 'altra copia vecchia');
    writeSaved('u1', 'd1', 'mia', s);
    clearDecidedSaved(
      'u1',
      [
        { id: 'd1', status: 'pending' },
        { id: 'd2', status: 'approved' },
      ],
      s,
    );
    expect([...s.m.keys()]).toEqual(['hq.draft-edit.u1.d1']);
  });

  it('senza storage non si rompe nulla', () => {
    expect(() => writeSaved('u1', 'd1', 'x', null)).not.toThrow();
    expect(readSaved('u1', 'd1', null)).toBeNull();
  });
});
