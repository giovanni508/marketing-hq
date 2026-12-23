import type { ArmPose, Dir, Face, Move, Pose, Side } from './rig';

/**
 * Le mosse: emote, reazioni agli scherzi e passi. Ogni mossa è una posa in funzione del tempo (vedi `rig.ts`), scritta
 * per la mano destra: chi la destra ce l'ha occupata la fa specchiata. Tutte (tranne i passi) partono e finiscono in
 * posa di riposo.
 */

// ------------------------------------------------------------ curve
const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
const smooth = (x: number) => x * x * (3 - 2 * x);
const lerp = (a: number, b: number, k: number) => a + (b - a) * k;

type Ease = 's' | 'in' | 'out' | 'l';
type Key<T> = [at: number, value: T, ease?: Ease];
const EASE: Record<Ease, (x: number) => number> = {
  s: smooth,
  in: (x) => x * x,
  out: (x) => 1 - (1 - x) * (1 - x),
  l: (x) => x,
};

/** Valore nel tempo tra chiavi; `ease` è come si ARRIVA a quella chiave. */
export function curve(t: number, keys: Key<number>[]): number {
  let prev = keys[0] as Key<number>;
  if (t <= prev[0]) return prev[1];
  for (const k of keys) {
    if (t < k[0]) return lerp(prev[1], k[1], EASE[k[2] ?? 's']((t - prev[0]) / (k[0] - prev[0])));
    prev = k;
  }
  return prev[1];
}
export function curveDir(t: number, keys: Key<Dir>[]): Dir {
  const at = (n: 0 | 1 | 2) =>
    curve(
      t,
      keys.map(([a, v, e]) => [a, v[n], e] as Key<number>),
    );
  return [at(0), at(1), at(2)];
}
/** 0 → 1 → 0: si entra nella mossa e se ne esce. */
const envelope = (t: number, seconds: number, into = 0.2, out = 0.3) =>
  smooth(clamp01(t / into)) * smooth(clamp01((seconds - t) / out));
const osc = (t: number, hz: number, phase = 0) => Math.sin((t * hz + phase) * Math.PI * 2);

function armTo(a: ArmPose, w: number, upper: Dir, fore: Dir, pitch = 0, yaw = 0, roll = 0) {
  a.w = w;
  a.upper = upper;
  a.fore = fore;
  a.hand.pitch = pitch;
  a.hand.yaw = yaw;
  a.hand.roll = roll;
}
const both = (p: Pose, f: (a: ArmPose, side: Side) => void) => {
  f(p.arm.L, 'L');
  f(p.arm.R, 'R');
};
/** Accovacciarsi: bacino giù e un po' indietro, busto che compensa. */
function squat(p: Pose, d: number) {
  p.hips.y -= d;
  p.hips.z -= d * 0.45;
  p.hips.pitch += d * 130;
}

// ------------------------------------------------------------ emote
const wave: Move = {
  seconds: 2.5,
  face: [
    [0, {}],
    [0.25, { happy: 0.9 }],
    [2.1, { happy: 0.9 }],
    [2.5, {}],
  ],
  pose: (p, t) => {
    // si carica un attimo dalla parte opposta, poi il braccio sale largo e la mano arriva per ultima
    const up = curve(t, [
      [0, 0],
      [0.16, -0.12],
      [0.5, 1.08, 'out'],
      [0.66, 1],
      [1.95, 1],
      [2.45, 0],
    ]);
    const k = clamp01(up);
    const sw = t > 0.5 && t < 2.05 ? osc(t - 0.5, 1.9) * envelope(t - 0.5, 1.55, 0.18, 0.25) : 0;
    p.hips.x = 0.022 * up;
    p.hips.y =
      -0.012 * k -
      0.022 *
        curve(t, [
          [0, 0],
          [0.16, 1],
          [0.36, 0],
        ]);
    p.hips.roll = -3 * up;
    p.chest.roll = 7 * up + sw * 2;
    p.chest.yaw = 6 * k;
    p.head.roll = -11 * up - sw * 3;
    p.head.pitch = -5 * k;
    p.shoulder.R = 14 * k;
    armTo(
      p.arm.R,
      smooth(clamp01(t / 0.2)) * smooth(clamp01((2.5 - t) / 0.45)),
      curveDir(t, [
        [0, [0.4, -0.9, 0.2]],
        [0.16, [0.3, -0.95, 0.05]],
        [0.36, [1, -0.1, 0.35]],
        [0.55, [0.86, 0.36, 0.3]],
        [2.0, [0.86, 0.36, 0.3]],
        [2.45, [0.5, -0.8, 0.3]],
      ]),
      [0.42 + sw * 0.62, 0.95, 0.22],
      -6 * k,
      0,
      sw * -26,
    );
    p.arm.L.w = 0.55 * k;
    p.arm.L.upper = [0.55, -0.85, -0.1];
    p.arm.L.fore = [0.35, -0.8, 0.45];
  },
};

const bow: Move = {
  seconds: 2.7,
  face: [
    [0, {}],
    [0.35, { happy: 0.5 }],
    [0.75, { happy: 0.6, blink: 1 }],
    [1.65, { happy: 0.6, blink: 1 }],
    [1.95, { happy: 0.8 }],
    [2.7, {}],
  ],
  pose: (p, t) => {
    const d = curve(t, [
      [0, 0],
      [0.32, -0.16],
      [0.95, 1.05],
      [1.15, 1],
      [1.6, 1],
      [2.2, -0.05],
      [2.45, 0],
    ]);
    const w = envelope(t, 2.7, 0.28, 0.4);
    const k = clamp01(d);
    p.hips.pitch = 26 * d;
    p.hips.z = -0.075 * d;
    p.hips.y = -0.014 * k;
    p.chest.pitch = 26 * d;
    p.head.pitch = 14 * d;
    p.chest.yaw = -5 * k;
    // un piede scivola indietro, come a teatro
    const step = curve(t, [
      [0.2, 0],
      [0.6, 1],
      [1.9, 1],
      [2.35, 0],
    ]);
    const lift =
      Math.max(0, osc(clamp01((t - 0.2) / 0.4), 0.5)) + Math.max(0, osc(clamp01((t - 1.9) / 0.45), 0.5));
    p.leg.R.front = -0.1 * step;
    p.leg.R.out = 0.01 * step;
    p.leg.R.up = 0.02 * lift;
    p.leg.R.pitch = 18 * step;
    p.leg.R.yaw = 14 * step;
    // il braccio destro apre largo e poi si porta alla pancia; l'altro si allarga dietro
    armTo(
      p.arm.R,
      w,
      curveDir(t, [
        [0, [0.4, -0.9, 0.2]],
        [0.4, [1, 0.25, 0.15]],
        [0.95, [0.5, -0.72, 0.5]],
        [1.6, [0.5, -0.72, 0.5]],
        [2.2, [0.5, -0.85, 0.25]],
      ]),
      curveDir(t, [
        [0, [0.3, -0.7, 0.6]],
        [0.4, [0.8, 0.5, 0.3]],
        [0.95, [-0.9, -0.12, 0.42]],
        [1.6, [-0.9, -0.12, 0.42]],
        [2.2, [0.2, -0.8, 0.5]],
      ]),
    );
    armTo(
      p.arm.L,
      w,
      curveDir(t, [
        [0, [0.4, -0.9, 0.2]],
        [0.95, [0.95, -0.1, -0.35]],
        [1.6, [0.95, -0.05, -0.38]],
        [2.2, [0.5, -0.85, 0.2]],
      ]),
      curveDir(t, [
        [0, [0.3, -0.7, 0.6]],
        [0.95, [0.95, 0.28, -0.3]],
        [1.6, [0.95, 0.34, -0.3]],
        [2.2, [0.4, -0.8, 0.4]],
      ]),
    );
  },
};

