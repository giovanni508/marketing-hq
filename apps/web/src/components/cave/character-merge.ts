import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { createMergedToonMaterial } from './toon';

/**
 * Unione delle mesh skinnate di un personaggio per "famiglia di shader" (da ~70 draw call a ~15 per eroe).
 *
 * Il GLB ha una mesh per parte (tuta, guanti, stivali, cintura...) e `SkeletonUtils.clone` dà a ciascuna un proprio
 * `Skeleton` (70 texture di ossa da aggiornare a ogni fotogramma). Qui le parti che si disegnano con lo stesso stato di
 * GPU diventano una sola `SkinnedMesh` con un solo scheletro, senza cambiare l'aspetto:
 *  - `toon` senza texture: un solo materiale; il colore illuminato e' nel colore di vertice, il rapporto ombra/luce e la
 *    soglia in `aToon` (vedi `createMergedToonMaterial`), identici ai valori dei materiali separati;
 *  - `unlit` senza texture (occhi, bocca, filo luminoso): `MeshBasicMaterial` con il colore nel vertice (il `glow` e' gia'
 *    moltiplicato nel colore del materiale);
 *  - `outline`: il guscio del contorno, un solo materiale.
 * Restano separate: texture (capelli), `glass`, `hologram`, `additive` (trasparenti, con ordine proprio) e le mesh senza
 * pesi. Non si fondono parti con `polygonOffset` diverso (i livelli del volto), con `side` o `renderOrder` diversi, con
 * una diversa matrice del mondo, `bindMatrix` o scheletro. Le parti con morph target (il viso) si fondono tra loro in gruppi con lo
 * stesso stato: il gruppo prende il nome della prima parte, che e' anche il nome a cui puntano le tracce dei morph
 * delle clip (le altre tracce si tolgono con `pruneClips`).
 *
 * Opaco con `depthFunc` LessEqual: l'ordine di disegno tra parti con la stessa profondita' esatta cambia solo nei
 * contatti coincidenti, che nei modelli non esistono (verificato a schermo prima/dopo).
 */

type Klass = 'toon' | 'unlit' | 'outline';

interface Bucket {
  klass: Klass;
  meshes: THREE.SkinnedMesh[];
  mat: THREE.Material;
}

export interface MergeStats {
  before: number;
  after: number;
}

const f = (n: number) => n.toFixed(5);

function classify(m: THREE.SkinnedMesh): Klass | null {
  const mat = m.material;
  if (Array.isArray(mat)) return null;
  const x = mat as THREE.Material & {
    map?: THREE.Texture | null;
    userData: { toonUniforms?: unknown; kind?: string };
  };
  if (!m.visible || x.map || x.transparent) return null;
  if (x.userData.toonUniforms) return 'toon';
  const kind = x.userData.kind;
  if (kind === 'unlit') return 'unlit';
  if (kind === 'outline') return 'outline';
  return null;
}

/** Chiave di compatibilita': tutto cio' che cambia lo stato di disegno o il modo in cui la mesh si deforma. */
function keyOf(m: THREE.SkinnedMesh, klass: Klass): string {
  const mat = m.material as THREE.Material & { color: THREE.Color };
  const morph = m.geometry.morphAttributes.position;
  const bones = m.skeleton.bones.map((b) => b.uuid).join(',');
  const inverses = m.skeleton.boneInverses.map((e) => e.elements.map(f).join(',')).join(';');
  return [
    klass,
    mat.side,
    mat.polygonOffset ? `${mat.polygonOffsetFactor}/${mat.polygonOffsetUnits}` : 'no',
    m.renderOrder,
    m.matrixWorld.elements.map(f).join(','),
    m.bindMode,
    m.bindMatrix.elements.map(f).join(','),
    bones,
    inverses,
    morph
      ? `m${Object.keys(m.morphTargetDictionary ?? {}).join(',')}${m.geometry.morphTargetsRelative}`
      : 'n',
    m.geometry.index ? 'i' : 'x',
  ].join('|');
}

/** Copia leggera della geometria con gli attributi del tipo, piu' il colore (e `aToon`) costanti della parte. */
function prepare(m: THREE.SkinnedMesh, klass: Klass): THREE.BufferGeometry | null {
  const g = m.geometry;
  const pos = g.getAttribute('position');
  const si = g.getAttribute('skinIndex');
  const sw = g.getAttribute('skinWeight');
  if (!pos || !si || !sw) return null;
  const n = pos.count;
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', pos);
  out.setAttribute('skinIndex', si);
  out.setAttribute('skinWeight', sw);
  if (klass === 'toon') {
    const normal = g.getAttribute('normal');
    if (!normal) return null;
    out.setAttribute('normal', normal);
  }
  if (g.index) out.setIndex(g.index);
  if (g.morphAttributes.position) {
    out.morphAttributes.position = g.morphAttributes.position;
    out.morphTargetsRelative = g.morphTargetsRelative;
    // le normali dei morph non sono esportate (export_morph_normal=False): se ci sono, si portano dietro
    if (g.morphAttributes.normal) out.morphAttributes.normal = g.morphAttributes.normal;
  }
  const mat = m.material as THREE.Material & { color: THREE.Color; userData: { toonUniforms?: ToonU } };
  const col = new Float32Array(n * 3);
  const c = mat.color;
  if (klass === 'toon') {
    const u = mat.userData.toonUniforms as ToonU;
    const toon = new Float32Array(n * 4);
    for (let i = 0; i < n; i++) {
      col[i * 3] = c.r;
      col[i * 3 + 1] = c.g;
      col[i * 3 + 2] = c.b;
      toon[i * 4] = u.uShade.value.x;
      toon[i * 4 + 1] = u.uShade.value.y;
      toon[i * 4 + 2] = u.uShade.value.z;
      toon[i * 4 + 3] = u.uThreshold.value;
    }
    out.setAttribute('aToon', new THREE.BufferAttribute(toon, 4));
  } else {
    for (let i = 0; i < n; i++) {
      col[i * 3] = c.r;
      col[i * 3 + 1] = c.g;
      col[i * 3 + 2] = c.b;
    }
  }
  out.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return out;
}

