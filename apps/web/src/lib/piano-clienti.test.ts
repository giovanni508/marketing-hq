import type { ClientPlan, ClientPlanState } from '@hq/core/browser';
import { describe, expect, it } from 'vitest';
import type { ClientSummary } from '../data/types.ts';
import { emptyPlan, planLine, plansToStart, startedText, startNotice } from './piano-clienti.ts';

const plan = (state: ClientPlanState, items = 0): ClientPlan => ({ period: '2027-01', state, items });
const client = (name: string, p: ClientPlan | null, canStartPlan = true) =>
  ({ client: { id: name, name }, plan: p, canStartPlan }) as unknown as ClientSummary;
const STATES: ClientPlanState[] = [
  'soon',
  'unknown',
  'agent_off',
  'by_hand',
  'stopped',
  'queued',
  'writing',
  'approve',
  'client',
  'working',
  'done',
  'cancelled',
];

describe('il piano di un cliente in una riga', () => {
  it('dice il mese, a che punto è e quante uscite ha', () => {
    expect(planLine(plan('approve', 12), true)).toEqual({
      month: 'Piano di gennaio',
      text: 'da approvare, 12 uscite',
      tone: 'signal',
    });
    expect(planLine(plan('client', 1), false)).toMatchObject({
      text: 'aspetta la risposta del cliente, un’uscita',
      tone: 'info',
    });
    expect(planLine(plan('soon'), true)).toMatchObject({ text: 'lo scrive Sole da sola', tone: 'quiet' });
    expect(planLine(plan('cancelled', 9), true).text).toBe('annullato');
  });

  it('l’ambra resta a chi può fare qualcosa', () => {
    for (const s of STATES) expect(planLine(plan(s), false).tone).not.toBe('signal');
    for (const s of ['unknown', 'agent_off', 'by_hand', 'stopped', 'approve', 'client'] as const)
      expect(planLine(plan(s), true).tone).toBe('signal');
  });
});

describe('l’avviso sopra l’elenco', () => {
  it('conta solo chi non parte da solo e si può far partire, mai chi non si conosce', () => {
    const list = [
      client('A', plan('agent_off')),
      client('B', plan('by_hand')),
      client('C', plan('unknown')),
      client('D', plan('soon')),
      client('E', plan('stopped')),
      client('F', plan('agent_off'), false),
      client('G', null),
    ];
    expect(plansToStart(list).map((c) => c.client.name)).toEqual(['A', 'B']);
    expect(startNotice([])).toBeNull();
  });

  it('dice perché, e il pulsante dice cosa farà', () => {
    const off = client('Rossi', plan('agent_off'));
    const hand = client('Bianchi', plan('by_hand'));
    expect(startNotice([off])).toEqual({
      text: 'A Rossi manca il piano di gennaio.',
      why: 'Per questo cliente Sole è spenta.',
      label: 'Accendi Sole e falle scrivere il piano',
    });
    expect(startNotice([hand, client('Verdi', plan('by_hand'))])).toEqual({
      text: 'A 2 clienti manca il piano di gennaio.',
      why: 'I piani automatici sono spenti per l’agenzia.',
      label: 'Fai scrivere i piani',
    });
    expect(startNotice([off, hand])?.label).toBe('Accendi Sole e falle scrivere i piani');
  });

  it('alla fine dice quanti sono partiti e il primo motivo di chi no', () => {
    expect(startedText(3, [])).toEqual({ ok: true, message: '3 piani sono in coda per Sole.' });
    expect(startedText(1, [{ name: 'Rossi', why: 'manca un permesso.' }])).toEqual({
      ok: false,
      message: 'Un piano è in coda per Sole. Rossi no: manca un permesso.',
    });
  });
});

describe('la colonna quando il mese è vuoto', () => {
  const all = { computerOn: true, canPrepare: true, canEditClient: true };
  it('parte da solo: a computer spento lo dice, e non offre un pulsante che non farebbe niente', () => {
    expect(emptyPlan(plan('soon'), all)).toMatchObject({ act: 'write', main: false });
    const off = emptyPlan(plan('soon'), { ...all, computerOn: false });
    expect(off).toMatchObject({ act: null, main: false });
    expect(off?.text).toContain('appena si accende il computer HQ');
  });

  it('con il solo nome chiede i dati invece di inventare', () => {
    expect(emptyPlan(plan('unknown'), all)).toMatchObject({ act: 'data', main: true });
    const other = emptyPlan(plan('unknown'), { ...all, canEditClient: false });
    expect(other?.act).toBeNull();
    expect(other?.text).toContain('Li aggiunge il Capo');
  });

  it('chi non può fare niente legge chi può, senza pulsanti', () => {
    const none = { computerOn: true, canPrepare: false, canEditClient: false };
    for (const s of STATES) expect(emptyPlan(plan(s), none)?.act ?? null).toBeNull();
    expect(emptyPlan(plan('agent_off'), none)?.text).toContain('La accende il Capo');
    // con un piano, o con Sole al lavoro, parlano il calendario e le cose da fare
    for (const s of ['queued', 'writing', 'approve', 'working', 'done'] as const)
      expect(emptyPlan(plan(s), all)).toBeNull();
  });
});
