import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

/**
 * Materiali del contratto 3D (assets/3d/README.md, v3 "eroi").
 * Ogni materiale del GLB porta `extras.kind`:
 *  - Caverna (`realistic: true`): `pbr`, `neon`, `lamp`, `glass`, `screen` restano `MeshStandardMaterial` (clonati dal
 *    loader, niente toon); `additive` come sotto. La lightmap e i parametri li imposta `applyCaveLighting`.
 *  - Personaggi: `glass` (visiera) e `hologram` (display da polso) sono `MeshBasicMaterial` trasparenti; `unlit` con
 *    `extras.glow` e' luce (esce dal toon e passa nel bloom).
 *  - `toon`: due toni con bordo netto. Il colore d'ombra è `extras.shade_hex` e la soglia `extras.toon_threshold` (N·L).
 *    Si parte da `MeshToonMaterial` (skinning, morph target, nebbia) e se ne sostituisce il blocco di illuminazione:
 *    nessuna luce di scena, quindi nessun costo per luce e nessun cambio di aspetto con il numero di luci.
 *    La luce "disegnata" dei personaggi è fissata rispetto alla camera (come `HQ_ToonLight` nei render); quella della Caverna
 *    è il sole di chiave della scena, in coordinate del mondo.
 *  - `unlit`: `MeshBasicMaterial` (occhi, bocca, neon).
 *  - `screen`: `MeshBasicMaterial` con la texture dell'app (canvas) o quella del GLB.
 *  - `additive`: coni di luce e foschia (`MeshBasicMaterial` additivo, alpha nel colore di vertice).
 *  - `outline`: contorno a guscio già nel GLB (`FrontSide`: il guscio è già invertito), non se ne aggiunge un secondo.
 * Le normali personalizzate del GLB non si ricalcolano mai.
 */

export interface MatExtras {
  kind?:
    | 'toon'
    | 'unlit'
    | 'screen'
    | 'additive'
    | 'outline'
    | 'pbr'
    | 'neon'
    | 'lamp'
    | 'glass'
    | 'hologram';
  /** `unlit` che emette luce: filo luminoso, lenti dei gadget, punta del pennello. */
  glow?: boolean;
  opacity?: number;
  base_hex?: string;
  shade_hex?: string;
  lit_hex?: string;
  toon_threshold?: number;
  intensity?: number;
  emission_strength?: number;
  texture?: string;
}

/** Direzione verso la luce di chiave per i personaggi, in spazio camera (alto a sinistra, davanti). */
export const CHARACTER_LIGHT = new THREE.Vector3(-0.35, 0.55, 0.76).normalize();
/** Sole di chiave della Caverna (report.json: rotazione 52°, 0°, -20°), in coordinate glTF. */
export const CAVE_LIGHT = new THREE.Vector3(-0.27, 0.62, 0.74).normalize();

export type LightSpace = 'camera' | 'world';

export interface ToonOptions {
  /** Colore della parte illuminata (con texture: bianco). */
  lit: THREE.ColorRepresentation;
  shade: THREE.ColorRepresentation;
  threshold?: number;
  space: LightSpace;
  map?: THREE.Texture | null;
  side?: THREE.Side;
  /** Bordo luminoso sottile (rim light) nella tinta del materiale. */
  rim?: number;
  /** Luce di bordo additiva (acqua) che stacca il personaggio dallo sfondo realistico; 0 = spenta. */
  rimGlow?: number;
}

/** Acqua del filo luminoso di Kai: stesso colore del rim nei render Blender. */
export const RIM_AQUA = new THREE.Color('#5CE6E0');

