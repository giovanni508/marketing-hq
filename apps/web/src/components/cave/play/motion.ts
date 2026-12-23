import type { MoveId } from './moves';

/** Come si sta muovendo un agente fuori dalla sua postazione. Lo scrive `strolls.tsx`, lo legge il personaggio. */
export interface Motion {
  /** `home` = alla postazione; `stand` = in giro ma fermo. */
  mode: 'home' | 'stand' | 'cammina' | 'corre' | 'scavalca' | 'rientra';
  /** Istante della clip di movimento: lo decide la strada fatta, così i piedi non pattinano. */
  time: number;
}
const motions = new Map<string, Motion>();
export function motionOf(slug: string): Motion {
  let m = motions.get(slug);
  if (!m) {
    m = { mode: 'home', time: 0 };
    motions.set(slug, m);
  }
  return m;
}
export const motionMove = (m: Motion): MoveId | null =>
  m.mode === 'home' || m.mode === 'stand' ? null : m.mode;
