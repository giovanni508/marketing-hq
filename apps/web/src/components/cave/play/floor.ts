/**
 * Il pavimento della Caverna visto dall'alto: dove si può camminare e come arrivarci. Misure prese dalla geometria di
 * `cave.glb` (metri, origine al centro della stanza, z verso chi guarda). Funzioni pure, senza three.
 *
 * Le postazioni stanno su un arco dietro ai loro banconi: gli agenti li scavalcano con un salto e camminano nello
 * spazio davanti, tra i banconi e la pedana della consolle.
 */
export interface Pt {
  x: number;
  z: number;
}
/** Ingombri tondi: pedana della consolle al centro (col globo), le due pedane laterali, i serbatoi davanti. */
export const ROUND = [
  { x: 0, z: 0, r: 2.86 },
  { x: -10.13, z: 3.9, r: 2.86 },
  { x: 10.13, z: 3.9, r: 2.86 },
  { x: -11.2, z: 8.7, r: 1.95 },
  { x: 11.2, z: 8.7, r: 1.95 },
] as const;
/** Bordo interno dei banconi: dentro questo raggio il pavimento è libero. */
export const DESK_INNER = 7.28;
/** Fin dove arriva l'arco dei banconi verso chi guarda; più avanti la stanza è aperta. */
const DESK_FRONT_Z = 2.75;
/** Il pannello delle mappe, a sinistra: un segmento di parete che entra nella stanza. */
const PANEL = { a: { x: -9.1, z: 0.9 }, b: { x: -6.4, z: 2.84 }, r: 0.18 };
/** Non oltre: di lì la camera della vista d'insieme li taglierebbe. */
const FRONT = { halfWidth: 6.6, maxZ: 8.4 };

/** Mezza larghezza di un agente (la testa) e margine con cui si pianifica. */
export const BODY = 0.27;
export const PLAN = 0.45;

const dist = (a: Pt, b: Pt) => Math.hypot(a.x - b.x, a.z - b.z);
function toSegment(p: Pt, a: Pt, b: Pt): number {
  const vx = b.x - a.x;
  const vz = b.z - a.z;
  const t = Math.min(1, Math.max(0, ((p.x - a.x) * vx + (p.z - a.z) * vz) / (vx * vx + vz * vz)));
  return Math.hypot(p.x - a.x - vx * t, p.z - a.z - vz * t);
}

/** Distanza dall'ostacolo più vicino (negativa = dentro). Altri ingombri tondi, come chi sta fermo, si passano in `extra`. */
export function clearance(p: Pt, extra: readonly { x: number; z: number; r: number }[] = []): number {
  let d = Number.POSITIVE_INFINITY;
  for (const o of ROUND) d = Math.min(d, Math.hypot(p.x - o.x, p.z - o.z) - o.r);
  for (const o of extra) d = Math.min(d, Math.hypot(p.x - o.x, p.z - o.z) - o.r);
  d = Math.min(d, toSegment(p, PANEL.a, PANEL.b) - PANEL.r);
  const r = Math.hypot(p.x, p.z);
  // l'arco dei banconi è un anello aperto davanti
  if (p.z <= DESK_FRONT_Z) d = Math.min(d, DESK_INNER - r);
  else {
    const edge = Math.sqrt(DESK_INNER ** 2 - DESK_FRONT_Z ** 2);
    d = Math.min(d, Math.hypot(Math.abs(p.x) - edge, p.z - DESK_FRONT_Z));
  }
  return Math.min(d, FRONT.halfWidth - Math.abs(p.x) + PLAN, FRONT.maxZ - p.z);
}
export const isFree = (p: Pt, margin = PLAN, extra?: readonly { x: number; z: number; r: number }[]) =>
  clearance(p, extra) >= margin;

/** Il tratto diritto da `a` a `b` è libero? */
export function clearLine(
  a: Pt,
  b: Pt,
  margin = PLAN,
  extra?: readonly { x: number; z: number; r: number }[],
): boolean {
  const n = Math.max(1, Math.ceil(dist(a, b) / 0.08));
  for (let i = 0; i <= n; i++) {
    const k = i / n;
    if (clearance({ x: a.x + (b.x - a.x) * k, z: a.z + (b.z - a.z) * k }, extra) < margin - 1e-6)
      return false;
  }
  return true;
}

// ------------------------------------------------------------ griglia e percorsi
const CELL = 0.3;
const X0 = -7.2;
const Z0 = -7.2;
const NX = 49;
const NZ = 53;
const cellPt = (i: number): Pt => ({ x: X0 + (i % NX) * CELL, z: Z0 + Math.floor(i / NX) * CELL });

/**
 * Strada da `a` a `b` che gira intorno agli ostacoli: A* sulla griglia, poi si tolgono i punti inutili e si
 * arrotondano gli angoli. `null` se non c'è. I punti di partenza e arrivo possono stare un po' dentro al margine.
 */
