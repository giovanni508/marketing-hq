import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

/**
 * Materiali del contratto 3D (assets/3d/README.md, v2).
 * Ogni materiale del GLB porta `extras.kind`:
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
  kind?: 'toon' | 'unlit' | 'screen' | 'additive' | 'outline';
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
}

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
uniform vec3 uRimColor;`,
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
vec3 outgoingLight = toonCol + totalEmissiveRadiance;`,
      );
  };
  // chiave di cache: la modifica del shader è la stessa per tutti i materiali toon
  mat.customProgramCacheKey = () => 'hq-toon-v2';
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
    toneMapped: false,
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
    toneMapped: false,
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
}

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
        break;
      }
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
          toneMapped: false,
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
        });
    }
    m.name = old.name;
    m.userData = { ...old.userData, converted: true };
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
    if (kind === 'outline') mesh.renderOrder = -1;
    // le mesh si scartano dal frustum culling solo se skinned (la bounding sphere della posa di riposo non basta)
    if ((mesh as THREE.SkinnedMesh).isSkinnedMesh) mesh.frustumCulled = false;
  }
  return { created, byName };
}

export function disposeAll(list: THREE.Material[]) {
  for (const m of list) m.dispose();
}

/**
 * Unisce le mesh statiche che condividono lo stesso materiale (una draw call per materiale invece di una per primitiva).
 * Si lasciano separate le mesh dei materiali elencati in `keep` (schermi, neon e FX per postazione, che l'app anima).
 * Le normali personalizzate si copiano così come sono.
 */
export function mergeStatic(root: THREE.Object3D, keep: (materialName: string) => boolean): number {
  root.updateMatrixWorld(true);
  const groups = new Map<string, { mat: THREE.Material; geos: THREE.BufferGeometry[]; order: number }>();
  const used: THREE.Mesh[] = [];
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh || (m as THREE.SkinnedMesh).isSkinnedMesh || Array.isArray(m.material)) return;
    if (keep(m.material.name) || m.morphTargetDictionary) return;
    const g = m.geometry.clone();
    g.applyMatrix4(m.matrixWorld);
    const sig = `${m.material.uuid}|${Object.keys(g.attributes).sort().join(',')}|${g.index ? 'i' : 'n'}`;
    const entry = groups.get(sig) ?? { mat: m.material, geos: [], order: m.renderOrder };
    entry.geos.push(g);
    groups.set(sig, entry);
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
    mesh.renderOrder = order;
    root.add(mesh);
    merged++;
  }
  return merged;
}
