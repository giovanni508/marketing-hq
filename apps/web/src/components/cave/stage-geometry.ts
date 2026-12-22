import type { Quality } from './use-cave-mode';

/** Quanti pixel coprono barre e schede su ogni lato della finestra. */
export interface StageInsets {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

export const NO_INSETS: StageInsets = { top: 0, right: 0, bottom: 0, left: 0 };

/**
 * Di quanto si sposta l'immagine perché il centro della scena cada al centro dello spazio libero
 * (`PerspectiveCamera.setViewOffset`: x positiva porta l'immagine a sinistra, y positiva la porta in alto).
 */
export function viewShift(i: StageInsets): { x: number; y: number } {
  return { x: (i.right - i.left) / 2, y: (i.bottom - i.top) / 2 };
}

/** Pixel da disegnare al massimo per livello: a tutto schermo il costo vero sono i pixel, non i triangoli. */
const PIXEL_BUDGET: Record<Quality, number> = { alta: 3_700_000, media: 2_100_000, bassa: 1_000_000 };
const DPR_MAX: Record<Quality, number> = { alta: 1.5, media: 1.25, bassa: 1 };

/** Densità della scena: quella dello schermo, dentro il tetto di pixel del livello. Mai sotto 0,6 (si vedrebbe). */
export function stageDpr(quality: Quality, width: number, height: number, devicePixelRatio: number): number {
  const area = Math.max(1, width * height);
  const budget = Math.sqrt(PIXEL_BUDGET[quality] / area);
  const dpr = Math.min(devicePixelRatio || 1, DPR_MAX[quality], budget);
  return Math.round(Math.max(0.6, dpr) * 100) / 100;
}

export type SceneView = 'aperta' | 'agente' | 'coperta';

/** Come si vede la Caverna dietro alla schermata: aperta, sull'eroe di cui è aperta la pagina, o coperta dalla scheda. */
export function sceneOf(pathname: string): { view: SceneView; agent: string | null } {
  const [, section, slug] = pathname.split('/');
  if (!section || section === 'caverna') return { view: 'aperta', agent: null };
  if (section === 'agenti' && slug) return { view: 'agente', agent: slug };
  return { view: 'coperta', agent: null };
}

export const sectionOf = (pathname: string): string => pathname.split('/')[1] || 'caverna';