export function findPath(
  a: Pt,
  b: Pt,
  extra: readonly { x: number; z: number; r: number }[] = [],
): Pt[] | null {
  if (clearLine(a, b, PLAN, extra)) return [a, b];
  const free = new Uint8Array(NX * NZ);
  for (let i = 0; i < free.length; i++) free[i] = isFree(cellPt(i), PLAN, extra) ? 1 : 0;
  const nearest = (p: Pt) => {
    let best = -1;
    let bd = 1.2;
    for (let i = 0; i < free.length; i++) {
      if (!free[i]) continue;
      const d = dist(cellPt(i), p);
      if (
        d < bd &&
        clearLine(p, cellPt(i), Math.min(PLAN, clearance(p, extra), clearance(cellPt(i), extra)), extra)
      ) {
        bd = d;
        best = i;
      }
    }
    return best;
  };
  const start = nearest(a);
  const goal = nearest(b);
  if (start < 0 || goal < 0) return null;
  const g = new Float32Array(free.length).fill(Number.POSITIVE_INFINITY);
  const from = new Int32Array(free.length).fill(-1);
  const closed = new Uint8Array(free.length);
  const open: { i: number; f: number }[] = [{ i: start, f: 0 }];
  const target = cellPt(goal);
  g[start] = 0;
  while (open.length) {
    let k = 0;
    for (let j = 1; j < open.length; j++)
      if ((open[j] as { f: number }).f < (open[k] as { f: number }).f) k = j;
    const { i } = open.splice(k, 1)[0] as { i: number };
    if (i === goal) break;
    if (closed[i]) continue;
    closed[i] = 1;
    const cx = i % NX;
    const cz = Math.floor(i / NX);
    for (let dz = -1; dz <= 1; dz++)
      for (let dx = -1; dx <= 1; dx++) {
        if (!dx && !dz) continue;
        const nx = cx + dx;
        const nz = cz + dz;
        if (nx < 0 || nz < 0 || nx >= NX || nz >= NZ) continue;
        const j = nz * NX + nx;
        if (!free[j] || closed[j]) continue;
        // in diagonale solo se non si taglia uno spigolo
        if (dx && dz && (!free[cz * NX + nx] || !free[nz * NX + cx])) continue;
        const cost = (g[i] as number) + Math.hypot(dx, dz) * CELL;
        if (cost >= (g[j] as number)) continue;
        g[j] = cost;
        from[j] = i;
        open.push({ i: j, f: cost + dist(cellPt(j), target) });
      }
  }
  if (from[goal] === -1 && goal !== start) return null;
  const cells: Pt[] = [];
  for (let i = goal; i !== -1; i = from[i] as number) cells.push(cellPt(i));
  cells.reverse();
  const raw = [a, ...cells, b];
  // si va dritti finché si può
  const out: Pt[] = [a];
  let k = 0;
  while (k < raw.length - 1) {
    let j = raw.length - 1;
    while (j > k + 1 && !clearLine(raw[k] as Pt, raw[j] as Pt, PLAN - 0.02, extra)) j--;
    out.push(raw[j] as Pt);
    k = j;
  }
  return roundCorners(out, extra);
}

/** Taglia gli angoli (Chaikin) dove resta spazio per il corpo: si curva camminando invece di girarsi sul posto. */
export function roundCorners(path: Pt[], extra: readonly { x: number; z: number; r: number }[] = []): Pt[] {
  let p = path;
  for (let pass = 0; pass < 3; pass++) {
    if (p.length < 3) return p;
    const q: Pt[] = [p[0] as Pt];
    for (let i = 1; i < p.length - 1; i++) {
      const [a, b, c] = [p[i - 1] as Pt, p[i] as Pt, p[i + 1] as Pt];
      const k = pass === 0 ? 0.32 : 0.25;
      const u = { x: b.x + (a.x - b.x) * k, z: b.z + (a.z - b.z) * k };
      const v = { x: b.x + (c.x - b.x) * k, z: b.z + (c.z - b.z) * k };
      if (clearLine(u, v, BODY + 0.05, extra)) q.push(u, v);
      else q.push(b);
    }
    q.push(p[p.length - 1] as Pt);
    p = q;
  }
  return p;
}

export function pathLength(p: readonly Pt[]): number {
  let l = 0;
  for (let i = 1; i < p.length; i++) l += dist(p[i - 1] as Pt, p[i] as Pt);
  return l;
}
/** Il punto a `s` metri dall'inizio della strada. */
export function pointAt(p: readonly Pt[], s: number, out: Pt = { x: 0, z: 0 }): Pt {
  let left = Math.max(0, s);
  for (let i = 1; i < p.length; i++) {
    const a = p[i - 1] as Pt;
    const b = p[i] as Pt;
    const l = dist(a, b);
    if (left <= l || i === p.length - 1) {
      const k = l > 0 ? Math.min(1, left / l) : 1;
      out.x = a.x + (b.x - a.x) * k;
      out.z = a.z + (b.z - a.z) * k;
      return out;
    }
    left -= l;
  }
  out.x = (p[0] as Pt).x;
  out.z = (p[0] as Pt).z;
  return out;
}
