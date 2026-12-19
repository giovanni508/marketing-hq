/** Minuscolo, senza accenti, solo lettere e cifre separate da spazi. */
export function normalize(text: string): string {
  return ` ${text
    .normalize('NFD')
    .replace(/\p{M}+/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()} `;
}

/** Quante volte compare la frase come parola intera (o gruppo di parole). */
export function countPhrase(normalizedText: string, normalizedPhrase: string): number {
  let count = 0;
  let from = 0;
  for (;;) {
    const i = normalizedText.indexOf(normalizedPhrase, from);
    if (i < 0) return count;
    count++;
    from = i + normalizedPhrase.length - 1;
  }
}
