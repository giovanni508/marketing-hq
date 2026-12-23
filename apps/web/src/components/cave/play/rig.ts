import * as THREE from 'three';

/**
 * Le mosse di gioco non vengono da Blender: si scrivono come pose nel tempo e qui diventano clip normali per lo stesso
 * mixer delle altre. Chi scrive una mossa ragiona da animatore (il bacino scende, il piede resta a terra, il braccio
 * punta là); questo file risolve gambe e braccia, fa seguire oggetti, capelli e mantello, e campiona a 30 fps.
 *
 * Convenzioni: il personaggio guarda +Z e la sua sinistra è +X. Angoli in gradi: `pitch` in avanti, `yaw` verso la sua
 * sinistra, `roll` pendendo verso la sua destra. Direzioni delle braccia: [in fuori, in su, in avanti], uguali per i
 * due lati e rispetto al busto (se il busto si piega, le braccia lo seguono).
 */

/** Ossa che tutti i 19 modelli hanno (verificato sui GLB nelle prove): le mosse muovono solo queste. */
export const COMMON_BONES = [
  'root',
  'hips',
  'spine_01',
  'spine_02',
  'neck',
  'head',
  'L_clavicle',
  'L_arm_upper',
  'L_arm_lower',
  'L_hand',
  'R_clavicle',
  'R_arm_upper',
  'R_arm_lower',
  'R_hand',
  'L_leg_upper',
  'L_leg_lower',
  'L_foot',
  'R_leg_upper',
  'R_leg_lower',
  'R_foot',
] as const;
type Common = (typeof COMMON_BONES)[number];

export type Side = 'L' | 'R';
export type Dir = [out: number, up: number, front: number];
export interface Rot {
  pitch: number;
  yaw: number;
  roll: number;
}
export interface ArmPose {
  /** Quanto conta la posa scritta qui rispetto a quella di partenza (0..1). */
  w: number;
  upper: Dir;
  fore: Dir;
  hand: Rot;
  /** Con `reach` > 0 il polso va nel punto `at` (spazio del personaggio) e il gomito guarda verso `pole`. */
  reach: number;
  at: Dir;
  pole: Dir;
}
export interface LegPose {
  /** Spostamento del piede rispetto al riposo: in fuori, in su, in avanti (metri). */
  out: number;
  up: number;
  front: number;
  /** Punta in giù se positivo; `yaw` = punta in fuori. */
  pitch: number;
  yaw: number;
  /** Perno del piede quando si inclina: la punta (si alza il tallone) o il tallone (si alza la punta). */
  pivot: 'toe' | 'heel';
  /** 0 = piede appoggiato dove dico io (il ginocchio si calcola), 1 = gamba libera con gli angoli qui sotto. */
  air: number;
  thigh: number;
  open: number;
  knee: number;
  toe: number;
}
export interface Pose {
  /** Tutto il corpo: spostamento, salto e giro su sé stesso. */
  x: number;
  y: number;
  z: number;
  turn: number;
  /** Bacino: è il perno delle capriole. */
  hips: { x: number; y: number; z: number } & Rot;
  chest: Rot;
  head: Rot;
  shoulder: Record<Side, number>;
  arm: Record<Side, ArmPose>;
  leg: Record<Side, LegPose>;
}

const setRot = (r: Rot) => {
  r.pitch = 0;
  r.yaw = 0;
  r.roll = 0;
};
const newArm = (): ArmPose => ({
  w: 0,
  upper: [0.35, -0.9, 0.2],
  fore: [0.3, -0.8, 0.5],
  hand: { pitch: 0, yaw: 0, roll: 0 },
  reach: 0,
  at: [0, 0, 0],
  pole: [0.5, 0, -1],
});
const newLeg = (): LegPose => ({
  out: 0,
  up: 0,
  front: 0,
  pitch: 0,
  yaw: 0,
  pivot: 'toe',
  air: 0,
  thigh: 0,
  open: 0,
  knee: 0,
  toe: 0,
});
/** Posa di riposo: niente si sposta dal primo fotogramma di `idle`. */
export const restPose = (): Pose => ({
  x: 0,
  y: 0,
  z: 0,
  turn: 0,
  hips: { x: 0, y: 0, z: 0, pitch: 0, yaw: 0, roll: 0 },
  chest: { pitch: 0, yaw: 0, roll: 0 },
  head: { pitch: 0, yaw: 0, roll: 0 },
  shoulder: { L: 0, R: 0 },
  arm: { L: newArm(), R: newArm() },
  leg: { L: newLeg(), R: newLeg() },
});
export function resetPose(p: Pose): void {
  p.x = p.y = p.z = p.turn = 0;
  p.hips.x = p.hips.y = p.hips.z = 0;
  setRot(p.hips);
  setRot(p.chest);
  setRot(p.head);
  p.shoulder.L = p.shoulder.R = 0;
  p.arm.L = newArm();
  p.arm.R = newArm();
  p.leg.L = newLeg();
  p.leg.R = newLeg();
}

