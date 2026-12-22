import type { JsonValue } from '../contracts/common.ts';
import { browserEventData, isBrowserTool } from '../guard/browser-rules.ts';
import { cutText, publicText } from '../text.ts';
import type { ToolResultVerdict } from './tool-result.ts';

/**
 * Ciò che resta degli strumenti negli eventi salvati di una run (decisione 500). `run_events` lo leggono tutti i membri,
 * Viewer compresi, e con l'Officina aperta arriva a ogni browser: input (contatti, percorsi, messaggi) e risultati
 * grezzi non ci entrano. Modulo puro, senza `node:`.
 */

/** Parametri di tracciamento, chiavi e contatti nella query di un indirizzo. */
const PRIVATE_PARAM =
  /^(?:utm_.*|x-amz-.*|x-goog-.*|.*[_-]token|gclid|fbclid|msclkid|mc_cid|mc_eid|igshid|token|key|api_?key|secret|client_secret|signature|sig|session|session_?id|sid|password|passwd|pwd|auth|authorization|code|email|mail|phone|tel)$/i;

/** L'indirizzo di una pagina web senza credenziali, frammento e parametri privati; null se non è un indirizzo web. */
function pageUrl(raw: unknown): string | null {
  if (typeof raw !== 'string' || !/^\s*https?:\/\//i.test(raw)) return null;
  let u: URL;
  try {
    u = new URL(raw.trim());
  } catch {
    return null;
  }
  u.username = '';
  u.password = '';
  u.hash = '';
  // la query si riscrive solo se c'è qualcosa da togliere (riscriverla cambia la codifica)
  const drop = [...u.searchParams]
    .filter(([k, v]) => PRIVATE_PARAM.test(k) || v.includes('@') || v.startsWith('eyJ'))
    .map(([k]) => k);
  for (const k of drop) u.searchParams.delete(k);
  return u.href.length <= 2000 ? u.href : null;
}

/** L'input di uno strumento: solo il passo del browser già ripulito o l'indirizzo della pagina aperta. */
export function eventInput(tool: string, input: unknown): JsonValue | null {
  if (isBrowserTool(tool)) return browserEventData(tool, input);
  if (tool !== 'WebFetch' || typeof input !== 'object' || input === null) return null;
  const url = pageUrl((input as { url?: unknown }).url);
  return url ? { url } : null;
}

/** Il risultato: com'è andata e, se non è andata, il motivo corto e ripulito. */
export function eventResult(content: string, verdict: ToolResultVerdict, isError: boolean): string {
  if (verdict.kind === 'ok') return 'risposta';
  const why = publicText(cutText(verdict.reason || content, 2000))
    .replace(/\s+/g, ' ')
    .trim();
  const short = why.length > 300 ? `${cutText(why, 299)}…` : why;
  return verdict.kind === 'error' ? `errore${isError ? '' : ' (nel testo)'}: ${short}` : short;
}

/** Gli indirizzi trovati da una ricerca sul web: del suo risultato si tiene solo questo. */
export function webSearchLinks(content: string, max = 20): string[] {
  if (!content.startsWith('Web search results')) return [];
  const out = new Set<string>();
  for (const m of content.matchAll(/"url"\s*:\s*"(https?:[^"\\]+)"/g)) {
    const url = pageUrl(m[1]);
    if (url) out.add(url);
    if (out.size >= max) break;
  }
  return [...out];
}
