import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { SavingsView } from '../app/(app)/costi/risparmio.tsx';
import { parseEuro, peopleText, salariesFrom } from '../lib/stipendi.ts';
import { SalariesPanelView } from './stipendi.tsx';

const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;|\u00a0/g, ' ')
    .replace(/\s+/g, ' ');

describe('importi scritti a mano', () => {
  it('capisce come scrive una persona', () => {
    expect(['5400', '5.400', '5400,5', ' 5.400,50 € ', '0'].map((t) => parseEuro(t))).toEqual([
      5400, 5400, 5400.5, 5400.5, 0,
    ]);
    expect(parseEuro('  ')).toBeNull();
    for (const t of ['tanto', '-5', '5.40.0', '60000', '1e3']) expect(parseEuro(t)).toBeUndefined();
  });

  it('salva solo ciò che è diverso dalle cifre di partenza; vuoto = si torna a quelle', () => {
    expect(salariesFrom({ alfred: '4.200', 'tony-stark': '6000' }, {})).toEqual({
      salaries: { 'tony-stark': 6000 },
      wrong: [],
    });
    expect(salariesFrom({ 'tony-stark': '' }, { 'tony-stark': 6000, alfred: 1 })).toEqual({
      salaries: { alfred: 1 },
      wrong: [],
    });
    expect(salariesFrom({ alfred: 'boh' }, {}).wrong).toEqual(['alfred']);
  });
});

describe('riquadro in Team', () => {
  const html = renderToStaticMarkup(
    <SalariesPanelView
      settings={{ agentSalaries: { alfred: 5000 }, claudeMonthlyEur: 90 }}
      onSave={async () => true}
    />,
  );
  it('dice il totale, un campo per agente con etichetta e la fonte', () => {
    expect(text(html)).toContain('dei 19 agenti costerebbe 78.100 € al mese');
    expect(html.match(/<input/g)).toHaveLength(20);
    expect(html).toContain('id="stipendio-alfred"');
    expect(html).toContain('value="5000"');
    expect(text(html)).toContain('Stipendio al mese di Kai, Performance manager senior');
    expect(text(html)).toContain('Torna alle cifre di partenza');
    expect(html).toContain('Michael Page');
  });
});

describe('risparmio in Costi', () => {
  const base = { salaries: {}, claudeMonthlyEur: null, today: '2026-12-31' };
  it('fa il conto e mostra i mesi prima solo se c’è stato lavoro', () => {
    const t = text(
      renderToStaticMarkup(
        <SavingsView
          s={{
            ...base,
            months: [
              { month: '2026-12', runs: { 'tony-stark': 2, alfred: 1 }, spentEur: 100 },
              { month: '2026-11', runs: { alfred: 4 }, spentEur: 0 },
              { month: '2026-10', runs: {}, spentEur: 3 },
            ],
          }}
        />,
      ),
    );
    expect(t).toContain('Quanto hai risparmiato a dicembre');
    expect(t).toContain('9.500 €');
    expect(t).toContain('2 persone senior, per lo stesso lavoro, ti sarebbero costate fino a oggi 9.600 €');
    expect(t).toContain('-100 €');
    expect(t).toContain('Performance manager senior, 2 lavori consegnati');
    expect(t).toContain('non indicati');
    expect(t).toContain('novembre 2026');
    expect(t).not.toContain('ottobre 2026');
  });

  it('senza lavori lo dice, senza inventare numeri', () => {
    const t = text(
      renderToStaticMarkup(
        <SavingsView s={{ ...base, months: [{ month: '2026-12', runs: {}, spentEur: 0 }] }} />,
      ),
    );
    expect(t).toContain('nessun agente ha ancora consegnato un lavoro');
    expect(t).not.toContain('€');
  });

  it('una persona sola: verbo al singolare', () => {
    expect(peopleText({ people: [{} as never], running: false })).toBe(
      'Una persona senior, per lo stesso lavoro, ti sarebbe costata',
    );
  });
});
