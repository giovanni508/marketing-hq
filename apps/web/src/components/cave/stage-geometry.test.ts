import { describe, expect, it } from 'vitest';
import { sceneOf, sectionOf, stageDpr, viewShift } from './stage-geometry.ts';

describe('la Caverna dietro alle schermate', () => {
  it('è aperta nella Caverna, sull’eroe nella pagina di un agente, coperta altrove', () => {
    expect(sceneOf('/caverna')).toEqual({ view: 'aperta', agent: null });
    expect(sceneOf('/')).toEqual({ view: 'aperta', agent: null });
    expect(sceneOf('/agenti/tony-stark')).toEqual({ view: 'agente', agent: 'tony-stark' });
    expect(sceneOf('/agenti')).toEqual({ view: 'coperta', agent: null });
    expect(sceneOf('/clienti/palestra')).toEqual({ view: 'coperta', agent: null });
    expect(sectionOf('/clienti/palestra')).toBe('clienti');
  });

  it('centra la scena nello spazio libero', () => {
    // chat larga 360 a destra e barra di 84 a sinistra: l'immagine va a sinistra di metà della differenza
    expect(viewShift({ top: 60, right: 360, bottom: 0, left: 84 })).toEqual({ x: 138, y: -30 });
    expect(viewShift({ top: 0, right: 0, bottom: 0, left: 0 })).toEqual({ x: 0, y: 0 });
  });

  it('non supera il tetto di pixel del livello né la densità dello schermo', () => {
    expect(stageDpr('alta', 1440, 900, 2)).toBe(1.5);
    expect(stageDpr('alta', 1440, 900, 1)).toBe(1);
    const px = (q: 'alta' | 'media' | 'bassa', w: number, h: number) => stageDpr(q, w, h, 2) ** 2 * w * h;
    expect(px('alta', 2560, 1440)).toBeLessThanOrEqual(3_760_000);
    expect(px('media', 2560, 1440)).toBeLessThanOrEqual(2_140_000);
    // schermo enorme al livello più basso: resta comunque leggibile
    expect(stageDpr('bassa', 3840, 2160, 2)).toBe(0.6);
  });
});
