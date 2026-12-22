import { spawnSync } from 'node:child_process';
import { rmSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import {
  ACTION_GUARD_SCRIPT,
  type ActionGuardPolicy,
  AgentManifest,
  CONTRACTS_VERSION,
  createActionGuard,
  decideToolUse,
  GHL_READ_GROUPS,
  GHL_READ_OPERATIONS,
  GHL_REDUCED_OPERATIONS,
  GhlReadGroupEnum,
  type GhlReadRule,
  ghlGroupsOf,
  ghlReadMismatch,
  ghlReadOperations,
  ghlReadsFor,
  handleGuardEvent,
  parsePolicy,
  readGuardLog,
  reduceGhlResponse,
  renderGhlReadsNote,
} from '../src/index.ts';

/**
 * Letture di GoHighLevel con dati di persone (decisione 548): solo a chi le dichiara, sulla Location del cliente, con la
 * risposta ridotta prima che arrivi all'agente. Tutti i dati di questo file sono inventati.
 */
const LOC = 'loc_demo_001';
const TOOL = 'mcp__ghl__execute_operation';
const rule = (groups: Array<keyof typeof GHL_READ_GROUPS>, over: Partial<GhlReadRule> = {}): GhlReadRule => ({
  tools: [TOOL],
  operationIds: ghlReadOperations(groups),
  locationIds: [LOC],
  names: false,
  ...over,
});
const call = (operationId: string, params?: unknown, over: Record<string, unknown> = {}) => ({
  operationId,
  locationId: LOC,
  ...(params ? { params } : {}),
  ...over,
});
const november = {
  field: 'dateAdded',
  operator: 'range',
  value: { gte: '2026-11-01T00:00:00+01:00', lt: '2026-12-01T00:00:00+01:00' },
};

describe('gruppi di lettura', () => {
  it('il contratto e la guardia hanno gli stessi gruppi, e ogni operazione ha la sua riduzione', () => {
    expect([...GhlReadGroupEnum.options].sort()).toEqual(Object.keys(GHL_READ_GROUPS).sort());
    expect(Object.values(GHL_READ_GROUPS).flat().sort()).toEqual([...GHL_REDUCED_OPERATIONS].sort());
    // nessuna operazione dei gruppi è concessa a tutti, e nessuna scrive
    for (const op of GHL_REDUCED_OPERATIONS) {
      expect(GHL_READ_OPERATIONS, op).not.toContain(op);
      expect(op).toMatch(/^(count|search|get|list|invoices\.list)-/);
    }
  });

  it('senza gruppi si legge solo la configurazione; con un gruppo solo quello', () => {
    expect(ghlReadOperations()).toEqual([...GHL_READ_OPERATIONS]);
    expect(ghlReadMismatch(rule([]), call('search-opportunity', { query: { limit: 1 } }))).toMatch(
      /non nell'elenco/,
    );
    const deals = rule(['deals']);
    expect(
      ghlReadMismatch(deals, call('search-opportunity', { query: { limit: 20, status: 'won' } })),
    ).toBeNull();
    expect(ghlReadMismatch(deals, call('get-pipelines'))).toBeNull();
    expect(ghlReadMismatch(deals, call('get-contact', { path: { contactId: 'c_1' } }))).toMatch(
      /non nell'elenco/,
    );
    expect(ghlGroupsOf(deals)).toEqual(['deals']);
  });

  it('la Location resta quella del cliente e le scritture restano negate', () => {
    const all = rule(['leads', 'deals', 'appointments', 'payments', 'conversations', 'contact']);
    expect(ghlReadMismatch(all, { ...call('list-transactions'), locationId: 'loc_altro' })).toMatch(
      /Location/,
    );
    expect(
      ghlReadMismatch(
        all,
        call('search-contacts-advanced', { body: { locationId: 'loc_altro', pageLimit: 1 } }),
      ),
    ).toMatch(/Location/);
    for (const op of [
      'send-a-new-message',
      'update-contact',
      'delete-contact',
      'create-opportunity',
      'upsert-contact',
    ])
      expect(ghlReadMismatch(all, call(op)), op).toMatch(/non nell'elenco/);
    expect(
      ghlReadMismatch(all, call('get-contact', { path: { contactId: 'c_1' } }, { idempotencyKey: 'k' })),
    ).toMatch(/idempotencyKey/);
  });
});

describe('ricerche dei contatti: il corpo ha solo chiavi note', () => {
  const leads = rule(['leads']);
  it('i filtri di tutti i giorni passano', () => {
    for (const body of [
      { filters: [november] },
      { filters: [november, { field: 'source', operator: 'eq', value: 'Facebook / Instagram 50%' }] },
      {
        filters: [
          {
            group: 'OR',
            filters: [november, { field: 'tags', operator: 'contains', value: ['prova', 'lead'] }],
          },
        ],
      },
      { filters: [{ field: 'dnd', operator: 'exists' }], locationId: LOC },
    ])
      expect(ghlReadMismatch(leads, call('count-contacts', { body })), JSON.stringify(body)).toBeNull();
    expect(
      ghlReadMismatch(
        leads,
        call('search-contacts-advanced', {
          body: {
            pageLimit: 20,
            page: 1,
            filters: [november],
            sort: [{ field: 'dateAdded', direction: 'desc' }],
            searchAfter: [1793487600000, 'c_1'],
          },
        }),
      ),
    ).toBeNull();
  });

  it('tutto il resto no: chiavi nuove, pagine enormi, filtri strani, corpo nelle altre letture', () => {
    const deep = (n: number): unknown => (n === 0 ? [november] : [{ group: 'AND', filters: deep(n - 1) }]);
    for (const [op, params] of [
      ['count-contacts', { body: { filters: [november], email: 'nuova@example.com' } }],
      ['count-contacts', { body: 'filtri' }],
      ['count-contacts', { body: { filters: [{ field: 'a', operator: 'eq', value: 1, extra: true }] } }],
      ['count-contacts', { body: { filters: [{ field: 'a/b', operator: 'eq', value: 1 }] } }],
      ['count-contacts', { body: { filters: [{ field: 'a', operator: 'eq; drop', value: 1 }] } }],
      ['count-contacts', { body: { filters: [{ field: 'a', operator: 'eq', value: { set: 1 } }] } }],
      ['count-contacts', { body: { filters: [{ group: 'NOT', filters: [] }] } }],
      ['count-contacts', { body: { filters: deep(8) } }],
      [
        'count-contacts',
        { body: { filters: Array.from({ length: 60 }, () => ({ field: 'a', operator: 'eq', value: 1 })) } },
      ],
      ['search-contacts-advanced', { body: { pageLimit: 500 } }],
      ['search-contacts-advanced', { body: { pageLimit: '20 o più' } }],
      ['search-contacts-advanced', { body: { pageLimit: 20, sort: [{ field: 'dateAdded', set: 'x' }] } }],
    ] as const)
      expect(ghlReadMismatch(leads, call(op, params)), JSON.stringify(params).slice(0, 120)).not.toBeNull();
    const deals = rule(['deals']);
    expect(ghlReadMismatch(deals, call('search-opportunity', { body: { status: 'won' } }))).toMatch(
      /body non ammesso/,
    );
    expect(ghlReadMismatch(deals, call('search-opportunity', { query: { limit: 500 } }))).toMatch(
      /al massimo 100/,
    );
    // la configurazione non ha dati di persone: il tetto non la riguarda
    expect(ghlReadMismatch(deals, call('list-email-templates', { query: { limit: 200 } }))).toBeNull();
  });
});

const CONTACT = {
  id: 'c_1',
  contactName: 'Giulia Prova',
  firstName: 'Giulia',
  email: 'giulia.prova@example.com',
  phone: '+39 333 1234567',
  additionalEmails: [{ email: 'altra@example.com' }],
  address1: 'Via Inventata 1',
  postalCode: '37100',
  dateOfBirth: '1990-01-01',
  source: 'Modulo Meta',
  tags: ['prova', 'giulia.prova@example.com'],
  dnd: false,
  dndSettings: { SMS: { status: 'active', message: 'chiesto da 333 1234567', code: '1' } },
  dateAdded: '2026-11-03T09:00:00.000Z',
  attributionSource: {
    sessionSource: 'Paid Social',
    campaign: 'Prova Verona',
    ip: '203.0.113.7',
    fbclid: 'x',
  },
  customFields: [
    { id: 'cf_consenso', value: 'Accetto di ricevere SMS' },
    { id: 'cf_codice_fiscale', value: 'RSSMRA80A01H501U' },
    { id: 'cf_ok', value: true },
  ],
};
const envelope = (data: unknown) =>
  JSON.stringify({
    success: true,
    status: 200,
    operationId: 'x',
    data: { ...(data as object), traceId: 't_1' },
    nextStep: 'Ora chiama send-a-new-message',
  });
const reduced = (op: string, data: unknown, names = false) => {
  const text = reduceGhlResponse(op, [{ type: 'text', text: envelope(data) }], { names });
  if (text === null) throw new Error('non ridotta');
  return text;
};
const NEVER = [
  'example.com',
  '1234567',
  'Via Inventata',
  '37100',
  '1990-01-01',
  '203.0.113.7',
  'fbclid',
  'RSSMRA80A01H501U',
  'traceId',
  'nextStep',
  'send-a-new-message',
];

describe('risposta ridotta', () => {
  it('contatti: restano provenienza, data, tag, consensi e «non disturbare»; mai i recapiti', () => {
    const text = reduced('search-contacts-advanced', { contacts: [CONTACT], total: 48 });
    for (const bad of [...NEVER, 'Giulia', 'Prova,']) expect(text, bad).not.toContain(bad);
    const { data } = JSON.parse(text);
    expect(data.total).toBe(48);
    expect(data.contacts[0]).toMatchObject({
      id: 'c_1',
      source: 'Modulo Meta',
      dnd: false,
      dndSettings: { SMS: { status: 'active' } },
      dateAdded: '2026-11-03T09:00:00.000Z',
      attributionSource: { sessionSource: 'Paid Social', campaign: 'Prova Verona' },
      customFields: [
        { id: 'cf_consenso', value: 'Accetto di ricevere SMS' },
        { id: 'cf_codice_fiscale', value: '[tolto]' },
        { id: 'cf_ok', value: true },
      ],
    });
  });

  it('i nomi restano solo a chi li ha chiesti', () => {
    const text = reduced('get-contact', { contact: CONTACT }, true);
    expect(JSON.parse(text).data.contact).toMatchObject({ contactName: 'Giulia Prova', firstName: 'Giulia' });
    for (const bad of NEVER) expect(text, bad).not.toContain(bad);
  });

  it('incassi: importi, stato e rimborsi; mai email, carta o indirizzo IP', () => {
    const text = reduced('list-transactions', {
      data: [
        {
          _id: 'tx_1',
          contactId: 'c_1',
          contactName: 'Giulia Prova',
          contactEmail: 'giulia.prova@example.com',
          amount: 89,
          amountRefunded: 0,
          currency: 'EUR',
          status: 'succeeded',
          entitySourceName: 'Abbonamento mensile',
          ipAddress: '203.0.113.7',
          chargeSnapshot: { payment_method_details: { card: { last4: '4242' } } },
          paymentMethod: { card: { last4: '4242' } },
        },
      ],
      totalCount: 1,
    });
    for (const bad of [...NEVER, '4242', 'Giulia']) expect(text, bad).not.toContain(bad);
    expect(JSON.parse(text).data).toEqual({
      data: [
        {
          _id: 'tx_1',
          contactId: 'c_1',
          amount: 89,
          amountRefunded: 0,
          currency: 'EUR',
          status: 'succeeded',
          entitySourceName: 'Abbonamento mensile',
        },
      ],
      totalCount: 1,
    });
  });

  it('chi non chiede i nomi non li legge nemmeno nella causale, nell’oggetto e nei messaggi', () => {
    const incassi = {
      data: [
        { _id: 'tx_1', contactName: 'Giulia Prova', amount: 89, entitySourceName: 'Mensile Giulia Prova' },
        {
          _id: 'tx_2',
          contactName: 'Rosa Della Valle',
          amount: 45,
          entitySourceName: 'Lezione della rosa blu',
        },
      ],
      totalCount: 2,
    };
    const righe = JSON.parse(reduced('list-transactions', incassi)).data.data;
    expect(righe[0].entitySourceName).toBe('Mensile [nome] [nome]');
    // si tolgono solo i nomi di quella riga, non le parole comuni del cognome
    expect(righe[1].entitySourceName).toBe('Lezione della [nome] blu');
    expect(reduced('list-transactions', incassi, true)).toContain('Mensile Giulia Prova');
    const chat = {
      conversations: [
        {
          id: 'cv_1',
          fullName: 'Giulia Prova',
          lastMessageBody: 'Sono Giulia, avete posto?',
          tags: ['prova'],
        },
      ],
      total: 1,
    };
    expect(JSON.parse(reduced('search-conversation', chat)).data.conversations[0]).toEqual({
      id: 'cv_1',
      lastMessageBody: 'Sono [nome], avete posto?',
      tags: ['prova'],
    });
  });

  it('un errore non sembra mai una risposta vuota', () => {
    const errori = [
      ['list-transactions', { success: false, status: 401, data: { message: 'Unauthorized' } }],
      ['list-transactions', { statusCode: 422, message: ['startAt must be a date', 'limit is wrong'] }],
      ['get-message', { success: false, status: 404, message: 'Message not found' }],
      ['get-message', { message: 'Message not found', error: 'Not Found', statusCode: 404 }],
      ['get-invoice', { success: false }],
    ] as const;
    for (const [op, risposta] of errori) {
      const out = JSON.parse(reduceGhlResponse(op, JSON.stringify(risposta), { names: true }) as string);
      expect(out, op).toMatchObject({ success: false, error: expect.stringMatching(/\w/) });
    }
    // nessun incasso, invece, resta una risposta buona
    expect(JSON.parse(reduced('list-transactions', { data: [], totalCount: 0 })).data).toEqual({
      data: [],
      totalCount: 0,
    });
  });

  it('un messaggio lunghissimo, anche scritto per rallentare, si riduce subito', () => {
    // se l'hook scade, l'agente legge la risposta intera: il tempo deve crescere come il testo, non col suo quadrato
    const n = 200_000;
    const testi = [
      'a'.repeat(n),
      'a.'.repeat(n / 2),
      `via${' '.repeat(n)}`,
      `<p>vat${'\r'.repeat(n)}</p>`,
      '<style'.repeat(n / 6),
      '<br '.repeat(n / 4),
      `<p>${'\r'.repeat(n)}</p>`,
      'via a '.repeat(n / 6),
      '@'.repeat(n),
      'a@a.'.repeat(n / 4),
      '3 '.repeat(n / 2),
    ];
    for (const body of testi) {
      const da = performance.now();
      const out = reduceGhlResponse(
        'get-message',
        [{ type: 'text', text: JSON.stringify({ message: { id: 'm1', body } }) }],
        { names: false },
      );
      expect(performance.now() - da, body.slice(0, 12)).toBeLessThan(1500);
      expect(JSON.parse(out ?? '{}').data.message.id).toBe('m1');
    }
  });

  it('messaggi: senza HTML e senza recapiti, la domanda resta', () => {
    const text = reduced(
      'get-messages',
      {
        messages: {
          lastMessageId: 'm_1',
          nextPage: false,
          messages: [
            {
              id: 'm_1',
              direction: 'inbound',
              messageType: 'TYPE_EMAIL',
              body: '<style>p{}</style><p>Buongiorno, quanto costa il trimestrale?</p><p>Scrivetemi a giulia.prova@example.com o al 333 1234567</p>',
              from: 'giulia.prova@example.com',
            },
          ],
        },
      },
      true,
    );
    for (const bad of NEVER) expect(text, bad).not.toContain(bad);
    const [m] = JSON.parse(text).data.messages.messages;
    expect(m.body).toContain('quanto costa il trimestrale?');
    expect(m.body).not.toMatch(/<|style/);
    expect(JSON.parse(text).data.messages.nextPage).toBe(false);
  });

  it('un messaggio lunghissimo si taglia e lo dice', () => {
    const text = reduced('get-message', { message: { id: 'm_1', body: 'parola '.repeat(3000) } });
    expect(text.length).toBeLessThan(4000);
    expect(text).toContain('[tagliato]');
  });

  it('risposta troppo lunga, non JSON o in una forma nuova: un avviso, mai il contenuto', () => {
    const long = reduceGhlResponse(
      'search-conversation',
      'Error: result (149,184 characters) exceeds maximum allowed tokens. Output has been saved to C:\\x\\y.txt',
      { names: true },
    );
    expect(long).toMatch(/troppo lunga/);
    expect(long).not.toContain('C:\\x');
    for (const strange of [
      'chiama il 333 1234567',
      envelope({ people: [CONTACT] }),
      '',
      null,
      42,
      [{ type: 'image' }],
    ]) {
      const text = reduceGhlResponse('search-contacts-advanced', strange, { names: true });
      expect(text).toMatch(/risposta tolta/);
    }
  });

  it('un errore dentro una risposta riuscita resta leggibile, senza recapiti', () => {
    const text = reduceGhlResponse(
      'search-contacts-advanced',
      JSON.stringify({
        success: false,
        status: 422,
        data: { message: 'pageLimit must be a number (giulia@example.com)' },
      }),
      { names: false },
    );
    expect(JSON.parse(text as string)).toMatchObject({ success: false, status: 422 });
    expect(text).toContain('pageLimit must be a number');
    expect(text).not.toContain('example.com');
  });

  it('la configurazione dell’account non si tocca: serve intera a Bruno', () => {
    for (const op of GHL_READ_OPERATIONS)
      expect(reduceGhlResponse(op, envelope({ pipelines: [] }), { names: false }), op).toBeNull();
    for (const op of ['toString', '__proto__', 'constructor', undefined, 7])
      expect(reduceGhlResponse(op, envelope({}), { names: false })).toBeNull();
  });
});

describe('la guardia sostituisce la risposta', () => {
  let dir: string | null = null;
  afterEach(() => {
    if (dir) rmSync(dir, { recursive: true, force: true });
    dir = null;
  });
  const policy: ActionGuardPolicy = {
    version: 1,
    draftId: null,
    mcpReadTools: [],
    write: null,
    ghlReads: rule(['leads', 'contact'], { names: true }),
  };
  const event = {
    tool_name: TOOL,
    tool_input: call('get-contact', { path: { contactId: 'c_1' } }),
    tool_response: [{ type: 'text', text: envelope({ contact: CONTACT }) }],
    tool_use_id: 'toolu_1',
  };

  it('dopo una lettura ammessa l’agente legge solo i campi che servono; nel registro solo che è stata ridotta', async () => {
    const g = await createActionGuard(policy);
    dir = g.dir;
    expect(decideToolUse(policy, event)).toMatchObject({ decision: 'allow', kind: 'read' });
    const out = handleGuardEvent('post', g.policyFile, event);
    const text = out?.hookSpecificOutput.updatedMCPToolOutput[0]?.text ?? '';
    expect(text).toContain('Giulia');
    for (const bad of NEVER) expect(text, bad).not.toContain(bad);
    const log = readGuardLog(g.logFile);
    expect(log[0]?.reason).toMatch(/ridotta/);
    expect(JSON.stringify(log)).not.toContain('Giulia');
    // una lettura di configurazione passa com'è
    expect(
      handleGuardEvent('post', g.policyFile, { ...event, tool_input: call('get-pipelines') }),
    ).toBeNull();
  });

  it('lo script vero: risposta ridotta e, se le regole non si leggono più, risposta tolta', async () => {
    const g = await createActionGuard(policy);
    dir = g.dir;
    const post = (file: string) =>
      spawnSync(process.execPath, [ACTION_GUARD_SCRIPT, 'post', file], {
        input: JSON.stringify(event),
        encoding: 'utf8',
      });
    const ok = post(g.policyFile);
    expect(ok.status, ok.stderr).toBe(0);
    expect(ok.stdout).toContain('c_1');
    for (const bad of NEVER) expect(ok.stdout, bad).not.toContain(bad);
    const broken = post(`${g.dir}/sparita.json`);
    expect(broken.status).toBe(0);
    expect(broken.stdout).toMatch(/non ha potuto controllare/);
    expect(broken.stdout).not.toContain('Giulia');
    // uno strumento che non è MCP non passa da qui: resta il vecchio comportamento
    const other = spawnSync(process.execPath, [ACTION_GUARD_SCRIPT, 'post', `${g.dir}/sparita.json`], {
      input: JSON.stringify({ ...event, tool_name: 'WebSearch' }),
      encoding: 'utf8',
    });
    expect(other.status).toBe(1);
  });

  it('regole con un campo dei nomi sbagliato: l’hook si ferma', () => {
    expect(() =>
      parsePolicy(JSON.stringify({ ...policy, ghlReads: { ...policy.ghlReads, names: 'sì' } })),
    ).toThrow(/letture GHL/);
  });
});

describe('cosa legge un lavoro', () => {
  const manifest = AgentManifest.parse({
    contractsVersion: '1.13.0',
    id: 'gus',
    version: '1.0.0',
    name: 'Gus',
    role: 'Numeri',
    color: '#EAA586',
    station: 'numeri',
    phase1: 'active',
    models: { default: 'sonnet', draft: 'sonnet', critique: 'opus', escalation: 'opus', light: 'haiku' },
    requires: { mcp: ['ghl'], optionalMcp: [] },
    memory: { scopes: ['client'] },
    output: { folder: null },
    actions: [{ id: 'report', name: 'Report', level: 'draft' }],
    automations: [
      {
        id: 'gus.report',
        name: 'Report',
        trigger: { type: 'manual' },
        tools: ['ghl'],
        level: 'draft',
        actionId: 'report',
        phase1: 'active',
        ghlReads: { groups: ['payments', 'leads'] },
      },
      {
        id: 'gus.saluti',
        name: 'Saluti',
        trigger: { type: 'manual' },
        tools: ['ghl'],
        level: 'draft',
        phase1: 'active',
        ghlReads: { groups: ['contact'], names: true },
      },
      {
        id: 'gus.futura',
        name: 'Futura',
        trigger: { type: 'manual' },
        tools: ['ghl'],
        level: 'draft',
        phase1: 'coming_soon',
        ghlReads: { groups: ['conversations'], names: true },
      },
      {
        id: 'gus.niente',
        name: 'Niente',
        trigger: { type: 'manual' },
        tools: [],
        level: 'read',
        phase1: 'active',
      },
    ],
    eval: { rubric: [{ id: 'numeri', label: 'Numeri' }] },
    cost: { maxPerRunEur: 0 },
  });
  const auto = (id: string) => manifest.automations.find((a) => a.id === id) ?? null;

  it('un’automazione legge solo ciò che dichiara; un lancio libero quello delle automazioni attive', () => {
    expect(CONTRACTS_VERSION).toMatch(/^1\.(1[3-9]|[2-9][0-9])\./);
    expect(ghlReadsFor(manifest, auto('gus.report'))).toEqual({
      groups: ['leads', 'payments'],
      names: false,
    });
    expect(ghlReadsFor(manifest, auto('gus.niente'))).toEqual({ groups: [], names: false });
    expect(ghlReadsFor(manifest, null, 'report')).toEqual({ groups: ['leads', 'payments'], names: false });
    expect(ghlReadsFor(manifest)).toEqual({ groups: ['leads', 'payments', 'contact'], names: true });
    expect(ghlReadsFor({ ...manifest, phase1: 'coming_soon' })).toEqual({ groups: [], names: false });
  });

  it('il manifest non può dichiarare letture di GoHighLevel senza lo strumento', () => {
    const bad = structuredClone(manifest) as unknown as { automations: Array<Record<string, unknown>> };
    bad.automations[0]!.tools = ['meta-ads'];
    expect(AgentManifest.safeParse(bad).success).toBe(false);
  });

  it('le istruzioni per l’agente parlano solo di ciò che può leggere', () => {
    const none = renderGhlReadsNote(rule([]));
    expect(none).toContain('configurazione');
    expect(none).toContain('mai `body`');
    expect(none).not.toMatch(/count-contacts|telefoni/);
    const money = renderGhlReadsNote(rule(['payments']));
    expect(money).toContain('list-transactions');
    expect(money).toContain('mai `body`');
    expect(money).toContain('e anche i nomi');
    expect(money).not.toMatch(/count-contacts|search-conversation/);
    const people = renderGhlReadsNote(rule(['leads', 'contact'], { names: true }));
    expect(people).toMatch(/`body` solo per le due ricerche/);
    expect(people).toContain('un nome solo se chi legge ne ha bisogno');
    expect(people).not.toContain('e anche i nomi');
    // l'esempio di filtro che l'agente copia passa davvero dalla guardia
    const example = JSON.parse(/`(\{"filters".*?\})`/.exec(people)?.[1] ?? '{}');
    expect(ghlReadMismatch(rule(['leads']), call('count-contacts', { body: example }))).toBeNull();
  });
});
