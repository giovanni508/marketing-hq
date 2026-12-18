import type { z } from 'zod';
import { stableId } from '../defaults/ids.ts';

/** Valida una fixture con il suo schema al caricamento: se un contratto cambia, il test lo segnala subito. */
export function fx<S extends z.ZodType>(schema: S, value: z.input<S>): z.output<S> {
  return schema.parse(value);
}

/** Id stabile per le fixture. */
export const fid = (key: string) => stableId(`fixture:${key}`);

/** Orari di riferimento: giovedì 17 dicembre 2026 (ora italiana = UTC+1). */
export const T = {
  yesterday: '2026-12-17T07:00:00.000Z',
  morning: '2026-12-18T07:00:00.000Z',
  morningPlus5: '2026-12-18T07:05:00.000Z',
  morningPlus12: '2026-12-18T07:12:00.000Z',
  midMorning: '2026-12-18T09:30:00.000Z',
  noon: '2026-12-18T11:00:00.000Z',
  now: '2026-12-18T11:30:00.000Z',
  inFiveMinutes: '2026-12-18T11:35:00.000Z',
  tomorrowMorning: '2026-12-19T07:00:00.000Z',
} as const;
