import { MemoryError } from './errors.ts';

/** Dati di un cliente che non devono comparire al livello settore. */
export interface ClientIdentity {
  name: string;
  slug?: string | null;
  website?: string | null;
}

function fold(s: string): string {
  return s
    .normalize('NFD')
    .replace(/\p{M}+/gu, '')
    .toLowerCase();
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function containsWord(haystack: string, needle: string): boolean {
  if (needle.length < 4) return false;
  return new RegExp(`(^|[^a-z0-9])${escapeRe(needle)}([^a-z0-9]|$)`).test(haystack);
}

function hostOf(website: string): string | null {
  try {
    return new URL(website).hostname.replace(/^www\./, '').toLowerCase();
  } catch {
    return null;
  }
}

const EMAIL = /[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/i;
const PHONE = /(?:\+|00)?\d(?:[\s./-]?\d){8,}/;

/**
 * Cerca nel testo ciò che identifica un cliente: nome, slug, dominio del sito, e-mail e telefoni.
 * Al livello settore devono salire solo pattern e numeri aggregati. Restituisce i motivi trovati.
 */
export function findClientLeaks(text: string, clients: ClientIdentity[]): string[] {
  const t = fold(text);
  const found = new Set<string>();
  for (const c of clients) {
    const name = fold(c.name).replace(/\s+/g, ' ').trim();
    if (containsWord(t.replace(/\s+/g, ' '), name)) found.add(`nome del cliente "${c.name}"`);
    if (c.slug && containsWord(t, fold(c.slug))) found.add(`identificativo del cliente "${c.name}"`);
    const host = c.website ? hostOf(c.website) : null;
    if (host && t.includes(host)) found.add(`sito del cliente "${c.name}"`);
  }
  if (EMAIL.test(text)) found.add('indirizzo e-mail');
  if (PHONE.test(text)) found.add('numero di telefono');
  return [...found];
}

/** Errore se il testo, destinato al livello settore, contiene dati riconducibili a un singolo cliente. */
export function assertSectorSafe(text: string, clients: ClientIdentity[]): void {
  const leaks = findClientLeaks(text, clients);
  if (leaks.length > 0)
    throw new MemoryError(
      'privacy',
      `Al livello settore salgono solo pattern aggregati, mai dati di un singolo cliente. Trovato: ${leaks.join(', ')}. Riscrivi in forma aggregata (es. "nel fitness gli hook con prezzo esplicito convertono meglio") oppure salva la voce al livello cliente.`,
    );
}
