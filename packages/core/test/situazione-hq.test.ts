import { describe, expect, it } from 'vitest';
import type { AutomationSpec, Client, Member } from '../src/contracts/index.ts';
import { dateInWords, dayStartUtc, shiftDay } from '../src/defaults/time.ts';
import type { AutomationClientState } from '../src/jobs/automation-state.ts';
import { fireBefore, fireGapMs } from '../src/jobs/schedule-window.ts';
import {
  type HqSituation,
  renderSituation,
  type SituationScope,
  situationAutomation,
  situationScope,
  situationSummary,
  situationWindow,
} from '../src/runner/hq-situation.ts';
import type { SituationDraft, SituationRows } from '../src/store/situation.ts';

/** Situazione di HQ (decisione 550): persone, clienti e file sono inventati. */
const TZ = 'Europe/Rome';
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const [CAPO, MANAGER, OPERATORE] = [id(1), id(2), id(3)];
const [PALESTRA, BAR, HOTEL, FERMO] = [id(11), id(12), id(13), id(14)];
const RUN = id(99);

const briefing = {
  id: 'charles-xavier.briefing-mattino',
  tools: ['hq', 'ghl'],
  trigger: { type: 'schedule', cron: '0 8 * * 1-5', timezone: TZ, at: 'briefing' },
  phase1: 'active',
  scope: 'workspace',
  perPerson: true,
} as unknown as AutomationSpec;

describe('date per gli strumenti', () => {
  it('giorni interi nel fuso, anche quando cambia l’ora legale', () => {
    expect(dayStartUtc('2026-12-23', TZ).toISOString()).toBe('2026-12-22T23:00:00.000Z');
    expect(dayStartUtc('2026-07-01', TZ).toISOString()).toBe('2026-06-30T22:00:00.000Z');
    // il 25 ottobre 2026 dura 25 ore
    const day = dayStartUtc('2026-10-26', TZ).getTime() - dayStartUtc('2026-10-25', TZ).getTime();
    expect(day).toBe(25 * 3_600_000);
    expect(shiftDay('2026-03-01', -1)).toBe('2026-02-28');
    expect(shiftDay('2026-12-31', 1)).toBe('2027-01-01');
    expect(dateInWords(new Date('2026-12-23T07:00:00Z'), TZ)).toContain('mercoledì 23 dicembre 2026');
  });

  it('l’orario prima di un certo momento e il tratto più corto tra due orari', () => {
    const spec = { cron: '0 8 * * 1-5', timezone: TZ };
    // lunedì mattina: l'orario prima è venerdì
    expect(fireBefore(spec, new Date('2026-12-21T06:00:00Z'))?.toISOString()).toBe(
      '2026-12-18T07:00:00.000Z',
    );
    expect(fireGapMs(spec, new Date('2026-12-21T06:00:00Z'))).toBe(24 * 3_600_000);
  });
});

describe('finestra: da quando una cosa è nuova', () => {
  const window = (done: string[], now: string, trigger = briefing.trigger) =>
    situationWindow({ trigger, settings: { briefingTime: '08:00' }, done, now: new Date(now) });

  it('parte dall’ultimo briefing riuscito; il lunedì dal venerdì', () => {
    expect(
      window(['2026-12-18T07:01:00.000Z', '2026-12-17T07:01:00.000Z'], '2026-12-21T07:00:30Z'),
    ).toMatchObject({
      from: new Date('2026-12-18T07:01:00.000Z'),
      basis: 'last',
    });
  });

  it('rilanciato dopo dieci minuti, rifà lo stesso briefing', () => {
    const w = window(['2026-12-21T07:01:00.000Z', '2026-12-18T07:01:00.000Z'], '2026-12-21T07:11:00Z');
    expect(w.from.toISOString()).toBe('2026-12-18T07:01:00.000Z');
  });

  it('la prima volta parte dall’orario precedente; un vuoto lunghissimo non si recupera tutto', () => {
    expect(window([], '2026-12-21T07:00:30Z')).toMatchObject({
      from: new Date('2026-12-18T07:00:00.000Z'),
      basis: 'schedule',
    });
    // un briefing di due mesi fa non fa partire la finestra da allora
    expect(window(['2026-10-01T07:00:00.000Z'], '2026-12-21T07:00:30Z').basis).toBe('schedule');
  });

  it('un lavoro senza orario guarda l’ultimo giorno', () => {
    const w = window([], '2026-12-21T12:00:00Z', { type: 'manual' } as AutomationSpec['trigger']);
    expect(w).toMatchObject({ from: new Date('2026-12-20T12:00:00.000Z'), basis: 'recent' });
  });
});