export const FLIP = { load: 0.42, off: 0.56, land: 1.2, height: 0.62 };
const backflip: Move = {
  seconds: 2.35,
  face: [
    [0, {}],
    [0.3, { focused: 1 }],
    [0.55, { focused: 1 }],
    [0.7, { surprised: 0.5, happy: 0.4 }],
    [1.2, { surprised: 0.3, happy: 0.5 }],
    [1.45, { happy: 1 }],
    [2.1, { happy: 1 }],
    [2.35, {}],
  ],
  pose: (p, t) => {
    const { off, land, height } = FLIP;
    const u = clamp01((t - off) / (land - off));
    const air = t > off && t < land;
    // caricamento e atterraggio ammortizzato (con un piccolo rimbalzo)
    const down = curve(t, [
      [0, 0],
      [FLIP.load, 0.12],
      [off, -0.02, 'in'],
      [land, 0.01],
      [land + 0.12, 0.125, 'out'],
      [land + 0.42, -0.008],
      [land + 0.6, 0],
    ]);
    squat(p, down);
    if (air) p.y = 4 * height * u * (1 - u);
    // il corpo ruota intorno al bacino: piano allo stacco, veloce da raccolto, piano all'arrivo
    const spin = u + Math.sin(u * Math.PI * 2) * -0.055;
    p.hips.pitch += -360 * spin;
    p.z = 0.2 * Math.sin(u * Math.PI);
    p.chest.pitch = curve(t, [
      [0, 0],
      [FLIP.load, 16],
      [off, -14, 'out'],
      [off + 0.16, 24],
      [land - 0.2, 26],
      [land - 0.02, 4],
      [land + 0.12, 20],
      [land + 0.45, -6],
      [land + 0.8, 0],
    ]);
    p.head.pitch = curve(t, [
      [0, 0],
      [FLIP.load, -14],
      [off, -16],
      [off + 0.18, 18],
      [land - 0.22, 12],
      [land - 0.04, -10],
      [land + 0.12, -8],
      [land + 0.45, -8],
      [land + 0.85, 0],
    ]);
    // gambe: libere in aria, raccolte al petto, si riaprono per l'arrivo
    const free = curve(t, [
      [off, 0],
      [off + 0.06, 1],
      [land - 0.05, 1],
      [land, 0],
    ]);
    const tuck = curve(t, [
      [off, 0],
      [off + 0.17, 1],
      [land - 0.22, 1],
      [land - 0.02, 0.06],
    ]);
    for (const s of ['L', 'R'] as const) {
      const g = p.leg[s];
      g.air = free;
      g.thigh = lerp(4, 118, tuck);
      g.knee = lerp(8, 128, tuck);
      g.toe = lerp(34, 26, tuck);
      g.open = lerp(6, 14, tuck);
      g.pitch = curve(t, [
        [FLIP.load, 0],
        [off, 46, 'in'],
        [off + 0.05, 0],
      ]);
      g.out = 0.012 * smooth(clamp01((t - land) / 0.05)) * envelope(t, 2.35, 0.1, 0.4);
    }
    // braccia: indietro nel caricamento, frustano in su, abbracciano le ginocchia, aprono, e «ta-dà»
    const w = envelope(t, 2.35, 0.18, 0.35);
    const upper = curveDir(t, [
      [0, [0.4, -0.9, 0.2]],
      [FLIP.load, [0.4, -0.55, -0.85]],
      [off, [0.6, 0.62, 0.62], 'in'],
      [off + 0.19, [0.42, -0.35, 0.95]],
      [land - 0.24, [0.42, -0.35, 0.95]],
      [land, [0.95, -0.05, 0.4]],
      [land + 0.14, [0.8, -0.5, 0.6]],
      [land + 0.42, [0.85, 0.5, 0.2]],
      [land + 0.8, [0.85, 0.46, 0.2]],
      [2.35, [0.5, -0.8, 0.3]],
    ]);
    const fore = curveDir(t, [
      [0, [0.3, -0.7, 0.5]],
      [FLIP.load, [0.3, -0.45, -0.95]],
      [off, [0.35, 0.95, 0.4], 'in'],
      [off + 0.19, [-0.35, -0.55, 0.7]],
      [land - 0.24, [-0.35, -0.55, 0.7]],
      [land, [0.8, 0.1, 0.6]],
      [land + 0.14, [0.6, -0.2, 0.8]],
      [land + 0.42, [0.5, 0.95, 0.15]],
      [land + 0.8, [0.5, 0.95, 0.15]],
      [2.35, [0.3, -0.8, 0.4]],
    ]);
    both(p, (a) => armTo(a, w, upper, fore));
  },
};

const twirl: Move = {
  seconds: 2.5,
  face: [
    [0, {}],
    [0.35, { focused: 0.7 }],
    [0.7, { happy: 0.7, blink: 0.6 }],
    [1.45, { happy: 0.8 }],
    [2.2, { happy: 1 }],
    [2.5, {}],
  ],
  pose: (p, t) => {
    const w = envelope(t, 2.5, 0.25, 0.4);
    // si avvita al contrario, poi due giri sulla punta
    p.turn = curve(t, [
      [0, 0],
      [0.4, -38],
      [0.62, 60, 'in'],
      [1.3, 640, 'l'],
      [1.62, 735, 'out'],
      [1.85, 720],
    ]);
    const up = curve(t, [
      [0.4, 0],
      [0.62, 1, 'out'],
      [1.4, 1],
      [1.62, 0, 'in'],
    ]);
    const load =
      curve(t, [
        [0, 0],
        [0.4, 1],
        [0.58, 0],
      ]) +
      0.7 *
        curve(t, [
          [1.45, 0],
          [1.68, 1],
          [1.95, 0],
        ]);
    squat(p, 0.075 * load);
    // perno sul piede sinistro, sotto il centro del corpo
    const axis = up;
    p.leg.L.out = -0.104 * axis;
    p.leg.L.pitch = 38 * up;
    p.leg.L.front = -0.03 * axis;
    p.hips.y += 0.05 * up;
    p.hips.x = 0.012 * up;
    p.leg.R.air = up;
    p.leg.R.thigh = 62;
    p.leg.R.knee = 112;
    p.leg.R.open = 26;
    p.leg.R.toe = 40;
    p.chest.pitch = -5 * up;
    p.chest.yaw = curve(t, [
      [0, 0],
      [0.4, -16],
      [0.6, 14],
      [1.3, 8],
      [1.65, 0],
    ]);
    p.head.pitch = -6 * up;
    p.head.yaw = curve(t, [
      [0, 0],
      [0.4, 26],
      [0.6, -18],
      [1.3, 10],
      [1.62, -8],
      [1.9, 0],
    ]);
    p.head.roll = 5 * up;
    const upper = curveDir(t, [
      [0, [0.4, -0.9, 0.2]],
      [0.4, [0.95, -0.2, 0.3]],
      [0.72, [0.62, 0.1, 0.8]],
      [1.3, [0.62, 0.12, 0.8]],
      [1.66, [0.98, 0.2, 0.2]],
      [2.1, [0.95, 0.12, 0.25]],
      [2.5, [0.45, -0.85, 0.25]],
    ]);
    const fore = curveDir(t, [
      [0, [0.3, -0.7, 0.5]],
      [0.4, [0.9, 0.1, 0.5]],
      [0.72, [-0.8, 0.22, 0.6]],
      [1.3, [-0.8, 0.24, 0.6]],
      [1.66, [0.9, 0.5, 0.2]],
      [2.1, [0.9, 0.4, 0.3]],
      [2.5, [0.3, -0.8, 0.4]],
    ]);
    both(p, (a) => armTo(a, w, upper, fore));
  },
};