/** Espressioni del volto (nomi dei morph del contratto 3D) nel tempo: `[secondi, { happy: 1 }]`. */
export type Face = Partial<
  Record<
    | 'happy'
    | 'focused'
    | 'surprised'
    | 'worried'
    | 'blink'
    | 'viseme_A'
    | 'viseme_O'
    | 'viseme_closed'
    | 'look_L'
    | 'look_R',
    number
  >
>;
export interface Move {
  seconds: number;
  loop?: boolean;
  pose: (p: Pose, t: number) => void;
  face?: [at: number, face: Face][];
}

// ------------------------------------------------------------ scheletro
export interface BoneSource {
  /** Nome nel contratto (`head`). */
  name: string;
  /** Nome del nodo nella scena caricata: three rinomina i doppioni (`head_1`), le tracce devono usare questo. */
  node: string;
  parent: number;
  bind: { t: THREE.Vector3; q: THREE.Quaternion; s: THREE.Vector3 };
  /** Primo fotogramma di `idle`: da lì si parte e lì si torna. */
  start: { t: THREE.Vector3; q: THREE.Quaternion; s: THREE.Vector3 };
}
interface Bone extends BoneSource {
  /** Orientamento e posizione nello spazio del personaggio, in posa di partenza. */
  q0: THREE.Quaternion;
  p0: THREE.Vector3;
  /** Orientamento nella posa di costruzione (braccia in giù e in fuori): da qui si gira verso la direzione voluta. */
  qb: THREE.Quaternion;
  /** Capelli, mantello, sciarpa, trecce: seguono in ritardo. */
  dangle: Dangle | null;
  /** Oggetti appesi a `root` che a riposo stanno in una mano: la seguono. */
  follow: number;
  /** Oggetto che gli fluttua accanto (non sta in mano): lo accompagna senza girare con lui. */
  floats: boolean;
  len: number;
}
interface Dangle {
  stiff: number;
  damp: number;
  gravity: number;
  max: number;
  /** Non può piegarsi verso il corpo (mantello, sciarpa sulla schiena). */
  outside: boolean;
}
export interface Rig {
  bones: Bone[];
  at: Record<Common, number>;
  /** In quale mano tiene un oggetto: si saluta con l'altra. */
  holds: Record<Side, boolean>;
}

const DANGLES: [RegExp, Dangle][] = [
  [/^(cape|capelet)_/, { stiff: 150, damp: 11, gravity: 0.5, max: 60, outside: true }],
  [/^scarf_/, { stiff: 150, damp: 10, gravity: 0.5, max: 65, outside: true }],
  [/^braid_/, { stiff: 190, damp: 10, gravity: 0.45, max: 55, outside: false }],
  [/^hair_ahoge/, { stiff: 520, damp: 17, gravity: 0, max: 26, outside: false }],
  [/^hair_/, { stiff: 420, damp: 20, gravity: 0.12, max: 13, outside: false }],
];
const Y = new THREE.Vector3(0, 1, 0);
const DEG = Math.PI / 180;

