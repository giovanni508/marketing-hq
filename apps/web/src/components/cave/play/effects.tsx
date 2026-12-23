import { useFrame, useThree } from '@react-three/fiber';
import { useEffect, useMemo } from 'react';
import * as THREE from 'three';
import { createToonMaterial } from '../toon';
import { CLAP_MS, CRACK_MS } from './game';
import { FLIP, type MoveId } from './moves';
import { onPlay, type Play } from './play-store';
import {
  atlas,
  CELLS,
  crackLabel,
  feather,
  fist,
  handle,
  inkMaterial,
  openHand,
  ribbonMaterial,
} from './props';
import { closeSounds } from './sounds';
import { spotGroups } from './strolls-stage';

/**
 * La parte «da cartone animato» del gioco: la mano guantata di chi guarda (con la frusta, la piuma o aperta per il
 * cinque), lo schiocco accanto all'agente, mai addosso, e le nuvolette, stelline, cuori e note. Tutto in un gruppo che
 * si crea una volta sola: quando non si gioca è invisibile e non costa niente.
 */
const CRACK = CRACK_MS / 1000;
const CLAP = CLAP_MS / 1000;
const SEG = 28;
const MAX = 48;

const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
const smooth = (x: number) => {
  const k = clamp01(x);
  return k * k * (3 - 2 * k);
};
const out3 = (x: number) => 1 - (1 - clamp01(x)) ** 3;
const pop = (x: number) => {
  const k = clamp01(x) - 1;
  return 1 + 2.7 * k * k * k + 1.7 * k * k;
};