/** «Dondolo»: passo laterale con le mani che si inseguono davanti al petto e il colpo d'anca in fondo a ogni passo. */
const swing: Move = {
  seconds: 4.4,
  face: [
    [0, {}],
    [0.3, { happy: 0.9 }],
    [2.1, { happy: 1 }],
    [2.4, { happy: 0.6, viseme_O: 0.5 }],
    [2.8, { happy: 1 }],
    [4.1, { happy: 1 }],
    [4.4, {}],
  ],
  pose: (p, t) => {
    const w = envelope(t, 4.4, 0.35, 0.45);
    const beat = 1.95; // battute al secondo
    const s = osc(t, beat / 2); // un passo a destra e uno a sinistra
    const side = Math.sign(s) * Math.abs(s) ** 0.6;
    const bounce = Math.abs(osc(t, beat / 2, 0.25)); // giù al centro, su in fondo al passo
    p.hips.x = -0.08 * side * w;
    p.hips.y = (-0.045 * bounce - 0.008) * w;
    p.hips.roll = 11 * side * w;
    p.hips.yaw = 12 * osc(t, beat / 2, -0.06) * w;
    p.chest.roll = -15 * side * w;
    p.chest.yaw = -18 * osc(t, beat / 2, -0.1) * w;
    p.chest.pitch = (5 + 4 * bounce) * w;
    p.head.roll = 14 * osc(t, beat / 2, -0.12) * w;
    p.head.yaw = -12 * osc(t, beat / 2, -0.08) * w;
    p.head.pitch = -3 * w + 4 * bounce * w;
    // il piede scarico si alza sulla punta e tocca più vicino
    for (const f of ['L', 'R'] as const) {
      const sx = f === 'L' ? 1 : -1;
      const light = clamp01(side * sx); // il peso va dall'altra parte
      p.leg[f].out = (0.045 - 0.075 * light) * w;
      p.leg[f].pitch = 30 * light * w;
      p.leg[f].up = 0.012 * Math.sin(light * Math.PI) * w;
      p.leg[f].yaw = 10 * w;
    }
    // mulinello degli avambracci; ogni quattro tempi le braccia si aprono in alto
    const roll = t * beat * Math.PI * 2;
    const open = curve(t, [
      [1.85, 0],
      [2.1, 1],
      [2.45, 1],
      [2.7, 0],
    ]);
    both(p, (a, f) => {
      const ph = roll + (f === 'L' ? 0 : Math.PI);
      const y = Math.sin(ph);
      const z = Math.cos(ph);
      const up: Dir = [lerp(0.62, 0.9, open), lerp(-0.5, 0.45, open), lerp(0.55 + z * 0.1, 0.15, open)];
      const fo: Dir = [
        lerp(-0.72, 0.55 + 0.1 * y, open),
        lerp(0.18 + y * 0.42, 0.95, open),
        lerp(0.62 + z * 0.3, 0.1, open),
      ];
      armTo(a, w, up, fo);
    });
    p.shoulder.L = (6 + 6 * osc(t, beat)) * w;
    p.shoulder.R = (6 - 6 * osc(t, beat)) * w;
  },
};

/** «Saltelli»: calcetti incrociati sul posto, un braccio su e uno giù che si scambiano a ogni salto. */
const hop: Move = {
  seconds: 4.2,
  face: [
    [0, {}],
    [0.3, { happy: 1 }],
    [1.9, { happy: 1 }],
    [2.15, { happy: 0.7, surprised: 0.4 }],
    [2.5, { happy: 1 }],
    [3.9, { happy: 1 }],
    [4.2, {}],
  ],
  pose: (p, t) => {
    const w = envelope(t, 4.2, 0.35, 0.45);
    const hz = 2.35; // salti al secondo
    const n = Math.floor(t * hz);
    const u = t * hz - n; // 0 = appoggio, 1 = appoggio successivo
    const kick = n % 2 === 0 ? 'R' : 'L';
    const stand = kick === 'R' ? 'L' : 'R';
    const kx = kick === 'L' ? 1 : -1;
    const fly = clamp01((u - 0.3) / 0.7);
    const h = 4 * fly * (1 - fly) * 0.075;
    p.y = h * w;
    const press = u < 0.3 ? Math.sin((u / 0.3) * Math.PI) : 0;
    p.hips.y = -0.045 * press * w;
    p.hips.x = -0.03 * kx * Math.sin(u * Math.PI) * w;
    p.hips.roll = 5 * kx * Math.sin(u * Math.PI) * w;
    // calcio: ginocchio su, poi il piede scatta avanti e in dentro, e rientra
    const lift = Math.sin(clamp01(u * 1.02) * Math.PI);
    const snap = Math.sin(clamp01((u - 0.12) / 0.75) * Math.PI);
    const g = p.leg[kick];
    g.air = smooth(clamp01(lift * 1.6)) * w;
    g.thigh = 58 * lift + 8;
    g.knee = lerp(80, 6, snap);
    g.toe = 18 - 40 * snap;
    g.open = -14 * snap;
    p.leg[stand].pitch = 24 * clamp01(fly * 3) * clamp01((1 - fly) * 3) * w;
    p.leg[stand].out = -0.03 * w;
    const sw = -Math.cos((t * hz * Math.PI) / 1); // cambia segno a ogni salto
    p.chest.yaw = 16 * sw * w;
    p.chest.roll = -5 * sw * w;
    p.chest.pitch = (-3 + 5 * press) * w;
    p.head.yaw = -10 * sw * w;
    p.head.roll = 8 * sw * w;
    p.head.pitch = (-5 + 9 * press) * w;
    const alt = (f: Side) => 0.5 + 0.5 * sw * (f === 'L' ? 1 : -1);
    both(p, (a, f) => {
      const k = smooth(clamp01(alt(f)));
      armTo(
        a,
        w,
        [lerp(0.8, 0.78, k), lerp(-0.55, 0.55, k), lerp(-0.25, 0.4, k)],
        [lerp(0.75, 0.3, k), lerp(-0.1, 0.98, k), lerp(0.55, 0.3, k)],
        0,
        0,
        lerp(20, -10, k),
      );
    });
  },
};

