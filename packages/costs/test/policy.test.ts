import { describe, expect, it } from 'vitest';
import { costsSpendPolicy, decideSpend, estimateCost, UNVERIFIED_MARGIN } from '../src/index.ts';

const img = estimateCost({ service: 'muapi', model: 'flux-kontext-pro-t2i', kind: 'image', count: 1 }); // ~0,0285 €
const base = { kind: 'image' as const, estimate: img, workspaceCapEur: 10, spentThisMonthEur: 0 };

describe('regole di spesa', () => {
  it("tetto 0 €: serve sempre conferma, anche per un'immagine da pochi centesimi", () => {
    const d = decideSpend({ ...base, workspaceCapEur: 0 });
    expect(d.mode).toBe('confirm');
    expect(d.reasons.join(' ')).toContain('tetto mensile a 0');
  });

  it('immagine entro il tetto: in autonomia', () => {
    expect(decideSpend(base)).toMatchObject({ mode: 'autonomous', reasons: [], exceedsCap: false });
  });

  it('video: sempre conferma, anche con tetto alto e stima nota', () => {
    const video = estimateCost({ service: 'muapi', model: 'wan2.2-5b-fast-t2v', kind: 'video' });
    const d = decideSpend({ kind: 'video', estimate: video, workspaceCapEur: 1000, spentThisMonthEur: 0 });
    expect(d.mode).toBe('confirm');
    expect(d.reasons[0]).toContain('video');
  });

  it('immagine che supera il tetto rimasto: conferma e segnalazione', () => {
    const d = decideSpend({ ...base, workspaceCapEur: 1, spentThisMonthEur: 0.99 });
    expect(d.mode).toBe('confirm');
    expect(d.exceedsCap).toBe(true);
    expect(d.reasons.join(' ')).toContain('supererebbe il tetto mensile');
  });

  it('il margine sulle stime non confermate conta nel confronto', () => {
    const cost = img.costEur as number;
    const cap = cost * 1.1; // la stima nuda ci starebbe, con il margine del 25% no
    expect(decideSpend({ ...base, workspaceCapEur: cap }).mode).toBe('confirm');
    expect(decideSpend({ ...base, workspaceCapEur: cost * UNVERIFIED_MARGIN + 0.001 }).mode).toBe(
      'autonomous',
    );
  });

  it('costo non stimabile: conferma', () => {
    const d = decideSpend({
      kind: 'image',
      estimate: estimateCost({ service: 'muapi', model: 'boh', kind: 'image' }),
      workspaceCapEur: 100,
      spentThisMonthEur: 0,
    });
    expect(d.mode).toBe('confirm');
    expect(d.comparedEur).toBeNull();
  });

  it('tetto della run e tetto del cliente', () => {
    expect(decideSpend({ ...base, maxPerRunEur: 0.05, spentInRunEur: 0.04 }).reasons.join(' ')).toContain(
      'tetto della run',
    );
    expect(decideSpend({ ...base, clientCapEur: 0 }).mode).toBe('confirm');
    expect(decideSpend({ ...base, clientCapEur: 5, spentThisMonthClientEur: 4.99 })).toMatchObject({
      mode: 'confirm',
      exceedsCap: true,
    });
    expect(decideSpend({ ...base, clientCapEur: 5, spentThisMonthClientEur: 1 }).mode).toBe('autonomous');
    expect(decideSpend({ ...base, clientCapEur: null }).mode).toBe('autonomous');
  });

  it('più motivi si sommano', () => {
    const d = decideSpend({ kind: 'video', estimate: img, workspaceCapEur: 0, spentThisMonthEur: 0 });
    expect(d.reasons).toHaveLength(2);
  });
});

describe('regole di spesa: casi limite', () => {
  it('un modello video dichiarato come immagine chiede comunque conferma', () => {
    const asImage = estimateCost({
      service: 'muapi',
      model: 'wan2.2-5b-fast-t2v',
      kind: 'image',
      durationSeconds: 5,
    });
    expect(asImage.listedKind).toBe('video');
    const d = decideSpend({ kind: 'image', estimate: asImage, workspaceCapEur: 1000, spentThisMonthEur: 0 });
    expect(d.mode).toBe('confirm');
    expect(d.reasons.join(' ')).toContain('video');
  });

  it('quantità non valide (NaN, negative): costo non stimabile, quindi conferma', () => {
    for (const req of [{ count: Number.NaN }, { count: -3 }, { count: Number.POSITIVE_INFINITY }]) {
      const est = estimateCost({ service: 'muapi', model: 'flux-kontext-pro-t2i', kind: 'image', ...req });
      expect(est.costEur).toBeNull();
      expect(decideSpend({ ...base, estimate: est }).mode).toBe('confirm');
    }
  });

  it('stima o tetto non numerici: mai in autonomia', () => {
    const nan = { ...img, costEur: Number.NaN };
    expect(decideSpend({ ...base, estimate: nan }).mode).toBe('confirm');
    expect(decideSpend({ ...base, estimate: { ...img, costEur: -1 } }).mode).toBe('confirm');
    expect(decideSpend({ ...base, workspaceCapEur: Number.NaN }).mode).toBe('confirm');
    expect(decideSpend({ ...base, workspaceCapEur: undefined as unknown as number }).mode).toBe('confirm');
    expect(decideSpend({ ...base, spentThisMonthEur: Number.NaN }).mode).toBe('confirm');
  });
});

describe('regola unica di spesa (porta SpendPolicy del core)', () => {
  it('stima a 0 €: chiede conferma anche con un tetto alto (un costo nullo non è credibile)', () => {
    const d = decideSpend({ ...base, estimate: { ...img, costEur: 0 }, workspaceCapEur: 100 });
    expect(d.mode).toBe('confirm');
    expect(d.reasons.join(' ')).toContain('0 €');
  });

  it('costsSpendPolicy applica decideSpend alla forma del core', () => {
    expect(
      costsSpendPolicy.decide({
        kind: 'image',
        estimatedEur: 0.03,
        workspaceCapEur: 10,
        spentThisMonthEur: 0,
      }).mode,
    ).toBe('autonomous');
    expect(
      costsSpendPolicy.decide({
        kind: 'image',
        estimatedEur: null,
        workspaceCapEur: 10,
        spentThisMonthEur: 0,
      }).mode,
    ).toBe('confirm');
    expect(
      costsSpendPolicy.decide({
        kind: 'video',
        estimatedEur: 0.5,
        workspaceCapEur: 1000,
        spentThisMonthEur: 0,
      }).mode,
    ).toBe('confirm');
    // stima non verificata: il margine si applica prima del confronto con il tetto
    const d = costsSpendPolicy.decide({
      kind: 'image',
      estimatedEur: 1,
      unverified: true,
      workspaceCapEur: 1.1,
      spentThisMonthEur: 0,
    });
    expect(d).toMatchObject({ mode: 'confirm', exceedsCap: true, comparedEur: UNVERIFIED_MARGIN });
    // il sotto-tetto del cliente è facoltativo: null = vale solo quello del workspace
    expect(
      costsSpendPolicy.decide({
        kind: 'image',
        estimatedEur: 0.03,
        workspaceCapEur: 10,
        spentThisMonthEur: 0,
        clientCapEur: null,
      }).mode,
    ).toBe('autonomous');
  });
});
