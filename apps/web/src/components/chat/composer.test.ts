import { mentionDirectoryOf, parseMentions } from '@hq/core/browser';
import { describe, expect, it } from 'vitest';
import { activeMention, mentionables } from './composer';

describe('menzioni di persone', () => {
  it("il token tiene l'apostrofo (@LucaD'Angelo) e il server lo riconosce", () => {
    const people = [
      { userId: '00000000-0000-4000-8000-0000000000b1', displayName: "Luca D'Angelo" },
      { userId: '00000000-0000-4000-8000-0000000000b2', displayName: 'Luca Rossi' },
      { userId: '00000000-0000-4000-8000-0000000000b3', displayName: 'Marta D’Amico' },
    ];
    const tokens = mentionables(people)
      .filter((m) => m.kind === 'person')
      .map((m) => m.token);
    // due Luca: serve il nome intero; Marta è unica: basta il nome
    expect(tokens).toEqual(["LucaD'Angelo", 'LucaRossi', 'Marta']);
    // lo stesso confronto che fa il server (@hq/core): ogni token inserito diventa la menzione della persona giusta
    const dir = mentionDirectoryOf(people);
    expect(
      parseMentions(tokens.map((t) => `@${t}`).join(' '), dir).map((m) => m.type === 'person' && m.userId),
    ).toEqual(people.map((p) => p.userId));
  });

  it('un nome che inizia con apostrofo si propone anche scrivendo l’apostrofo', () => {
    const list = mentionables([{ displayName: "D'Angelo Marco" }, { displayName: 'D’Amico Sara' }]);
    expect(list.filter((m) => m.kind === 'person').map((m) => m.token)).toEqual(["D'Angelo", 'D’Amico']);
    expect(activeMention("ciao @D'An", 10)).toEqual({ from: 5, query: "D'An" });
    expect(activeMention('ciao @D’An', 10)?.query).toBe('D’An');
  });
});
