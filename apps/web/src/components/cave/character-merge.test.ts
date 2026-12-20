import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { mergeSkinnedByShader, pruneClips } from './character-merge';
import { createToonMaterial } from './toon';

interface Opts {
  offset?: number;
  side?: THREE.Side;
  morph?: boolean;
  weightBone?: number;
}

function part(name: string, color: string, skeleton: THREE.Skeleton, parent: THREE.Object3D, o: Opts = {}) {
  const g = new THREE.BoxGeometry(1, 1, 1);
  const n = g.getAttribute('position').count;
  g.setAttribute(
    'skinIndex',
    new THREE.Uint16BufferAttribute(new Uint16Array(n * 4).fill(o.weightBone ?? 0), 4),
  );
  g.setAttribute('skinWeight', new THREE.Float32BufferAttribute(new Float32Array(n * 4).fill(0.25), 4));
  if (o.morph) {
    g.morphAttributes.position = [new THREE.Float32BufferAttribute(new Float32Array(n * 3), 3)];
  }
  const mat = createToonMaterial({ lit: color, shade: '#000000', space: 'camera', side: o.side });
  if (o.offset) {
    mat.polygonOffset = true;
    mat.polygonOffsetFactor = o.offset;
    mat.polygonOffsetUnits = o.offset;
  }
  mat.userData = { kind: 'toon', toonUniforms: mat.userData.toonUniforms };
  const m = new THREE.SkinnedMesh(g, mat);
  m.name = name;
  if (o.morph) {
    m.morphTargetDictionary = { blink: 0 };
    m.morphTargetInfluences = [0];
  }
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
    expect(r.geometries).toHaveLength(1);
  });

  const rig = () => {
    const root = new THREE.Group();
    const b0 = new THREE.Bone();
    const b1 = new THREE.Bone();
    root.add(b0, b1);
    return { root, skeleton: new THREE.Skeleton([b0, b1]) };
  };
  const skinned = (root: THREE.Object3D) => {
    const l: THREE.SkinnedMesh[] = [];
    root.traverse((o) => {
      if ((o as THREE.SkinnedMesh).isSkinnedMesh) l.push(o as THREE.SkinnedMesh);
    });
    return l;
  };

  it('non unisce parti con polygonOffset o side diversi', () => {
    const { root, skeleton } = rig();
    part('a', '#ff0000', skeleton, root);
    part('b', '#ff0000', skeleton, root);
    part('c', '#ff0000', skeleton, root, { offset: -2 });
    part('d', '#ff0000', skeleton, root, { side: THREE.DoubleSide });
    expect(mergeSkinnedByShader(root).stats).toEqual({ before: 4, after: 3 });
  });

  it("non unisce parti con scheletri diversi, ma le lega allo scheletro condiviso quando e' lo stesso", () => {
    const { root, skeleton } = rig();
    const other = new THREE.Bone();
    root.add(other);
    part('a', '#ff0000', skeleton, root);
    part('b', '#ff0000', new THREE.Skeleton([other]), root);
    expect(mergeSkinnedByShader(root).stats).toEqual({ before: 2, after: 2 });
  });

  it('unisce il viso con morph: dizionario, influenze e geometrie da rilasciare', () => {
    const { root, skeleton } = rig();
    part('f1', '#ff0000', skeleton, root, { morph: true });
    part('f2', '#00ff00', skeleton, root, { morph: true });
    const r = mergeSkinnedByShader(root);
    const [face] = skinned(root);
    expect(face?.name).toBe('f1');
    expect(face?.morphTargetDictionary).toEqual({ blink: 0 });
    expect(face?.morphTargetInfluences).toEqual([0]);
    expect(face?.geometry.morphAttributes.position?.[0]?.count).toBe(48);
    expect(r.geometries).toEqual([face?.geometry]);
  });

  it('conserva skinIndex e skinWeight di ogni parte', () => {
    const { root, skeleton } = rig();
    part('a', '#ff0000', skeleton, root, { weightBone: 0 });
    part('b', '#00ff00', skeleton, root, { weightBone: 1 });
    mergeSkinnedByShader(root);
    const g = skinned(root)[0]?.geometry as THREE.BufferGeometry;
    expect(g.getAttribute('skinIndex').getX(0)).toBe(0);
    expect(g.getAttribute('skinIndex').getX(24)).toBe(1);
    expect(g.getAttribute('skinWeight').getX(30)).toBeCloseTo(0.25);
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