/** Robot: pose ferme, scatti secchi, un tremolio quando si blocca. */
const robot: Move = {
  seconds: 4.6,
  face: [
    [0, {}],
    [0.2, { focused: 0.8, viseme_closed: 0.5 }],
    [4.2, { focused: 0.8, viseme_closed: 0.5 }],
    [4.35, { happy: 0.9 }],
    [4.6, {}],
  ],
  pose: (p, t) => {
    const w = envelope(t, 4.6, 0.18, 0.35);
    const snap = 0.11;
    // ogni scatto arriva in un decimo di secondo, supera di poco e si ferma
    const steps = (list: [number, number][]) => {
      let v = 0;
      for (const [at, to] of list) {
        const k = clamp01((t - at) / snap);
        const over = k >= 1 ? Math.exp(-(t - at - snap) * 22) * Math.cos((t - at - snap) * 60) * 0.07 : 0;
        v = lerp(v, to, smooth(k)) + (k >= 1 ? over * Math.sign(to || 1) * Math.min(1, Math.abs(to)) : 0);
      }
      return v;
    };
    p.head.yaw =
      42 *
      steps([
        [0.35, 0.5],
        [0.6, 1],
        [1.35, 0],
        [2.55, -0.5],
        [2.8, -1],
        [3.5, 0],
      ]);
    p.head.roll =
      13 *
      steps([
        [1.1, 1],
        [1.35, 0],
        [3.2, -1],
        [3.5, 0],
      ]);
    p.chest.yaw =
      24 *
      steps([
        [0.85, 1],
        [1.6, 0],
        [2.1, -1],
        [2.95, 0],
        [3.75, 0.6],
        [4.1, 0],
      ]);
    p.hips.yaw =
      12 *
      steps([
        [1.6, -1],
        [2.3, 0],
        [3.0, 1],
        [3.75, 0],
      ]);
    p.chest.pitch =
      26 *
      steps([
        [3.75, 1],
        [4.1, 0],
      ]);
    p.head.pitch =
      -14 *
      steps([
        [3.9, 1],
        [4.1, 0],
      ]);
    p.hips.y =
      -0.028 *
      steps([
        [0.2, 1],
        [1.6, 0.3],
        [2.1, 1],
        [3.75, 1.4],
        [4.2, 0],
      ]) *
      w;
    p.leg.L.yaw = 8 * w;
    p.leg.R.yaw = 8 * w;
    p.shoulder.L =
      7 *
      steps([
        [0.6, 1],
        [1.1, 0],
        [2.3, 1],
        [2.8, 0],
      ]);
    p.shoulder.R =
      7 *
      steps([
        [1.1, 1],
        [1.6, 0],
        [2.8, 1],
        [3.2, 0],
      ]);
    // gomiti a squadra: gli avambracci girano come lancette
    const l = steps([
      [0.2, 1],
      [1.1, -1],
      [2.1, 1],
      [3.2, -0.9],
      [3.9, 0],
    ]);
    const r = steps([
      [0.2, -1],
      [0.85, 1],
      [1.85, -1],
      [2.8, 1],
      [3.9, 0],
    ]);
    const upL = steps([
      [0.35, 1],
      [1.6, 0.35],
      [2.3, 1],
      [3.75, 0.2],
    ]);
    const upR = steps([
      [0.6, 1],
      [1.6, 0.35],
      [2.55, 1],
      [3.75, 0.2],
    ]);
    const dangle = t > 3.75 ? osc(t - 3.75, 1.7) * Math.exp(-(t - 3.75) * 2.2) * 0.5 : 0;
    const one = (a: ArmPose, up: number, turn: number) =>
      armTo(
        a,
        w,
        [0.95, lerp(-0.75, 0.02, up), 0.12],
        [0.06 + dangle, turn, 0.28 + 0.5 * (1 - Math.abs(turn))],
      );
    one(p.arm.L, upL, l);
    one(p.arm.R, upR, r);
  },
};

/** Flessioni di profilo: giù, le gambe scattano indietro, tre su e giù, si rialza e si asciuga la fronte. */
const pushups: Move = {
  seconds: 5.2,
  face: [
    [0, {}],
    [0.4, { focused: 1 }],
    [1.4, { focused: 1 }],
    [3.2, { focused: 0.6, worried: 0.7 }],
    [3.9, { surprised: 0.3, viseme_O: 0.6 }],
    [4.4, { happy: 0.9 }],
    [4.9, { happy: 0.9 }],
    [5.2, {}],
  ],
  pose: (p, t) => {
    const w = envelope(t, 5.2, 0.25, 0.35);
    // di profilo: il corpo sta lungo la postazione e si vede bene il movimento
    p.turn = curve(t, [
      [0, 0],
      [0.42, 78],
      [4.0, 78],
      [4.5, 0],
    ]);
    const stepping = envelope(t, 0.42, 0.1, 0.1) + envelope(clamp01((t - 4) / 0.5) * 0.5, 0.5, 0.1, 0.1);
    const crouch = curve(t, [
      [0.1, 0],
      [0.62, 1],
      [0.8, 1],
      [1.02, 0],
      [3.5, 0],
      [3.72, 1],
      [4.15, 0],
    ]);
    const plank = curve(t, [
      [0.8, 0],
      [1.02, 1, 'in'],
      [3.5, 1],
      [3.72, 0, 'out'],
    ]);
    const dip =
      plank *
      curve(t, [
        [1.1, 0],
        [1.42, 1],
        [1.72, 0],
        [1.8, 0],
        [2.12, 1],
        [2.45, 0],
        [2.55, 0],
        [2.95, 1],
        [3.45, 0],
      ]);
    // il bacino passa da in piedi a orizzontale: braccia tese in alto, petto che sfiora il pavimento in basso
    p.hips.y = -0.165 * crouch - (0.1 + 0.09 * dip) * plank;
    p.hips.z = -0.06 * crouch - (0.1 - 0.035 * dip) * plank;
    p.hips.pitch = 38 * crouch + (71 + 15 * dip) * plank;
    p.chest.pitch = 26 * crouch + 2 * plank;
    p.head.pitch = -44 * crouch - (60 + 10 * dip) * plank;
    for (const s of ['L', 'R'] as const) {
      const g = p.leg[s];
      g.front = -0.03 * crouch - 0.49 * plank;
      g.pitch = 30 * crouch + 72 * plank;
      g.up =
        0.012 * stepping +
        0.05 * Math.sin(clamp01((t - 0.8) / 0.22) * Math.PI) +
        0.05 * Math.sin(clamp01((t - 3.5) / 0.22) * Math.PI);
      const a = p.arm[s];
      const down = curve(t, [
        [0.2, 0],
        [0.62, 1],
        [3.66, 1],
        [3.9, 0],
      ]);
      a.w = w;
      a.upper = curveDir(t, [
        [0.6, [0.5, -0.8, 0.4]],
        [3.7, [0.5, -0.7, 0.4]],
        [4.4, [0.7, -0.6, 0.3]],
        [5.2, [0.45, -0.85, 0.25]],
      ]);
      a.fore = [0.2, -0.75, 0.6];
      a.reach = down;
      a.at = [0.19, 0.062, 0.16 + 0.02 * plank];
      a.pole = [0.9, 0.5, -0.8];
      a.hand.pitch = 0;
    }
    // in piedi: si passa il polso sulla fronte
    const wipe = curve(t, [
      [3.95, 0],
      [4.25, 1],
      [4.75, 1],
      [5.1, 0],
    ]);
    if (wipe > 0) {
      const sweep = curve(t, [
        [4.25, 0],
        [4.7, 1],
      ]);
      p.arm.R.upper = [lerp(0.6, 0.72, wipe), lerp(-0.7, 0.3, wipe), lerp(0.35, 0.62, wipe)];
      p.arm.R.fore = [lerp(0.2, -0.35 + 0.6 * sweep, wipe), lerp(-0.75, 0.85, wipe), lerp(0.6, 0.45, wipe)];
      p.head.roll = -7 * wipe;
      p.chest.roll = 4 * wipe;
    }
  },
};

