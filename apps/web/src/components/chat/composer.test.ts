import { describe, expect, it } from 'vitest';
import { activeMention, mentionables } from './composer';

describe('menzioni di persone', () => {
  it('il token non ha apostrofi né spazi: D’Angelo diventa @DAngelo e il server lo riconosce', () => {
    const list = mentionables([
      { displayName: "Luca D'Angelo" },
      { displayName: 'Luca Rossi' },
      { displayName: 'Marta D’Amico' },
    ]);
    const tokens = list.filter((m) => m.kind === 'person').map((m) => m.token);
    // due Luca: serve il nome intero; Marta è unica: basta il nome
    expect(tokens).toEqual(['LucaDAngelo', 'LucaRossi', 'Marta']);
    // lo stesso confronto che fa il server (@hq/core: lettere e numeri, senza maiuscole)
    const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '');
    expect(norm(tokens[0] as string)).toBe(norm("Luca D'Angelo"));
  });

  it('un nome che inizia con apostrofo si propone anche scrivendo l’apostrofo', () => {
    expect(mentionables([{ displayName: "D'Angelo Marco" }]).find((m) => m.kind === 'person')?.token).toBe(
      'DAngelo',
    );
    expect(activeMention("ciao @D'An", 10)).toEqual({ from: 5, query: "D'An" });
    expect(activeMention('ciao @D’An', 10)?.query).toBe('D’An');
  });
});