export function buildRig(sources: BoneSource[]): Rig {
  const bones: Bone[] = [];
  const at = {} as Record<Common, number>;
  sources.forEach((s, i) => {
    const up = s.parent >= 0 ? (bones[s.parent] as Bone) : null;
    const q0 = s.start.q.clone();
    const p0 = s.start.t.clone();
    const qb = s.bind.q.clone();
    if (up) {
      p0.applyQuaternion(up.q0).add(up.p0);
      q0.premultiply(up.q0);
      qb.premultiply(up.qb);
    }
    const d = DANGLES.find(([re]) => re.test(s.name))?.[1] ?? null;
    bones.push({ ...s, q0, p0, qb, dangle: d, follow: -1, floats: false, len: 0.1 });
    if ((COMMON_BONES as readonly string[]).includes(s.name)) at[s.name as Common] = i;
  });
  for (const name of COMMON_BONES) if (at[name] === undefined) throw new Error(`manca l'osso ${name}`);
  for (const [i, b] of bones.entries()) {
    if (!b.dangle) continue;
    const child = bones.find((c) => c.parent === i && c.dangle);
    if (child) b.len = Math.max(0.05, child.start.t.length());
  }
  const hands: Record<Side, Bone> = { L: bones[at.L_hand] as Bone, R: bones[at.R_hand] as Bone };
  const holds: Record<Side, boolean> = { L: false, R: false };
  for (const b of bones) {
    const shown = b.start.s.x > 0.05;
    if ((b.parent === at.L_hand || b.parent === at.L_arm_lower) && shown && b.name !== 'L_hand')
      holds.L = true;
    if ((b.parent === at.R_hand || b.parent === at.R_arm_lower) && shown && b.name !== 'R_hand')
      holds.R = true;
    if (b.parent !== at.root || b.name === 'hips' || !shown) continue;
    const side: Side = b.p0.distanceTo(hands.L.p0) <= b.p0.distanceTo(hands.R.p0) ? 'L' : 'R';
    b.floats = b.p0.distanceTo(hands[side].p0) > 0.17;
    b.follow = b.floats ? at.hips : at[`${side}_hand`];
    if (!b.floats) holds[side] = true;
  }
  return { bones, at, holds };
}

/** Lo scheletro letto dal modello caricato e dalla sua clip `idle`. */
export function rigFromScene(scene: THREE.Object3D, idle: THREE.AnimationClip): Rig {
  const first = new Map<string, Float32Array | number[]>();
  for (const t of idle.tracks) first.set(t.name, t.values as Float32Array);
  const list: BoneSource[] = [];
  const index = new Map<THREE.Object3D, number>();
  scene.traverse((o) => {
    if (!(o as THREE.Bone).isBone) return;
    const r = first.get(`${o.name}.quaternion`);
    const t = first.get(`${o.name}.position`);
    const s = first.get(`${o.name}.scale`);
    const n = (a: ArrayLike<number>, i: number) => a[i] as number;
    index.set(o, list.length);
    list.push({
      name: (o.userData.name as string | undefined) ?? o.name,
      node: o.name,
      parent: o.parent ? (index.get(o.parent) ?? -1) : -1,
      bind: { t: o.position.clone(), q: o.quaternion.clone(), s: o.scale.clone() },
      start: {
        t: t ? new THREE.Vector3(n(t, 0), n(t, 1), n(t, 2)) : o.position.clone(),
        q: r ? new THREE.Quaternion(n(r, 0), n(r, 1), n(r, 2), n(r, 3)) : o.quaternion.clone(),
        s: s ? new THREE.Vector3(n(s, 0), n(s, 1), n(s, 2)) : o.scale.clone(),
      },
    });
  });
  return buildRig(list);
}

// ------------------------------------------------------------ soluzione di una posa
/** Punti d'appoggio della suola rispetto alla caviglia, a piede piatto (metri): tallone e punta. */
export const SOLE = { heel: new THREE.Vector3(0, -0.075, -0.05), toe: new THREE.Vector3(0, -0.075, 0.085) };

const euler = new THREE.Euler();
const quatOf = (r: Rot, k = 1, out = new THREE.Quaternion()) =>
  out.setFromEuler(euler.set(r.pitch * k * DEG, r.yaw * k * DEG, r.roll * k * DEG, 'YXZ'));
const basis = new THREE.Matrix4();

/** Orientamento di coscia o stinco: l'osso va lungo `dir` e il ginocchio guarda verso `front`. */
function legQuat(dir: THREE.Vector3, front: THREE.Vector3): THREE.Quaternion {
  const z = front.clone().addScaledVector(dir, -front.dot(dir)).normalize().negate();
  const x = new THREE.Vector3().crossVectors(dir, z);
  return new THREE.Quaternion().setFromRotationMatrix(basis.makeBasis(x, dir, z));
}