// ------------------------------------------------------------ scherzi
const highfive: Move = {
  seconds: 1.75,
  face: [
    [0, {}],
    [0.3, { happy: 0.7 }],
    [0.55, { happy: 1 }],
    [1.45, { happy: 1 }],
    [1.75, {}],
  ],
  pose: (p, t) => {
    const w = envelope(t, 1.75, 0.16, 0.35);
    const load = curve(t, [
      [0, 0],
      [0.32, 1],
      [0.46, 0, 'in'],
    ]);
    squat(
      p,
      0.06 * load +
        0.03 *
          curve(t, [
            [0.62, 0],
            [0.74, 1],
            [0.95, 0],
          ]),
    );
    const u = clamp01((t - 0.42) / 0.26);
    p.y = 0.09 * 4 * u * (1 - u);
    p.chest.yaw = curve(t, [
      [0, 0],
      [0.32, -24],
      [0.5, 26, 'in'],
      [0.95, 14],
      [1.6, 0],
    ]);
    p.chest.pitch = curve(t, [
      [0, 0],
      [0.32, -8],
      [0.5, 9, 'in'],
      [1.0, 0],
    ]);
    p.head.pitch = curve(t, [
      [0, 0],
      [0.32, -8],
      [0.9, -10],
      [1.5, 0],
    ]);
    p.head.yaw = curve(t, [
      [0, 0],
      [0.32, 16],
      [0.5, -18],
      [1.3, -4],
      [1.7, 0],
    ]);
    p.shoulder.R = 12 * w;
    armTo(
      p.arm.R,
      w,
      curveDir(t, [
        [0, [0.4, -0.9, 0.2]],
        [0.32, [0.95, 0.25, -0.45]],
        [0.5, [0.85, 0.62, 0.72], 'in'],
        [0.62, [0.85, 0.6, 0.4], 'out'],
        [1.0, [0.8, 0.35, 0.4]],
        [1.7, [0.5, -0.8, 0.3]],
      ]),
      curveDir(t, [
        [0, [0.3, -0.7, 0.5]],
        [0.32, [0.55, 0.9, -0.3]],
        [0.5, [0.32, 0.9, 0.62], 'in'],
        [0.62, [0.45, 0.95, 0.05], 'out'],
        [1.0, [0.2, 1, 0.1]],
        [1.7, [0.3, -0.8, 0.4]],
      ]),
      curve(t, [
        [0.32, 24],
        [0.5, -34, 'in'],
        [0.7, 10],
        [1, 0],
      ]),
    );
    for (const s of ['L', 'R'] as const)
      p.leg[s].pitch = 26 * envelope(clamp01((t - 0.36) / 0.36), 1, 0.3, 0.3);
    armTo(p.arm.L, w * 0.8, [0.7, -0.6, -0.25 + 0.4 * load], [0.4, -0.35, 0.75]);
  },
};

const tickle: Move = {
  seconds: 2.3,
  face: [
    [0, {}],
    [0.12, { surprised: 0.8 }],
    [0.4, { happy: 1, viseme_A: 0.6, blink: 0.8 }],
    [0.75, { happy: 1, viseme_A: 0.9, blink: 1 }],
    [1.1, { happy: 1, viseme_A: 0.4, blink: 1 }],
    [1.45, { happy: 1, viseme_A: 0.9, blink: 1 }],
    [1.8, { happy: 1 }],
    [2.3, {}],
  ],
  pose: (p, t) => {
    const w = envelope(t, 2.3, 0.14, 0.45);
    const go = envelope(t, 2.0, 0.2, 0.5);
    const s = osc(t, 3.1) * go;
    const s2 = osc(t, 3.1, -0.12) * go;
    // si rannicchia da una parte e dall'altra, gomiti stretti sui fianchi, ginocchia che si toccano
    squat(p, 0.055 * go + 0.012 * Math.abs(s));
    p.hips.x = 0.042 * s;
    p.hips.roll = 10 * s;
    p.hips.yaw = 14 * s2;
    p.chest.roll = -21 * s;
    p.chest.yaw = -16 * s2;
    p.chest.pitch = 12 * go;
    p.head.roll = 19 * s2;
    p.head.pitch = curve(t, [
      [0, 0],
      [0.12, -12],
      [0.5, 8],
      [1.0, -14],
      [1.5, 6],
      [2.0, 0],
    ]);
    p.shoulder.L = (15 + 5 * s) * go;
    p.shoulder.R = (15 - 5 * s) * go;
    both(p, (a, f) =>
      armTo(
        a,
        w,
        [0.3, -0.9, 0.36 + 0.1 * s * (f === 'L' ? 1 : -1)],
        [-0.55, 0.34 + 0.2 * osc(t, 6.2, f === 'L' ? 0 : 0.5) * go, 0.72],
      ),
    );
    for (const f of ['L', 'R'] as const) {
      const sx = f === 'L' ? 1 : -1;
      const light = clamp01(s * sx);
      p.leg[f].yaw = -16 * go;
      p.leg[f].out = -0.02 * go;
      p.leg[f].pitch = 26 * light;
      p.leg[f].up = 0.035 * light;
    }
  },
};

