import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

/** Gli oggetti di scena del gioco (mano guantata, piuma, nuvolette, scritta dello schiocco), disegnati in codice. */
const INK = '#261b30';

function put(
  g: THREE.BufferGeometry,
  at: [number, number, number],
  rot: [number, number, number] = [0, 0, 0],
  scale: [number, number, number] = [1, 1, 1],
): THREE.BufferGeometry {
  const m = new THREE.Matrix4().compose(
    new THREE.Vector3(...at),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(...rot)),
    new THREE.Vector3(...scale),
  );
  return g.applyMatrix4(m);
}
function merged(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const g = mergeGeometries(parts) as THREE.BufferGeometry;
  for (const p of parts) p.dispose();
  return g;
}
const cuff = () =>
  put(new THREE.TorusGeometry(0.05, 0.02, 8, 18), [0, -0.1, 0], [Math.PI / 2, 0, 0], [1, 0.8, 1]);
const wrist = () => put(new THREE.CapsuleGeometry(0.042, 0.03, 4, 12), [0, -0.075, 0]);

/** Mano aperta da cartone animato: dita in su (+Y), palmo verso +Z. */
export function openHand(): THREE.BufferGeometry {
  const parts = [
    put(new THREE.SphereGeometry(0.078, 16, 12), [0, 0, 0], [0, 0, 0], [1, 1.04, 0.58]),
    cuff(),
    wrist(),
  ];
  for (const i of [-1, 0, 1])
    parts.push(
      put(
        new THREE.CapsuleGeometry(0.027, 0.075, 5, 10),
        [i * 0.052, 0.104 - Math.abs(i) * 0.012, 0],
        [0, 0, -i * 0.26],
      ),
    );
  parts.push(put(new THREE.CapsuleGeometry(0.026, 0.055, 5, 10), [0.092, 0.012, 0.012], [0, 0, -1.05]));
  return merged(parts);
}
/** Pugno che impugna qualcosa: il manico passa lungo Z. */
export function fist(): THREE.BufferGeometry {
  const parts = [
    put(new THREE.SphereGeometry(0.075, 16, 12), [0, 0, 0], [0, 0, 0], [0.86, 1, 1]),
    cuff(),
    wrist(),
  ];
  for (const i of [-1, 0, 1])
    parts.push(put(new THREE.CapsuleGeometry(0.026, 0.05, 5, 10), [0.016, 0.03, i * 0.045], [0, 0, 1.45]));
  parts.push(put(new THREE.CapsuleGeometry(0.025, 0.05, 5, 10), [-0.03, 0.062, 0.03], [1.2, 0, 0.5]));
  return merged(parts);
}
/** Manico della frusta, lungo +Z a partire dal pugno. */
export const handle = (): THREE.BufferGeometry =>
  merged([
    put(new THREE.CylinderGeometry(0.017, 0.022, 0.24, 10), [0, 0.02, 0.06], [Math.PI / 2, 0, 0]),
    put(new THREE.SphereGeometry(0.03, 10, 8), [0, 0.02, -0.065]),
  ]);
/** Piuma lungo +Z, larga in Y, con la punta che si piega. */
export function feather(): THREE.BufferGeometry {
  const N = 18;
  const pos: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  for (let i = 0; i <= N; i++) {
    const k = i / N;
    const wide =
      0.062 * Math.sin(Math.PI * Math.min(1, k * 0.94 + 0.1) ** 1.25) * (1 - 0.16 * (i % 4 === 3 ? 1 : 0));
    const bend = 0.09 * k * k;
    for (const s of [-1, 1]) {
      pos.push(bend * 0.4, 0.02 + bend + s * Math.max(0.004, wide), 0.09 + 0.36 * k);
      uv.push(k, (s + 1) / 2);
    }
    if (i < N) idx.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/** Contorno a inchiostro come quello dei personaggi: la stessa forma, un po' gonfiata, vista da dietro. */
export function inkMaterial(width: number): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    side: THREE.BackSide,
    uniforms: { uInk: { value: new THREE.Color(INK) } },
    vertexShader: `void main() { gl_Position = projectionMatrix * modelViewMatrix * vec4(position + normal * ${width.toFixed(4)}, 1.0); }`,
    fragmentShader: 'uniform vec3 uInk; void main() { gl_FragColor = vec4(uInk, 1.0); }',
  });
}
/** Nastri e piume: tinta piatta con il bordo scuro sui due lati (coordinata `uv.y`). */
export function ribbonMaterial(color: string, edge: number, spine: number): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    side: THREE.DoubleSide,
    uniforms: {
      uColor: { value: new THREE.Color(color) },
      uInk: { value: new THREE.Color(INK) },
      uEdge: { value: edge },
      uSpine: { value: spine },
    },
    vertexShader:
      'varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: `uniform vec3 uColor; uniform vec3 uInk; uniform float uEdge; uniform float uSpine; varying vec2 vUv;
