import { describe, expect, it } from 'vitest';
import type { RunView } from '@/data/types';
import { activitySummary, processesByClient, sinceText } from './client-activity';

const CLIENT = '00000000-0000-4000-8000-0000000000c1';
const NOW = new Date('2026-12-21T14:00:00.000Z');
const run = (over: Record<string, unknown>, status: string, clientId: string | null = CLIENT): RunView =>
  ({
    run: {
      id: `r-${Math.random()}`,
      status,
      clientId,
      startedAt: status === 'running' ? '2026-12-21T13:57:00.000Z' : null,
      createdAt: '2026-12-21T13:56:00.000Z',
      ...over,
    },
    agent: { slug: 'clark-kent', color: '#86bbea', role: 'Ricercatore', hero: { name: 'Nilo' } },
    client: null,
    launcherName: 'Giovanni',
    deviceName: null,
  }) as unknown as RunView;

describe('processi attivi per cliente', () => {
  it('conta solo le run in corso o in coda, e solo quelle con un cliente', () => {
    const map = processesByClient([
      run({}, 'running'),
      run({}, 'queued'),
      run({}, 'succeeded'),
      run({}, 'awaiting_approval'),
      run({}, 'running', null),
    ]);
    expect(map.size).toBe(1);
    const list = map.get(CLIENT) ?? [];
    expect(list.map((p) => p.state)).toEqual(['working', 'waiting']); // chi lavora prima di chi aspetta
    expect(list[0]?.since).toBe('2026-12-21T13:57:00.000Z');
    expect(list[1]?.since).toBe('2026-12-21T13:56:00.000Z');
  });

  it('riga breve: chi lavora, quanti', () => {
    const [one] = processesByClient([run({}, 'running')]).get(CLIENT) ?? [];
    expect(activitySummary(one ? [one] : [])).toBe('Nilo al lavoro');
    expect(activitySummary(processesByClient([run({}, 'queued')]).get(CLIENT) ?? [])).toBe('Nilo in coda');
    expect(
      activitySummary(processesByClient([run({}, 'running'), run({}, 'queued')]).get(CLIENT) ?? []),
    ).toBe('2 processi attivi');
    expect(activitySummary([])).toBe('');
  });

  it('da quanto: secondi, minuti, mai negativo', () => {
    expect(sinceText('2026-12-21T13:57:00.000Z', NOW)).toBe('da 3 min');
    expect(sinceText('2026-12-21T13:59:58.000Z', NOW)).toBe('da pochi secondi');
    expect(sinceText('2026-12-21T14:05:00.000Z', NOW)).toBe('da pochi secondi');
  });
});