/** Complimento: si fa piccolo, punta i piedi in dentro, si gratta la nuca e dondola. */
const shy: Move = {
  seconds: 2.7,
  face: [
    [0, {}],
    [0.2, { surprised: 0.6 }],
    [0.55, { happy: 0.9, look_L: 0.6 }],
    [1.3, { happy: 1, blink: 1 }],
    [1.9, { happy: 1, look_R: 0.3 }],
    [2.7, {}],
  ],
  pose: (p, t) => {
    const w = envelope(t, 2.7, 0.3, 0.45);
    const k = envelope(t, 2.7, 0.45, 0.5);
    const s = osc(t, 0.95) * k;
    p.hips.x = 0.022 * s;
    p.hips.y = -0.018 * k;
    p.hips.yaw = 13 * s;
    p.hips.roll = 4 * s;
    p.chest.yaw = 9 * osc(t, 0.95, -0.08) * k;
    p.chest.roll = -5 * s;
    p.chest.pitch = 5 * k;
    p.head.roll = 13 * k + 4 * s;
    p.head.pitch = 9 * k;
    p.head.yaw = -12 * k;
    p.shoulder.R = 14 * k;
    p.shoulder.L = 9 * k;
    // mano dietro la testa che gratta piano; l'altra dietro la schiena
    const scratch = osc(t, 4.2) * envelope(clamp01((t - 0.5) / 1.5), 1, 0.2, 0.2);
    armTo(p.arm.R, w, [0.95, 0.42, -0.05], [-0.02 + 0.08 * scratch, 0.85, -0.62], 0, 0, 18 * scratch);
    armTo(p.arm.L, w, [0.5, -0.75, -0.5], [-0.65, -0.45, -0.5]);
    for (const f of ['L', 'R'] as const) p.leg[f].yaw = -20 * k;
    p.leg.R.pitch = 24 * k;
    p.leg.R.front = -0.035 * k;
  },
};

/** Primo schiocco: un salto buffo sul posto, gambe e braccia a stella, poi si guarda intorno. */
const startle: Move = {
  seconds: 2.0,
  face: [
    [0, {}],
    [0.05, { surprised: 1, viseme_O: 0.7 }],
    [0.75, { surprised: 1, viseme_O: 0.4 }],
    [0.95, { surprised: 0.7, look_L: 0.9 }],
    [1.2, { surprised: 0.6, look_R: 0.9 }],
    [1.5, { happy: 0.7 }],
    [2.0, {}],
  ],
  pose: (p, t) => {
    const w = envelope(t, 2.0, 0.07, 0.4);
    const u = clamp01((t - 0.08) / 0.5);
    p.y = 0.34 * 4 * u * (1 - u);
    const land = curve(t, [
      [0.56, 0],
      [0.68, 1, 'out'],
      [0.98, -0.06],
      [1.15, 0],
    ]);
    squat(
      p,
      0.03 *
        curve(t, [
          [0, 0],
          [0.05, 1],
          [0.1, 0],
        ]) +
        0.09 * land,
    );
    const star = curve(t, [
      [0.06, 0],
      [0.2, 1, 'out'],
      [0.42, 1],
      [0.58, 0.1],
    ]);
    for (const s of ['L', 'R'] as const) {
      const g = p.leg[s];
      g.air = curve(t, [
        [0.08, 0],
        [0.14, 1],
        [0.52, 1],
        [0.58, 0],
      ]);
      g.thigh = 34 * star;
      g.open = 44 * star;
      g.knee = 46 * star + 8;
      g.toe = 26;
      g.out = 0.02 * envelope(clamp01((t - 0.55) / 1.4), 1, 0.05, 0.35);
    }
    p.chest.pitch = -10 * star + 10 * land;
    const wob = osc(t, 11) * star;
    p.chest.roll = 5 * wob;
    p.head.pitch = curve(t, [
      [0, 0],
      [0.1, 10],
      [0.3, -16],
      [0.68, 8],
      [0.95, -4],
      [1.6, 0],
    ]);
    p.head.yaw = curve(t, [
      [0.75, 0],
      [0.92, 34],
      [1.1, 34],
      [1.32, -30],
      [1.5, -30],
      [1.8, 0],
    ]);
    p.chest.yaw = curve(t, [
      [0.75, 0],
      [0.94, 10],
      [1.1, 10],
      [1.34, -10],
      [1.5, -10],
      [1.8, 0],
    ]);
    p.head.roll = -4 * wob;
    p.shoulder.L = 16 * star;
    p.shoulder.R = 16 * star;
    both(p, (a, f) => {
      const fl = osc(t, 11, f === 'L' ? 0 : 0.5) * star * 0.22;
      armTo(
        a,
        w,
        curveDir(t, [
          [0, [0.4, -0.9, 0.2]],
          [0.16, [0.95, 0.42 + fl, 0.1], 'out'],
          [0.44, [0.95, 0.42 + fl, 0.1]],
          [0.68, [0.85, -0.3, 0.45]],
          [1.0, [0.5, -0.75, 0.4]],
        ]),
        curveDir(t, [
          [0, [0.3, -0.7, 0.5]],
          [0.16, [0.7, 0.85 + fl, 0.1], 'out'],
          [0.44, [0.7, 0.85 + fl, 0.1]],
          [0.68, [0.7, 0.1, 0.7]],
          [1.0, [-0.25, 0.25, 0.85]],
          [1.5, [-0.25, 0.25, 0.85]],
          [1.9, [0.3, -0.7, 0.5]],
        ]),
      );
    });
  },
};

/** Secondo schiocco: corre a perdifiato restando sul posto. */
const scramble: Move = {
  seconds: 2.5,
  face: [
    [0, {}],
    [0.06, { surprised: 1, worried: 0.4 }],
    [0.4, { focused: 0.6, worried: 0.8, viseme_A: 0.5 }],
    [1.7, { focused: 0.4, worried: 0.8, viseme_A: 0.6 }],
    [2.0, { happy: 0.5, viseme_O: 0.7 }],
    [2.5, {}],
  ],
  pose: (p, t) => {
    const w = envelope(t, 2.5, 0.1, 0.5);
    const go = envelope(t, 1.9, 0.18, 0.25);
    const hz = 3.4;
    const ph = t * hz;
    p.hips.y = (-0.035 + 0.03 * Math.abs(osc(ph, 1))) * go;
    p.chest.pitch =
      13 * go -
      8 *
        curve(t, [
          [1.85, 0],
          [2.1, 1],
          [2.4, 0],
        ]);
    p.hips.pitch = 6 * go;
    p.chest.yaw = 14 * osc(ph, 1) * go;
    p.hips.yaw = -10 * osc(ph, 1) * go;
    p.head.pitch = -12 * go;
    p.head.roll = 4 * osc(ph, 1, 0.1) * go;
    for (const f of ['L', 'R'] as const) {
      const o = f === 'L' ? 0 : 0.5;
      const lift = clamp01(osc(ph, 1, o));
      const g = p.leg[f];
      g.air = smooth(clamp01(lift * 3)) * go;
      g.thigh = 74 * lift;
      g.knee = 96 * lift + 10;
      g.toe = 30 * lift;
      g.front = -0.05 * clamp01(-osc(ph, 1, o)) * go;
      const sw = osc(ph, 1, o + 0.5) * go;
      armTo(p.arm[f], w, [0.35, -0.75, 0.75 * sw], [0.0, 0.15 + 0.25 * sw, 0.95]);
    }
  },
};

