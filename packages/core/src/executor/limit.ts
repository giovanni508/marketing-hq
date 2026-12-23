import { DEFAULT_TIME_ZONE, shiftDay, zonedDay } from '../defaults/time.ts';

/**
 * Il limite di Claude (decisione 553). Il piano della persona dà un tanto ogni cinque ore e ogni settimana: quando
 * finisce, Claude Code non risponde più fino a un'ora precisa. Non è un errore del lavoro: si aspetta quell'ora.
 */

/** Quanto si aspetta quando Claude non dice fino a quando. */
export const CLAUDE_LIMIT_FALLBACK_MS = 30 * 60_000;
/** Il limite più lungo è quello settimanale: un'attesa oltre è un dato sbagliato. */
export const CLAUDE_LIMIT_MAX_MS = 8 * 24 * 3600_000;
/** Si riparte un momento dopo l'ora detta, per non arrivare un secondo prima. */
const MARGIN_MS = 30_000;

export interface ClaudeLimit {
  /** Quando Claude torna a rispondere (ISO). */
  until: string;
  /** Falso se è finito il limite di un modello solo: gli altri lavori possono andare avanti. */
  allModels: boolean;
}

/** L'attesa da un `resetsAt` in secondi (o millisecondi) Unix: assente, passato o assurdo vale mezz'ora. */
export function claudeLimitUntil(resetsAt: number | null, now: Date): Date {
  const ms = resetsAt === null ? 0 : resetsAt > 1e12 ? resetsAt : resetsAt * 1000;
  const wait = ms + MARGIN_MS - now.getTime();
  return new Date(
    now.getTime() + (wait > 0 && wait <= CLAUDE_LIMIT_MAX_MS ? wait : CLAUDE_LIMIT_FALLBACK_MS),
  );
}

/** «alle 15:00», «domani alle 09:00», «il 28/12 alle 09:00». */
export function claudeLimitWhen(until: Date, now: Date, timeZone: string = DEFAULT_TIME_ZONE): string {
  const time = new Intl.DateTimeFormat('it-IT', { timeZone, hour: '2-digit', minute: '2-digit' }).format(
    until,
  );
  const day = zonedDay(until, timeZone);
  const today = zonedDay(now, timeZone);
  if (day === today) return `alle ${time}`;
  if (day === shiftDay(today, 1)) return `domani alle ${time}`;
  return `il ${day.slice(8)}/${day.slice(5, 7)} alle ${time}`;
}

const TEXT_START = 'È finito il limite di Claude';

export function claudeLimitText(limit: ClaudeLimit, now: Date): string {
  return `${TEXT_START}${limit.allModels ? '' : ' per il modello di questo agente'}: riprende ${claudeLimitWhen(new Date(limit.until), now)}.`;
}

/** Una run chiusa per il limite, riconosciuta dal suo errore: non è un guasto, e il lavoro riparte da solo. */
export const isClaudeLimitText = (error: string | null | undefined): boolean =>
  (error ?? '').startsWith(TEXT_START);

/** Una chiamata a Claude fermata dal limite: chi la riceve rimanda il lavoro, non lo dà per fallito. */
export class ClaudeLimitError extends Error {
  readonly limit: ClaudeLimit;
  constructor(limit: ClaudeLimit, message: string) {
    super(message);
    this.name = 'ClaudeLimitError';
    this.limit = limit;
  }
}