export function createToonMaterial(o: ToonOptions): THREE.MeshToonMaterial {
  const lit = new THREE.Color(o.lit);
  const shade = new THREE.Color(o.shade);
  // rapporto ombra/luce per canale (in spazio lineare): l'ombra segue anche la texture (capelli)
  const ratio = new THREE.Vector3(
    lit.r > 1e-4 ? Math.min(1, shade.r / lit.r) : 1,
    lit.g > 1e-4 ? Math.min(1, shade.g / lit.g) : 1,
    lit.b > 1e-4 ? Math.min(1, shade.b / lit.b) : 1,
  );
  const mat = new THREE.MeshToonMaterial({
    color: o.map ? new THREE.Color(1, 1, 1) : lit,
    map: o.map ?? null,
    side: o.side ?? THREE.FrontSide,
  });
  const uniforms = {
    uShade: { value: ratio },
    uThreshold: { value: o.threshold ?? 0 },
    uLight: { value: (o.space === 'world' ? CAVE_LIGHT : CHARACTER_LIGHT).clone() },
    uWorld: { value: o.space === 'world' ? 1 : 0 },
    uRim: { value: o.rim ?? 0.0 },
    uRimColor: { value: lit.clone().lerp(new THREE.Color(1, 1, 1), 0.35) },
    uRimGlow: { value: RIM_AQUA.clone().multiplyScalar(o.rimGlow ?? 0) },
  };
  mat.userData.toonUniforms = uniforms;
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
uniform vec3 uShade;
uniform float uThreshold;
uniform vec3 uLight;
uniform float uWorld;
uniform float uRim;
uniform vec3 uRimColor;
uniform vec3 uRimGlow;`,
      )
      .replace('#include <lights_fragment_begin>', '')
      .replace('#include <lights_fragment_maps>', '')
      .replace('#include <lights_fragment_end>', '')
      .replace(
        'vec3 outgoingLight = reflectedLight.directDiffuse + reflectedLight.indirectDiffuse + totalEmissiveRadiance;',
        `vec3 toonL = uWorld > 0.5 ? normalize((viewMatrix * vec4(uLight, 0.0)).xyz) : uLight;
float toonLit = step(uThreshold, dot(normal, toonL));
vec3 toonCol = diffuseColor.rgb * mix(uShade, vec3(1.0), toonLit);
float toonRim = step(0.72, 1.0 - saturate(dot(normal, normalize(vViewPosition))));
toonCol = mix(toonCol, uRimColor * diffuseColor.rgb * 1.15, toonRim * uRim * toonLit);
toonCol += uRimGlow * toonRim;
vec3 outgoingLight = toonCol + totalEmissiveRadiance;`,
      );
  };
  // chiave di cache: la modifica del shader è la stessa per tutti i materiali toon
  mat.customProgramCacheKey = () => 'hq-toon-v3';
  return mat;
}

/** Uniform condivise da tutti i materiali toon "uniti" (stessa luce disegnata, stesso rim): un solo oggetto, nessuna copia. */
const MERGED_TOON_UNIFORMS = {
  uLight: { value: CHARACTER_LIGHT.clone() },
  uRim: { value: 0.5 },
  uRimGlow: { value: RIM_AQUA.clone().multiplyScalar(0.32) },
};

/**
 * Toon con i parametri per vertice: stesso calcolo di `createToonMaterial` (luce di camera, soglia, rim, rim acqua), ma
 * il colore della parte illuminata e' nel colore di vertice (`color`, lineare), il rapporto ombra/luce e la soglia in
 * `aToon` (xyz = rapporto per canale, w = soglia N.L). Cosi' parti con colori diversi condividono un materiale e una
 * draw call. Il rim usa lo stesso colore dei materiali separati: `lit` schiarito del 35 %.
 */
export function createMergedToonMaterial(side: THREE.Side): THREE.MeshToonMaterial {
  const mat = new THREE.MeshToonMaterial({ color: new THREE.Color(1, 1, 1), vertexColors: true, side });
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, MERGED_TOON_UNIFORMS);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec4 aToon;\nvarying vec4 vToon;')
      .replace('#include <color_vertex>', '#include <color_vertex>\nvToon = aToon;');
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
varying vec4 vToon;
uniform vec3 uLight;
uniform float uRim;
uniform vec3 uRimGlow;`,
      )
      .replace('#include <lights_fragment_begin>', '')
      .replace('#include <lights_fragment_maps>', '')
      .replace('#include <lights_fragment_end>', '')
      .replace(
        'vec3 outgoingLight = reflectedLight.directDiffuse + reflectedLight.indirectDiffuse + totalEmissiveRadiance;',
        `float toonLit = step(vToon.w, dot(normal, uLight));
vec3 toonCol = diffuseColor.rgb * mix(vToon.rgb, vec3(1.0), toonLit);
float toonRim = step(0.72, 1.0 - saturate(dot(normal, normalize(vViewPosition))));
toonCol = mix(toonCol, mix(vColor.rgb, vec3(1.0), 0.35) * diffuseColor.rgb * 1.15, toonRim * uRim * toonLit);
toonCol += uRimGlow * toonRim;
vec3 outgoingLight = toonCol + totalEmissiveRadiance;`,
      );
  };
  mat.customProgramCacheKey = () => 'hq-toon-v3-vertex';
  return mat;
}

