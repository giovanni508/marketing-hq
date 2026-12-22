import type { RunEvent } from '@hq/core/browser';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DataSource, OfficinaListener } from '../../data/source';
import { OfficinaStore } from './officina-store';

const NOW = new Date('2026-12-22T09:00:10.000Z');
const run = (status: string) => ({
  client: null,
  run: {
    id: 'r1',
    agentSlug: 'tony-stark',
    clientId: null,
    automationId: null,
    status,
    attempts: 1,
    input: {},
    output: null,
    startedAt: '2026-12-22T09:00:00.000Z',
    finishedAt: status === 'running' ? null : '2026-12-22T09:00:09.000Z',
    createdAt: '2026-12-22T09:00:00.000Z',
  },
});
const event = (id: string, message: string): RunEvent => ({
  id,
  workspaceId: 'w',
  runId: 'r1',
  seq: Number(id.slice(1)),
  kind: 'text',
  message,
  data: null,
  createdAt: '2026-12-22T09:00:05.000Z',
});

function fakeSource() {
  let status = 'running';
  let officina: OfficinaListener | null = null;
  const topics = new Map<string, () => void>();
  const offs = { officina: vi.fn(), topic: vi.fn() };
  const listRunEventsOf = vi.fn(async () => [event('e1', 'Leggo la richiesta.')]);
  const ds = {
    now: () => NOW,
    subscribeOfficina: (_ws: string, on: OfficinaListener) => {
      officina = on;
      return offs.officina;
    },
    subscribe: (_ws: string, topic: string, l: () => void) => {
      topics.set(topic, l);
      return offs.topic;
    },
    listRuns: async () => [run(status)],
    listPlanRuns: async () => [],
    listChatChannels: async () => [],
    listChatMessages: async () => ({ messages: [], hasMore: false }),
    listRunEventsOf,
  } as unknown as DataSource;
  return {
    ds,
    offs,
    listRunEventsOf,
    officina: () => officina as OfficinaListener,
    finish: () => {
      status = 'succeeded';
      topics.get('runs')?.();
    },
  };
}

beforeEach(() => vi.useFakeTimers({ now: NOW }));
afterEach(() => vi.useRealTimers());

describe('OfficinaStore', () => {
  it('legge lo storico, raccoglie le raffiche in un aggiornamento ogni 150 ms e chiude tutto', async () => {
    const f = fakeSource();
    const store = new OfficinaStore(f.ds, 'w');
    const changed = vi.fn();
    store.subscribe(changed);
    expect(store.getState().loading).toBe(true);
    store.start();
    await vi.advanceTimersByTimeAsync(200);
    expect(store.getState()).toMatchObject({ loading: false, error: null });
    expect(store.getState().view.benches[0]?.now).toBe('Leggo la richiesta.');

    changed.mockClear();
    for (let i = 2; i < 30; i++) f.officina().event(event(`e${i}`, `Frase ${i}.`));
    await vi.advanceTimersByTimeAsync(149);
    expect(changed.mock.calls.length).toBeLessThanOrEqual(1);
    await vi.advanceTimersByTimeAsync(200);
    expect(store.getState().view.benches[0]?.now).toBe('Frase 29.');

    store.stop();
    expect(f.offs.officina).toHaveBeenCalledTimes(1);
    // run, bozze e chat
    expect(f.offs.topic).toHaveBeenCalledTimes(3);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('a run finita rilegge i suoi eventi poco dopo: l’ultima riga non si perde', async () => {
    const f = fakeSource();
    const store = new OfficinaStore(f.ds, 'w');
    store.start();
    await vi.advanceTimersByTimeAsync(200);
    const before = f.listRunEventsOf.mock.calls.length;
    f.finish();
    await vi.advanceTimersByTimeAsync(2000);
    expect(f.listRunEventsOf.mock.calls.length).toBe(before + 1);
    expect(store.getState().view.finished).toHaveLength(1);
    store.stop();
  });
});