/** Due segmenti da `a` che arrivano in `b` (o il più vicino possibile) piegandosi verso `pole`: il punto in mezzo. */
export function bendPoint(
  a: THREE.Vector3,
  b: THREE.Vector3,
  l1: number,
  l2: number,
  pole: THREE.Vector3,
): { mid: THREE.Vector3; end: THREE.Vector3 } {
  const ab = b.clone().sub(a);
  const d = THREE.MathUtils.clamp(ab.length(), Math.abs(l1 - l2) + 1e-4, (l1 + l2) * 0.9995);
  const dir = ab.lengthSq() < 1e-10 ? new THREE.Vector3(0, -1, 0) : ab.normalize();
  const side = pole.clone().addScaledVector(dir, -pole.dot(dir));
  if (side.lengthSq() < 1e-8) side.set(0, 0, 1);
  side.normalize();
  const along = (d * d + l1 * l1 - l2 * l2) / (2 * d);
  const off = Math.sqrt(Math.max(0, l1 * l1 - along * along));
  return {
    mid: a.clone().addScaledVector(dir, along).addScaledVector(side, off),
    end: a.clone().addScaledVector(dir, d),
  };
}

export interface Solved {
  /** Per osso: rotazione locale, posizione locale (solo dove cambia) e trasformazione nello spazio del personaggio. */
  q: THREE.Quaternion[];
  t: THREE.Vector3[];
  wq: THREE.Quaternion[];
  wp: THREE.Vector3[];
}
export const newSolved = (rig: Rig): Solved => ({
  q: rig.bones.map((b) => b.start.q.clone()),
  t: rig.bones.map((b) => b.start.t.clone()),
  wq: rig.bones.map((b) => b.q0.clone()),
  wp: rig.bones.map((b) => b.p0.clone()),
});

