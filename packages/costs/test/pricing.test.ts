import { mediaModelNames } from '@hq/core';
import { describe, expect, it } from 'vitest';
import { decideSpend, estimateCost, findPrice, listinoSpendPricer, PRICE_LIST } from '../src/index.ts';

describe('listino', () => {
  it('ogni voce ha fonte, e nulla è marcato confermato senza prova', () => {
    expect(PRICE_LIST.retrievedAt).toBe('2026-12-19');
    for (const e of PRICE_LIST.entries) {
      // una voce senza pagina di listino consultata lo dice in chiaro (valore prudenziale, mai "confermato")
      expect(e.source).toMatch(/^(https:\/\/|nessuna fonte consultata)/);
      expect(e.priceUsd).toBeGreaterThan(0);
      expect(e.verified).toBe(false);
    }
    expect(PRICE_LIST.usdToEur.verified).toBe(false);
    expect(new Set(PRICE_LIST.entries.map((e) => e.service))).toEqual(
      new Set(['muapi', 'elevenlabs', 'higgsfield', 'ghl']),
    );
  });

  it('SMS di GHL: stima a segmento, sempre "da verificare", e con tetto 0 € chiede conferma', () => {
    const est = estimateCost({ service: 'ghl', model: 'sms', kind: 'message', count: 3 });
    expect(est).toMatchObject({ units: 3, unit: 'message', needsVerification: true });
    expect(est.costEur).toBeCloseTo(3 * 0.05 * 0.95, 4);
    const d = decideSpend({ kind: 'message', estimate: est, workspaceCapEur: 0, spentThisMonthEur: 0 });
    expect(d.mode).toBe('confirm');
    expect(d.reasons.join(' ')).toMatch(/tetto mensile a 0/);
  });

  it('findPrice: per modello (senza badare alle maiuscole) o jolly del servizio', () => {
    expect(findPrice('muapi', 'FLUX-Kontext-Pro-T2I')?.priceUsd).toBe(0.03);
    expect(findPrice('higgsfield', 'qualunque-modello')?.unit).toBe('credit');
    expect(findPrice('muapi', 'inesistente')).toBeUndefined();
  });

  it('ogni modello che HQ sa generare ha un prezzo suo: senza, la spesa non si potrebbe confermare (decisione 554)', () => {
    const units = {
      image: ['image', 'generation'],
      video: ['video_second', 'second', 'minute', 'generation'],
    };
    for (const kind of ['image', 'video'] as const)
      for (const model of mediaModelNames(kind)) {
        const price = findPrice('muapi', model);
        expect(price?.model.toLowerCase(), model).toBe(model.toLowerCase());
        expect(units[kind], `${model}: ${price?.unit}`).toContain(price?.unit);
      }
  });
});

describe('stima', () => {
  it('immagini: prezzo × numero × cambio, marcata da verificare', () => {
    const e = estimateCost({ service: 'muapi', model: 'flux-kontext-pro-t2i', kind: 'image', count: 4 });
    expect(e.costEur).toBeCloseTo(4 * 0.03 * 0.95, 4);
    expect(e.needsVerification).toBe(true);
    expect(e.source).toBe('https://muapi.ai/pricing');
    expect(e.breakdown).toContain('4 generation');
  });

  it('parlato a 1000 caratteri; video a minuti con minimo', () => {
    expect(
      estimateCost({
        service: 'elevenlabs',
        model: 'eleven_multilingual_v2',
        kind: 'speech',
        characters: 2500,
      }).costEur,
    ).toBeCloseTo(2.5 * 0.08 * 0.95, 4);
    expect(
      estimateCost({ service: 'muapi', model: 'veed-lipsync', kind: 'video', durationSeconds: 20 }).costEur,
    ).toBeCloseTo(0.52 * 0.95, 4);
    expect(
      estimateCost({ service: 'muapi', model: 'veed-lipsync', kind: 'video', durationSeconds: 120 }).costEur,
    ).toBeCloseTo(2 * 0.52 * 0.95, 4);
  });

  it('non stimabile: modello sconosciuto, dati mancanti, crediti non indicati', () => {
    for (const r of [
      { service: 'muapi', model: 'boh', kind: 'image' as const },
      { service: 'elevenlabs', model: 'eleven_v3', kind: 'speech' as const },
      { service: 'muapi', model: 'veed-lipsync', kind: 'video' as const },
      { service: 'higgsfield', model: 'x', kind: 'video' as const },
    ]) {
      const e = estimateCost(r);
      expect(e.costEur).toBeNull();
      expect(e.reason).toBeTruthy();
    }
  });

  it('Higgsfield con i crediti stimati dal connettore', () => {
    const e = estimateCost({ service: 'higgsfield', model: 'qualsiasi', kind: 'image', credits: 10 });
    expect(e.costEur).toBeCloseTo(10 * 0.0704 * 0.95, 4);
  });
});

describe('listinoSpendPricer: stima per il controllo delle bozze di spesa', () => {
  it('immagini e clip a generazione, voce a 1000 caratteri; sempre "da verificare" col listino attuale', () => {
    expect(
      listinoSpendPricer({ service: 'muapi', model: 'flux-kontext-pro-t2i', kind: 'image', count: 4 }),
    ).toEqual({
      eur: estimateCost({ service: 'muapi', model: 'flux-kontext-pro-t2i', kind: 'image', count: 4 }).costEur,
      unverified: true,
    });
    const clip = listinoSpendPricer({
      service: 'muapi',
      model: 'kling-v2.1-pro-i2v',
      kind: 'video',
      count: 1,
      durationSeconds: 5,
    });
    expect(clip.eur).toBeCloseTo(0.4 * 0.95, 4);
    const voce = listinoSpendPricer({
      service: 'elevenlabs',
      model: 'eleven_multilingual_v2',
      kind: 'speech',
      characters: 2000,
    });
    expect(voce.eur).toBeCloseTo(2 * 0.08 * 0.95, 4);
  });

  it('un video più lungo di 5 secondi costa in proporzione, uno più corto non costa meno', () => {
    const eur = (durationSeconds?: number) =>
      listinoSpendPricer({
        service: 'muapi',
        model: 'wan2.2-text-to-video',
        kind: 'video',
        count: 2,
        ...(durationSeconds ? { durationSeconds } : {}),
      }).eur;
    expect([eur(), eur(3), eur(5), eur(8), eur(10)]).toEqual([0.57, 0.57, 0.57, 0.912, 1.14]);
  });

  it('modello fuori listino o servizio a crediti (Higgsfield): stima sconosciuta (null)', () => {
    expect(
      listinoSpendPricer({ service: 'muapi', model: 'modello-nuovo', kind: 'image', count: 1 }).eur,
    ).toBeNull();
    expect(
      listinoSpendPricer({
        service: 'higgsfield',
        model: 'qualunque',
        kind: 'video',
        count: 1,
        durationSeconds: 5,
      }).eur,
    ).toBeNull();
  });
});
