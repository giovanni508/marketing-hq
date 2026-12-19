import { describe, expect, it } from 'vitest';
import { animRate, CHARACTER_HEIGHT_M, isNear, NEAR_PX, partVisible, pxPerMeter } from './character-lod';

const MEDIA = { animHz: 30, cullPx: 1 };
const FULL = { animHz: 0, cullPx: 0 };

describe('LOD dei personaggi', () => {
  it('i pixel per metro calano con la distanza e crescono con l’altezza dello schermo', () => {
    expect(pxPerMeter(10, 49, 900)).toBeGreaterThan(pxPerMeter(20, 49, 900));
    expect(pxPerMeter(10, 49, 1800)).toBeCloseTo(pxPerMeter(10, 49, 900) * 2, 5);
  });

  it('vista d’insieme: personaggio piccolo, mixer a frequenza ridotta; primo piano: pieno', () => {
    const far = pxPerMeter(16, 49, 900);
    const near = pxPerMeter(3.5, 49, 900);
    expect(far * CHARACTER_HEIGHT_M).toBeLessThan(NEAR_PX);
    expect(isNear(far)).toBe(false);
    expect(isNear(near)).toBe(true);
    expect(animRate(far, MEDIA)).toBe(30);
    expect(animRate(near, MEDIA)).toBe(0);
    expect(animRate(far, FULL)).toBe(0);
  });

  it('le parti piccole spariscono solo da lontano, con isteresi; il primo piano le mostra tutte', () => {
    const far = pxPerMeter(16, 49, 900);
    const near = pxPerMeter(3.5, 49, 900);
    const tiny = 0.012; // 1,2 cm: una fibbia
    const hand = 0.05; // 5 cm: una mano
    expect(partVisible(tiny, far, MEDIA, true)).toBe(false);
    expect(partVisible(hand, far, MEDIA, true)).toBe(true);
    expect(partVisible(tiny, near, MEDIA, false)).toBe(true);
    expect(partVisible(tiny, far, FULL, false)).toBe(true);
    // isteresi: a meta' tra le due soglie una parte gia' nascosta resta nascosta, una gia' visibile resta visibile
    const r = (1.1 / far) * 1; // raggio che vale 1,1 px
    expect(partVisible(r, far, MEDIA, true)).toBe(true);
    expect(partVisible(r, far, MEDIA, false)).toBe(false);
  });
});
