import { AGENT_CATALOG } from '@hq/core/browser';
import { describe, expect, it } from 'vitest';
import {
  agenciesByComputer,
  claudeConnectors,
  claudeLinkOf,
  claudeTeamSummary,
  computerLight,
  computerState,
  installerLink,
  myAgents,
  needsClaudeNotice,
  toConnect,
} from './collega-claude';
import { buildConnectionsMatrix, type MatrixInput } from './connections-matrix';

const NOW = Date.parse('2026-12-20T12:00:00Z');
const ago = (ms: number) => new Date(NOW - ms).toISOString();
const entry = (slug: string) => {
  const e = AGENT_CATALOG.find((a) => a.slug === slug);
  if (!e) throw new Error(slug);
  return e;
};

const input = (over: Partial<MatrixInput> = {}): MatrixInput => ({
  nowMs: NOW,
  client: null,
  members: [
    { userId: 'capo', displayName: 'Giulia', role: 'capo', avatarColor: null },
    { userId: 'socio', displayName: 'Marco', role: 'manager', avatarColor: null },
    { userId: 'oper', displayName: 'Sara', role: 'operatore', avatarColor: null },
    { userId: 'ospite', displayName: 'Ospite', role: 'viewer', avatarColor: null },
  ],
  assignedUserIds: [],
  devices: [
    {
      id: 'd1',
      userId: 'capo',
      name: 'PC Ufficio',
      platform: 'windows',
      capabilities: ['claude', 'ghl', 'meta-ads', 'hq-memory'],
      lastSeenAt: ago(10_000),
      pausedUntil: null,
    },
    {
      id: 'd2',
      userId: 'socio',
      name: 'Portatile Marco',
      platform: 'macos',
      capabilities: ['claude'],
      lastSeenAt: ago(3 * 3600_000),
      pausedUntil: null,
    },
  ],
  statuses: [],
  agents: [{ entry: entry('tony-stark'), enabled: true }],
  ...over,
});

const matrix = (over: Partial<MatrixInput> = {}) => buildConnectionsMatrix(input(over));
const person = (m: ReturnType<typeof matrix>, id: string) => {
  const p = m.people.find((x) => x.userId === id);
  if (!p) throw new Error(id);
  return p;
};

describe('stato della connessione di una persona', () => {
  const m = matrix();
  it('computer acceso e Claude che risponde: collegato', () => {
    const s = claudeLinkOf(person(m, 'capo'), NOW);
    expect(s.kind).toBe('linked');
    expect(s.light).toBe('green');
    expect(s.deviceName).toBe('PC Ufficio');
  });
  it('limite di Claude finito: in pausa, con l\u2019ora della ripresa; il Capo lo conta tra i collegati', () => {
    const [d1, d2] = input().devices as [MatrixInput['devices'][number], MatrixInput['devices'][number]];
    const pausedUntil = new Date(NOW + 3 * 3600_000).toISOString();
    const p = matrix({ devices: [{ ...d1, pausedUntil }, d2] });
    const s = claudeLinkOf(person(p, 'capo'), NOW);
    expect(s).toMatchObject({ kind: 'paused', light: 'yellow', label: 'In pausa' });
    expect(s.detail).toBe(
      'È finito il limite di Claude sul computer «PC Ufficio»: il lavoro riprende alle 16:00.',
    );
    expect(claudeTeamSummary(p.people, NOW).linked).toBe(2);
    const [row] = person(p, 'capo').devices as [ReturnType<typeof person>['devices'][number]];
    expect([computerState(row, NOW), computerLight(row, NOW)]).toEqual([
      'In pausa, riprende alle 16:00',
      'yellow',
    ]);
    // passata l'ora è come prima, anche se la pagina è rimasta aperta
    const later = NOW + 3 * 3600_000 + 1;
    expect(claudeLinkOf(person(p, 'capo'), later).kind).toBe('linked');
    expect(computerState(row, later)).toBe('Acceso');
    // con un secondo computer libero gli agenti lavorano da quello
    const two = matrix({
      devices: [
        { ...d1, pausedUntil },
        { ...d1, id: 'd9', name: 'Mac' },
      ],
    });
    expect(claudeLinkOf(person(two, 'capo'), NOW)).toMatchObject({ kind: 'linked', deviceName: 'Mac' });
    // spento mentre era in pausa: conta che è spento
    const off = matrix({ devices: [{ ...d1, pausedUntil, lastSeenAt: ago(3600_000) }] });
    expect(claudeLinkOf(person(off, 'capo'), NOW).kind).toBe('off');
  });
  it('computer spento: lo dice e da quanto', () => {
    const s = claudeLinkOf(person(m, 'socio'), NOW);
    expect(s.kind).toBe('off');
    expect(s.detail).toContain('3 ore');
  });
  it('nessun computer: non collegato', () => {
    const s = claudeLinkOf(person(m, 'oper'), NOW);
    expect(s.kind).toBe('none');
    expect(s.label).toBe('Non collegato');
  });
  it('Viewer: non serve', () => {
    expect(claudeLinkOf(person(m, 'ospite'), NOW).kind).toBe('not_needed');
  });
  it('computer acceso ma Claude rosso o assente: Claude non risponde', () => {
    const red = matrix({
      statuses: [{ userId: 'capo', connectorId: 'claude', light: 'red', accountLabel: null }],
    });
    expect(claudeLinkOf(person(red, 'capo'), NOW).kind).toBe('claude_issue');
    const noClaude = matrix({
      devices: [
        {
          id: 'd1',
          userId: 'capo',
          name: 'PC',
          platform: 'windows',
          capabilities: ['ghl'],
          lastSeenAt: ago(5_000),
          pausedUntil: null,
        },
      ],
    });
    expect(claudeLinkOf(person(noClaude, 'capo'), NOW).kind).toBe('claude_issue');
  });
  it('con due computer vale quello acceso', () => {
    const two = matrix({
      devices: [
        {
          id: 'a',
          userId: 'capo',
          name: 'Vecchio',
          platform: 'linux',
          capabilities: ['claude'],
          lastSeenAt: ago(86400_000),
          pausedUntil: null,
        },
        {
          id: 'b',
          userId: 'capo',
          name: 'Nuovo',
          platform: 'windows',
          capabilities: ['claude'],
          lastSeenAt: ago(1000),
          pausedUntil: null,
        },
      ],
    });
    expect(claudeLinkOf(person(two, 'capo'), NOW).deviceName).toBe('Nuovo');
  });
  it('non mostra mai account: il testo non contiene l\u2019etichetta dell\u2019account', () => {
    const withAcc = matrix({
      statuses: [
        { userId: 'capo', connectorId: 'claude', light: 'green', accountLabel: 'giulia@example.com' },
      ],
    });
    const s = claudeLinkOf(person(withAcc, 'capo'), NOW);
    expect(JSON.stringify(s)).not.toContain('giulia@example.com');
  });
});