const POINT_VERT = `
attribute vec3 aTint; attribute vec4 aLook; uniform float uScale; varying vec3 vTint; varying vec3 vLook;
void main() {
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mv;
  gl_PointSize = aLook.x * uScale / max(0.1, -mv.z);
  vTint = aTint; vLook = aLook.yzw;
}`;
const POINT_FRAG = `
uniform sampler2D uAtlas; varying vec3 vTint; varying vec3 vLook;
void main() {
  if (vLook.x <= 0.01) discard;
  vec2 p = gl_PointCoord - 0.5;
  float c = cos(vLook.y); float s = sin(vLook.y);
  p = mat2(c, -s, s, c) * p + 0.5;
  if (p.x < 0.0 || p.y < 0.0 || p.x > 1.0 || p.y > 1.0) discard;
  vec2 cell = vec2(mod(vLook.z, 2.0), floor(vLook.z / 2.0));
  vec4 t = texture2D(uAtlas, vec2((cell.x + p.x) * 0.5, 1.0 - (cell.y + p.y) * 0.5));
  gl_FragColor = vec4(t.rgb * vTint, t.a * vLook.x);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

interface Bit {
  life: number;
  age: number;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  /** Gravità (positiva = cade) e freno dell'aria. */
  g: number;
  drag: number;
  size: number;
  grow: number;
  spin: number;
  rot: number;
}

const DUST = new THREE.Color('#cfc8e6');
const STAR = new THREE.Color('#f6f1ff');
const HEART = new THREE.Color('#ff7fa8');
const NOTE = new THREE.Color('#c9a8ff');
const DANCES: ReadonlySet<MoveId> = new Set<MoveId>(['dondolo', 'saltelli', 'robot', 'giravolta']);
/** Quando i piedi toccano terra, per la nuvoletta: secondi dall'inizio della mossa. */
const LANDINGS: Partial<Record<MoveId, number>> = { capriola: FLIP.land, sobbalzo: 0.58 };

function build() {
  const group = new THREE.Group();
  group.visible = false;
  // la mano
  const hand = new THREE.Group();
  const geos = { open: openHand(), fist: fist(), handle: handle(), feather: feather() };
  const white = createToonMaterial({ lit: '#fbf8ff', shade: '#b9b4d8', space: 'camera', rim: 0.25 });
  const leather = createToonMaterial({ lit: '#a86a45', shade: '#6d4230', space: 'camera' });
  const ink = inkMaterial(0.007);
  const down = ribbonMaterial('#ece6ff', 0.14, 0.1);
  const open = new THREE.Mesh(geos.open, white);
  const closed = new THREE.Mesh(geos.fist, white);
  const openInk = new THREE.Mesh(geos.open, ink);
  const closedInk = new THREE.Mesh(geos.fist, ink);
  const grip = new THREE.Mesh(geos.handle, leather);
  const gripInk = new THREE.Mesh(geos.handle, ink);
  const plume = new THREE.Mesh(geos.feather, down);
  hand.add(open, closed, openInk, closedInk, grip, gripInk, plume);
  // la frusta: un nastro che guarda sempre la camera
  const cord = new THREE.BufferGeometry();
  cord.setAttribute('position', new THREE.BufferAttribute(new Float32Array((SEG + 1) * 6), 3));
  const uv = new Float32Array((SEG + 1) * 4);
  const index: number[] = [];
  for (let i = 0; i <= SEG; i++) {
    uv.set([i / SEG, 0, i / SEG, 1], i * 4);
    if (i < SEG) index.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2);
  }
  cord.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  cord.setIndex(index);
  const cordMat = ribbonMaterial('#c98f63', 0.3, 0);
  const whip = new THREE.Mesh(cord, cordMat);
  // lo scoppio con la scritta
  const label = crackLabel();
  const labelMat = new THREE.SpriteMaterial({ map: label, transparent: true, depthTest: false, fog: false });
  const burst = new THREE.Sprite(labelMat);
  burst.renderOrder = 20;
  // nuvolette, stelle, cuori e note: una sola draw call
  const dots = new THREE.BufferGeometry();
  const attr = (name: string, n: number) => {
    const a = new THREE.BufferAttribute(new Float32Array(MAX * n), n);
    a.setUsage(THREE.DynamicDrawUsage);
    dots.setAttribute(name, a);
    return a;
  };
  const pos = attr('position', 3);
  const tint = attr('aTint', 3);
  const look = attr('aLook', 4);
  const sheet = atlas();
  const scale = { value: 1 };
  const dotMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: { uAtlas: { value: sheet }, uScale: scale },
    vertexShader: POINT_VERT,
    fragmentShader: POINT_FRAG,
  });
  const points = new THREE.Points(dots, dotMat);
  points.renderOrder = 15;
  group.add(hand, whip, burst, points);
  for (const o of [open, closed, openInk, closedInk, grip, gripInk, plume, whip, burst, points])
    o.frustumCulled = false;
  const bits: Bit[] = Array.from({ length: MAX }, () => ({
    life: 0,
    age: 1,
    x: 0,
    y: 0,
    z: 0,
    vx: 0,
    vy: 0,
    vz: 0,
    g: 0,
    drag: 0,
    size: 0,
    grow: 0,
    spin: 0,
    rot: 0,
  }));
  return {
    group,
    hand,
    open,
    closed,
    openInk,
    closedInk,
    grip,
    gripInk,
    plume,
    whip,
    cord,
    burst,
    labelMat,
    pos,
    tint,
    look,
    scale,
    bits,
    next: 0,
    alive: 0,
    dispose: () => {
      for (const g of [...Object.values(geos), cord, dots]) g.dispose();
      for (const m of [white, leather, ink, down, cordMat, labelMat, dotMat]) m.dispose();
      label.dispose();
      sheet.dispose();
    },
  };
}
type Kit = ReturnType<typeof build>;

function emit(
  kit: Kit,
  cell: number,
  color: THREE.Color,
  n: number,
  at: THREE.Vector3,
  make: (b: Bit, i: number) => void,
): void {
  for (let i = 0; i < n; i++) {
    const k = kit.next;
    kit.next = (k + 1) % MAX;
    const b = kit.bits[k] as Bit;
    Object.assign(b, {
      life: 0.7,
      age: 0,
      x: at.x,
      y: at.y,
      z: at.z,
      vx: 0,
      vy: 0,
      vz: 0,
      g: 0,
      drag: 2,
      size: 0.12,
    });
    Object.assign(b, { grow: 0, spin: 0, rot: 0 });
    make(b, i);
    kit.tint.setXYZ(k, color.r, color.g, color.b);
    kit.look.setW(k, cell);
  }
}
const rnd = (a: number, b: number) => a + Math.random() * (b - a);

/** Sbuffo di polvere raso terra attorno ai piedi. */
const dust = (kit: Kit, at: THREE.Vector3, n: number, wide: number) =>
  emit(kit, CELLS.nuvola, DUST, n, at, (b, i) => {
    const a = (i / n) * Math.PI * 2 + rnd(-0.3, 0.3);
    Object.assign(b, {
      vx: Math.cos(a) * wide,
      vz: Math.sin(a) * wide,
      vy: rnd(0.12, 0.4),
      y: at.y + 0.05,
      drag: 3.4,
    });
    Object.assign(b, {
      life: rnd(0.5, 0.8),
      size: rnd(0.12, 0.2),
      grow: 0.16,
      rot: rnd(-0.5, 0.5),
      spin: rnd(-1, 1),
    });
  });
const stars = (kit: Kit, at: THREE.Vector3, n: number) =>
  emit(kit, CELLS.stella, STAR, n, at, (b, i) => {
    const a = (i / n) * Math.PI * 2 + rnd(-0.2, 0.2);
    Object.assign(b, {
      vx: Math.cos(a) * 0.95,
      vy: Math.sin(a) * 0.95 + 0.35,
      vz: rnd(-0.3, 0.3),
      g: 2.4,
      drag: 1.6,
    });
    Object.assign(b, { life: rnd(0.45, 0.75), size: rnd(0.07, 0.13), spin: rnd(-6, 6), rot: rnd(0, 6) });
  });
const hearts = (kit: Kit, at: THREE.Vector3) =>
  emit(kit, CELLS.cuore, HEART, 1, at, (b) => {
    Object.assign(b, {
      x: at.x + rnd(-0.34, 0.34),
      y: at.y + rnd(0.75, 1),
      z: at.z + rnd(-0.1, 0.25),
      vy: rnd(0.45, 0.7),
    });
    Object.assign(b, {
      vx: rnd(-0.12, 0.12),
      drag: 0.5,
      life: rnd(1, 1.4),
      size: rnd(0.1, 0.17),
      rot: rnd(-0.25, 0.25),
    });
  });
const notes = (kit: Kit, at: THREE.Vector3) =>
  emit(kit, CELLS.nota, NOTE, 1, at, (b) => {
    const s = Math.random() < 0.5 ? -1 : 1;
    Object.assign(b, {
      x: at.x + s * rnd(0.32, 0.5),
      y: at.y + rnd(0.8, 1.05),
      z: at.z + rnd(-0.1, 0.2),
      vy: rnd(0.3, 0.45),
    });
    Object.assign(b, {
      vx: s * rnd(0.05, 0.2),
      drag: 0.3,
      life: rnd(1.2, 1.6),
      size: rnd(0.13, 0.17),
      rot: rnd(-0.3, 0.3),
    });
  });

function stepBits(kit: Kit, dt: number): void {
  let alive = 0;
  for (let i = 0; i < MAX; i++) {
    const b = kit.bits[i] as Bit;
    if (b.age >= b.life) {
      kit.look.setY(i, 0);
      continue;
    }
    alive++;
    b.age += dt;
    const slow = Math.exp(-b.drag * dt);
    b.vx *= slow;
    b.vz *= slow;
    b.vy = b.vy * slow - b.g * dt;
    b.x += b.vx * dt;
    b.y += b.vy * dt;
    b.z += b.vz * dt;
    b.rot += b.spin * dt;
    const k = clamp01(b.age / b.life);
    kit.pos.setXYZ(i, b.x, b.y, b.z);
    kit.look.setXYZ(i, (b.size + b.grow * out3(k)) * pop(k * 6), 1 - smooth((k - 0.6) / 0.4), b.rot);
  }
  kit.alive = alive;
  kit.pos.needsUpdate = true;
  kit.tint.needsUpdate = true;
  kit.look.needsUpdate = true;
}

interface Scene {
  play: Play;
  /** Secondi dal clic. */
  t: number;
  spot: THREE.Group;
  /** Le mani dell'agente, per il cinque. */
  hands: THREE.Object3D[];
  hit: boolean;
  landed: boolean;
  nextBit: number;
}
const vectors = () => ({
  at: new THREE.Vector3(),
  /** Verso la camera e verso destra dello schermo, in piano; davanti all'agente. */
  cam: new THREE.Vector3(),
  right: new THREE.Vector3(),
  face: new THREE.Vector3(),
  hand: new THREE.Vector3(),
  from: new THREE.Vector3(),
  target: new THREE.Vector3(),
  dir: new THREE.Vector3(),
  flat: new THREE.Vector3(),
  a: new THREE.Vector3(),
  b: new THREE.Vector3(),
  c: new THREE.Vector3(),
  mat: new THREE.Matrix4(),
});
type Vectors = ReturnType<typeof vectors>;
const UP = new THREE.Vector3(0, 1, 0);

const wear = (kit: Kit, what: 'aperta' | 'frusta' | 'piuma') => {
  const open = what === 'aperta';
  kit.open.visible = kit.openInk.visible = open;
  kit.closed.visible = kit.closedInk.visible = !open;
  kit.grip.visible = kit.gripInk.visible = what === 'frusta';
  kit.plume.visible = what === 'piuma';
};
/** Orienta la mano: +Z verso `z`, il lato delle dita verso `up`. */
const aim = (kit: Kit, v: Vectors, z: THREE.Vector3, up: THREE.Vector3) => {
  v.a.crossVectors(up, z).normalize();
  v.b.crossVectors(z, v.a).normalize();
  kit.hand.quaternion.setFromRotationMatrix(v.mat.makeBasis(v.a, v.b, z));
};

// ------------------------------------------------------------ la frusta
const BACK = (150 * Math.PI) / 180;
const READY = (95 * Math.PI) / 180;
/** Angolo del manico: si carica all'indietro, poi scatta avanti fino a `end`. */
const swing = (t: number, end: number) =>
  t < 0.1 ? READY + (BACK - READY) * smooth(t / 0.1) : BACK + (end - BACK) * smooth((t - 0.1) / 0.1);

function crackWhip(kit: Kit, v: Vectors, sc: Scene, eye: THREE.Vector3): boolean {
  const t = sc.t;
  if (t > 1.15) return false;
  const home = v.at.y > 0.03;
  // schiocca di fianco all'agente, a mezzo metro: mai addosso
  v.target.copy(v.at).addScaledVector(v.right, -0.6).addScaledVector(v.cam, 0.25);
  v.target.y += home ? 0.64 : 0.4;
  v.hand.copy(v.at).addScaledVector(v.right, -0.8).addScaledVector(v.cam, 1.15);
  v.hand.y += 0.98 + 0.1 * smooth(t / 0.1) - 0.16 * smooth((t - 0.1) / 0.14);
  v.flat.subVectors(v.target, v.hand);
  const drop = v.flat.y;
  v.flat.y = 0;
  const run = v.flat.length();
  v.flat.divideScalar(run);
  const end = Math.atan2(drop, run);
  const full = Math.hypot(drop, run) - 0.17;
  const angle = swing(t, end) + (t > CRACK ? 0.5 * smooth((t - 0.45) / 0.35) : 0);
  v.dir.copy(v.flat).multiplyScalar(Math.cos(angle)).addScaledVector(UP, Math.sin(angle));
  v.c.copy(v.flat).multiplyScalar(-Math.sin(angle)).addScaledVector(UP, Math.cos(angle));
  kit.hand.position.copy(v.hand);
  aim(kit, v, v.dir, v.c);
  kit.hand.scale.setScalar(1.25 * pop(t / 0.12) * (1 - smooth((t - 0.85) / 0.2)));
  wear(kit, 'frusta');
  kit.hand.visible = true;

  // il nastro: ogni punto ripete il gesto del manico un attimo dopo, così l'anello corre fino alla punta
  const reach = full * smooth(t / 0.12) * (1 - 0.93 * smooth((t - 0.44) / 0.36));
  const after = clamp01((t - CRACK) / 0.5);
  const p = kit.cord.getAttribute('position') as THREE.BufferAttribute;
  v.from
    .copy(v.hand)
    .addScaledVector(v.dir, 0.19 * kit.hand.scale.x)
    .addScaledVector(v.c, 0.02);
  const ds = reach / SEG;
  for (let i = 0; i <= SEG; i++) {
    const s = i / SEG;
    let a = swing(t - 0.14 * s, end);
    if (t > CRACK)
      a += Math.sin(s * 8 - (t - CRACK) * 26) * 0.55 * s * after * (1 - after) * 4 - 0.5 * after * s;
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    v.b.copy(v.flat).multiplyScalar(ca).addScaledVector(UP, sa);
    // larghezza verso la camera, più sottile in punta
    v.a
      .subVectors(eye, v.from)
      .cross(v.b)
      .normalize()
      .multiplyScalar(0.019 - 0.012 * s);
    p.setXYZ(i * 2, v.from.x - v.a.x, v.from.y - v.a.y, v.from.z - v.a.z);
    p.setXYZ(i * 2 + 1, v.from.x + v.a.x, v.from.y + v.a.y, v.from.z + v.a.z);
    v.from.addScaledVector(v.b, ds);
  }
  p.needsUpdate = true;
  kit.whip.visible = t < 0.82;

  if (t >= CRACK) {
    if (!sc.hit) {
      sc.hit = true;
      stars(kit, v.target, 8);
      dust(kit, home ? v.target : v.a.copy(v.target).setY(0.02), 5, 0.7);
    }
    const k = t - CRACK;
    kit.burst.visible = k < 0.75;
    kit.burst.position.copy(v.target).addScaledVector(v.right, -0.14);
    kit.burst.position.y += 0.3 + 0.05 * out3(k / 0.7);
    const size = 0.72 * pop(k / 0.16) * (1 - 0.35 * smooth((k - 0.55) / 0.2));
    kit.burst.scale.set(size, size * 0.625, 1);
    kit.labelMat.opacity = 1 - smooth((k - 0.55) / 0.2);
    kit.labelMat.rotation = -0.06 + 0.05 * Math.sin(k * 34) * Math.exp(-k * 7);
  }
  return true;
}

// ------------------------------------------------------------ il cinque
function highFive(kit: Kit, v: Vectors, sc: Scene): boolean {
  const t = sc.t;
  if (t > 1.05) return false;
  // la mano arriva da chi guarda, ma davanti al palmo dell'agente
  v.dir.copy(v.cam).add(v.face).normalize();
  if (!sc.hit) {
    let best: THREE.Object3D | null = null;
    let top = Number.NEGATIVE_INFINITY;
    for (const h of sc.hands) {
      h.getWorldPosition(v.a);
      if (v.a.y > top) {
        top = v.a.y;
        best = h;
      }
    }
    if (best) best.getWorldPosition(v.target);
    else
      v.target
        .copy(v.at)
        .addScaledVector(v.face, 0.3)
        .setY(v.at.y + 0.95);
    v.target.addScaledVector(v.dir, 0.07);
    v.target.y += 0.03;
  }
  // fino al contatto si punta alla mano vera; poi si rimbalza indietro da lì
  const go = t < CLAP ? smooth((t - 0.24) / (CLAP - 0.24)) ** 1.4 : 1 - 0.5 * out3((t - CLAP) / 0.4);
  const back = 0.95 + 0.14 * smooth(t / 0.24) * (t < CLAP ? 1 : 0);
  v.hand.copy(v.target).addScaledVector(v.dir, back * (1 - go));
  v.hand.y -= 0.22 * (1 - go);
  kit.hand.position.copy(v.hand);
  // il polso si carica all'indietro e poi scatta
  const tilt = 0.55 * (1 - go);
  v.c.copy(UP).addScaledVector(v.dir, tilt).normalize();
  v.b.copy(v.dir).multiplyScalar(-1).addScaledVector(UP, tilt).normalize();
  aim(kit, v, v.b, v.c);
  kit.hand.scale.setScalar(1.15 * pop(t / 0.16) * (1 - smooth((t - 0.82) / 0.2)));
  wear(kit, 'aperta');
  kit.hand.visible = true;
  if (t >= CLAP && !sc.hit) {
    sc.hit = true;
    stars(kit, v.target, 9);
  }
  return true;
}

// ------------------------------------------------------------ la piuma
function feathering(kit: Kit, v: Vectors, sc: Scene): boolean {
  const t = sc.t;
  if (t > 2.05) return false;
  const inn = out3(t / 0.22) * (1 - smooth((t - 1.75) / 0.28));
  const wob = Math.sin(t * 27);
  // la mano arriva di lato e la piuma, vista di piatto, va su e giù sulla pancia
  v.target
    .copy(v.at)
    .addScaledVector(v.cam, 0.17)
    .addScaledVector(v.right, -0.05 + 0.03 * wob);
  v.target.y += 0.6 + 0.045 * Math.sin(t * 13 + 1);
  v.hand
    .copy(v.target)
    .addScaledVector(v.right, -0.48 - 0.4 * (1 - inn))
    .addScaledVector(v.cam, 0.16);
  v.hand.y += -0.12 - 0.05 * Math.sin(t * 13 + 1) - 0.02 * wob;
  kit.hand.position.copy(v.hand);
  v.from.subVectors(v.target, v.hand).normalize();
  v.c
    .copy(UP)
    .addScaledVector(v.cam, 0.4 * wob)
    .normalize();
  aim(kit, v, v.from, v.c);
  kit.hand.scale.setScalar(1.15 * pop(t / 0.16) * (1 - smooth((t - 1.85) / 0.2)));
  wear(kit, 'piuma');
  kit.hand.visible = true;
  return true;
}

export function PlayEffects() {
  const kit = useMemo(build, []);
  const v = useMemo(vectors, []);
  const now = useMemo<{ scene: Scene | null; warm: number }>(() => ({ scene: null, warm: 3 }), []);
  const camera = useThree((s) => s.camera);
  const gl = useThree((s) => s.gl);

  useEffect(() => {
    const stop = onPlay((play) => {
      const spot = spotGroups.get(play.slug);
      if (!spot || !play.move) return;
      const hands: THREE.Object3D[] = [];
      if (play.prank === 'cinque')
        spot.traverse((o) => {
          const name = (o.userData as { name?: string }).name ?? o.name;
          if ((o as THREE.Bone).isBone && (name === 'L_hand' || name === 'R_hand')) hands.push(o);
        });
      // chi passeggia si saluta senza interrompere uno scherzo in corso
      if (now.scene?.play.prank && !play.prank && now.scene.t < 1.2) return;
      now.scene = { play, t: 0, spot, hands, hit: false, landed: false, nextBit: 0.25 };
    });
    return () => {
      stop();
      now.scene = null;
      kit.dispose();
      closeSounds();
    };
  }, [kit, now]);

  useFrame((_, elapsed) => {
    const dt = Math.min(elapsed, 0.05);
    kit.hand.visible = false;
    kit.whip.visible = false;
    kit.burst.visible = false;
    if (now.warm > 0) {
      // nei primi fotogrammi, mentre la scena nasce, si preparano gli shader: il primo clic non deve scattare
      now.warm--;
      wear(kit, now.warm % 2 ? 'frusta' : 'piuma');
      for (const o of [kit.hand, kit.whip, kit.burst]) {
        o.visible = true;
        o.scale.setScalar(now.warm > 0 ? 1e-4 : 1);
      }
      kit.group.visible = true;
      return;
    }
    const sc = now.scene;
    if (!sc && kit.alive === 0) {
      kit.group.visible = false;
      return;
    }
    kit.group.visible = true;
    kit.scale.value = gl.domElement.height * 0.5 * (camera.projectionMatrix.elements[5] as number);
    if (sc) {
      sc.t += dt;
      sc.spot.getWorldPosition(v.at);
      v.cam.subVectors(camera.position, v.at).setY(0).normalize();
      v.right.crossVectors(UP, v.cam);
      sc.spot.getWorldDirection(v.face).setY(0).normalize();
      const { prank, move, delay = 0 } = sc.play;
      const acting = sc.t - delay / 1000;
      let on = acting * 1000 < sc.play.until - sc.play.from;
      if (prank === 'frusta') on = crackWhip(kit, v, sc, camera.position) || on;
      else if (prank === 'cinque') on = highFive(kit, v, sc) || on;
      else if (prank === 'solletico') on = feathering(kit, v, sc) || on;
      else if (prank === 'complimento' && sc.t >= sc.nextBit && sc.t < 1.9) {
        sc.nextBit = sc.t + 0.17;
        hearts(kit, v.at);
      }
      const land = move ? LANDINGS[move] : undefined;
      if (land !== undefined && !sc.landed && acting >= land) {
        sc.landed = true;
        dust(kit, v.at, 7, 0.95);
      }
      if (
        move &&
        DANCES.has(move) &&
        acting >= sc.nextBit &&
        acting * 1000 < sc.play.until - sc.play.from - 700
      ) {
        sc.nextBit = acting + 0.42;
        notes(kit, v.at);
      }
      if (!on) now.scene = null;
    }
    stepBits(kit, dt);
  });

  return <primitive object={kit.group} />;
}
