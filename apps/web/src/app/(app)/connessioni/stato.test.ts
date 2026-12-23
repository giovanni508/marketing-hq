import { describe, expect, it } from 'vitest';
import type { ConnectionsMatrix, ConnectionsPerson, ConnectorView, WhoCanRun } from '@/data/types';
import { fixPlace, mineOf, splitServices, withMyClaude } from './stato';

const c = (id: string, light: ConnectorView['light'], p: Partial<ConnectorView> = {}): ConnectorView => ({
  id,
  name: id,
  service: id,
  ownership: 'personal',
  statusBar: false,
  light,
  accountLabel: null,
  latencyMs: null,
  detail: null,
  lastCheckedAt: null,
  expectedAccount: null,
  accountMismatch: false,
  people: [],
  reach: [],
  ...p,
});
const ids = (l: ConnectorView[]) => l.map((x) => x.id);

describe('Connessioni: cosa va sistemato', () => {
  it('errori, avvisi, account sbagliato e ciò che serve a un agente vanno in cima, errori per primi', () => {
    const r = splitServices(
      [
        c('a', 'green'),
        c('b', 'yellow'),
        c('c', 'red'),
        c('d', 'grey'),
        c('e', 'grey'),
        c('f', 'green', { accountMismatch: true }),
      ],
      new Map([['d', 2]]),
    );
    expect(ids(r.toFix)).toEqual(['c', 'b', 'f', 'd']);
    expect(ids(r.ok)).toEqual(['a']);
    expect(ids(r.off)).toEqual(['e']);
  });
  it('indica dove si sistema', () => {
    expect(fixPlace(c('claude', 'red'))).toBe('collega');
    expect(fixPlace(c('google-drive', 'grey'))).toBe('collega');
    expect(fixPlace(c('gmail', 'grey'))).toBe('claude-ai');
    expect(fixPlace(c('gmail', 'yellow'))).toBeNull();
    expect(fixPlace(c('supabase', 'red', { ownership: 'app' }))).toBeNull();
  });
});

describe('Connessioni: cosa manca a chi guarda', () => {
  const NOW = Date.parse('2026-12-22T10:00:00.000Z');
  const pc = (agoMs: number) => ({
    id: 'd1',
    name: 'PC ufficio',
    platform: 'windows' as const,
    online: agoMs < 120_000,
    lastSeenAt: new Date(NOW - agoMs).toISOString(),
    pausedUntil: null,
  });
  const person = (p: Partial<ConnectionsPerson>): ConnectionsPerson => ({
    userId: 'u1',
    name: 'Ada',
    role: 'operatore',
    avatarColor: null,
    devices: [],
    connectors: [],
    lastCheckedAt: null,
    ...p,
  });
  const who = (state: WhoCanRun['state'], missing: string[] = []): WhoCanRun => ({
    userId: 'u1',
    name: 'Ada',
    state,
    deviceName: null,
    message: '',
    missing: missing.map((id) => ({ id, name: id })),
  });
  const matrix = (p: ConnectionsPerson, agents: WhoCanRun[]): ConnectionsMatrix => ({
    client: null,
    people: [p],
    agents: agents.map((w, i) => ({
      agentSlug: `a${i}`,
      agentName: `Agente ${i}`,
      heroName: `A${i}`,
      color: '#ffffff',
      enabled: true,
      required: [],
      clientIssues: [],
      people: [w],
      readyCount: 0,
      summary: '',
    })),
  });
  const servers = [c('claude', 'green'), c('ghl', 'grey')];

  it('senza computer Claude va in cima, anche se il server lo dà verde', () => {
    const m = mineOf(matrix(person({}), [who('no_device'), who('no_device')]), 'u1', NOW);
    expect(m.needed.get('claude')).toBe(2);
    const list = withMyClaude(servers, m.claude);
    expect(list[0]).toMatchObject({ light: 'grey', detail: expect.stringContaining('Nessun computer') });
    const r = splitServices(list, m.needed);
    expect(ids(r.toFix)).toEqual(['claude']);
    expect(ids(r.ok)).toEqual([]);
  });
  it('computer acceso ma Claude che non risponde: è un errore', () => {
    const p = person({
      devices: [pc(5_000)],
      connectors: [{ id: 'claude', name: 'Claude', light: 'red', accountLabel: null }],
    });
    const m = mineOf(matrix(p, [who('missing_connectors', ['claude'])]), 'u1', NOW);
    const r = splitServices(withMyClaude(servers, m.claude), m.needed);
    expect(r.toFix.map((x) => [x.id, x.light])).toEqual([['claude', 'red']]);
  });
  it('limite di Claude finito: niente da sistemare', () => {
    const p = person({
      devices: [{ ...pc(5_000), pausedUntil: new Date(NOW + 3_600_000).toISOString() }],
      connectors: [{ id: 'claude', name: 'Claude', light: 'green', accountLabel: null }],
    });
    const m = mineOf(matrix(p, [who('paused')]), 'u1', NOW);
    expect(m.claude?.kind).toBe('paused');
    expect(withMyClaude(servers, m.claude)).toBe(servers);
    expect(m.needed.size).toBe(0);
  });
  it('conta quanti agenti aspettano ogni servizio; con il computer spento non inventa un guasto', () => {
    const p = person({
      devices: [pc(3 * 3_600_000)],
      connectors: [{ id: 'claude', name: 'Claude', light: 'green', accountLabel: null }],
    });
    const m = mineOf(
      matrix(p, [
        who('missing_connectors', ['ghl']),
        who('missing_connectors', ['ghl', 'gmail']),
        who('device_off'),
      ]),
      'u1',
      NOW,
    );
    expect([...m.needed]).toEqual([
      ['ghl', 2],
      ['gmail', 1],
    ]);
    expect(m.claude?.kind).toBe('off');
    expect(withMyClaude(servers, m.claude)).toBe(servers);
  });
});
