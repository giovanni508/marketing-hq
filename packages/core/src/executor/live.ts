import type { ClaudeRunRequest } from '../contracts/index.ts';

/**
 * Segnali dal vivo di una chiamata a Claude (`--include-partial-messages`). Non sono eventi della run: non si salvano.
 * Mai il testo del ragionamento, mai gli input o i risultati degli strumenti.
 *
 * Portano anche ciò che la run riceve già come evento (blocchi interi, strumenti chiamati e tornati): gli eventi il
 * runner li salva uno per uno e possono arrivare dopo i segnali della risposta seguente, qui invece l'ordine è quello
 * in cui Claude li ha scritti.
 */
export type ClaudeLiveSignal =
  /** Comincia una risposta nuova: i pezzi arrivati prima e mai consegnati interi non valgono più. */
  | { type: 'message' }
  | { type: 'block'; block: 'thinking' | 'text' | 'tool_use'; tool?: string }
  | { type: 'text_delta'; text: string }
  /** Un blocco di testo intero: prende il posto dei suoi pezzi. */
  | { type: 'text'; text: string }
  | { type: 'tool_use'; id: string; tool: string }
  | { type: 'tool_result'; id: string }
  /**
   * Claude riprova da solo: la risposta a metà si butta. `retract` = ritira anche i blocchi già consegnati interi
   * (risposta rifiutata, che un altro modello riscrive).
   */
  | { type: 'retry'; retract?: boolean };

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
