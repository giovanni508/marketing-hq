/**
 * LOD dei personaggi della Caverna (19 eroi, ~70 mesh skinnate ciascuno, ~1350 draw call in tutto).
 * Funzioni pure, senza three: l'altezza sullo schermo decide quanto lavoro vale la pena fare per un personaggio.
 *  - fuori dal campo della camera: non si disegna e non si anima (nei primi piani gli altri 18 restano fuori);
 *  - piccolo sullo schermo (vista d'insieme): animazione a frequenza ridotta e niente parti sotto una soglia di pixel;
 *  - grande (postazione scelta o camera vicina): tutto, a ogni fotogramma.
 */
export interface CharacterLod {
  /** Frequenza massima di aggiornamento del mixer per i personaggi piccoli (0 = a ogni fotogramma). */
  animHz: number;
  /** Raggio minimo in pixel sotto cui una parte (non il viso) non si disegna (0 = mai). */
  cullPx: number;
}

/** Altezza del personaggio a riposo (m), come da contratto 3D. */
export const CHARACTER_HEIGHT_M = 1.125;
/** Sopra questa altezza sullo schermo il personaggio e' "vicino": animazione piena e nessuna parte nascosta. */
export const NEAR_PX = 230;

/** Pixel per metro a una certa distanza (camera prospettica, `fovDeg` verticale, `viewportH` in pixel CSS). */
export function pxPerMeter(distance: number, fovDeg: number, viewportH: number): number {
  const d = Math.max(0.05, distance);
  return viewportH / 2 / Math.tan((fovDeg * Math.PI) / 360) / d;
}

export const isNear = (pxPerM: number): boolean => pxPerM * CHARACTER_HEIGHT_M >= NEAR_PX;

/** Frequenza del mixer per un personaggio con quel livello: 0 = a ogni fotogramma. */
export function animRate(pxPerM: number, lod: CharacterLod): number {
  return isNear(pxPerM) ? 0 : lod.animHz;
}

/**
 * Una parte di raggio `radiusM` (metri, posa di riposo) si disegna? Isteresi del 25 % per non farla tremolare
 * mentre la camera si muove: una parte nascosta torna visibile solo oltre soglia * 1,25.
 */
export function partVisible(
  radiusM: number,
  pxPerM: number,
  lod: CharacterLod,
  wasVisible: boolean,
): boolean {
  if (lod.cullPx <= 0 || isNear(pxPerM)) return true;
  const px = radiusM * pxPerM;
  return wasVisible ? px >= lod.cullPx : px >= lod.cullPx * 1.25;
}
