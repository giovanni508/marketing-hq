import { describe, expect, it } from 'vitest';
import { feedbackValue, kpiValue, REJECTION_CAP, scoreRun } from '../src/index.ts';

const fb = (
  type: 'approved_first_try' | 'edited' | 'rejected' | 'vote',
  value: number | null = null,
  diff: string | null = null,
) => ({ type, value, diff });

describe('feedbackValue', () => {
  it('mappa i segnali espliciti su 1-5', () => {
    expect(feedbackValue(fb('approved_first_try'))).toBe(5);
    expect(feedbackValue(fb('rejected'))).toBe(1);
    expect(feedbackValue(fb('vote', 4))).toBe(4);
    expect(feedbackValue(fb('edited'))).toBe(3.5);
  });
  it('una modifica vale meno quanto più è riscritta', () => {
    const lines = (n: number) =>
      [
        '--- originale',
        '+++ modificato',
        ...Array.from({ length: n }, (_, i) => `-r${i}`),
        ...Array.from({ length: n }, (_, i) => `+s${i}`),
      ].join('\n');
    expect(feedbackValue(fb('edited', null, lines(1)))).toBe(4.5);
    expect(feedbackValue(fb('edited', null, lines(5)))).toBeCloseTo(3.61, 2);
    expect(feedbackValue(fb('edited', null, lines(10)))).toBe(2.5);
    expect(feedbackValue(fb('edited', null, lines(50)))).toBe(2.5);
  });
});

describe('kpiValue', () => {
  it('rapporto 1 = 3, 1.5 = 5, 0.5 = 1', () => {
    expect(kpiValue({ name: 'ctr', value: 2, baseline: 2, higherIsBetter: true })).toBe(3);
    expect(kpiValue({ name: 'ctr', value: 3, baseline: 2, higherIsBetter: true })).toBe(5);
    expect(kpiValue({ name: 'ctr', value: 1, baseline: 2, higherIsBetter: true })).toBe(1);
    expect(kpiValue({ name: 'ctr', value: 10, baseline: 2, higherIsBetter: true })).toBe(5);
  });
  it('con "meno è meglio" (CPL) si inverte', () => {
    expect(kpiValue({ name: 'cpl', value: 4, baseline: 6, higherIsBetter: false })).toBe(5);
    expect(kpiValue({ name: 'cpl', value: 12, baseline: 6, higherIsBetter: false })).toBe(1);
    expect(kpiValue({ name: 'cpl', value: 6, baseline: 6, higherIsBetter: false })).toBe(3);
  });
  it('senza riferimento non conta', () => {
    expect(kpiValue({ name: 'x', value: 1, baseline: null, higherIsBetter: true })).toBeNull();
    expect(kpiValue({ name: 'x', value: 1, baseline: 0, higherIsBetter: true })).toBeNull();
  });
});

describe('scoreRun', () => {
  it('nessun segnale: nessun punteggio', () => {
    expect(scoreRun({})).toMatchObject({ score: null, confidence: 'none' });
    expect(
      scoreRun({ selfEval: [], feedback: [{ type: 'process', value: 1, diff: null }] }).score,
    ).toBeNull();
  });

  it('solo autovalutazione: media dei criteri, fiducia bassa', () => {
    const r = scoreRun({ selfEval: [4, 5, 4.5] });
    expect(r.score).toBe(4.5);
    expect(r.confidence).toBe('low');
    expect(r.components).toEqual([{ kind: 'selfEval', value: 4.5, weight: 0.2, effectiveWeight: 1 }]);
  });

  it('pesi 0.5 / 0.3 / 0.2 con tutte e tre le componenti', () => {
    const r = scoreRun({
      selfEval: 4,
      feedback: [fb('approved_first_try')],
      kpis: [{ name: 'ctr', value: 3, baseline: 2, higherIsBetter: true }],
    });
    // 5*0.5 + 5*0.3 + 4*0.2 = 4.8
    expect(r.score).toBe(4.8);
    expect(r.confidence).toBe('high');
    expect(r.components.map((c) => c.effectiveWeight)).toEqual([0.5, 0.3, 0.2]);
  });

  it('i pesi si riscalano sulle componenti presenti', () => {
    const r = scoreRun({ selfEval: 5, feedback: [fb('vote', 3)] });
    // (3*0.5 + 5*0.2) / 0.7
    expect(r.score).toBe(3.57);
    expect(r.components.map((c) => c.effectiveWeight)).toEqual([0.71, 0.29]);
    expect(r.confidence).toBe('medium');
  });

  it('più persone: media pesata dei segnali (voto pesa più di primo colpo)', () => {
    const r = scoreRun({ feedback: [fb('approved_first_try'), fb('vote', 2)] });
    // (5*0.8 + 2*1) / 1.8
    expect(r.score).toBe(3.33);
  });

  it('un rifiuto limita il punteggio a 2 anche con ottima autovalutazione e KPI', () => {
    const r = scoreRun({
      selfEval: 5,
      feedback: [fb('rejected')],
      kpis: [{ name: 'ctr', value: 3, baseline: 2, higherIsBetter: true }],
    });
    expect(r.score).toBe(REJECTION_CAP);
    expect(r.capped).toBe(true);
  });

  it('penalità di processo: errori, tentativi, costo; massimo -1; mai sotto 1', () => {
    const base = { feedback: [fb('approved_first_try')] };
    expect(scoreRun({ ...base, process: { toolErrors: 2 } }).score).toBe(4.8);
    expect(scoreRun({ ...base, process: { toolErrors: 20 } }).score).toBe(4.6);
    expect(scoreRun({ ...base, process: { attempts: 3 } }).score).toBe(4.6);
    expect(scoreRun({ ...base, process: { costEur: 3, maxCostEur: 2 } }).score).toBe(4.8);
    expect(
      scoreRun({ ...base, process: { toolErrors: 9, attempts: 9, costEur: 9, maxCostEur: 1 } }).score,
    ).toBe(4);
    expect(scoreRun({ feedback: [fb('vote', 1)], process: { toolErrors: 9, attempts: 9 } }).score).toBe(1);
    expect(scoreRun({ ...base, process: { attempts: 1, costEur: 1, maxCostEur: 2 } }).penalty).toBe(0);
  });

  it('KPI senza riferimento sono segnalati e ignorati', () => {
    const r = scoreRun({
      selfEval: 4,
      kpis: [{ name: 'roas', value: 3, baseline: null, higherIsBetter: true }],
    });
    expect(r.ignoredKpis).toEqual(['roas']);
    expect(r.components).toHaveLength(1);
    expect(r.notes.join(' ')).toContain('roas');
  });

  it('pesi personalizzati', () => {
    const r = scoreRun({
      selfEval: 5,
      feedback: [fb('vote', 1)],
      weights: { explicit: 0.1, kpi: 0.3, selfEval: 0.9 },
    });
    expect(r.score).toBe(4.6);
  });

  it("voti fuori scala vengono riportati nell'intervallo", () => {
    expect(scoreRun({ selfEval: 9 }).score).toBe(5);
  });
});
