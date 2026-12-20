import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { mergeSkinnedByShader, pruneClips } from './character-merge';
import { createToonMaterial } from './toon';

function part(name: string, color: string, skeleton: THREE.Skeleton, parent: THREE.Object3D) {
  const g = new THREE.BoxGeometry(1, 1, 1);
  const n = g.getAttribute('position').count;
  g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(new Uint16Array(n * 4), 4));
  g.setAttribute('skinWeight', new THREE.Float32BufferAttribute(new Float32Array(n * 4).fill(0.25), 4));
  const mat = createToonMaterial({ lit: color, shade: '#000000', space: 'camera' });
  mat.userData = { kind: 'toon', toonUniforms: mat.userData.toonUniforms };
  const m = new THREE.SkinnedMesh(g, mat);
  m.name = name;
  parent.add(m);
  m.bind(skeleton);
  return m;
}

describe('mergeSkinnedByShader', () => {
  it('unisce le parti toon con colori diversi in una mesh e conserva i pesi', () => {
    const root = new THREE.Group();
    const bone = new THREE.Bone();
    root.add(bone);
    const skeleton = new THREE.Skeleton([bone]);
    const a = new THREE.Group();
    const b = new THREE.Group();
    root.add(a, b);
    part('a', '#ff0000', skeleton, a);
    part('b', '#00ff00', skeleton, b);
    const r = mergeSkinnedByShader(root);
    expect(r.stats).toEqual({ before: 2, after: 1 });
    const merged: THREE.SkinnedMesh[] = [];
    root.traverse((o) => {
      if ((o as THREE.SkinnedMesh).isSkinnedMesh) merged.push(o as THREE.SkinnedMesh);
    });
    expect(merged).toHaveLength(1);
    const g = merged[0]?.geometry as THREE.BufferGeometry;
    expect(g.getAttribute('position').count).toBe(48);
    expect(g.getAttribute('color').getX(0)).toBeCloseTo(1);
    expect(g.getAttribute('color').getY(47)).toBeCloseTo(1);
    expect(g.getAttribute('aToon').itemSize).toBe(4);
    expect(r.removedNames.has('b')).toBe(true);
  });

  it('pruneClips toglie le tracce dei nodi spariti', () => {
    const root = new THREE.Group();
    const m = new THREE.Object3D();
    m.name = 'kept';
    root.add(m);
    const clip = new THREE.AnimationClip('x', 1, [
      new THREE.NumberKeyframeTrack('kept.position[x]', [0, 1], [0, 1]),
      new THREE.NumberKeyframeTrack('gone.position[x]', [0, 1], [0, 1]),
    ]);
    expect(pruneClips([clip], root)[0]?.tracks).toHaveLength(1);
  });
});
