import { describe, expect, it } from 'vitest';
import {
  AUTO_REFRESH_AFTER_MS,
  isLiveRefreshJob,
  lastCheckText,
  needsAutoRefresh,
  REFRESH_GIVE_UP_AFTER_MS,
  REFRESH_PENDING_TEXT,
  refreshDone,
  refreshPending,
} from './aggiorna-connettori';
import { buildConnectionsMatrix } from './connections-matrix';

const NOW = Date.parse('2026-12-21T10:00:00.000Z');
const ago = (ms: number) => new Date(NOW - ms).toISOString();

describe('controllo automatico all\u2019apertura (decisione 378)', () => {
  it('parte se non c\u2019è un controllo o se l\u2019ultimo ha più di 10 minuti', () => {
    expect(AUTO_REFRESH_AFTER_MS).toBe(10 * 60_000);
    expect(needsAutoRefresh(null, NOW)).toBe(true);
    expect(needsAutoRefresh(ago(10 * 60_000 + 1000), NOW)).toBe(true);
    expect(needsAutoRefresh(ago(10 * 60_000), NOW)).toBe(false);
    expect(needsAutoRefresh(ago(2 * 60_000), NOW)).toBe(false);
    expect(needsAutoRefresh('non-una-data', NOW)).toBe(true);
  });
});

describe('stato "controllo in corso"', () => {
  it('è in corso finché non arriva una spia più recente della richiesta, ma non per sempre', () => {
    const started = ago(20_000);
    expect(refreshPending(started, ago(5 * 60_000), NOW)).toBe(true);
    expect(refreshPending(started, null, NOW)).toBe(true);
    expect(refreshDone(started, ago(5_000))).toBe(true);
    expect(refreshPending(started, ago(5_000), NOW)).toBe(false);
    expect(refreshPending(null, null, NOW)).toBe(false);
    expect(refreshPending(ago(REFRESH_GIVE_UP_AFTER_MS + 1000), ago(60 * 60_000), NOW)).toBe(false);
    expect(REFRESH_PENDING_TEXT).toBe('Controllo in corso… (circa un minuto)');
  });

  it('l\u2019ora dell\u2019ultimo controllo si legge in italiano', () => {
    expect(lastCheckText(null, NOW)).toBe('Non ancora controllato');
    expect(lastCheckText(ago(10_000), NOW)).toBe('Ultimo controllo: adesso');
    expect(lastCheckText(ago(3 * 60_000), NOW)).toBe('Ultimo controllo: 3 minuti fa');
    expect(lastCheckText(ago(2 * 3600_000), NOW)).toBe('Ultimo controllo: 2 ore fa');
  });
});

describe('anti-doppioni', () => {
  it('un controllo in coda o in corso conta; uno finito o vecchio no', () => {
    for (const status of ['queued', 'claimed', 'running'])
      expect(isLiveRefreshJob({ status, createdAt: ago(30_000) }, NOW), status).toBe(true);
    for (const status of ['succeeded', 'failed', 'cancelled'])
      expect(isLiveRefreshJob({ status, createdAt: ago(30_000) }, NOW), status).toBe(false);
    expect(isLiveRefreshJob({ status: 'queued', createdAt: ago(11 * 60_000) }, NOW)).toBe(false);
  });
});

describe('la matrice porta l\u2019ora dell\u2019ultimo controllo di ogni persona', () => {
  const base = {
    nowMs: NOW,
    client: null,
    members: [
      { userId: 'u1', displayName: 'Uno', role: 'capo' as const, avatarColor: null },
      { userId: 'u2', displayName: 'Due', role: 'operatore' as const, avatarColor: null },
    ],
    assignedUserIds: [],
    devices: [],
    agents: [],
  };
  it('è la più recente tra le sue spie; null se non ne ha', () => {
    const m = buildConnectionsMatrix({
      ...base,
      statuses: [
        {
          userId: 'u1',
          connectorId: 'ghl',
          light: 'green',
          accountLabel: null,
          lastCheckedAt: ago(8 * 60_000),
        },
        {
          userId: 'u1',
          connectorId: 'claude',
          light: 'green',
          accountLabel: null,
          lastCheckedAt: ago(2 * 60_000),
        },
        { userId: 'u1', connectorId: 'gmail', light: 'grey', accountLabel: null, lastCheckedAt: null },
      ],
    });
    expect(m.people.find((p) => p.userId === 'u1')?.lastCheckedAt).toBe(ago(2 * 60_000));
    expect(m.people.find((p) => p.userId === 'u2')?.lastCheckedAt).toBeNull();
  });
});