export function createUnlitMaterial(
  color: THREE.ColorRepresentation,
  opts: { map?: THREE.Texture | null; polygonOffsetUnits?: number; side?: THREE.Side } = {},
): THREE.MeshBasicMaterial {
  const m = new THREE.MeshBasicMaterial({
    color,
    map: opts.map ?? null,
    side: opts.side ?? THREE.DoubleSide,
    fog: false,
  });
  if (opts.polygonOffsetUnits) {
    m.polygonOffset = true;
    m.polygonOffsetFactor = opts.polygonOffsetUnits;
    m.polygonOffsetUnits = opts.polygonOffsetUnits;
  }
  return m;
}

export function createAdditiveMaterial(color: THREE.ColorRepresentation, intensity: number) {
  return new THREE.MeshBasicMaterial({
    color,
    vertexColors: true,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
    opacity: intensity,
    fog: false,
  });
}

/**
 * Ordine di sovrapposizione delle patch del volto (appoggiate alla testa a 1-10 mm):
 * più è negativo, più il materiale vince nel depth test.
 */
const FACE_LAYER: Record<string, number> = {
  kai_skin: -1,
  kai_face_sclera: -1,
  kai_face_blush: -1,
  kai_face_hair_shadow: -1,
  kai_face_blush_line: -2,
  kai_face_iris: -2,
  kai_face_nose: -2,
  kai_face_mouth: -2,
  kai_face_iris_top: -3,
  kai_face_iris_glow: -3,
  kai_face_brow: -3,
  kai_face_tongue: -3,
  kai_face_pupil: -4,
  kai_face_lash: -4,
  kai_face_hl: -5,
};

export interface ConvertedMaterials {
  /** Tutti i materiali creati (da rilasciare). */
  created: THREE.Material[];
  /** Per nome del materiale originale. */
  byName: Map<string, THREE.Material>;
}

interface ConvertOptions {
  space: LightSpace;
  /** Per i personaggi: patch del volto con `polygonOffset`. */
  faceOffsets?: boolean;
  /** Per la Caverna v3: i materiali PBR del GLB restano standard (niente toon). */
  realistic?: boolean;
}

/** Quanto si moltiplica il colore dei materiali `glow` perche' superino la soglia del bloom (> 1 in HDR). */
const GLOW_BOOST = 2.4;
/** Intensita' del rim acqua dei personaggi sul fondo realistico. */
const RIM_GLOW = 0.32;

const srgb = (hex: string | undefined, fallback: THREE.Color) =>
  hex ? new THREE.Color(hex) : fallback.clone();

/**
 * Sostituisce i materiali standard del GLB con quelli del contratto. Si raccolgono prima le mesh:
 * i materiali originali restano alla cache di `useGLTF` e non si rilasciano.
 */