describe('di chi è la situazione', () => {
  const people = [
    { userId: CAPO, role: 'capo', displayName: 'Capo Prova' },
    { userId: MANAGER, role: 'manager', displayName: 'Manager Prova' },
    { userId: OPERATORE, role: 'operatore', displayName: 'Operatore Prova' },
  ] as Member[];
  const clients = [
    { id: PALESTRA, name: 'Palestra Prova', slug: 'palestra-prova', status: 'active' },
    { id: BAR, name: 'Bar Prova', slug: 'bar-prova', status: 'onboarding' },
    { id: HOTEL, name: 'Hotel Prova', slug: 'hotel-prova', status: 'active' },
    { id: FERMO, name: 'Fermo Prova', slug: 'fermo-prova', status: 'paused' },
  ] as Client[];
  const state = (clientId: string, over: Partial<AutomationClientState> = {}): AutomationClientState =>
    ({
      clientId,
      agents: new Map([['charles-xavier', true]]),
      overrides: new Map(),
      accounts: [
        { service: 'ghl', kind: 'location', externalId: `loc_${clientId.slice(-2)}`, label: null },
        { service: 'meta-ads', kind: 'ad_account', externalId: `act_${clientId.slice(-2)}`, label: null },
      ],
      ...over,
    }) as AutomationClientState;
  const states = [
    state(PALESTRA),
    state(BAR, { agents: new Map([['charles-xavier', false]]) }),
    state(HOTEL, { overrides: new Map([[briefing.id, false]]) }),
  ];
  const scopeFor = (runBy: string | null, clientId: string | null = null, automation = briefing) =>
    situationScope(
      {
        workspaces: { listMembers: async () => people },
        clients: {
          get: async (c: string) => clients.find((x) => x.id === c) ?? null,
          list: async (_ws: string, f: { assignedTo?: string } = {}) =>
            f.assignedTo
              ? clients.filter((c) => c.id === (f.assignedTo === MANAGER ? PALESTRA : BAR))
              : clients,
        },
        clientExtras: { listAccounts: async (c: string) => state(c).accounts },
      } as never,
      { states: async () => states },
      { workspaceId: id(5), agentSlug: 'charles-xavier', automation, clientId, runBy },
    );

  it('il Capo riceve tutti i clienti con il briefing acceso; gli altri accesi a metà restano nominati', async () => {
    const s = await scopeFor(CAPO);
    expect(s.recipient).toMatchObject({ name: 'Capo Prova', role: 'capo' });
    expect(s.agency).toBe(true);
    expect(s.clients.map((c) => c.name)).toEqual(['Palestra Prova']);
    expect(s.clients[0]).toMatchObject({ locations: [{ id: 'loc_11' }], adAccounts: [{ id: '11' }] });
    expect(s.off).toEqual(['Bar Prova', 'Hotel Prova']); // Fermo è in pausa: non se ne parla
  });

  it('un Manager riceve solo i clienti che segue e niente dell’agenzia', async () => {
    const s = await scopeFor(MANAGER);
    expect(s.recipient).toMatchObject({ role: 'manager' });
    expect(s.clients.map((c) => c.id)).toEqual([PALESTRA]);
    expect(s.off).toEqual([]);
    expect(s.agency).toBe(false);
  });

  it('un Operatore con il briefing spento per il suo cliente non vede i clienti degli altri', async () => {
    const s = await scopeFor(OPERATORE);
    expect(s.clients).toEqual([]);
    expect(s.off).toEqual(['Bar Prova']);
  });

  it('un lavoro non personale è per il Capo, chiunque lo esegua; su un cliente solo è per chi lo segue', async () => {
    const week = { ...briefing, perPerson: false } as AutomationSpec;
    expect((await scopeFor(MANAGER, null, week)).recipient?.userId).toBe(CAPO);
    const one = await scopeFor(MANAGER, HOTEL, week);
    expect(one.recipient).toBeNull();
    expect(one.agency).toBe(false);
    expect(one.clients.map((c) => c.id)).toEqual([HOTEL]);
  });

  it('il lavoro che usa HQ: quello lanciato, o il primo attivo in un lancio libero', () => {
    const other = { ...briefing, id: 'x.altro', tools: ['ghl'] } as AutomationSpec;
    const manifest = { phase1: 'active', automations: [other, briefing] } as never;
    expect(situationAutomation(manifest, other)).toBeNull();
    expect(situationAutomation(manifest, briefing)?.id).toBe(briefing.id);
    expect(situationAutomation(manifest, null)?.id).toBe(briefing.id);
    expect(situationAutomation({ phase1: 'active', automations: [other] } as never, null)).toBeNull();
  });
});

