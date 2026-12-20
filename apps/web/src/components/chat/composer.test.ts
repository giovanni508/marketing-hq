import { mentionDirectoryOf, parseMentions } from '@hq/core/browser';
import { describe, expect, it } from 'vitest';
import { activeMention, mentionables, unknownMentions } from './composer';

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

  it('una menzione che non corrisponde a nessuno si segnala, con le stesse regole del server', () => {
    const people = [
      {
        userId: '00000000-0000-4000-8000-0000000000b1',
        displayName: 'Marta Bianchi',
        email: 'marta.b@example.it',
      },
    ];
    const all = mentionables(people);
    const dir = mentionDirectoryOf(people);
    const u = (t: string, caret = t.length + 1) => unknownMentions(t, caret, all, dir);
    expect(u('ciao @Marta e @Kai ')).toEqual([]);
    // il server li accetta: nome intero, slug, nome dell'agente, email prima della @, apostrofo
    for (const ok of [
      '@MartaBianchi',
      '@nick-fury',
      '@NickFury',
      "@Kai's",
      '@marta.b',
      '@Giovanni'.replace('Giovanni', 'Marta'),
    ])
      expect(u(`ciao ${ok} ok`), ok).toEqual([]);
    expect(u('ciao @Zorro, ci sei?')).toEqual(['Zorro']);
    // quella che sto ancora scrivendo si segnala solo se nessuno inizia così
    expect(u('ciao @Mar', 9)).toEqual([]);
    expect(u('ciao @Zo', 8)).toEqual(['Zo']);
    expect(u('ciao @Mar ')).toEqual(['Mar']);
    expect(u('scrivimi a mario@example.it')).toEqual([]);
  });
});
