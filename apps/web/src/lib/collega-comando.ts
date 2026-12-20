/**
 * Il comando unico da incollare in PowerShell (decisione 358): parti pure, usate sia dalla pagina "Collega Claude" sia
 * dalla route `/collega.ps1`. Nessun dato della persona entra nell'indirizzo: solo l'agenzia corrente, per slug.
 */

/** Percorso della route che serve lo script. */
export const COLLEGA_PATH = '/collega.ps1';

/** Slug di agenzia ammessi nell'indirizzo: minuscole, cifre e trattini, da 1 a 60 caratteri. */
export const AGENZIA_SLUG_RE = /^[a-z0-9-]{1,60}$/;

/** Lo slug se è ben formato, altrimenti null (il parametro si ignora, mai si "ripara"). */
export function parseAgenziaSlug(raw: unknown): string | null {
  return typeof raw === 'string' && AGENZIA_SLUG_RE.test(raw) ? raw : null;
}

/** L'origine (https, o http solo in locale) di un indirizzo; altrimenti null. */
export function safeOrigin(raw: string | null | undefined): string | null {
  const v = raw?.trim();
  if (!v) return null;
  try {
    const u = new URL(v);
    const local = u.hostname === 'localhost' || u.hostname === '127.0.0.1' || u.hostname === '[::1]';
    if (u.username || u.password) return null;
    if (u.protocol === 'https:' || (u.protocol === 'http:' && local)) return u.origin;
    return null;
  } catch {
    return null;
  }
}

/** Indirizzo dello script: `<origine>/collega.ps1`, con `?agenzia=<slug>` solo se lo slug è valido. */
export function collegaScriptUrl(origin: string, agenzia?: string | null): string | null {
  const base = safeOrigin(origin);
  if (!base) return null;
  const slug = parseAgenziaSlug(agenzia);
  return `${base}${COLLEGA_PATH}${slug ? `?agenzia=${slug}` : ''}`;
}

/** La riga da incollare in PowerShell (non come amministratore). */
export function collegaCommand(origin: string, agenzia?: string | null): string | null {
  const url = collegaScriptUrl(origin, agenzia);
  return url ? `irm ${url} | iex` : null;
}
