import type * as THREE from 'three';
import { MOVES, type MoveId } from './moves';
import { bakeMove, type Rig, rigFromScene } from './rig';

/**
 * Le clip di gioco di un modello: si calcolano la prima volta che servono (pochi millisecondi) e poi restano, in comune
 * a tutte le copie dello stesso GLB. La chiave è la scena in cache di `useGLTF`: sparita lei, spariscono anche loro.
 */
const cache = new WeakMap<THREE.Object3D, { rig: Rig; clips: Map<MoveId, THREE.AnimationClip> }>();

export function moveClip(
  scene: THREE.Object3D,
  idle: THREE.AnimationClip | undefined,
  id: MoveId,
): THREE.AnimationClip | null {
  if (!idle) return null;
  let e = cache.get(scene);
  if (!e) {
    e = { rig: rigFromScene(scene, idle), clips: new Map() };
    cache.set(scene, e);
  }
  let clip = e.clips.get(id);
  if (!clip) {
    clip = bakeMove(e.rig, id, MOVES[id]).clip;
    e.clips.set(id, clip);
  }
  return clip;
}