export function solvePose(rig: Rig, p: Pose, out: Solved): void {
  const { bones, at } = rig;
  const bone = (n: Common) => bones[at[n]] as Bone;
  const setWorld = (i: number, wq?: THREE.Quaternion) => {
    const b = bones[i] as Bone;
    const pq = b.parent >= 0 ? (out.wq[b.parent] as THREE.Quaternion) : null;
    const pp = b.parent >= 0 ? (out.wp[b.parent] as THREE.Vector3) : null;
    const q = out.q[i] as THREE.Quaternion;
    const w = out.wq[i] as THREE.Quaternion;
    const pos = out.wp[i] as THREE.Vector3;
    if (wq) {
      w.copy(wq);
      if (pq) q.copy(pq).invert().multiply(wq);
      else q.copy(wq);
    } else if (pq) w.copy(pq).multiply(q);
    else w.copy(q);
    pos.copy(out.t[i] as THREE.Vector3);
    if (pq && pp) pos.applyQuaternion(pq).add(pp);
  };
  for (const [i, b] of bones.entries()) {
    (out.q[i] as THREE.Quaternion).copy(b.start.q);
    (out.t[i] as THREE.Vector3).copy(b.start.t);
  }

  // corpo
  const turn = quatOf({ pitch: 0, yaw: p.turn, roll: 0 });
  (out.t[at.root] as THREE.Vector3).add(new THREE.Vector3(p.x, p.y, p.z));
  (out.q[at.root] as THREE.Quaternion).premultiply(turn);
  setWorld(at.root);
  const rootQ = out.wq[at.root] as THREE.Quaternion;
  const rootP = out.wp[at.root] as THREE.Vector3;

  // dove vanno le caviglie (spazio di root) e quanto può stare alto il bacino perché le gambe ci arrivino
  const hipT = out.t[at.hips] as THREE.Vector3;
  const hipQ = quatOf(p.hips);
  hipT.add(new THREE.Vector3(p.hips.x, p.hips.y, p.hips.z));
  const legs = (['L', 'R'] as const).map((side) => {
    const g = p.leg[side];
    const sx = side === 'L' ? 1 : -1;
    const foot = bone(`${side}_foot`);
    const turnFoot = quatOf({ pitch: g.pitch, yaw: g.yaw * sx, roll: 0 });
    const flat = quatOf({ pitch: 0, yaw: g.yaw * sx, roll: 0 });
    const pivot = SOLE[g.pivot];
    const ankle = foot.p0
      .clone()
      .sub(bone('root').p0)
      .add(new THREE.Vector3(g.out * sx, g.up, g.front))
      .add(pivot.clone().applyQuaternion(flat))
      .sub(pivot.clone().applyQuaternion(turnFoot));
    const upper = bone(`${side}_leg_upper`);
    const l1 = bone(`${side}_leg_lower`).start.t.length();
    const l2 = foot.start.t.length();
    return { side, sx, g, foot, turnFoot, ankle, upper, l1, l2 };
  });
  for (const l of legs) {
    if (l.g.air >= 1) continue;
    const joint = l.upper.start.t
      .clone()
      .applyQuaternion(hipQ.clone().multiply(bone('hips').start.q))
      .add(hipT);
    const reach = (l.l1 + l.l2) * 0.997;
    const dx = l.ankle.x - joint.x;
    const dz = l.ankle.z - joint.z;
    const flat = Math.min(reach * 0.98, Math.hypot(dx, dz));
    const top = l.ankle.y + Math.sqrt(reach * reach - flat * flat);
    if (joint.y > top) hipT.y -= (joint.y - top) * (1 - l.g.air);
  }
  (out.q[at.hips] as THREE.Quaternion).premultiply(hipQ);
  setWorld(at.hips);
  const hipsW = out.wq[at.hips] as THREE.Quaternion;

  for (const l of legs) {
    const { side, sx, g } = l;
    const iu = at[`${side}_leg_upper`];
    const il = at[`${side}_leg_lower`];
    const jf = at[`${side}_foot`];
    setWorld(iu);
    const joint = out.wp[iu] as THREE.Vector3;
    // a terra: caviglia sul bersaglio, ginocchio nella direzione della punta
    const target = l.ankle.clone().applyQuaternion(rootQ).add(rootP);
    const front0 = new THREE.Vector3(0, 0, -1).applyQuaternion(l.upper.q0);
    const kneeTurn = quatOf({ pitch: 0, yaw: g.yaw * sx * 0.8 + p.hips.yaw * 0.4, roll: 0 });
    const pole = front0.applyQuaternion(kneeTurn).applyQuaternion(rootQ);
    const ik = bendPoint(joint, target, l.l1, l.l2, pole);
    const u = ik.mid.clone().sub(joint).normalize();
    const d = ik.end.clone().sub(ik.mid).normalize();
    // il davanti dello stinco: perpendicolare, nello stesso piano della coscia
    const upperQ = legQuat(u, pole);
    const lowerQ = legQuat(d, pole);
    const footQ = rootQ.clone().multiply(l.turnFoot).multiply(l.foot.q0);
    if (g.air > 0) {
      const free = quatOf({ pitch: -g.thigh, yaw: 0, roll: g.open * sx }, 1).multiply(
        bone(`${side}_leg_upper`).qb,
      );
      const freeU = hipsW.clone().multiply(free);
      const freeL = freeU.clone().multiply(quatOf({ pitch: g.knee, yaw: 0, roll: 0 }));
      const footRest = bone(`${side}_leg_lower`).qb.clone().invert().multiply(l.foot.q0);
      const freeF = freeL
        .clone()
        .multiply(quatOf({ pitch: g.toe, yaw: 0, roll: 0 }))
        .multiply(footRest);
      upperQ.slerp(freeU, g.air);
      lowerQ.slerp(freeL, g.air);
      footQ.slerp(freeF, g.air);
    }
    setWorld(iu, upperQ);
    setWorld(il, lowerQ);
    setWorld(jf, footQ);
    // una gamba in aria che, passando, bucherebbe il pavimento: la caviglia sale quanto serve e il ginocchio si piega
    const low = g.air > 0 ? soleHeight(rig, out, side) : 0;
    if (low < 0) {
      const up = (out.wp[jf] as THREE.Vector3).clone();
      up.y -= low;
      const lifted = bendPoint(joint, up, l.l1, l.l2, pole);
      setWorld(iu, legQuat(lifted.mid.clone().sub(joint).normalize(), pole));
      setWorld(il, legQuat(lifted.end.clone().sub(lifted.mid).normalize(), pole));
      setWorld(jf, footQ);
    }
  }

  // busto e testa: gli assi delle ossa del tronco sono quelli del personaggio
  (out.q[at.spine_01] as THREE.Quaternion).premultiply(quatOf(p.chest, 0.45));
  setWorld(at.spine_01);
  (out.q[at.spine_02] as THREE.Quaternion).premultiply(quatOf(p.chest, 0.55));
  setWorld(at.spine_02);
  (out.q[at.neck] as THREE.Quaternion).premultiply(quatOf(p.head, 0.35));
  setWorld(at.neck);
  (out.q[at.head] as THREE.Quaternion).premultiply(quatOf(p.head, 0.65));
  setWorld(at.head);
  const chestW = out.wq[at.spine_02] as THREE.Quaternion;

  for (const side of ['L', 'R'] as const) {
    const sx = side === 'L' ? 1 : -1;
    const a = p.arm[side];
    const ic = at[`${side}_clavicle`];
    const iu = at[`${side}_arm_upper`];
    const il = at[`${side}_arm_lower`];
    const ih = at[`${side}_hand`];
    (out.q[ic] as THREE.Quaternion).premultiply(quatOf({ pitch: 0, yaw: 0, roll: p.shoulder[side] * sx }));
    setWorld(ic);
    setWorld(iu);
    if (a.w > 0) {
      const ub = (bones[iu] as Bone).qb;
      const lb = (bones[il] as Bone).qb;
      const v = (d: Dir) => new THREE.Vector3(d[0] * sx, d[1], d[2]).normalize();
      let up = v(a.upper);
      let fore = v(a.fore);
      if (a.reach > 0) {
        const joint = out.wp[iu] as THREE.Vector3;
        const goal = new THREE.Vector3(a.at[0] * sx, a.at[1], a.at[2]).applyQuaternion(rootQ).add(rootP);
        const pole = new THREE.Vector3(a.pole[0] * sx, a.pole[1], a.pole[2]).applyQuaternion(rootQ);
        const l1 = (bones[il] as Bone).start.t.length();
        const l2 = (bones[ih] as Bone).start.t.length();
        const ik = bendPoint(joint, goal, l1, l2, pole);
        const inv = chestW.clone().invert();
        const iu2 = ik.mid.clone().sub(joint).normalize().applyQuaternion(inv);
        const if2 = ik.end.clone().sub(ik.mid).normalize().applyQuaternion(inv);
        up = up.lerp(iu2, a.reach).normalize();
        fore = fore.lerp(if2, a.reach).normalize();
      }
      const swingU = new THREE.Quaternion().setFromUnitVectors(Y.clone().applyQuaternion(ub), up);
      const uq = swingU.clone().multiply(ub);
      const swingF = new THREE.Quaternion().setFromUnitVectors(up, fore);
      const lq = swingF.multiply(swingU).multiply(lb);
      const restU = (out.wq[iu] as THREE.Quaternion).clone();
      const restL = restU.clone().multiply(out.q[il] as THREE.Quaternion);
      setWorld(iu, restU.slerp(chestW.clone().multiply(uq), a.w));
      setWorld(il, restL.slerp(chestW.clone().multiply(lq), a.w));
    } else setWorld(il);
    (out.q[ih] as THREE.Quaternion).multiply(quatOf(a.hand, a.w));
    setWorld(ih);
  }

  // il resto (oggetti, capelli) segue il suo osso; gli oggetti appesi a root seguono la mano che li teneva
  const done = new Set<number>(COMMON_BONES.map((n) => at[n]));
  for (const [i, b] of bones.entries()) {
    if (done.has(i)) continue;
    if (b.follow >= 0) {
      const h = bones[b.follow] as Bone;
      const hq = out.wq[b.follow] as THREE.Quaternion;
      const hp = out.wp[b.follow] as THREE.Vector3;
      const inv = h.q0.clone().invert();
      if (b.floats) {
        // resta al suo fianco: sale e si sposta un po' con lui, ma non gli gira attorno
        const wp = b.p0.clone().addScaledVector(hp.clone().sub(h.p0), 0.7);
        (out.t[i] as THREE.Vector3).copy(wp.sub(rootP).applyQuaternion(rootQ.clone().invert()));
        setWorld(i, b.q0.clone());
        continue;
      }
      const wq = hq.clone().multiply(inv.clone().multiply(b.q0));
      const wp = b.p0.clone().sub(h.p0).applyQuaternion(inv).applyQuaternion(hq).add(hp);
      (out.t[i] as THREE.Vector3).copy(wp.sub(rootP).applyQuaternion(rootQ.clone().invert()));
      setWorld(i, wq);
    } else setWorld(i);
  }
}

