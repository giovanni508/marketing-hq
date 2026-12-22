import type { JsonValue } from '../contracts/common.ts';
import { browserEventData, isBrowserTool } from '../guard/browser-rules.ts';
import { cutText, publicText } from '../text.ts';
import type { ToolResultVerdict } from './tool-result.ts';
import { publicUrl } from './web-research.ts';

/**
 * Ciò che resta degli strumenti negli eventi salvati di una run (decisione 500). `run_events` lo leggono tutti i membri,
 * Viewer compresi, e con l'Officina aperta arriva a ogni browser: input (contatti, percorsi, messaggi) e risultati
 * grezzi non ci entrano. Le pagine viste passano da `web-research.ts` (decisione 493). Modulo puro, senza `node:`.
 */

/** L'input di uno strumento: solo il passo del browser già ripulito o l'indirizzo della pagina aperta. */
export function eventInput(tool: string, input: unknown): JsonValue | null {
  if (isBrowserTool(tool)) return browserEventData(tool, input);
  if (tool !== 'WebFetch' || typeof input !== 'object' || input === null) return null;
  const url = publicUrl((input as { url?: unknown }).url);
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