void main() {
  float side = abs(vUv.y - 0.5) * 2.0;
  float ink = max(step(1.0 - uEdge, side), step(side, uSpine));
  gl_FragColor = vec4(mix(uColor * (vUv.y > 0.5 ? 1.0 : 0.8), uInk, ink), 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`,
  });
}

function canvas(w: number, h: number): CanvasRenderingContext2D {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c.getContext('2d') as CanvasRenderingContext2D;
}
function texture(g: CanvasRenderingContext2D): THREE.CanvasTexture {
  const t = new THREE.CanvasTexture(g.canvas);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

/** Quattro disegni in un'unica immagine: nuvoletta, stellina, cuore, nota. Bianchi, così prendono la tinta voluta. */
export const CELLS = { nuvola: 0, stella: 1, cuore: 2, nota: 3 } as const;
export function atlas(): THREE.CanvasTexture {
  const S = 128;
  const g = canvas(S * 2, S * 2);
  g.lineJoin = 'round';
  g.lineCap = 'round';
  g.strokeStyle = INK;
  g.fillStyle = '#fff';
  g.lineWidth = 11;
  const at = (i: number, draw: () => void) => {
    g.save();
    g.translate((i % 2) * S + S / 2, Math.floor(i / 2) * S + S / 2);
    draw();
    g.restore();
  };
  at(CELLS.nuvola, () => {
    const puffs: [number, number, number][] = [
      [-20, 8, 22],
      [2, -10, 27],
      [23, 8, 20],
      [2, 14, 24],
    ];
    g.beginPath();
    for (const [x, y, r] of puffs) {
      g.moveTo(x + r, y);
      g.arc(x, y, r, 0, 7);
    }
    g.stroke();
    g.fill();
  });
  at(CELLS.stella, () => {
    g.beginPath();
    for (let i = 0; i < 10; i++) {
      const r = i % 2 ? 20 : 46;
      const a = (i * Math.PI) / 5 - Math.PI / 2;
      g.lineTo(Math.cos(a) * r, Math.sin(a) * r);
    }
    g.closePath();
    g.stroke();
    g.fill();
  });
  at(CELLS.cuore, () => {
    g.beginPath();
    g.moveTo(0, 38);
    g.bezierCurveTo(-62, -4, -34, -50, 0, -20);
    g.bezierCurveTo(34, -50, 62, -4, 0, 38);
    g.stroke();
    g.fill();
  });
  at(CELLS.nota, () => {
    const shape = () => {
      g.beginPath();
      g.ellipse(-14, 28, 16, 12, -0.35, 0, 7);
      g.moveTo(0, 26);
      g.lineTo(0, -40);
      g.quadraticCurveTo(26, -30, 24, -2);
    };
    g.lineWidth = 22;
    shape();
    g.stroke();
    g.strokeStyle = '#fff';
    g.lineWidth = 9;
    shape();
    g.stroke();
    g.beginPath();
    g.ellipse(-14, 28, 14, 10, -0.35, 0, 7);
    g.fill();
  });
  return texture(g);
}

/** La scritta dello schiocco, dentro a uno scoppio da fumetto. */
export function crackLabel(): THREE.CanvasTexture {
  const w = 512;
  const h = 320;
  const g = canvas(w, h);
  g.translate(w / 2, h / 2);
  g.lineJoin = 'round';
  const burst = (grow: number) => {
    g.beginPath();
    const n = 13;
    for (let i = 0; i < n * 2; i++) {
      const a = (i * Math.PI) / n + 0.12;
      // punte tutte diverse, ma sempre le stesse
      const tip = 1 + 0.1 * Math.sin(i * 2.7);
      const k = i % 2 ? 0.7 : tip;
      g.lineTo(Math.cos(a) * (212 + grow) * k, Math.sin(a) * (126 + grow) * k);
    }
    g.closePath();
  };
  burst(0);
  g.lineWidth = 18;
  g.strokeStyle = INK;
  g.stroke();
  g.fillStyle = '#f4f0ff';
  g.fill();
  g.rotate(-0.08);
  g.fillStyle = INK;
  g.font = '800 104px "Saira Variable", "Geist Variable", system-ui, sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText('Sciac!', 0, 6, 330);
  return texture(g);
}
