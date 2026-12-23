/**
 * Date nel fuso del workspace (default Europe/Rome). Mese della spesa, cartelle `AAAA-MM` e nomi dei file
 * seguono il calendario italiano, non UTC: le 23:30 UTC del 31 dicembre sono già gennaio a Roma.
 */
export const DEFAULT_TIME_ZONE = 'Europe/Rome';

/** Giorno `AAAA-MM-GG` nel fuso indicato. */
export function zonedDay(date: Date, timeZone: string = DEFAULT_TIME_ZONE): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
}

/** Mese `AAAA-MM` nel fuso indicato (default Roma). */
export function romeMonth(date: Date, timeZone: string = DEFAULT_TIME_ZONE): string {
  return zonedDay(date, timeZone).slice(0, 7);
}

/** Scarto (ms) tra l'ora locale del fuso e UTC in un istante. */
function offsetMs(instant: number, timeZone: string): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(new Date(instant));
  const n = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? 0);
  return Date.UTC(n('year'), n('month') - 1, n('day'), n('hour'), n('minute'), n('second')) - instant;
}

/** Data e ora in parole: "martedì 22 dicembre 2026, ore 20:40". */
export function dateInWords(date: Date, timeZone: string = DEFAULT_TIME_ZONE): string {
  const day = new Intl.DateTimeFormat('it-IT', { timeZone, dateStyle: 'full' }).format(date);
  const time = new Intl.DateTimeFormat('it-IT', { timeZone, timeStyle: 'short' }).format(date);
  return `${day}, ore ${time}`;
}

/** Data e ora in parole, con lo scarto da UTC calcolato: "martedì 22 dicembre 2026, ore 20:40 (fuso Europe/Rome, UTC+1)". */
export function nowInWords(date: Date, timeZone: string = DEFAULT_TIME_ZONE): string {
  const minutes = Math.round(offsetMs(date.getTime(), timeZone) / 60_000);
  const rest = Math.abs(minutes) % 60;
  const utc = `UTC${minutes < 0 ? '-' : '+'}${Math.trunc(Math.abs(minutes) / 60)}${rest ? `:${String(rest).padStart(2, '0')}` : ''}`;
  return `${dateInWords(date, timeZone)} (fuso ${timeZone}, ${utc})`;
}

/** Il giorno `AAAA-MM-GG` di `n` giorni dopo (o prima, con `n` negativo). */
export function shiftDay(day: string, n: number): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** Istante UTC della mezzanotte locale del giorno `AAAA-MM-GG`. */
export function dayStartUtc(day: string, timeZone: string = DEFAULT_TIME_ZONE): Date {
  const guess = new Date(`${day}T00:00:00Z`).getTime();
  const first = guess - offsetMs(guess, timeZone);
  return new Date(guess - offsetMs(first, timeZone));
}

/** Istante UTC di una data e ora locali nel fuso indicato (es. 2027-01-12 10:00 a Roma). */
export function zonedTimeToUtc(date: string, time: string, timeZone: string = DEFAULT_TIME_ZONE): Date {
  const guess = new Date(`${date}T${time}:00Z`).getTime();
  const first = guess - offsetMs(guess, timeZone);
  // seconda passata: attorno ai cambi d'ora
  return new Date(guess - offsetMs(first, timeZone));
}

/** Un momento dei prossimi giorni in due parole: «alle 15:00», «domani alle 09:00», «il 28/12 alle 09:00». */
export function whenInWords(at: Date, now: Date, timeZone: string = DEFAULT_TIME_ZONE): string {
  const time = new Intl.DateTimeFormat('it-IT', { timeZone, hour: '2-digit', minute: '2-digit' }).format(at);
  const day = zonedDay(at, timeZone);
  const today = zonedDay(now, timeZone);
  if (day === today) return `alle ${time}`;
  if (day === shiftDay(today, 1)) return `domani alle ${time}`;
  return `il ${day.slice(8)}/${day.slice(5, 7)} alle ${time}`;
}

/** Istante UTC della mezzanotte locale del primo giorno del mese `AAAA-MM`. */
function monthStartUtc(year: number, monthIndex: number, timeZone: string): Date {
  const guess = Date.UTC(year, monthIndex, 1);
  const first = guess - offsetMs(guess, timeZone);
  return new Date(guess - offsetMs(first, timeZone));
}

/** Intervallo `[from, to)` in UTC del mese `AAAA-MM` nel fuso indicato (per le somme del registro costi). */
export function monthBoundsUtc(
  month: string,
  timeZone: string = DEFAULT_TIME_ZONE,
): { from: Date; to: Date } {
  const m = /^(\d{4})-(\d{2})$/.exec(month);
  if (!m) throw new Error(`mese non valido: ${month} (atteso AAAA-MM)`);
  const y = Number(m[1]);
  const mi = Number(m[2]) - 1;
  return { from: monthStartUtc(y, mi, timeZone), to: monthStartUtc(y, mi + 1, timeZone) };
}
