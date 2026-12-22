import { describe, expect, it } from 'vitest';
import type { RunContext } from '../src/contracts/index.ts';
import { nowInWords } from '../src/defaults/time.ts';
import { renderContext, renderExecutionContext } from '../src/runner/prompt.ts';

const ctx = (over: Partial<RunContext> = {}) =>
  ({
    client: null,
    playbooks: [],
    memory: [],
    lessons: [],
    driveMaterials: [],
    options: {},
    budget: { maxPerRunEur: 1, workspaceMonthlyCapEur: 0, clientMonthlyCapEur: null, spentThisMonthEur: 0 },
    timezone: 'Europe/Rome',
    createdAt: '2026-12-22T19:40:12.345Z',
    ...over,
  }) as unknown as RunContext;

describe('data e ora della run', () => {
  it('giorno, ora e scarto da UTC nel fuso indicato, anche con l’ora legale', () => {
    expect(nowInWords(new Date('2026-12-22T19:40:12.345Z'))).toBe(
      'martedì 22 dicembre 2026, ore 20:40 (fuso Europe/Rome, UTC+1)',
    );
    expect(nowInWords(new Date('2026-07-01T22:05:00Z'))).toBe(
      'giovedì 2 luglio 2026, ore 00:05 (fuso Europe/Rome, UTC+2)',
    );
    expect(nowInWords(new Date('2026-12-22T19:40:00Z'), 'America/New_York')).toContain('14:40');
    expect(nowInWords(new Date('2026-12-22T19:40:00Z'), 'America/New_York')).toContain('UTC-5');
    expect(nowInWords(new Date('2026-12-22T19:40:00Z'), 'Asia/Kolkata')).toContain('UTC+5:30');
  });

  it('l’agente la legge in cima al contesto, anche quando esegue una bozza approvata', () => {
    for (const text of [renderContext(ctx(), [], null), renderExecutionContext(ctx())]) {
      expect(text.startsWith('## Adesso\n')).toBe(true);
      expect(text).toContain('martedì 22 dicembre 2026, ore 20:40');
      expect(text).toContain('## Cliente');
    }
  });
});
