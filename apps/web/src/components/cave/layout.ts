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
 * Anello di postazioni: i tre pilota davanti, i due agenti di sistema ai lati,
 * gli altri 14 (in arrivo) distribuiti sul resto dell'anello. Stesse posizioni per il 3D e per il 2D.
 */
export function buildSlots(stations: AgentStation[]): Slot[] {
  const byTier = (t: SlotTier) =>
    stations.filter((s) =>
      (PILOT_SLUGS as readonly string[]).includes(s.entry.slug)
        ? t === 'pilot'
        : (SYSTEM_SLUGS as readonly string[]).includes(s.entry.slug)
          ? t === 'system'
          : t === 'soon',
    );
  const pilots = PILOT_SLUGS.map((slug) => stations.find((s) => s.entry.slug === slug)).filter(
    (s): s is AgentStation => !!s,
  );
  const system = SYSTEM_SLUGS.map((slug) => stations.find((s) => s.entry.slug === slug)).filter(
    (s): s is AgentStation => !!s,
  );
  const soon = byTier('soon');
  const deg = Math.PI / 180;
  const out: Slot[] = [];
  const put = (s: AgentStation, tier: SlotTier, angle: number) => {
    out.push({
      slug: s.entry.slug,
      tier,
      angle,
      x: Math.sin(angle) * RING_RADIUS,
      z: -Math.cos(angle) * RING_RADIUS,
    });
  };
  for (const [i, s] of pilots.entries()) put(s, 'pilot', (i - 1) * 34 * deg);
  for (const [i, s] of system.entries()) put(s, 'system', (i === 0 ? -1 : 1) * 66 * deg);
  // i restanti: 14 posti su due archi, da 80° a 280° (passando dal fondo)
  const n = soon.length;
  soon.forEach((s, i) => {
    const t = n === 1 ? 0.5 : i / (n - 1);
    put(s, 'soon', (96 + t * 168) * deg);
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
