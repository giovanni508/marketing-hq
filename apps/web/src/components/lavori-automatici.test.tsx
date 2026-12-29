import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { AutomationsOverview } from '@/data/types';
import { AutomationsOff, AutomationsPanelView, ClientPlansPanelView } from './lavori-automatici';

const item = (n: number): AutomationsOverview['items'][number] => ({
  agentSlug: 'bruce-banner',
  automationId: `bruce-banner.lavoro-${n}`,
  name: `Lavoro ${n}`,
  when: 'Ogni lunedì alle 8:00',
  clients: n === 1 ? 3 : 1,
  perWeek: 1,
});
const overview = (over: Partial<AutomationsOverview> = {}): AutomationsOverview => ({
  onSince: null,
  clientPlans: true,
  perWeek: 12,
  items: [item(1), item(2)],
  canManage: true,
  ...over,
});
const draw = (over: Partial<AutomationsOverview> = {}) =>
  renderToStaticMarkup(<AutomationsPanelView o={overview(over)} onSwitch={vi.fn()} />);

describe('Team → Agenzia: un piano per ogni cliente', () => {
  const plans = (over: Partial<AutomationsOverview> = {}) =>
    renderToStaticMarkup(<ClientPlansPanelView o={overview(over)} onSwitch={vi.fn()} />);
  it('il Capo ha l’interruttore e legge cosa fa, quando e chi lo paga', () => {
    const html = plans();
    expect(html).toContain('Acceso per tutta l’agenzia');
    expect(html).toContain('aria-checked="true"');
    expect(html).toContain('dal giorno 20');
    expect(html).toContain('usa il piano Claude di chi ha il computer acceso');
    expect(plans({ clientPlans: false })).toContain('Spento per tutta l’agenzia');
  });
  it('gli altri leggono solo com’è', () => {
    const html = plans({ canManage: false, clientPlans: false });
    expect(html).not.toContain('role="switch"');
    expect(html).toContain('Spento');
  });
});

describe('Team → Agenzia: lavori a orario', () => {
  it('spenti: il Capo ha l’interruttore e vede prima quanto lavorerebbero', () => {
    const html = draw();
    expect(html).toContain('Spenti per tutta l’agenzia');
    expect(html).toMatch(/role="switch"[^>]*aria-checked="false"|aria-checked="false"[^>]*role="switch"/);
    expect(html).toContain('Con gli agenti accesi adesso farebbero circa 12 lavori a settimana.');
    expect(html).toContain('Usano il piano Claude di chi ha il computer acceso.');
    expect(html).toContain('Ciò che segue un tuo ok parte sempre');
  });

  it('accesi: da quando, e chi fa cosa per quanti clienti', () => {
    const html = draw({ onSince: '2026-12-22T08:00:00.000Z' });
    expect(html).toContain('Accesi da');
    expect(html).toContain('aria-checked="true"');
    expect(html).toContain('Gus, ogni lunedì alle 8:00, per 3 clienti');
    expect(html).toContain('Gus, ogni lunedì alle 8:00<');
    expect(html).toContain('1 a settimana');
  });

  it('chi non è il Capo legge lo stato, senza interruttore', () => {
    const html = draw({ canManage: false });
    expect(html).not.toContain('role="switch"');
    expect(html).toContain('Spenti');
    expect(draw({ canManage: false, onSince: '2026-12-22T08:00:00.000Z' })).toContain('Accesi');
  });

  it('un elenco lungo si apre su richiesta e dice quanti ne restano', () => {
    const items = (n: number) => Array.from({ length: n }, (_, i) => item(i + 1));
    expect(draw({ items: items(5) })).not.toContain('<details');
    expect(draw({ items: items(6) })).toContain('Un altro lavoro');
    expect(draw({ items: items(9) })).toContain('Altri 4 lavori');
  });

  it('senza lavori a orario non si parla del piano Claude né si mostra un elenco vuoto', () => {
    const html = draw({ items: [], perWeek: 0 });
    expect(html).toContain('accendendoli non parte ancora niente');
    expect(html).not.toContain('piano Claude');
    expect(html).not.toContain('<ul');
  });

  it('dalle pagine di agente e cliente si arriva proprio a quel riquadro', () => {
    expect(draw()).toContain('id="lavori-a-orario"');
    expect(renderToStaticMarkup(<AutomationsOff />)).toContain('href="/team#lavori-a-orario"');
  });
});