/** Punto della suola nello spazio del personaggio, a posa risolta. */
export function solePoint(
  rig: Rig,
  s: Solved,
  side: Side,
  v: THREE.Vector3,
  out: THREE.Vector3,
): THREE.Vector3 {
  const i = rig.at[`${side}_foot`];
  const b = rig.bones[i] as Bone;
  const q = (s.wq[i] as THREE.Quaternion).clone().multiply(b.q0.clone().invert());
  return out
    .copy(v)
    .applyQuaternion(q)
    .add(s.wp[i] as THREE.Vector3);
}
const solePos = new THREE.Vector3();
const soleHeight = (rig: Rig, s: Solved, side: Side): number =>
  Math.min(solePoint(rig, s, side, SOLE.heel, solePos).y, solePoint(rig, s, side, SOLE.toe, solePos).y);
/** Il punto più basso delle suole in una posa risolta (0 = pavimento). */
export const lowestSole = (rig: Rig, s: Solved): number =>
  Math.min(soleHeight(rig, s, 'L'), soleHeight(rig, s, 'R'));

// ------------------------------------------------------------ specchio
/** Scambia destra e sinistra: chi ha la destra occupata saluta con la sinistra. */
export function mirrorPose(p: Pose): void {
  const flip = (r: Rot) => {
    r.yaw = -r.yaw;
    r.roll = -r.roll;
  };
  p.x = -p.x;
  p.turn = -p.turn;
  p.hips.x = -p.hips.x;
  flip(p.hips);
  flip(p.chest);
  flip(p.head);
  [p.shoulder.L, p.shoulder.R] = [p.shoulder.R, p.shoulder.L];
  [p.arm.L, p.arm.R] = [p.arm.R, p.arm.L];
  [p.leg.L, p.leg.R] = [p.leg.R, p.leg.L];
}
/** La mano libera è la sinistra: le mosse, scritte per la destra, si specchiano. */
export const prefersLeft = (rig: Rig): boolean => rig.holds.R && !rig.holds.L;

