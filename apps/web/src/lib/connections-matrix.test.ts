import { AGENT_CATALOG } from '@hq/core/browser';
import { describe, expect, it } from 'vitest';
import { buildConnectionsMatrix, DEVICE_ONLINE_MS, type MatrixInput, offFor } from './connections-matrix';

const NOW = Date.parse('2026-12-20T12:00:00Z');
const ago = (ms: number) => new Date(NOW - ms).toISOString();
const entry = (slug: string) => {
  const e = AGENT_CATALOG.find((a) => a.slug === slug);
  if (!e) throw new Error(slug);
  return e;
};

const base = (over: Partial<MatrixInput> = {}): MatrixInput => ({
  nowMs: NOW,
  client: { id: 'c1', name: 'Pizzeria Ancora', accountServices: ['meta-ads'] },
  members: [
    { userId: 'giovanni', displayName: 'Giovanni', role: 'capo', avatarColor: null },
    { userId: 'socio', displayName: 'Socio', role: 'manager', avatarColor: null },
    { userId: 'oper', displayName: 'Operatore', role: 'operatore', avatarColor: null },
    { userId: 'view', displayName: 'Viewer', role: 'viewer', avatarColor: null },
  ],
  assignedUserIds: ['socio'],
  devices: [
    {
      id: 'd1',
      userId: 'giovanni',
      name: 'PC Ufficio',
      platform: 'windows',
      capabilities: ['claude', 'meta-ads', 'ghl', 'google-drive', 'hq-memory'],
      lastSeenAt: ago(10_000),
      pausedUntil: null,
    },
    {
      id: 'd2',
      userId: 'socio',
      name: 'Portatile Socio',
      platform: 'macos',
      capabilities: ['claude', 'meta-ads', 'hq-memory'],
      lastSeenAt: ago(2 * 3600_000),
      pausedUntil: null,
    },
    {
      id: 'd3',
      userId: 'oper',
      name: 'Portatile Operatore',
      platform: 'windows',
      capabilities: ['claude'],
      lastSeenAt: ago(5_000),
      pausedUntil: null,
    },
  ],
  statuses: [],
  agents: [{ entry: entry('tony-stark'), enabled: true }],
  ...over,
});

const who = (m: ReturnType<typeof buildConnectionsMatrix>, slug: string, userId: string) => {
  const row = m.agents.find((a) => a.agentSlug === slug);
  const w = row?.people.find((p) => p.userId === userId);
  if (!w) throw new Error(`${slug}/${userId}`);
  return w;
};