export function convertMaterials(root: THREE.Object3D, opts: ConvertOptions): ConvertedMaterials {
  const created: THREE.Material[] = [];
  const byName = new Map<string, THREE.Material>();
  const cache = new Map<THREE.Material, THREE.Material>();
  const meshes: THREE.Mesh[] = [];
  root.traverse((o) => {
    if ((o as THREE.Mesh).isMesh) meshes.push(o as THREE.Mesh);
  });
  const convert = (old: THREE.MeshStandardMaterial): THREE.Material => {
    const hit = cache.get(old);
    if (hit) return hit;
    const x = (old.userData ?? {}) as MatExtras;
    let m: THREE.Material;
    if (opts.realistic && x.kind !== 'additive') {
      // Caverna: il materiale del loader e' gia' PBR; si clona per poterlo regolare senza toccare la cache di useGLTF
      m = old.clone();
      m.name = old.name;
      m.userData = { ...old.userData, converted: true };
      cache.set(old, m);
      created.push(m);
      byName.set(old.name, m);
      return m;
    }
    switch (x.kind) {
      case 'toon': {
        const lit = srgb(x.lit_hex ?? x.base_hex, old.color);
        const shade = srgb(x.shade_hex, lit.clone().multiplyScalar(0.7));
        m = createToonMaterial({
          lit,
          shade,
          threshold: x.toon_threshold ?? 0,
          space: opts.space,
          map: old.map,
          side: old.side,
          rim: opts.space === 'camera' ? 0.5 : 0,
          rimGlow: opts.space === 'camera' ? RIM_GLOW : 0,
        });
        if (opts.faceOffsets && old.name in FACE_LAYER) {
          m.polygonOffset = true;
          m.polygonOffsetFactor = FACE_LAYER[old.name] ?? -1;
          m.polygonOffsetUnits = FACE_LAYER[old.name] ?? -1;
        }
        break;
      }
      case 'unlit': {
        const layer = opts.faceOffsets ? (FACE_LAYER[old.name] ?? -2) : 0;
        m = createUnlitMaterial(old.color, { map: old.map, polygonOffsetUnits: layer });
        if (x.glow) (m as THREE.MeshBasicMaterial).color.multiplyScalar(GLOW_BOOST);
        break;
      }
      case 'glass': {
        // visiera: lente trasparente che lascia vedere gli occhi
        m = new THREE.MeshBasicMaterial({
          color: old.color,
          transparent: true,
          opacity: x.opacity ?? 0.4,
          depthWrite: false,
          side: THREE.FrontSide,
        });
        if (x.glow) (m as THREE.MeshBasicMaterial).color.multiplyScalar(GLOW_BOOST);
        break;
      }
      case 'hologram':
        // display da polso: la `map` del GLB (storyboard su nero) in somma alla scena; l'app puo' sostituirla
        m = new THREE.MeshBasicMaterial({
          color: new THREE.Color(1.5, 1.5, 1.5),
          map: old.map ?? old.emissiveMap,
          transparent: true,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          side: THREE.DoubleSide,
        });
        break;
      case 'screen':
        m = createUnlitMaterial(new THREE.Color(1, 1, 1), { map: old.map ?? old.emissiveMap });
        if (!(old.map ?? old.emissiveMap)) (m as THREE.MeshBasicMaterial).color.copy(old.color);
        break;
      case 'additive':
        m = createAdditiveMaterial(old.color, x.intensity ?? 0.5);
        break;
      case 'outline':
        // il guscio nel GLB ha già il verso dei triangoli invertito: in three si disegna con FrontSide
        // (con BackSide il contorno copre il personaggio; verificato a schermo)
        m = new THREE.MeshBasicMaterial({
          color: srgb(x.base_hex, old.color),
          side: THREE.FrontSide,
          fog: false,
        });
        break;
      default:
        m = createToonMaterial({
          lit: old.color,
          shade: old.color.clone().multiplyScalar(0.7),
          space: opts.space,
          map: old.map,
          side: old.side,
          rimGlow: opts.space === 'camera' ? RIM_GLOW : 0,
        });
    }
    m.name = old.name;
    m.userData = { ...old.userData, ...m.userData, converted: true };
    cache.set(old, m);
    created.push(m);
    byName.set(old.name, m);
    return m;
  };
  for (const mesh of meshes) {
    const olds = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    const next = olds.map((o) => convert(o as THREE.MeshStandardMaterial));
    mesh.material = Array.isArray(mesh.material) ? next : (next[0] as THREE.Material);
    const kind = (olds[0]?.userData as MatExtras | undefined)?.kind;
    if (kind === 'additive') mesh.renderOrder = 10;
    if (kind === 'hologram') mesh.renderOrder = 9;
    if (kind === 'glass') mesh.renderOrder = 5;
    if (kind === 'outline') mesh.renderOrder = -1;
    // le mesh si scartano dal frustum culling solo se skinned (la bounding sphere della posa di riposo non basta)
    if ((mesh as THREE.SkinnedMesh).isSkinnedMesh) mesh.frustumCulled = false;
  }
  return { created, byName };
}

