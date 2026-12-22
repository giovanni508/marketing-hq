import type { AgentStation } from '@/data/types';

/** Agenti pilota (Fase 1, al centro del fronte) e di sistema (attivi ma di servizio). */
export const PILOT_SLUGS = ['tony-stark', 'clark-kent', 'charles-xavier'] as const;
export const SYSTEM_SLUGS = ['victor-stone', 'alfred'] as const;

export type SlotTier = 'pilot' | 'system' | 'soon';
export interface Slot {
  slug: string;
  tier: SlotTier;
  /** Angolo in radianti: 0 = in fondo, davanti alla parete schermi (la camera guarda dal lato opposto), positivo verso destra. */
  angle: number;
  /** Posizione sul pavimento (x a destra, z verso la camera). */
  x: number;
  z: number;
}

export const RING_RADIUS = 6.4;

/**
 * Anello di postazioni: i tre pilota davanti, i due agenti di sistema ai lati, gli altri sul resto dell'anello.
 * Stesse posizioni per il 3D e per il 2D. «In arrivo» (`soon`) lo dice il catalogo, non la posizione.
 */
export function buildSlots(stations: AgentStation[]): Slot[] {
  const pick = (slugs: readonly string[]) =>
    slugs.map((slug) => stations.find((s) => s.entry.slug === slug)).filter((s): s is AgentStation => !!s);
  const pilots = pick(PILOT_SLUGS);
  const system = pick(SYSTEM_SLUGS);
  const others = stations.filter((s) => !pilots.includes(s) && !system.includes(s));
  const deg = Math.PI / 180;
  const out: Slot[] = [];
  const put = (s: AgentStation, place: 'pilot' | 'system', angle: number) => {
    out.push({
      slug: s.entry.slug,
      tier: s.entry.phase1 === 'active' ? place : 'soon',
      angle,
      x: Math.sin(angle) * RING_RADIUS,
      z: -Math.cos(angle) * RING_RADIUS,
    });
  };
  for (const [i, s] of pilots.entries()) put(s, 'pilot', (i - 1) * 34 * deg);
  for (const [i, s] of system.entries()) put(s, 'system', (i === 0 ? -1 : 1) * 66 * deg);
  // i restanti: su due archi, da 96° a 264° (passando dal fondo)
  const n = others.length;
  others.forEach((s, i) => {
    const t = n === 1 ? 0.5 : i / (n - 1);
    put(s, 'system', (96 + t * 168) * deg);
  });
  return out;
}

/** Angolo 0 = fondo (verso la parete schermi). Per il 2D: proiezione ellittica dell'anello (vista dall'alto inclinata). */
export function project2d(angle: number, w = 100, h = 100) {
  const cx = 50;
  const cy = 48;
  const rx = 41;
  const ry = 26;
  // 0 rad sta in basso al centro; l'angolo cresce in senso orario visto dall'alto
  return {
    left: `${(cx + Math.sin(angle) * rx) * (w / 100)}%`,
    top: `${(cy - Math.cos(angle) * ry) * (h / 100)}%`,
    depth: -Math.cos(angle),
  };
}