// ------------------------------------------------------------ clip
export const FPS = 30;

/** Ritardo di capelli, mantello, trecce: molla smorzata sulla punta di ogni osso. */
class Follow {
  private x: THREE.Vector3[] = [];
  private v: THREE.Vector3[] = [];
  private started = false;
  private readonly rig: Rig;
  constructor(rig: Rig) {
    this.rig = rig;
    for (const _ of rig.bones) {
      this.x.push(new THREE.Vector3());
      this.v.push(new THREE.Vector3());
    }
  }
  /** `fade` 0..1: a inizio e fine mossa si torna esattamente alla posa rigida. */
  step(s: Solved, dt: number, fade: number): void {
    const { bones, at } = this.rig;
    const n = this.started ? 3 : 1;
    const rootTurn = (s.wq[at.root] as THREE.Quaternion).clone();
    const chest = s.wq[at.spine_02] as THREE.Quaternion;
    for (const [i, b] of bones.entries()) {
      const d = b.dangle;
      if (b.parent < 0) continue;
      const pq = s.wq[b.parent] as THREE.Quaternion;
      const pp = s.wp[b.parent] as THREE.Vector3;
      const q = s.q[i] as THREE.Quaternion;
      const w = s.wq[i] as THREE.Quaternion;
      const pos = s.wp[i] as THREE.Vector3;
      if (!d) continue;
      q.copy(b.start.q);
      w.copy(pq).multiply(q);
      pos
        .copy(s.t[i] as THREE.Vector3)
        .applyQuaternion(pq)
        .add(pp);
      const rigid = Y.clone().applyQuaternion(w);
      const hang = Y.clone().applyQuaternion(b.q0).applyQuaternion(rootTurn);
      const goal = rigid.clone().lerp(hang, d.gravity);
      if (goal.lengthSq() < 0.05) goal.copy(rigid);
      goal.normalize();
      const target = pos.clone().addScaledVector(goal, b.len);
      const x = this.x[i] as THREE.Vector3;
      const v = this.v[i] as THREE.Vector3;
      if (!this.started) {
        x.copy(target);
        v.set(0, 0, 0);
      }
      const h = dt / n;
      for (let k = 0; k < n; k++) {
        v.addScaledVector(target.clone().sub(x), d.stiff * h).multiplyScalar(Math.exp(-d.damp * h));
        x.addScaledVector(v, h);
      }
      const dir = x.clone().sub(pos);
      if (dir.lengthSq() < 1e-8) dir.copy(goal);
      dir.normalize();
      if (d.outside) {
        // sulla schiena: la parte che andrebbe verso il corpo si toglie
        const front = new THREE.Vector3(0, 0, 1).applyQuaternion(chest);
        const into = dir.clone().sub(rigid).dot(front);
        if (into > 0) dir.addScaledVector(front, -into).normalize();
      }
      const angle = rigid.angleTo(dir);
      const max = d.max * DEG;
      const keep = (angle > max ? max / angle : 1) * fade;
      const swing = new THREE.Quaternion().setFromUnitVectors(rigid, dir);
      swing.slerp(new THREE.Quaternion(), 1 - keep);
      w.premultiply(swing);
      q.copy(pq).invert().multiply(w);
      const tip = Y.clone().applyQuaternion(w).multiplyScalar(b.len).add(pos);
      if (angle > max) {
        x.copy(tip);
        v.multiplyScalar(0.5);
      }
    }
    this.started = true;
  }
}