export function disposeAll(list: THREE.Material[]) {
  for (const m of list) m.dispose();
}

/** Estrae da una geometria indicizzata i triangoli di un gruppo, riportando solo i vertici usati. */
function subGeometry(geo: THREE.BufferGeometry, start: number, count: number): THREE.BufferGeometry | null {
  const index = geo.index;
  if (!index) return null;
  const remap = new Map<number, number>();
  const ids: number[] = [];
  const idx = new Uint32Array(count);
  for (let i = 0; i < count; i++) {
    const v = index.getX(start + i);
    let r = remap.get(v);
    if (r === undefined) {
      r = ids.length;
      remap.set(v, r);
      ids.push(v);
    }
    idx[i] = r;
  }
  const out = new THREE.BufferGeometry();
  for (const [name, attr] of Object.entries(geo.attributes)) {
    const a = attr as THREE.BufferAttribute;
    const size = a.itemSize;
    const Ctor = a.array.constructor as new (n: number) => ArrayLike<number> & { [i: number]: number };
    const arr = new Ctor(ids.length * size);
    for (let i = 0; i < ids.length; i++) {
      const id = ids[i] as number;
      for (let c = 0; c < size; c++) arr[i * size + c] = a.getComponent(id, c);
    }
    out.setAttribute(name, new THREE.BufferAttribute(arr as never, size, a.normalized));
  }
  out.setIndex(new THREE.BufferAttribute(idx, 1));
  return out;
}

/**
 * Unisce in una sola mesh tutte le parti statiche che condividono lo stesso materiale, anche quelle che nel GLB sono
 * primitive di mesh multi-materiale (la Caverna v3 e' fatta cosi': ~400 primitive diventano ~110 draw call).
 * Le geometrie si portano in coordinate del mondo; schermi, neon ed FX hanno materiali propri, quindi restano mesh
 * distinte e l'app puo' ancora animarle. Le normali e le UV (anche la seconda, della lightmap) si copiano cosi' come sono.
 */
export function mergeByMaterial(root: THREE.Object3D): number {
  root.updateMatrixWorld(true);
  const groups = new Map<string, { mat: THREE.Material; geos: THREE.BufferGeometry[]; order: number }>();
  const used: THREE.Mesh[] = [];
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh || (m as THREE.SkinnedMesh).isSkinnedMesh || m.morphTargetDictionary) return;
    const geo = m.geometry;
    const mats = Array.isArray(m.material) ? m.material : [m.material];
    const parts = Array.isArray(m.material)
      ? geo.groups
      : [{ start: 0, count: geo.index ? geo.index.count : 0, materialIndex: 0 }];
    if (!geo.index) return;
    for (const part of parts) {
      const mat = mats[part.materialIndex ?? 0];
      if (!mat) continue;
      const g = subGeometry(geo, part.start, part.count);
      if (!g) continue;
      g.applyMatrix4(m.matrixWorld);
      const sig = `${mat.uuid}|${Object.keys(g.attributes).sort().join(',')}`;
      const entry = groups.get(sig) ?? { mat, geos: [], order: m.renderOrder };
      entry.geos.push(g);
      groups.set(sig, entry);
    }
    used.push(m);
  });
  for (const m of used) m.removeFromParent();
  let merged = 0;
  for (const [sig, { mat, geos, order }] of groups) {
    const g = mergeGeometries(geos, false);
    for (const x of geos) x.dispose();
    if (!g) continue;
    const mesh = new THREE.Mesh(g, mat);
    mesh.name = `merged_${sig.split('|')[0]?.slice(0, 6)}_${mat.name}`;
    const kind = (mat.userData as MatExtras | undefined)?.kind;
    mesh.renderOrder = kind === 'additive' ? 10 : kind === 'hologram' ? 9 : kind === 'glass' ? 5 : order;
    root.add(mesh);
    merged++;
  }
  return merged;
}