describe('chi può eseguire cosa', () => {
  it('stesse regole del claim: acceso, assegnato, connettori', () => {
    const m = buildConnectionsMatrix(base());
    expect(who(m, 'tony-stark', 'giovanni').state).toBe('ready'); // Capo: non serve l'assegnazione
    expect(who(m, 'tony-stark', 'socio').state).toBe('device_off'); // assegnato, ha Meta, ma spento da 2 ore
    expect(who(m, 'tony-stark', 'oper').state).toBe('not_assigned'); // l'assegnazione viene prima dei connettori
    expect(who(m, 'tony-stark', 'view').state).toBe('cannot_operate');
  });

  it('computer in pausa per il limite di Claude: non parte adesso, e lo dice', () => {
    const [d1, ...rest] = base().devices as [MatrixInput['devices'][number]];
    const pausedUntil = new Date(NOW + 3 * 3600_000).toISOString();
    const m = buildConnectionsMatrix(base({ devices: [{ ...d1, pausedUntil }, ...rest] }));
    expect(who(m, 'tony-stark', 'giovanni')).toMatchObject({
      state: 'paused',
      message: 'Sul computer «PC Ufficio» è finito il limite di Claude: riprende alle 16:00, da solo.',
    });
    expect(m.agents[0]).toMatchObject({
      readyCount: 0,
      summary: 'In pausa per Giovanni: è finito il limite di Claude, riprende da solo.',
    });
  });

  it('nomina il connettore mancante e il computer', () => {
    const m = buildConnectionsMatrix(base({ assignedUserIds: ['socio', 'oper'] }));
    const w = who(m, 'tony-stark', 'oper');
    expect(w.state).toBe('missing_connectors');
    expect(w.missing.map((x) => x.id)).toEqual(['meta-ads']);
    expect(w.message).toContain('Meta Ads');
    expect(w.message).toContain('Portatile Operatore');
  });

  it('una persona senza computer lo dice', () => {
    const m = buildConnectionsMatrix(base({ devices: [] }));
    expect(who(m, 'tony-stark', 'giovanni').state).toBe('no_device');
  });

  it('un computer visto da meno di 120 s è acceso, da più è spento', () => {
    const m = (age: number) =>
      buildConnectionsMatrix(
        base({
          devices: [
            {
              id: 'd1',
              userId: 'giovanni',
              name: 'PC',
              platform: 'windows',
              capabilities: ['claude', 'meta-ads'],
              lastSeenAt: ago(age),
              pausedUntil: null,
            },
          ],
        }),
      );
    expect(who(m(DEVICE_ONLINE_MS - 1000), 'tony-stark', 'giovanni').state).toBe('ready');
    expect(who(m(DEVICE_ONLINE_MS + 1000), 'tony-stark', 'giovanni').state).toBe('device_off');
  });

  it('sceglie il computer più adatto tra i suoi', () => {
    const m = buildConnectionsMatrix(
      base({
        devices: [
          {
            id: 'a',
            userId: 'giovanni',
            name: 'Vecchio',
            platform: 'windows',
            capabilities: ['claude'],
            lastSeenAt: ago(1000),
            pausedUntil: null,
          },
          {
            id: 'b',
            userId: 'giovanni',
            name: 'Nuovo',
            platform: 'windows',
            capabilities: ['claude', 'meta-ads'],
            lastSeenAt: ago(60_000),
            pausedUntil: null,
          },
        ],
      }),
    );
    const w = who(m, 'tony-stark', 'giovanni');
    expect(w.state).toBe('ready');
    expect(w.deviceName).toBe('Nuovo');
  });

  it('il riassunto nomina chi può partire adesso', () => {
    const m = buildConnectionsMatrix(base());
    const row = m.agents[0];
    expect(row?.readyCount).toBe(1);
    expect(row?.summary).toBe('Può partire adesso: Giovanni.');
  });

  it('nessuno acceso: dice chi serve, con "spento da"', () => {
    const m = buildConnectionsMatrix(
      base({
        devices: base().devices.filter((d) => d.userId === 'socio'),
      }),
    );
    expect(m.agents[0]?.summary).toBe(
      'Per lanciare Kai (Tony Stark) su Pizzeria Ancora serve qualcuno assegnato con Meta Ads collegato: Socio (spento da 2 ore).',
    );
  });

  it('agente spento per il cliente e account mancante sul cliente', () => {
    const m = buildConnectionsMatrix(
      base({
        client: { id: 'c1', name: 'Pizzeria Ancora', accountServices: [] },
        agents: [{ entry: entry('tony-stark'), enabled: false }],
      }),
    );
    expect(m.agents[0]?.summary).toContain('spento per Pizzeria Ancora');
    expect(m.agents[0]?.clientIssues[0]).toContain('Nessun account Meta Ads');
  });

  it('mostra solo agenti attivi e non di sistema, e mai token nelle persone', () => {
    const m = buildConnectionsMatrix(
      base({ agents: AGENT_CATALOG.map((entry) => ({ entry, enabled: true })) }),
    );
    expect(m.agents.every((a) => !AGENT_CATALOG.find((e) => e.slug === a.agentSlug)?.system)).toBe(true);
    expect(JSON.stringify(m.people)).not.toMatch(/token|secret|password/i);
    const giovanni = m.people.find((p) => p.userId === 'giovanni');
    expect(giovanni?.connectors.find((c) => c.id === 'meta-ads')?.light).toBe('green');
    expect(giovanni?.devices[0]?.online).toBe(true);
  });

  it('senza cliente (vista per persona) nessuna regola di assegnazione', () => {
    const m = buildConnectionsMatrix(base({ client: null }));
    expect(who(m, 'tony-stark', 'oper').state).not.toBe('not_assigned');
  });
});

describe('offFor', () => {
  it('minuti, ore, giorni', () => {
    expect(offFor(ago(5 * 60_000), NOW)).toBe('5 minuti');
    expect(offFor(ago(3600_000), NOW)).toBe('1 ora');
    expect(offFor(ago(2 * 86400_000), NOW)).toBe('2 giorni');
  });
});
