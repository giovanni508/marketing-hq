/**
 * La camera della Caverna: rotella e pizzico per avvicinarsi, trascinamento per girare, tasto destro o due dita per
 * spostarsi. Qui solo i conti (funzioni pure): i valori scelti da chi guarda si sommano all'inquadratura di sempre
 * (vista d'insieme o primo piano) e un controllo finale tiene la camera dentro la stanza, fuori da muri e arredi.
 */
export interface V3 {
  x: number;
  y: number;
  z: number;
}
/** Quanto chi guarda ha cambiato l'inquadratura di partenza. */
export interface ViewControl {
  /** Radianti rispetto all'inquadratura di partenza. */
  yaw: number;
  pitch: number;
  /** 1 = distanza di partenza, più piccolo = più vicino. */
  zoom: number;
  panX: number;
  panZ: number;
}
export type ViewKind = 'insieme' | 'agente';

export const START_VIEW: Readonly<ViewControl> = { yaw: 0, pitch: 0, zoom: 1, panX: 0, panZ: 0 };
/** Quanto si può avvicinare, allontanare, girare e spostare. */
export const LIMITS: Record<
  ViewKind,
  { minZoom: number; maxZoom: number; yaw: number; minPitch: number; maxPitch: number; pan: number }
> = {
  // da lontano non si va oltre la vista d'insieme: dietro c'è la parete, e la nebbia coprirebbe tutto
  insieme: { minZoom: 0.13, maxZoom: 1, yaw: 1.35, minPitch: 0.06, maxPitch: 1.1, pan: 7.4 },
  agente: { minZoom: 0.5, maxZoom: 2.3, yaw: 1.35, minPitch: 0.03, maxPitch: 1.05, pan: 1.1 },
};
/** Raggio entro cui resta la camera, altezza minima e massima. */
export const ROOM = { r: 16.1, minY: 0.5, maxY: 7.65 };

const clamp = (x: number, a: number, b: number) => Math.min(b, Math.max(a, x));

export function clampView(v: ViewControl, kind: ViewKind): ViewControl {
  const l = LIMITS[kind];
  v.zoom = clamp(v.zoom, l.minZoom, l.maxZoom);
  v.yaw = clamp(v.yaw, -l.yaw, l.yaw);
  // l'inclinazione si limita quando si conosce quella di partenza (`placeCamera`): qui solo un tetto largo
  v.pitch = clamp(v.pitch, -1.3, 1.3);
  // più si è lontani meno ci si sposta: allontanandosi del tutto si torna da soli al centro
  const pan = kind === 'insieme' ? l.pan * clamp((l.maxZoom - v.zoom) / 0.35, 0, 1) : l.pan;
  const d = Math.hypot(v.panX, v.panZ);
  if (d > pan) {
    v.panX *= pan / d;
    v.panZ *= pan / d;
  }
  return v;
}

/** Avvicina o allontana di un fattore; con `toward` (un punto del pavimento) quel punto resta fermo sotto al puntatore. */
export function zoomBy(
  v: ViewControl,
  factor: number,
  kind: ViewKind,
  target?: V3,
  toward?: V3 | null,
): void {
  const l = LIMITS[kind];
  const before = v.zoom;
  v.zoom = clamp(before * factor, l.minZoom, l.maxZoom);
  if (kind === 'insieme' && target && toward && v.zoom < before) {
    const k = 1 - v.zoom / before;
    v.panX += (toward.x - target.x) * k;
    v.panZ += (toward.z - target.z) * k;
  } else if (kind === 'insieme' && v.zoom > before && before < 1) {
    const k = (1 - v.zoom) / (1 - before);
    v.panX *= k;
    v.panZ *= k;
  }
  clampView(v, kind);
}

/** Sposta il punto guardato di `dx`, `dy` pixel (come trascinare il pavimento). */
export function panBy(
  v: ViewControl,
  dx: number,
  dy: number,
  kind: ViewKind,
  at: { yaw: number; metersPerPx: number },
): void {
  const c = Math.cos(at.yaw);
  const s = Math.sin(at.yaw);
  const x = -dx * at.metersPerPx;
  const z = -dy * at.metersPerPx * 1.4;
  v.panX += x * c + z * s;
  v.panZ += -x * s + z * c;
  clampView(v, kind);
}

// ------------------------------------------------------------ dentro la stanza
/** Dov'è pieno: pareti delle postazioni, consolle, pedane laterali, serbatoi (misurati su `cave.glb`, con margine). */
export function blocked(x: number, y: number, z: number): boolean {
  const r = Math.hypot(x, z);
  if (y < ROOM.minY || y > ROOM.maxY || r > ROOM.r) return true;
  // postazioni e, dietro, i corridoi con scale e gallerie: dall'altra parte non si va
  if (r > 7.55 && z < 3.4 && (y < 3.3 || r > 9.6)) return true;
  if (r > 7.0 && r <= 7.55 && z < 3.1 && y < 0.85) return true;
  if (r < 3.05 && y < 2.55) return true;
  // ai lati, dietro alle pedane e ai serbatoi
  if (Math.abs(x) > 11.6 && z < 10.6) return true;
  // pannello delle mappe
  if (x < -6 && x > -9.6 && z > 0.3 && z < 3.4 && y < 3.4) return true;
  for (const s of [-1, 1]) {
    if (Math.hypot(x - s * 10.13, z - 3.9) < 3.3 && y < 3.1) return true;
    if (Math.hypot(x - s * 11.2, z - 8.7) < 1.95 && y < 5.7) return true;
  }
  return false;
}

