import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';
import stationMap from '../../../data/generated/stations.json' with { type: 'json' };
import { type BoneSource, buildRig, type Rig } from './rig';
import type { Home } from './strolls';

/** Solo per le prove: legge dai GLB veri lo scheletro, la posa di partenza e le postazioni (niente mesh, niente Draco). */
const MODELS = fileURLToPath(new URL('../../../../public/models/', import.meta.url));
interface Node {
  name?: string;
  mesh?: number;
  children?: number[];
  translation?: number[];
  rotation?: number[];
  scale?: number[];
}
interface Gltf {
  nodes: Node[];
  scenes: { nodes: number[] }[];
  skins?: { joints: number[] }[];
  animations?: {
    name: string;
    channels: { sampler: number; target: { node: number; path: string } }[];
    samplers: { output: number }[];
  }[];
  accessors: { bufferView: number; byteOffset?: number; type: string }[];
  bufferViews: { byteOffset?: number }[];
}
function read(file: string): { json: Gltf; bin: Buffer } {
  const b = readFileSync(MODELS + file);
  const n = b.readUInt32LE(12);
  return { json: JSON.parse(b.subarray(20, 20 + n).toString('utf8')) as Gltf, bin: b.subarray(28 + n) };
}
const v3 = (a: number[] | undefined, d: number) =>
  new THREE.Vector3(...((a ?? [d, d, d]) as [number, number, number]));
const v4 = (a: number[] | undefined) =>
  new THREE.Quaternion(...((a ?? [0, 0, 0, 1]) as [number, number, number, number]));

export const agentSlugs = (): string[] =>
  readdirSync(`${MODELS}agents`)
    .filter((f) => f.endsWith('.glb'))
    .map((f) => f.slice(0, -4));

export function boneNames(slug: string): string[] {
  const { json } = read(`agents/${slug}.glb`);
  return (json.skins?.[0]?.joints ?? []).map((i) => json.nodes[i]?.name ?? '');
}

export function rigOf(slug: string): Rig {
  const { json, bin } = read(`agents/${slug}.glb`);
  const joints = new Set(json.skins?.[0]?.joints);
  const idle = json.animations?.find((a) => a.name === 'idle');
  const first = new Map<string, number[]>();
  for (const c of idle?.channels ?? []) {
    const acc = json.accessors[idle?.samplers[c.sampler]?.output ?? -1];
    if (!acc) continue;
    const n = acc.type === 'VEC4' ? 4 : 3;
    const at = (json.bufferViews[acc.bufferView]?.byteOffset ?? 0) + (acc.byteOffset ?? 0);
    first.set(
      `${c.target.node}.${c.target.path}`,
      Array.from({ length: n }, (_, i) => bin.readFloatLE(at + i * 4)),
    );
  }
  const list: BoneSource[] = [];
  const visit = (i: number, parent: number) => {
    const n = json.nodes[i] as Node;
    let me = parent;
    if (joints.has(i)) {
      me = list.length;
      list.push({
        name: n.name ?? '',
        node: n.name ?? '',
        parent,
        bind: { t: v3(n.translation, 0), q: v4(n.rotation), s: v3(n.scale, 1) },
        start: {
          t: v3(first.get(`${i}.translation`) ?? n.translation, 0),
          q: v4(first.get(`${i}.rotation`) ?? n.rotation),
          s: v3(first.get(`${i}.scale`) ?? n.scale, 1),
        },
      });
    }
    for (const c of n.children ?? []) visit(c, me);
  };
  for (const i of json.scenes[0]?.nodes ?? []) visit(i, -1);
  return buildRig(list);
}

/** Le 19 postazioni, dalle ancore della Caverna. */
export function realHomes(): Home[] {
  const { json } = read('cave.glb');
  const at = new Map<string, THREE.Matrix4>();
  const visit = (i: number, up: THREE.Matrix4) => {
    const n = json.nodes[i] as Node;
    const m = up
      .clone()
      .multiply(new THREE.Matrix4().compose(v3(n.translation, 0), v4(n.rotation), v3(n.scale, 1)));
    if (n.name) at.set(n.name, m);
    for (const c of n.children ?? []) visit(c, m);
  };
  for (const i of json.scenes[0]?.nodes ?? []) visit(i, new THREE.Matrix4());
  return Object.entries(stationMap as Record<string, { n: string }>).map(([slug, s]) => {
    const m = at.get(`anchor_station_${s.n}`);
    if (!m) throw new Error(`manca l'ancora ${s.n}`);
    const p = new THREE.Vector3().setFromMatrixPosition(m);
    const f = new THREE.Vector3(0, 0, 1).transformDirection(m).setY(0).normalize();
    return { slug, x: p.x, z: p.z, y: p.y, fx: f.x, fz: f.z };
  });
}
