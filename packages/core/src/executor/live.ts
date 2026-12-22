import type { ClaudeRunRequest } from '../contracts/index.ts';

/**
 * Segnali dal vivo di una chiamata a Claude (`--include-partial-messages`). Non sono eventi della run: non si salvano.
 * Mai il testo del ragionamento, mai gli input degli strumenti.
 */
export type ClaudeLiveSignal =
  | { type: 'block'; block: 'thinking' | 'text' | 'tool_use'; tool?: string }
  | { type: 'text_delta'; text: string }
  | { type: 'retry' };

/**
 * Richiesta con ascolto dal vivo. Sta qui e non nei contratti: chi non conosce `onLive` la tratta come una richiesta
 * normale, e senza `onLive` il CLI parte come prima.
 */
export type ClaudeLiveRequest = ClaudeRunRequest & { onLive?: (signal: ClaudeLiveSignal) => void };

/**
 * Esito di una risposta fermata da un controllo di sicurezza di Claude (`stop_reason: "refusal"`): è il testo del
 * `result` in errore. Il runner lo riconosce e chiude la run senza ritentare.
 */
export const CLAUDE_REFUSAL_TEXT = 'Un controllo di sicurezza automatico di Claude ha fermato la risposta';