const STEP = 0.12;
/**
 * Fin dove è libero andando da `t` nella direzione (unitaria) `ux, uy, uz`, per `len` metri. Si parte già fuori dal corpo
 * di chi si guarda; se lì è pieno (la consolle, un bancone) si va avanti fino al primo punto libero, anche oltre la
 * distanza chiesta: meglio un po' più lontani che dentro a un mobile. 0 = da quella parte non c'è posto.
 */
function freeReach(t: V3, ux: number, uy: number, uz: number, len: number): number {
  const full = (d: number) => blocked(t.x + ux * d, t.y + uy * d, t.z + uz * d);
  let good = 0;
  for (let d = Math.min(1.1, len); d < len + 5; d += STEP) {
    const at = good > 0 ? Math.min(d, len) : d;
    if (!full(at)) {
      good = at;
      if (at >= len) break;
    } else if (good > 0) {
      // il punto esatto del contatto: a passi di 12 cm la camera tremerebbe scorrendo lungo una parete
      let bad = at;
      for (let i = 0; i < 6; i++) {
        const mid = (good + bad) / 2;
        if (full(mid)) bad = mid;
        else good = mid;
      }
      break;
    }
  }
  return good;
}

/** Mette `pos` a distanza `d` da `look`, con quella direzione, ma sempre in un punto libero della stanza. */
function settle(pos: V3, look: V3, yaw: number, pitch: number, d: number): void {
  const up = Math.sin(pitch);
  const flat = Math.cos(pitch);
  // contro le postazioni non c'è posto di lato: la camera si gira quanto basta verso il centro della sala
  const inward = Math.atan2(-look.x, -look.z);
  const turn = Math.atan2(Math.sin(inward - yaw), Math.cos(inward - yaw));
  let best = -1;
  let bestYaw = yaw;
  let reach = d;
  for (let i = 0; i <= 12; i++) {
    const a = yaw + (turn * i) / 12;
    const far = freeReach(look, Math.sin(a) * flat, up, Math.cos(a) * flat, d);
    const score = Math.min(far, d) - i * 0.02 * d;
    if (far > 0 && score > best) {
      best = score;
      bestYaw = a;
      reach = far;
    }
    if (far >= d * 0.85) break;
  }
  pos.x = look.x + Math.sin(bestYaw) * flat * reach;
  pos.y = look.y + up * reach;
  pos.z = look.z + Math.cos(bestYaw) * flat * reach;
}

/** Tiene in un punto libero una camera che segue un agente in giro per la stanza. */
export function keepFree(pos: V3, look: V3): void {
  const dx = pos.x - look.x;
  const dy = pos.y - look.y;
  const dz = pos.z - look.z;
  const d = Math.hypot(dx, dy, dz);
  settle(pos, look, Math.atan2(dx, dz), Math.asin(clamp(dy / d, -1, 1)), d);
}

/** Inclinazione dell'inquadratura di partenza. */
const basePitch = (pos: V3, look: V3) =>
  Math.asin(clamp((pos.y - look.y) / Math.hypot(pos.x - look.x, pos.y - look.y, pos.z - look.z), -1, 1));

/** Quanto ci si può inclinare a partire da questa inquadratura: chi trascina non va oltre ciò che si vede. */
export function pitchRange(pos: V3, look: V3, kind: ViewKind, out: { min: number; max: number }): void {
  const l = LIMITS[kind];
  const p0 = basePitch(pos, look);
  out.min = Math.min(0, l.minPitch - p0);
  out.max = Math.max(0, l.maxPitch - p0);
}

export const isStart = (v: Readonly<ViewControl>): boolean =>
  v.yaw === 0 && v.pitch === 0 && v.zoom === 1 && v.panX === 0 && v.panZ === 0;

/**
 * Inquadratura finale: quella di partenza (`pos` che guarda `look`) più ciò che ha scelto chi guarda. Scrive in `pos` e
 * `look`. Con la vista di partenza intatta il risultato è identico all'originale.
 */
export function placeCamera(pos: V3, look: V3, v: Readonly<ViewControl>, kind: ViewKind): void {
  if (isStart(v)) return;
  const l = LIMITS[kind];
  const dx = pos.x - look.x;
  const dz = pos.z - look.z;
  const dist = Math.hypot(dx, pos.y - look.y, dz);
  const pitch0 = basePitch(pos, look);
  const yaw = Math.atan2(dx, dz) + v.yaw;
  const pitch = clamp(pitch0 + v.pitch, Math.min(l.minPitch, pitch0), Math.max(l.maxPitch, pitch0));
  look.x += v.panX;
  look.z += v.panZ;
  if (kind === 'insieme') {
    // avvicinandosi lo sguardo scende all'altezza degli agenti, e resta dentro la sala
    const near = clamp((1 - v.zoom) / 0.6, 0, 1);
    look.y += (0.8 - look.y) * near;
    const r = Math.hypot(look.x, look.z);
    if (r > 8.4) {
      look.x *= 8.4 / r;
      look.z *= 8.4 / r;
    }
  }
  settle(pos, look, yaw, pitch, dist * v.zoom);
}