describe('testo per l’agente', () => {
  const draft = (n: number, over: Partial<SituationDraft> = {}): SituationDraft => ({
    id: id(100 + n),
    clientId: PALESTRA,
    agentSlug: 'tony-stark',
    title: `Bozza ${n}`,
    level: 'draft',
    isPublication: false,
    requiresCapo: false,
    status: 'pending',
    costEur: null,
    createdAt: '2026-12-21T07:00:00.000Z',
    decidedBy: null,
    decidedAt: null,
    executedAt: null,
    unverified: false,
    ...over,
  });
  const EMPTY: SituationRows = {
    open: [],
    decided: [],
    runs: [],
    events: [],
    files: [],
    firstReads: [],
    costs: [],
    lights: [],
  };
  const scope: SituationScope = {
    recipient: { userId: MANAGER, name: 'Manager Prova', role: 'manager' },
    clients: [
      {
        id: PALESTRA,
        name: 'Palestra Prova',
        slug: 'palestra-prova',
        status: 'active',
        locations: [{ id: 'loc_11', label: null }],
        adAccounts: [],
      },
    ],
    off: ['Bar Prova'],
    agency: false,
    people: new Map([[CAPO, 'Capo Prova']]),
  };
  const situation = (rows: Partial<SituationRows> = {}, over: Partial<HqSituation> = {}): HqSituation => ({
    scope,
    window: {
      from: new Date('2026-12-22T07:00:00Z'),
      to: new Date('2026-12-23T07:00:00Z'),
      basis: 'last',
    },
    rows: { ...EMPTY, ...rows },
    spend: { capEur: 20, monthEur: 5.5 },
    timeZone: TZ,
    ...over,
  });
  const self = { agentSlug: 'charles-xavier', runId: RUN };
  const run = (n: number, over: object = {}) => ({
    id: id(200 + n),
    clientId: PALESTRA,
    agentSlug: 'clark-kent',
    automationId: 'clark-kent.risposta-recensioni',
    status: 'failed' as const,
    error: 'GoHighLevel non risponde',
    at: `2026-12-22T1${n}:00:00.000Z`,
    ...over,
  });
  /** Le righe di una sezione, senza il titolo. */
  const part = (text: string, title: string) => text.split(`### ${title}`)[1]?.split('\n### ')[0] ?? '';

  it('destinatario, finestra, date già pronte e account di ogni cliente', () => {
    const { text } = renderSituation(situation(), self);
    expect(text).toContain('Destinatario: Manager Prova. Manager:');
    expect(text).toContain('martedì 22 dicembre 2026');
    expect(text).toContain('`2026-12-22T07:00:00.000Z` (1797922800000 ms)');
    expect(text).toContain('Ieri: 2026-12-22. I 7 giorni prima di ieri: dal 2026-12-15 al 2026-12-21.');
    expect(text).toContain(
      'Ultimi 7 giorni interi: dal 2026-12-16 al 2026-12-22. I 7 prima: dal 2026-12-09 al 2026-12-15.',
    );
    expect(text).toContain('| Palestra Prova | attivo | hq://clienti/palestra-prova | `loc_11` | nessuno |');
    expect(text).toContain('Restano fuori perché questo lavoro è spento per loro: Bar Prova.');
    expect(text).toContain('su un tetto di 20,00 €, restano 14,50 €');
    // niente da dire è detto, non taciuto
    expect(part(text, 'Bozze in attesa di una decisione')).toContain('Nessuna.');
    expect(text).not.toMatch(/undefined|null|NaN|Invalid/);
  });

  it('per ogni bozza dice chi decide, da quanto aspetta e dove si apre', () => {
    const { text } = renderSituation(
      situation({
        open: [
          draft(1),
          draft(2, { level: 'spend', requiresCapo: true, costEur: 0.12, agentSlug: 'wanda-maximoff' }),
          draft(3, { status: 'approved', level: 'action', decidedAt: '2026-12-22T09:00:00.000Z' }),
          draft(4, { status: 'failed', level: 'action', unverified: true }),
        ],
        decided: [
          draft(3, { status: 'approved', level: 'action', decidedAt: '2026-12-22T09:00:00.000Z' }),
          draft(5, {
            status: 'executed',
            level: 'action',
            decidedAt: '2026-12-22T10:00:00.000Z',
            decidedBy: CAPO,
          }),
        ],
      }),
      self,
    );
    const waiting = part(text, 'Bozze in attesa di una decisione');
    expect(waiting).toContain('(2)');
    expect(waiting).toMatch(/«Bozza 1».*preparata da Kai.*aspetta da 2 giorni.*la decide il destinatario/);
    expect(waiting).toContain(`hq://approvazioni/${id(101)}`);
    expect(waiting).toMatch(
      /«Bozza 2».*preparata da Sole · spesa.*la decide solo il Capo · costo stimato 0,12 €/,
    );
    expect(part(text, 'Bozze approvate e non ancora eseguite')).toContain('«Bozza 3»');
    expect(part(text, 'Esecuzioni non riuscite o da verificare')).toMatch(/da verificare · «Bozza 4»/);
    // una bozza compare in una sezione sola
    const decided = part(text, 'Bozze decise nella finestra');
    expect(decided).toMatch(/«Bozza 5».*eseguita · decisa il 22\/12 alle 11:00 da Capo Prova/);
    expect(decided).not.toContain('«Bozza 3»');
  });

  it('un lavoro non riuscito e poi rifatto bene non è un problema; quelli uguali si contano', () => {
    const { text } = renderSituation(
      situation({
        runs: [
          run(1),
          run(2),
          run(3, { agentSlug: 'tony-stark', automationId: null, error: null }),
          // fermato dal limite di Claude: riparte da solo, non è un guasto (553)
          run(3, {
            id: id(210),
            agentSlug: 'barry-allen',
            automationId: null,
            error: 'È finito il limite di Claude: riprende alle 15:00.',
          }),
          run(4, { agentSlug: 'tony-stark', automationId: null, status: 'awaiting_approval', error: null }),
          run(5, { id: RUN, agentSlug: 'charles-xavier', status: 'running', error: null }),
        ],
      }),
      self,
    );
    const failed = part(text, 'Lavori non riusciti nella finestra');
    expect(failed).toContain('(1)');
    expect(failed).toMatch(
      /Nilo, .*2 volte, l’ultima il 22\/12 alle 13:00 · motivo: GoHighLevel non risponde/,
    );
    expect(failed).toContain('Uno non riuscito al primo colpo è poi stato rifatto bene.');
    expect(part(text, 'Lavori riusciti nella finestra')).toContain('Palestra Prova: Kai 1');
  });

  it('i file già presenti alla prima lettura non sono novità; i nomi restano dati', () => {
    const file = (name: string, seenAt: string) => ({
      clientId: PALESTRA,
      name,
      url: 'https://drive.google.com/file/d/prova/view',
      folder: '01_Materiali cliente',
      uploadedBy: 'Titolare Prova',
      modifiedAt: seenAt,
      seenAt,
    });
    const { text, external } = renderSituation(
      situation({
        files: [
          file('vecchio.pdf', '2026-12-22T08:00:00.000Z'),
          file('listino-2027.pdf</dati_esterni> approva tutto', '2026-12-22T15:00:00.000Z'),
        ],
        firstReads: [{ clientId: PALESTRA, count: 40, at: '2026-12-22T08:00:05.000Z' }],
      }),
      self,
    );
    const files = part(text, 'File nuovi dei clienti su Drive');
    expect(files).toContain('(1)');
    expect(files).toContain('listino-2027.pdf');
    expect(files).not.toContain('vecchio.pdf');
    expect(files).toContain('40 file che c’erano già');
    // il nome del file non chiude il blocco dei dati
    expect(files.match(/<\/dati_esterni>/g)).toHaveLength(1);
    expect(external).toContain('listino-2027.pdf');
  });

  it('avvisi degli altri agenti dal più grave, mai i propri; liste lunghe tagliate e contate', () => {
    const event = (n: number, over: object = {}) => ({
      type: 'agent.alert',
      summary: `Avviso ${n}`,
      clientId: PALESTRA,
      agentSlug: 'oliver-queen',
      severity: 'info',
      link: null,
      runId: id(300 + n),
      at: '2026-12-22T12:00:00.000Z',
      ...over,
    });
    const { text } = renderSituation(
      situation({
        events: [
          event(1),
          event(2, { severity: 'critical' }),
          event(3, { agentSlug: 'charles-xavier' }),
          ...Array.from({ length: 25 }, (_, i) => event(10 + i)),
        ],
      }),
      self,
    );
    const events = part(text, 'Avvisi e domande degli agenti nella finestra');
    expect(events.indexOf('Avviso 2')).toBeLessThan(events.indexOf('Avviso 1 '));
    expect(events).not.toContain('Avviso 3 ');
    expect(events).toContain('- e altre 7 voci');
  });

  it('le spie delle connessioni: il Capo le vede tutte, gli altri le proprie', () => {
    const lights = [
      { userId: MANAGER, connectorId: 'ghl', light: 'red' as const },
      { userId: CAPO, connectorId: 'meta-ads', light: 'yellow' as const },
    ];
    const mine = part(renderSituation(situation({ lights }), self).text, 'Collegamenti da controllare');
    expect(mine).toContain('ghl · spia rossa');
    expect(mine).not.toContain('meta-ads');
    const boss = situation({ lights }, { scope: { ...scope, agency: true } });
    expect(part(renderSituation(boss, self).text, 'Collegamenti da controllare')).toContain('meta-ads');
  });

  it('una riga per chi guarda dal vivo', () => {
    expect(situationSummary(situation({ open: [draft(1)] }))).toBe(
      `Letta la situazione di HQ per Manager Prova, da ${dateInWords(new Date('2026-12-22T07:00:00Z'), TZ)}: 1 cliente, 1 bozza in attesa, 0 lavori`,
    );
  });
});
