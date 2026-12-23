import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { EMOTES, whipMove } from './game.ts';
import { agentSlugs, boneNames, rigOf } from './glb-fixture.ts';
import { faceAt, MOVES, type MoveId, RUN, WALK } from './moves.ts';
import { bakeMove, COMMON_BONES, newSolved, resetPose, restPose, SOLE, solePoint, solvePose } from './rig.ts';

const slugs = agentSlugs();
const ids = Object.keys(MOVES) as MoveId[];
/** Passo e corsa si ripetono; il salto del bancone comincia e finisce fermo come le altre. */
const LOOPS: MoveId[] = ['cammina', 'corre'];
const once = ids.filter((id) => !LOOPS.includes(id));
/** Chi tiene qualcosa in mano, chi ha il mantello, chi non ha niente: bastano per i controlli lenti. */
const sample = ['tony-stark', 'alfred', 'charles-xavier', 'wanda-maximoff', 'nick-fury'];

describe('mosse di gioco', () => {
  it('i 19 personaggi hanno tutte le ossa che le mosse usano', () => {
    expect(slugs).toHaveLength(19);
    for (const slug of slugs) {
      const names = boneNames(slug);
      for (const b of COMMON_BONES) expect(names, `${slug}: ${b}`).toContain(b);
    }
  });

  it('ogni mossa offerta e ogni reazione alla frusta esistono davvero', () => {
    for (const e of EMOTES) expect(MOVES[e.id], e.id).toBeDefined();
    for (let n = 1; n < 12; n++) expect(MOVES[whipMove(n)], String(n)).toBeDefined();
    expect(new Set(EMOTES.map((e) => e.label)).size).toBe(EMOTES.length);
  });

  it('per tutti e 19 le clip cominciano e finiscono nella posa di riposo', () => {
    for (const slug of slugs) {
      const rig = rigOf(slug);
      const start = new Map(rig.bones.map((b) => [b.node, b.start]));
      for (const id of slug === 'tony-stark' ? once : (['saluto', 'capriola', 'sobbalzo'] as MoveId[])) {
        const { clip } = bakeMove(rig, id, MOVES[id]);
        for (const t of clip.tracks) {
          const dot = t.name.lastIndexOf('.');
          const s = start.get(t.name.slice(0, dot));
          if (!s) throw new Error(t.name);
          const n = t.getValueSize();
          for (const at of [0, t.values.length - n]) {
            const v = Array.from(t.values.slice(at, at + n));
            if (n === 4) {
              const q = new THREE.Quaternion().fromArray(v);
              expect(q.length(), `${slug} ${id} ${t.name}`).toBeCloseTo(1, 3);
              expect(q.angleTo(s.q), `${slug} ${id} ${t.name}`).toBeLessThan(0.05);
            } else if (t.name.endsWith('position'))
              expect(
                new THREE.Vector3().fromArray(v).distanceTo(s.t),
                `${slug} ${id} ${t.name}`,
              ).toBeLessThan(0.015);
          }
        }
      }
    }
  });

  it('i piedi non affondano nel pavimento e i valori sono sempre numeri', () => {
    for (const slug of sample) {
      const rig = rigOf(slug);
      for (const id of ids) {
        const { clip, soles } = bakeMove(rig, id, MOVES[id]);
        expect(Math.min(...soles), `${slug} ${id}`).toBeGreaterThan(-0.015);
        for (const t of clip.tracks) expect(t.values.every(Number.isFinite), `${id} ${t.name}`).toBe(true);
      }
    }
  });

  it('nel salto mortale il bacino fa un giro intero all’indietro, in aria', () => {
    const rig = rigOf('tony-stark');
    const { clip, soles } = bakeMove(rig, 'capriola', MOVES.capriola);
    const hips = clip.tracks.find((t) => t.name === `${rig.bones[rig.at.hips]?.node}.quaternion`);
    if (!hips) throw new Error('manca il bacino');
    let turned = 0;
    const q = (f: number) =>
      new THREE.Quaternion(
        ...(Array.from(hips.values.slice(f * 4, f * 4 + 4)) as [number, number, number, number]),
      );
    for (let f = 1; f < hips.times.length; f++) turned += q(f - 1).angleTo(q(f));
    expect(turned).toBeGreaterThan(Math.PI * 2 * 0.95);
    // a testa in giù i piedi sono ben sopra al pavimento
    expect(Math.max(...soles)).toBeGreaterThan(0.6);
  });

  it('camminando il piede appoggiato resta fermo a terra: il passo è lungo quanto la strada', () => {
    const gaits = [
      ['cammina', WALK],
      ['corre', RUN],
    ] as const;
    for (const [slug, id, gait] of sample.flatMap((who) => gaits.map(([id, g]) => [who, id, g] as const))) {
      const rig = rigOf(slug);
      const speed = gait.meters / gait.seconds;
      const dt = 1 / 120;
      const pose = restPose();
      const s = newSolved(rig);
      const at = new THREE.Vector3();
      const last = new Map<string, THREE.Vector3>();
      let grounded = 0;
      let slip = 0;
      let gap = 0;
      for (let t = 0; t < gait.seconds; t += dt) {
        resetPose(pose);
        MOVES[id].pose(pose, t);
        solvePose(rig, pose, s);
        for (const side of ['L', 'R'] as const) {
          // conta solo il piede che porta il peso: quello in volo sfiora terra ma deve correre avanti
          const carrying = (t / gait.seconds + (side === 'L' ? 0 : 0.5)) % 1 < gait.stance;
          let low = Number.POSITIVE_INFINITY;
          for (const part of ['heel', 'toe'] as const) {
            solePoint(rig, s, side, SOLE[part], at);
            low = Math.min(low, at.y);
            // nel mondo: il personaggio intanto è andato avanti
            at.z += speed * t;
            const key = side + part;
            const prev = last.get(key);
            if (carrying && prev && prev.y < 0.004 && at.y < 0.004) {
              grounded++;
              slip = Math.max(slip, Math.hypot(at.x - prev.x, at.z - prev.z) / dt);
            }
            if (carrying && at.y < 0.004) last.set(key, at.clone());
            else last.delete(key);
          }
          if (carrying) gap = Math.max(gap, Math.abs(low));
        }
      }
      expect(grounded, id).toBeGreaterThan(10);
      expect(slip / speed, `${slug} ${id}: ${slip.toFixed(3)} m/s`).toBeLessThan(0.05);
      // e chi porta il peso tocca davvero il pavimento
      expect(gap, `${slug} ${id}: ${gap.toFixed(3)} m`).toBeLessThan(0.012);
    }
  });

  it('le espressioni restano tra 0 e 1', () => {
    for (const id of ids)
      for (let t = 0; t <= MOVES[id].seconds; t += 0.05) {
        const f: Record<string, number> = {};
        faceAt(MOVES[id], t, f);
        for (const [k, v] of Object.entries(f)) expect(v >= 0 && v <= 1.0001, `${id} ${k} ${v}`).toBe(true);
      }
  });
});