/** Terzo schiocco: si gira di spalle a braccia conserte, batte il piede, sbircia e torna. */
const sulk: Move = {
  seconds: 4.4,
  face: [
    [0, {}],
    [0.15, { focused: 1, worried: 0.3 }],
    [1.0, { focused: 0.8, blink: 1 }],
    [2.6, { focused: 0.8, blink: 1 }],
    [2.75, { focused: 0.5, look_L: 1 }],
    [3.3, { focused: 0.5, look_L: 1 }],
    [3.8, { happy: 0.7 }],
    [4.4, {}],
  ],
  pose: (p, t) => {
    const w = envelope(t, 4.4, 0.3, 0.45);
    p.turn = curve(t, [
      [0.1, 0],
      [0.75, 146],
      [3.4, 146],
      [4.05, 0],
    ]);
    // i piedi accompagnano il giro
    const stepA = envelope(clamp01((t - 0.1) / 0.65), 1, 0.15, 0.15);
    const stepB = envelope(clamp01((t - 3.4) / 0.65), 1, 0.15, 0.15);
    const k = curve(t, [
      [0.4, 0],
      [0.8, 1],
      [3.4, 1],
      [3.8, 0],
    ]);
    const tapOn = envelope(clamp01((t - 0.95) / 1.7), 1, 0.06, 0.06);
    for (const f of ['L', 'R'] as const) {
      const o = f === 'L' ? 0 : 0.5;
      p.leg[f].up = 0.045 * (clamp01(osc(t, 3.2, o)) * (stepA + stepB));
    }
    p.leg.R.pivot = 'heel';
    p.leg.R.pitch = -26 * clamp01(osc(t, 2.6)) * tapOn;
    p.leg.R.yaw = 18 * k;
    p.leg.R.front = 0.04 * k;
    p.hips.x = 0.028 * k;
    p.hips.roll = -5 * k;
    p.chest.roll = 6 * k;
    p.chest.pitch = -7 * k;
    p.head.pitch =
      -13 * k +
      8 *
        curve(t, [
          [2.6, 0],
          [2.85, 1],
          [3.3, 1],
          [3.6, 0],
        ]);
    p.head.yaw = curve(t, [
      [0, 0],
      [0.3, 22],
      [0.8, 8],
      [2.55, 8],
      [2.8, 62],
      [3.25, 62],
      [3.5, -10],
      [4.0, 0],
    ]);
    p.head.roll = 5 * k;
    p.shoulder.L = 9 * k;
    p.shoulder.R = 9 * k;
    // braccia conserte: una sopra l'altra davanti al petto
    armTo(p.arm.R, w * lerp(0.4, 1, k), [0.52, -0.62, 0.62], [-0.93, 0.16, 0.3]);
    armTo(p.arm.L, w * lerp(0.4, 1, k), [0.56, -0.7, 0.5], [-0.9, 0.02, 0.5]);
  },
};

/** Quarto schiocco: ormai lo prende come un invito a esibirsi. */
const shrug: Move = {
  seconds: 1.9,
  face: [
    [0, {}],
    [0.3, { surprised: 0.3, blink: 0.7 }],
    [0.6, { happy: 0.4, viseme_closed: 0.6 }],
    [1.3, { happy: 0.6 }],
    [1.9, {}],
  ],
  pose: (p, t) => {
    const w = envelope(t, 1.9, 0.25, 0.45);
    const k = curve(t, [
      [0, 0],
      [0.18, -0.1],
      [0.5, 1.08],
      [0.65, 1],
      [1.2, 1],
      [1.7, 0],
    ]);
    p.shoulder.L = 22 * k;
    p.shoulder.R = 22 * k;
    p.head.roll = 15 * k;
    p.head.pitch = -4 * k;
    p.chest.pitch = -5 * k;
    p.hips.y = -0.012 * k;
    both(p, (a) => armTo(a, w, [0.62, -0.66, 0.3], [0.85, 0.42, 0.42], 0, 0, 34 * k));
  },
};

// ------------------------------------------------------------ passi
/** Passo e corsa: il piede a terra va indietro alla stessa velocità con cui il corpo va avanti, quindi non pattina. */
export interface Gait {
  /** Durata di un ciclo (due passi) e metri percorsi in un ciclo. */
  seconds: number;
  meters: number;
  /** Frazione del ciclo in cui ogni piede sta a terra e porta il peso. */
  stance: number;
}
export const WALK: Gait = { seconds: 0.66, meters: 0.44, stance: 0.58 };
export const RUN: Gait = { seconds: 0.46, meters: 0.92, stance: 0.34 };

/** Il piede nel ciclo: fase 0 = appoggio davanti. `stance` = frazione del ciclo a terra. */
function footPath(u: number, stance: number, meters: number, lift: number) {
  const half = (meters * stance) / 2;
  if (u < stance) {
    const k = u / stance;
    return {
      front: half - 2 * half * k,
      up: 0,
      heel: k > 0.62 ? smooth((k - 0.62) / 0.38) : 0,
      toe: k < 0.16 ? 1 - k / 0.16 : 0,
    };
  }
  const k = (u - stance) / (1 - stance);
  // in volo: stacca, sale presto, si allunga e arriva di tallone
  const s = smooth(k);
  return {
    front: -half + 2 * half * s,
    up: lift * Math.sin(k ** 0.8 * Math.PI),
    heel: 1 - smooth(clamp01(k / 0.55)),
    toe: smooth(clamp01((k - 0.62) / 0.38)),
  };
}