export interface Baked {
  clip: THREE.AnimationClip;
  /** Suola più bassa fotogramma per fotogramma: nelle prove non deve affondare. */
  soles: number[];
}

/** Campiona una mossa sullo scheletro di un personaggio. Le tracce coprono le stesse ossa di `idle`, così la dissolvenza è pulita. */
export function bakeMove(rig: Rig, name: string, move: Move): Baked {
  const frames = Math.round(move.seconds * FPS);
  const dt = move.seconds / frames;
  const pose = restPose();
  const s = newSolved(rig);
  const follow = new Follow(rig);
  const left = !move.loop && prefersLeft(rig);
  const nb = rig.bones.length;
  const qs = rig.bones.map(() => new Float32Array((frames + 1) * 4));
  const ts = rig.bones.map(() => new Float32Array((frames + 1) * 3));
  const times = new Float32Array(frames + 1);
  const soles: number[] = [];
  const write = (f: number, fade: number) => {
    resetPose(pose);
    move.pose(pose, f * dt);
    if (left) mirrorPose(pose);
    solvePose(rig, pose, s);
    follow.step(s, dt, fade);
  };
  // un ciclo a vuoto: capelli e mantello di una clip che si ripete sono già in moto al primo fotogramma
  if (move.loop) for (let f = 0; f < frames; f++) write(f, 1);
  for (let f = 0; f <= frames; f++) {
    const t = f * dt;
    write(f, move.loop ? 1 : Math.min(1, t / 0.12, (move.seconds - t) / 0.3));
    times[f] = t;
    soles.push(lowestSole(rig, s));
    for (let i = 0; i < nb; i++) {
      const q = s.q[i] as THREE.Quaternion;
      const a = qs[i] as Float32Array;
      // quaternioni vicini con lo stesso segno: il mixer fa la strada corta
      const o = f * 4;
      const flip =
        f > 0 &&
        (a[o - 4] as number) * q.x +
          (a[o - 3] as number) * q.y +
          (a[o - 2] as number) * q.z +
          (a[o - 1] as number) * q.w <
          0
          ? -1
          : 1;
      a[o] = q.x * flip;
      a[o + 1] = q.y * flip;
      a[o + 2] = q.z * flip;
      a[o + 3] = q.w * flip;
      const v = s.t[i] as THREE.Vector3;
      const b = ts[i] as Float32Array;
      b[f * 3] = v.x;
      b[f * 3 + 1] = v.y;
      b[f * 3 + 2] = v.z;
    }
  }
  const still = (a: Float32Array, n: number) => {
    for (let k = n; k < a.length; k++)
      if (Math.abs((a[k] as number) - (a[k % n] as number)) > 1e-5) return false;
    return true;
  };
  const tracks: THREE.KeyframeTrack[] = [];
  const one = new Float32Array([0]);
  rig.bones.forEach((b, i) => {
    const q = qs[i] as Float32Array;
    const t = ts[i] as Float32Array;
    const fixQ = still(q, 4);
    const fixT = still(t, 3);
    tracks.push(
      new THREE.QuaternionKeyframeTrack(`${b.node}.quaternion`, fixQ ? one : times, fixQ ? q.slice(0, 4) : q),
      new THREE.VectorKeyframeTrack(`${b.node}.position`, fixT ? one : times, fixT ? t.slice(0, 3) : t),
      new THREE.VectorKeyframeTrack(`${b.node}.scale`, one, b.start.s.toArray()),
    );
  });
  return { clip: new THREE.AnimationClip(name, move.seconds, tracks), soles };
}
