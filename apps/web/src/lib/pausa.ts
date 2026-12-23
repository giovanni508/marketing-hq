import { claudeLimitWhen } from '@hq/core/browser';

/**
 * La pausa di un computer quando finisce il limite di Claude (decisione 553): resta acceso, ma non prende lavori di
 * Claude fino a un'ora precisa. Non c'è niente da sistemare: i lavori in coda ripartono da soli.
 */
interface Pausable {
  pausedUntil: string | null;
}

export const isPaused = (d: Pausable, nowMs: number): boolean =>
  d.pausedUntil !== null && new Date(d.pausedUntil).getTime() > nowMs;

/** «riprende alle 15:00», «riprende domani alle 09:00»; null se non è in pausa. */
export const resumeText = (d: Pausable, nowMs: number): string | null =>
  isPaused(d, nowMs)
    ? `riprende ${claudeLimitWhen(new Date(d.pausedUntil as string), new Date(nowMs))}`
    : null;

/**
 * La pausa di tutta la squadra: solo se nessun computer acceso può lavorare. Torna il primo che riprende. Un computer
 * spento mentre era in pausa conta ancora: i lavori aspettano lui.
 */
export function teamPause<T extends Pausable>(
  devices: readonly T[],
  online: (d: T) => boolean,
  nowMs: number,
): T | null {
  const inUse = devices.filter((d) => online(d) || isPaused(d, nowMs));
  if (inUse.some((d) => !isPaused(d, nowMs))) return null;
  return (
    [...inUse].sort((a, b) => (a.pausedUntil as string).localeCompare(b.pausedUntil as string))[0] ?? null
  );
}
