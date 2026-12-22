export type CommandGroup = 'azioni' | 'schermate' | 'clienti' | 'agenti';

export const COMMAND_GROUP_LABEL: Record<CommandGroup, string> = {
  azioni: 'Cosa vuoi fare',
  schermate: 'Schermate',
  clienti: 'Clienti',
  agenti: 'Agenti',
};
const ORDER: CommandGroup[] = ['azioni', 'schermate', 'clienti', 'agenti'];

/** Una riga della ricerca: porta a una schermata o fa partire qualcosa. */
export interface Command {
  id: string;
  group: CommandGroup;
  label: string;
  hint: string;
  /** Altre parole con cui la si cerca (il ruolo di un agente, il nome del suo eroe). */
  words?: string;
}

const plain = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();

/** Quanto una parola cercata somiglia a una riga: 0 = per niente, più è alto e prima compare. */
function score(c: Command, word: string): number {
  const label = plain(c.label);
  if (label.startsWith(word)) return 4;
  if (label.split(/[\s'’(]+/).some((w) => w.startsWith(word))) return 3;
  if (
    plain(c.words ?? '')
      .split(/\s+/)
      .some((w) => w.startsWith(word))
  )
    return 2;
  return `${label} ${plain(c.hint)}`.includes(word) ? 1 : 0;
}

/**
 * Le righe che rispondono a ciò che si è scritto. Ogni parola deve trovarsi da qualche parte; si ordina per quanto
 * somiglia il nome. A casella vuota: azioni e schermate, cioè ciò che serve per orientarsi.
 */
export function findCommands<T extends Command>(all: readonly T[], query: string, limit = 14): T[] {
  const words = plain(query).split(/\s+/).filter(Boolean);
  if (words.length === 0)
    return all.filter((c) => c.group === 'azioni' || c.group === 'schermate').slice(0, 40);
  return all
    .map((c, i) => {
      const scores = words.map((w) => score(c, w));
      return { c, i, total: scores.includes(0) ? 0 : scores.reduce((a, b) => a + b, 0) };
    })
    .filter((x) => x.total > 0)
    .sort((a, b) => b.total - a.total || a.i - b.i)
    .slice(0, limit)
    .map((x) => x.c);
}

/** Le righe trovate, raccolte per gruppo. Con una ricerca in corso viene prima il gruppo della riga più somigliante. */
export function groupCommands<T extends Command>(
  found: readonly T[],
  searching: boolean,
): { group: CommandGroup; items: T[] }[] {
  const order = searching ? [...new Set(found.map((c) => c.group))] : ORDER;
  return order
    .map((group) => ({ group, items: found.filter((c) => c.group === group) }))
    .filter((g) => g.items.length > 0);
}
