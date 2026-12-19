/**
 * Percorsi che una notifica può aprire: solo pagine interne dell'app, in forma `/pagina[/sotto][?query]`.
 * Il service worker (`apps/web/public/sw.js`) ripete la stessa regola in JavaScript semplice e un test li confronta
 * sugli stessi casi: se si cambia una, si cambia l'altra.
 */
export const PUSH_FALLBACK_PATH = '/caverna';

const MAX_LEN = 300;

export function isInternalPath(p: unknown): p is string {
  if (typeof p !== 'string' || p.length === 0 || p.length > MAX_LEN) return false;
  if (!p.startsWith('/')) return false;
  // `//host` e `/\host` sono indirizzi di un altro sito per il browser
  if (p.startsWith('//') || p.startsWith('/\\')) return false;
  // niente caratteri di controllo, spazi, backslash
  for (let i = 0; i < p.length; i++) {
    const c = p.charCodeAt(i);
    if (c <= 0x20 || c === 0x7f || c === 0x5c) return false;
  }
  // niente `..` (anche codificato) e niente schemi nascosti dalla codifica
  let decoded: string;
  try {
    decoded = decodeURIComponent(p);
  } catch {
    return false;
  }
  if (/(^|[/\\])\.\.([/\\]|$)/.test(decoded) || decoded.startsWith('//') || decoded.includes('\\'))
    return false;
  return true;
}

export const safePushPath = (p: unknown): string => (isInternalPath(p) ? p : PUSH_FALLBACK_PATH);
