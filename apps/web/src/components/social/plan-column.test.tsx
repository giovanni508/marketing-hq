import type { ClientPlanState } from '@hq/core/browser';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { demoSocialMonths } from '@/data/fixture-social';
import { entriesOf } from '@/lib/piano-cliente';
import { freeMonths } from '@/lib/social-mese';
import { PlanColumn } from './plan-column';
import { type ClientSocial, planNeedsYou } from './use-social';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push() {} }),
  useSearchParams: () => new URLSearchParams(),
}));

const PILOTA = '00000000-0000-4000-8000-0000000000c1';
const NOW = new Date('2026-12-18T11:30:00Z');
const CAPO = { canLead: true, canPublish: true, canPrepare: true };
const VIEWER = { canLead: false, canPublish: false, canPrepare: false };

function social(
  over: Partial<ClientSocial> = {},
  who = CAPO,
  months = demoSocialMonths(PILOTA),
): ClientSocial {
  return {
    q: { error: null, reload() {} } as unknown as ClientSocial['q'],
    now: NOW,
    period: '2026-12',
    setPeriod() {},
    can: { months, accounts: [], next: null, computerOn: true, ...who, off: [], canTurnOn: who.canPrepare },
    entries: entriesOf(months),
    free: freeMonths(months, NOW),
    soleOff: [],
    busy: null,
    start: async () => true,
    actsFor: () => ({
      busy: null,
      write() {},
      approvePlan() {},
      answer() {},
      resume() {},
      approvePosts() {},
      confirmOut() {},
      openItem() {},
    }),
    openItem() {},
    sheet: null,
    ...over,
  };
}
const html = (s: ClientSocial, manage = false) =>
  renderToStaticMarkup(<PlanColumn s={s} manage={manage} onTab={() => {}} />);

describe('la colonna del piano editoriale', () => {
  it('mostra il mese, le uscite con giorno, ora, testo e stato, e cosa tocca fare', () => {
    const h = html(social());
    expect(h).toContain('dicembre 2026');
    expect(h).toContain('Regala un mese di palestra');
    expect(h).toContain('La carta regalo si ritira');
    expect(h).toContain('18:30');
    expect(h).toContain('Programmato');
    expect(h).toContain('2 post sono pronti da approvare.');
    expect(h).toContain('Approva i 2 post');
    expect(h).toContain('6 già passate');
    // gennaio aspetta la risposta del cliente: si dice anche guardando dicembre
    expect(h).toMatch(/Aspetta te anche.*gennaio 2027/s);
    expect(planNeedsYou(social())).toBe(true);
  });

  it('chi guarda soltanto legge tutto e non ha niente da premere', () => {
    const s = social({}, VIEWER);
    const h = html(s);
    expect(h).toContain('Regala un mese di palestra');
    expect(h).toContain('Ci pensa il Capo.');
    expect(h).not.toContain('Approva i 2 post');
    expect(h).not.toContain('Aspetta te anche');
    expect(planNeedsYou(s)).toBe(false);
  });

  it('con la sezione Social aperta di fianco non ripete cosa c’è da fare', () => {
    const h = html(social(), true);
    expect(h).toContain('Regala un mese di palestra');
    expect(h).not.toContain('Approva i 2 post');
    expect(h).not.toContain('Gestisci');
  });

  it('un cliente senza piani: dice a cosa serve e fa cominciare chi può', () => {
    const h = html(social({}, CAPO, []));
    expect(h).toContain('Il piano lo scrive Sole');
    expect(h).toContain('<button');
    const v = html(social({}, VIEWER, []));
    expect(v).toContain('Lo fa partire chi segue questo cliente.');
  });

  describe('il mese che conta adesso, ancora vuoto (585)', () => {
    const empty = (
      state: ClientPlanState,
      over: Partial<NonNullable<ClientSocial['can']>> = {},
      who = CAPO,
    ) => {
      const s = social({}, who, []);
      s.can = { ...s.can, next: { period: '2026-12', state, items: 0 }, ...over } as ClientSocial['can'];
      return s;
    };
    it('parte da solo: niente da fare, e a computer spento si sa cosa aspetta', () => {
      const s = empty('soon');
      expect(html(s)).toContain('Sole scrive da sola il piano di dicembre');
      expect(html(s)).toContain('Fallo scrivere adesso');
      expect(planNeedsYou(s)).toBe(false);
      const off = html(empty('soon', { computerOn: false }));
      expect(off).toContain('appena si accende il computer HQ');
      expect(off).not.toContain('Fallo scrivere adesso');
    });
    it('di un cliente con il solo nome si chiedono i dati, non un piano inventato', () => {
      const s = empty('unknown');
      expect(html(s)).toContain('Completa i dati');
      expect(html(s)).toContain('Falli cercare a HQ');
      expect(html(s)).not.toContain('Fai scrivere');
      expect(planNeedsYou(s)).toBe(true);
      const v = html(empty('unknown', {}, VIEWER));
      expect(v).not.toContain('Completa i dati');
      expect(v).toContain('Li aggiunge il Capo');
    });
    it('Sole spenta: un pulsante la accende e la fa scrivere', () => {
      const s = empty('agent_off');
      s.soleOff = [{ slug: 'wanda-maximoff', name: 'Sole' }];
      expect(html(s)).toContain('Accendi Sole e falle scrivere il piano');
      expect(planNeedsYou(s)).toBe(true);
    });
    it('fermo, o senza automatico: si fa scrivere da qui', () => {
      for (const state of ['by_hand', 'stopped'] as const)
        expect(html(empty(state))).toContain('Fai scrivere il piano di dicembre');
    });
  });

  it('un mese libero dopo gli altri si può far scrivere da lì', () => {
    expect(html(social({ period: '2027-02' }))).toContain('Fai scrivere il piano di febbraio');
    expect(planNeedsYou(social({ period: '2027-02' }))).toBe(true);
    expect(html(social({ period: '2027-02' }, VIEWER))).not.toContain('Fai scrivere');
    expect(planNeedsYou(social({ period: '2027-02' }, VIEWER))).toBe(false);
  });

  it('mentre legge c’è il calendario; se non riesce lo dice e si riprova', () => {
    const wait = html(social({ can: null, entries: [] }));
    expect(wait).toContain('Leggo il piano');
    expect(wait).toContain('Calendario di dicembre 2026');
    const broken = social({ can: null, entries: [] });
    broken.q = { ...broken.q, error: new Error('no') } as ClientSocial['q'];
    expect(html(broken)).toContain('Non riesco a leggere il piano.');
  });
});