describe('riepilogo per il Capo', () => {
  it('conta chi ha collegato e nomina chi manca (i Viewer non contano)', () => {
    const s = claudeTeamSummary(matrix().people, NOW);
    expect(s.total).toBe(3);
    expect(s.linked).toBe(2); // Giulia acceso, Marco spento ma collegato
    expect(s.toDo).toEqual(['Sara']);
    expect(s.text).toBe('2 su 3 hanno collegato Claude. Manca a: Sara.');
  });
  it('tutti collegati', () => {
    const all = matrix({ members: input().members.filter((x) => x.userId === 'capo') });
    expect(claudeTeamSummary(all.people, NOW).text).toBe('Tutti hanno collegato Claude (1 su 1).');
  });
  it('uno solo: al singolare', () => {
    const one = matrix({ devices: input().devices.slice(0, 1) });
    expect(claudeTeamSummary(one.people, NOW).text).toBe('1 su 3 ha collegato Claude. Manca a: Marco, Sara.');
  });
});

describe('avviso nella Caverna', () => {
  const people = matrix().people;
  it('compare a chi può operare e non ha nessun computer', () => {
    expect(needsClaudeNotice(people, 'oper', 'operatore')).toBe(true);
  });
  it('non compare a chi ha un computer, anche spento', () => {
    expect(needsClaudeNotice(people, 'capo', 'capo')).toBe(false);
    expect(needsClaudeNotice(people, 'socio', 'manager')).toBe(false);
  });
  it('non compare ai Viewer, senza ruolo o se non sono nell\u2019elenco', () => {
    expect(needsClaudeNotice(people, 'ospite', 'viewer')).toBe(false);
    expect(needsClaudeNotice(people, 'oper', null)).toBe(false);
    expect(needsClaudeNotice(people, 'sconosciuto', 'capo')).toBe(false);
  });
});