function gaitPose(p: Pose, t: number, g: Gait, o: { lift: number; run: number }) {
  const c = (t / g.seconds) % 1;
  for (const f of ['L', 'R'] as const) {
    const u = (c + (f === 'L' ? 0 : 0.5)) % 1;
    const s = footPath(u, g.stance, g.meters, o.lift);
    const l = p.leg[f];
    l.front = s.front - 0.012;
    l.up = s.up;
    l.out = -0.03;
    l.yaw = 5;
    if (s.heel > 0) {
      l.pivot = 'toe';
      l.pitch = lerp(36, 58, o.run) * s.heel;
    } else {
      l.pivot = 'heel';
      l.pitch = -lerp(20, 6, o.run) * s.toe;
    }
  }
  // il corpo scende quando il piede si appoggia e sale quando le gambe si incrociano
  const bob = Math.cos((c * 2 - 0.12) * Math.PI * 2);
  const sway = Math.sin((c + 0.02) * Math.PI * 2);
  p.hips.y = lerp(-0.012, -0.03, o.run) - lerp(0.012, 0.022, o.run) * bob;
  p.hips.x = lerp(0.02, 0.008, o.run) * sway;
  p.hips.roll = -4 * sway;
  p.hips.yaw = -lerp(9, 12, o.run) * Math.cos(c * Math.PI * 2);
  p.hips.pitch = lerp(2, 10, o.run);
  p.chest.yaw = lerp(15, 22, o.run) * Math.cos(c * Math.PI * 2);
  p.chest.roll = 5 * sway;
  p.chest.pitch = lerp(1, 8, o.run);
  p.head.yaw = -lerp(6, 10, o.run) * Math.cos(c * Math.PI * 2);
  p.head.roll = -3.5 * Math.sin((c - 0.06) * Math.PI * 2);
  p.head.pitch = -lerp(1, 13, o.run) + 2.2 * Math.cos((c * 2 - 0.25) * Math.PI * 2);
  for (const f of ['L', 'R'] as const) {
    // il braccio va avanti con la gamba opposta
    const sw = Math.cos((c + (f === 'L' ? 0.5 : 0) - 0.03) * Math.PI * 2);
    const late = Math.cos((c + (f === 'L' ? 0.5 : 0) - 0.09) * Math.PI * 2);
    armTo(
      p.arm[f],
      1,
      [lerp(0.42, 0.4, o.run), -0.86, lerp(0.52, 0.8, o.run) * sw + 0.04],
      [lerp(0.24, 0.02, o.run), lerp(-0.78, 0.12 + 0.2 * sw, o.run), lerp(0.42 + 0.5 * late, 0.9, o.run)],
      0,
      0,
      6 * late,
    );
  }
}
const walk: Move = {
  seconds: WALK.seconds,
  loop: true,
  face: [[0, { happy: 0.3 }]],
  pose: (p, t) => gaitPose(p, t, WALK, { lift: 0.045, run: 0 }),
};
const run: Move = {
  seconds: RUN.seconds,
  loop: true,
  face: [[0, { focused: 0.5 }]],
  pose: (p, t) => {
    gaitPose(p, t, RUN, { lift: 0.1, run: 1 });
    const c = ((t / RUN.seconds) * 2) % 1;
    // due voli per ciclo, tra uno stacco e l'appoggio dopo
    p.y = c > 0.68 ? 0.03 * Math.sin(((c - 0.68) / 0.32) * Math.PI) : 0;
  },
};

/** Salto del banco: quando il corpo è in volo (`from`..`to`) la postazione scorre sotto. */
export const VAULT = { seconds: 1.15, from: 0.32, to: 0.86, height: 0.6 };
const vaultPose = (p: Pose, t: number, dir: 1 | -1) => {
  const { from, to, height, seconds } = VAULT;
  const u = clamp01((t - from) / (to - from));
  const w = envelope(t, seconds, 0.12, 0.25);
  p.y = 4 * height * u * (1 - u);
  squat(
    p,
    curve(t, [
      [0, 0],
      [0.2, 0.095],
      [from, -0.015, 'in'],
      [to, 0],
      [to + 0.1, 0.09, 'out'],
      [seconds, 0],
    ]),
  );
  const air = curve(t, [
    [from, 0],
    [from + 0.05, 1],
    [to - 0.05, 1],
    [to, 0],
  ]);
  const tuck = Math.sin(u * Math.PI) ** 0.7;
  for (const f of ['L', 'R'] as const) {
    const g = p.leg[f];
    const lead = f === 'R' ? 1 : 0.72;
    g.air = air;
    g.thigh = lerp(6, 96 * lead, tuck) * (dir > 0 ? 1 : 0.9);
    g.knee = lerp(8, 98, tuck);
    g.open = 16 * tuck;
    g.toe = 24;
    g.pitch = curve(t, [
      [0.2, 0],
      [from, 42, 'in'],
      [from + 0.05, 0],
    ]);
  }
  p.chest.pitch = curve(t, [
    [0, 0],
    [0.2, 14],
    [from + 0.05, -4],
    [0.6, 12 * dir + 4],
    [to, 2],
    [to + 0.1, 12],
    [seconds, 0],
  ]);
  p.hips.pitch += 9 * dir * Math.sin(u * Math.PI);
  p.head.pitch = curve(t, [
    [0, 0],
    [0.2, -8],
    [0.6, -8],
    [to + 0.1, -4],
    [seconds, 0],
  ]);
  both(p, (a, f) =>
    armTo(
      a,
      w,
      curveDir(t, [
        [0, [0.4, -0.9, 0.2]],
        [0.2, [0.45, -0.6, -0.7]],
        [from + 0.06, [0.75, 0.5, 0.4], 'in'],
        [0.62, [0.98, f === 'R' ? 0.4 : 0.18, 0.05]],
        [to, [0.95, 0.1, 0.25]],
        [seconds, [0.45, -0.85, 0.25]],
      ]),
      curveDir(t, [
        [0, [0.3, -0.7, 0.5]],
        [0.2, [0.3, -0.5, -0.7]],
        [from + 0.06, [0.4, 0.9, 0.3], 'in'],
        [0.62, [0.75, 0.62, 0.15]],
        [to, [0.8, 0.2, 0.5]],
        [seconds, [0.3, -0.8, 0.45]],
      ]),
    ),
  );
};
const VAULT_FACE: Move['face'] = [
  [0, {}],
  [0.25, { focused: 0.7 }],
  [0.5, { happy: 0.9 }],
  [1.15, { happy: 0.3 }],
];
const vault: Move = { seconds: VAULT.seconds, face: VAULT_FACE, pose: (p, t) => vaultPose(p, t, 1) };
const vaultBack: Move = { seconds: VAULT.seconds, face: VAULT_FACE, pose: (p, t) => vaultPose(p, t, -1) };

export const MOVES = {
  saluto: wave,
  inchino: bow,
  capriola: backflip,
  giravolta: twirl,
  dondolo: swing,
  saltelli: hop,
  robot,
  flessioni: pushups,
  cinque: highfive,
  solletico: tickle,
  complimento: shy,
  sobbalzo: startle,
  corsetta: scramble,
  broncio: sulk,
  spallucce: shrug,
  cammina: walk,
  corre: run,
  scavalca: vault,
  rientra: vaultBack,
} satisfies Record<string, Move>;
export type MoveId = keyof typeof MOVES;

/** Valori del volto a un istante della mossa, scritti in `out` (niente oggetti nuovi a ogni fotogramma). */
export function faceAt(move: Move, t: number, out: Record<string, number>): void {
  const keys = move.face;
  if (!keys?.length) return;
  let prev = keys[0] as [number, Face];
  let next = prev;
  for (const k of keys) {
    next = k;
    if (k[0] > t) break;
    prev = k;
  }
  const k = next[0] > prev[0] ? clamp01((t - prev[0]) / (next[0] - prev[0])) : 0;
  for (const n in prev[1]) out[n] = (prev[1][n as keyof Face] ?? 0) * (1 - k);
  for (const n in next[1]) if (next !== prev) out[n] = (out[n] ?? 0) + (next[1][n as keyof Face] ?? 0) * k;
}