interface ToonU {
  uShade: { value: THREE.Vector3 };
  uThreshold: { value: number };
}

/**
 * Unisce le mesh skinnate compatibili di `root` (gia' con i materiali convertiti da `convertMaterials`).
 * Restituisce i materiali nuovi (da rilasciare) e i nomi dei nodi tolti, per ripulire le clip.
 */
export function mergeSkinnedByShader(root: THREE.Object3D): {
  created: THREE.Material[];
  /** Geometrie nuove (da rilasciare con `dispose()`: R3F non libera i `<primitive>`). */
  geometries: THREE.BufferGeometry[];
  stats: MergeStats;
} {
  root.updateMatrixWorld(true);
  const buckets = new Map<string, Bucket>();
  const order: string[] = [];
  let before = 0;
  root.traverse((o) => {
    const m = o as THREE.SkinnedMesh;
    if (!m.isSkinnedMesh) return;
    before++;
    const klass = classify(m);
    if (!klass) return;
    const key = keyOf(m, klass);
    let b = buckets.get(key);
    if (!b) {
      b = { klass, meshes: [], mat: m.material as THREE.Material };
      buckets.set(key, b);
      order.push(key);
    }
    b.meshes.push(m);
  });
  const created: THREE.Material[] = [];
  const geometries: THREE.BufferGeometry[] = [];
  for (const key of order) {
    const b = buckets.get(key) as Bucket;
    const first = b.meshes[0] as THREE.SkinnedMesh;
    if (b.meshes.length < 2) continue;
    const geos: THREE.BufferGeometry[] = [];
    for (const m of b.meshes) {
      const g = prepare(m, b.klass);
      if (!g) {
        geos.length = 0;
        break;
      }
      geos.push(g);
    }
    if (geos.length !== b.meshes.length) continue;
    const g = mergeGeometries(geos, false);
    if (!g) continue;
    const old = first.material as THREE.Material & {
      side: THREE.Side;
      polygonOffset: boolean;
      polygonOffsetFactor: number;
      polygonOffsetUnits: number;
    };
    let mat: THREE.Material;
    if (b.klass === 'toon') mat = createMergedToonMaterial(old.side);
    else
      mat = new THREE.MeshBasicMaterial({
        color: new THREE.Color(1, 1, 1),
        vertexColors: true,
        side: old.side,
        fog: false,
      });
    mat.polygonOffset = old.polygonOffset;
    mat.polygonOffsetFactor = old.polygonOffsetFactor;
    mat.polygonOffsetUnits = old.polygonOffsetUnits;
    mat.name = `merged_${b.klass}`;
    mat.userData = { kind: b.klass, merged: true };
    created.push(mat);
    geometries.push(g);
    const mesh = new THREE.SkinnedMesh(g, mat);
    mesh.name = first.name;
    mesh.renderOrder = first.renderOrder;
    mesh.frustumCulled = false;
    mesh.userData.merged = true;
    mesh.bindMode = first.bindMode;
    first.parent?.add(mesh);
    mesh.bind(first.skeleton, first.bindMatrix);
    const morph = first.geometry.morphAttributes.position;
    if (morph && first.morphTargetDictionary) {
      mesh.morphTargetDictionary = { ...first.morphTargetDictionary };
      mesh.morphTargetInfluences = new Array(morph.length).fill(0);
    }
    for (const m of b.meshes) {
      m.removeFromParent();
      // la geometria originale e' della cache di useGLTF (condivisa con gli altri cloni): non si rilascia
    }
    for (const x of geos) x.dispose();
  }
  // le parti non unite usano lo scheletro condiviso (stesse ossa e stesse inverse): uno solo da aggiornare per eroe
  let shared: THREE.Skeleton | null = null;
  let sharedKey = '';
  let after = 0;
  root.traverse((o) => {
    const m = o as THREE.SkinnedMesh;
    if (!m.isSkinnedMesh) return;
    after++;
    const k = m.skeleton.bones.map((b) => b.uuid).join(',');
    if (!shared) {
      shared = m.skeleton;
      sharedKey = k;
    } else if (m.skeleton !== shared && k === sharedKey) {
      const old = m.skeleton;
      m.bind(shared, m.bindMatrix);
      old.dispose();
    }
  });
  return { created, geometries, stats: { before, after } };
}

/** Toglie dalle clip le tracce che puntano a nodi spariti con l'unione (i morph delle parti fuse nella prima). */
export function pruneClips(clips: THREE.AnimationClip[], root: THREE.Object3D): THREE.AnimationClip[] {
  const names = new Set<string>();
  root.traverse((o) => {
    if (o.name) names.add(o.name);
  });
  return clips.map((c) => {
    const tracks = c.tracks.filter((t) => {
      const node = THREE.PropertyBinding.parseTrackName(t.name).nodeName;
      return !node || names.has(node) || names.has(THREE.PropertyBinding.sanitizeNodeName(node));
    });
    return tracks.length === c.tracks.length
      ? c
      : new THREE.AnimationClip(c.name, c.duration, tracks, c.blendMode);
  });
}
