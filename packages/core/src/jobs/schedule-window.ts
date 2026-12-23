import { Cron } from 'croner';
import type { ScheduleSpec } from './schedule-spec.ts';

/**
 * Quanto si può recuperare un orario passato a computer spento (decisione 551): metà dell'intervallo tra un orario e
 * l'altro, mai meno di 15 minuti né più di 4 giorni. Un lavoro di ogni ora si recupera entro mezz'ora, uno del mattino in
 * giornata, uno del primo del mese anche dopo un fine settimana lungo.
 */
export const CATCH_UP = { minMs: 15 * 60_000, maxMs: 4 * 24 * 3_600_000 } as const;

export interface LastFire {
  fire: Date;
  /** Orario successivo: da lì in poi il lavoro di prima non serve più. */
  next: Date | null;
  /** Troppo tardi per recuperarlo. */
  overdue: boolean;
}

/** L'ultimo orario scattato, o null se non ce n'è uno. */
export function lastFireOf(spec: ScheduleSpec, now: Date, catchUpMs?: number): LastFire | null {
  const cron = new Cron(spec.cron, { timezone: spec.timezone, paused: true });
  const fire = cron.previousRuns(1, now)[0];
  if (!fire) return null;
  const next = cron.nextRun(fire);
  const before = cron.previousRuns(1, fire)[0];
  const gaps = [
    next ? next.getTime() - fire.getTime() : null,
    before ? fire.getTime() - before.getTime() : null,
  ];
  const gap = Math.min(...gaps.filter((g): g is number => g !== null && g > 0));
  const window =
    catchUpMs ?? Math.min(CATCH_UP.maxMs, Math.max(CATCH_UP.minMs, Number.isFinite(gap) ? gap / 2 : 0));
  return { fire, next, overdue: now.getTime() - fire.getTime() > window };
}

/** Il prossimo orario, o null se non ce n'è. */
export function nextFireOf(spec: ScheduleSpec, now: Date): Date | null {
  return new Cron(spec.cron, { timezone: spec.timezone, paused: true }).nextRun(now);
}

/** L'ultimo orario scattato prima di quel momento, o null se non ce n'è uno. */
export function fireBefore(spec: ScheduleSpec, limit: Date): Date | null {
  return new Cron(spec.cron, { timezone: spec.timezone, paused: true }).previousRuns(1, limit)[0] ?? null;
}

/** Il tratto più corto tra un orario e il successivo: per «nei feriali alle 8» è un giorno, non il fine settimana. */
export function fireGapMs(spec: ScheduleSpec, from: Date): number | null {
  const fires = new Cron(spec.cron, { timezone: spec.timezone, paused: true }).nextRuns(10, from);
  const gaps = fires.slice(1).map((at, i) => at.getTime() - (fires[i] as Date).getTime());
  return gaps.length > 0 ? Math.min(...gaps) : null;
}

const LOAD_WEEKS = 4;

/** Quante volte parte in una settimana, in media sulle prossime quattro (un lavoro mensile vale un quarto). */
export function firesPerWeek(spec: ScheduleSpec, from: Date): number {
  const cron = new Cron(spec.cron, { timezone: spec.timezone, paused: true });
  const end = from.getTime() + LOAD_WEEKS * 7 * 24 * 3_600_000;
  let n = 0;
  for (let at = cron.nextRun(from); at && at.getTime() <= end; at = cron.nextRun(at)) n += 1;
  return n / LOAD_WEEKS;
}