describe('cosa posso eseguire e cosa mi manca', () => {
  it('chi ha tutto: pronto; chi non ha i connettori: nomina cosa manca', () => {
    const m = matrix({
      agents: [
        { entry: entry('tony-stark'), enabled: true },
        { entry: entry('clark-kent'), enabled: true },
      ],
    });
    const capo = myAgents(m, 'capo');
    expect(capo.ready.length + capo.waiting.length).toBe(2);
    const marco = myAgents(m, 'socio');
    const tony = [...marco.ready, ...marco.waiting].find((a) => a.slug === 'tony-stark');
    expect(tony?.state).toBe('missing_connectors');
    expect(tony?.message).toBe(
      'Manca Meta Ads sul computer «Portatile Marco»: collegalo nel tuo account Claude.',
    );
    expect(marco.missingConnectors).toContain('Meta Ads');
  });
  it('dice dove si collega ciò che manca: Claude sul PC, Drive dal suo riquadro, il resto su claude.ai', () => {
    const missing = (...ids: string[]) => {
      const m = matrix();
      for (const a of m.agents)
        a.people = [
          {
            userId: 'capo',
            name: 'Giulia',
            state: 'missing_connectors',
            deviceName: 'PC Ufficio',
            message: '',
            missing: ids.map((id) => ({ id, name: id.toUpperCase() })),
          },
        ];
      return myAgents(m, 'capo');
    };
    expect(missing('claude').waiting[0]?.message).toContain('riaprilo ed entra con il tuo account');
    expect(missing('google-drive').waiting[0]?.message).toContain('riquadro Google Drive');
    expect(missing('gmail', 'ghl').waiting[0]?.message).toBe(
      'Mancano GMAIL e GHL sul computer «PC Ufficio»: collegali da questa pagina.',
    );
    expect(toConnect(missing('claude', 'google-drive', 'gmail'))).toEqual({
      onClaude: ['GMAIL'],
      drive: true,
    });
    expect(toConnect(missing('ghl'))).toEqual({ onClaude: ['GHL'], drive: false });
  });
  it('senza computer: nessuno pronto, e dice che serve il computer', () => {
    const r = myAgents(matrix(), 'oper');
    expect(r.ready).toEqual([]);
    expect(r.waiting[0]?.state).toBe('no_device');
    expect(r.waiting[0]?.message).toContain('Ti serve il computer');
  });
  it('persona non nell\u2019elenco: niente righe', () => {
    expect(myAgents(matrix(), 'x')).toEqual({ ready: [], waiting: [], missingConnectors: [] });
  });
});

describe('connettori nel mio Claude', () => {
  it('dall\u2019inventario: nomi di HQ, stato, nessun URL', () => {
    const r = claudeConnectors(
      {
        mcpServers: [
          { name: 'claude.ai Dropbox', connectorId: 'dropbox', status: 'needs_auth' },
          { name: 'mio-server', connectorId: null, status: 'connected' },
          { name: 'ghl', connectorId: 'ghl', status: 'failed' },
        ],
      },
      null,
    );
    expect(r.source).toBe('inventory');
    expect(r.rows.map((x) => [x.name, x.light])).toEqual([
      ['Dropbox', 'yellow'],
      ['mio-server', 'green'],
      ['GoHighLevel', 'red'],
    ]);
    // «Autorizza» solo sui connettori da autorizzare, con il nome del server per trovare l'indirizzo
    expect(r.rows.map((x) => [x.serverName, x.needsAuth])).toEqual([
      ['claude.ai Dropbox', true],
      ['mio-server', false],
      ['ghl', false],
    ]);
  });
  it('senza inventario: le spie che HQ conosce, senza Claude e senza i grigi', () => {
    const p = person(matrix(), 'capo');
    const r = claudeConnectors(null, p);
    expect(r.source).toBe('status');
    expect(r.rows.map((x) => x.key)).toEqual(expect.arrayContaining(['ghl', 'meta-ads']));
    expect(r.rows.map((x) => x.key)).not.toContain('claude');
  });
  it('senza niente: vuoto', () => {
    expect(claudeConnectors(null, person(matrix(), 'oper'))).toEqual({ source: 'none', rows: [] });
  });
});

describe('agenzie abilitate sul computer', () => {
  it('raggruppa per nome di computer, senza doppioni', () => {
    expect(
      agenciesByComputer([
        { agencyName: 'Sales Process', deviceNames: ['PC Ufficio', 'PC Ufficio'] },
        { agencyName: 'Giovanni', deviceNames: ['PC Ufficio', 'Portatile'] },
      ]),
    ).toEqual({ 'PC Ufficio': ['Sales Process', 'Giovanni'], Portatile: ['Giovanni'] });
  });
});

describe('pulsante dell\u2019installer', () => {
  it('con un indirizzo https è attivo', () => {
    expect(installerLink(' https://example.com/hq-computer-setup.exe ')?.href).toBe(
      'https://example.com/hq-computer-setup.exe',
    );
  });
  it('senza variabile, vuota, non https o non valida: spento', () => {
    for (const v of [
      undefined,
      null,
      '',
      '   ',
      'http://example.com/a.exe',
      'javascript:alert(1)',
      'non un url',
    ])
      expect(installerLink(v)).toBeNull();
  });
});
