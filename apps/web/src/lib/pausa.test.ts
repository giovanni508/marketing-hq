import { describe, expect, it } from 'vitest';
import { isPaused, resumeText, teamPause } from './pausa';
import { isPostponed, runStatusOf } from './run-status';

const NOW = Date.parse('2026-12-23T09:00:00Z');
const pc = (id: string, minutes: number | null, on = true) => ({
  id,
  on,
  pausedUntil: minutes === null ? null : new Date(NOW + minutes * 60_000).toISOString(),
});

describe('pausa per il limite di Claude (decisione 553)', () => {
  it('vale fino a quell’ora, non oltre', () => {
    expect(isPaused(pc('a', null), NOW)).toBe(false);
    expect(isPaused(pc('a', 1), NOW)).toBe(true);
    expect(isPaused(pc('a', -1), NOW)).toBe(false);
    expect(resumeText(pc('a', 120), NOW)).toBe('riprende alle 12:00');
    expect(resumeText(pc('a', 24 * 60), NOW)).toBe('riprende domani alle 10:00');
    expect(resumeText(pc('a', -1), NOW)).toBeNull();
  });

  it('la squadra è ferma solo se nessun computer acceso può lavorare: riparte col primo', () => {
    const on = (d: { on: boolean }) => d.on;
    expect(teamPause([], on, NOW)).toBeNull();
    expect(teamPause([pc('a', 60), pc('b', null)], on, NOW)).toBeNull();
    // il computer libero è spento: non conta
    expect(teamPause([pc('a', 60), pc('b', null, false)], on, NOW)?.id).toBe('a');
    expect(teamPause([pc('a', 60), pc('b', 30, false)], on, NOW)?.id).toBe('b');
    expect(teamPause([pc('a', null, false)], on, NOW)).toBeNull();
  });

  it('una run fermata dal limite è rimandata, non fallita', () => {
    const run = { status: 'failed' as const, error: 'È finito il limite di Claude: riprende alle 15:00.' };
    expect(isPostponed(run)).toBe(true);
    expect(runStatusOf(run).label).toBe('Rimandato');
    expect(runStatusOf({ ...run, error: 'rete giù' }).label).toBe('Non riuscito');
    expect(runStatusOf({ status: 'succeeded', error: null }).label).toBe('Riuscito');
  });
});
