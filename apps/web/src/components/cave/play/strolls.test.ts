import { describe, expect, it } from 'vitest';
import { BODY, clearance, findPath, isFree, pathLength, pointAt } from './floor.ts';
import { realHomes } from './glb-fixture.ts';
import type { Motion } from './motion.ts';
import { callOnStage, createStrolls, isAway, type StrollInput, stepStrolls } from './strolls.ts';

const homes = realHomes();
const lucky = (seed: number) => {
  let s = seed;
  return () => {
    s = (s * 16807) % 2147483647;
    return s / 2147483647;
  };
};
const DT = 1 / 60;

function sim(seed: number, over: Partial<StrollInput> = {}) {
  const motions = new Map<string, Motion>();
  const world = createStrolls(homes, (slug) => {
    const m: Motion = { mode: 'home', time: 0 };
    motions.set(slug, m);
    return m;
  });
  const playing = new Map<string, number>();
  const acts: { slug: string; move: string; mate: string | null; at: number }[] = [];
  let now = 0;
  const input: StrollInput = {
    idle: () => true,
    playing: (s) => (playing.get(s) ?? 0) > now,
    held: null,
    max: 4,
    act: (slug, move, mate) => {
      playing.set(slug, now + 2.5);
      acts.push({ slug, move, mate, at: now });
    },
    random: lucky(seed),
    ...over,
  };
  const run = (seconds: number, each?: () => void) => {
    for (let i = 0; i < seconds * 60; i++) {
      now += DT;
      stepStrolls(world, DT, input);
      each?.();
    }
  };
  return { world, input, run, acts, now: () => now };
}

describe('percorsi sul pavimento', () => {
  it('una strada tra due punti liberi qualsiasi non attraversa pedana, banconi e arredi', () => {
    const rnd = lucky(7);
    const free = () => {
      for (;;) {
        const p = { x: rnd() * 14 - 7, z: rnd() * 16 - 7 };
        if (isFree(p)) return p;
      }
    };
    let longest = 0;
    for (let i = 0; i < 150; i++) {
      const a = free();
      const b = free();
      const path = findPath(a, b);
      expect(path, `da ${JSON.stringify(a)} a ${JSON.stringify(b)}`).not.toBeNull();
      const len = pathLength(path ?? []);
      longest = Math.max(longest, len);
      for (let s = 0; s <= len; s += 0.05) expect(clearance(pointAt(path ?? [], s))).toBeGreaterThan(BODY);
      expect(pointAt(path ?? [], len).x).toBeCloseTo(b.x, 5);
    }
    // girando intorno alla pedana, non in cerchio per la stanza
    expect(longest).toBeLessThan(20);
  });

  it('davanti a ogni postazione, oltre il bancone, c’è posto per atterrare', () => {
    expect(homes).toHaveLength(19);
    for (const w of createStrolls(homes, () => ({ mode: 'home', time: 0 })).walkers)
      expect(clearance(w.gate), w.slug).toBeGreaterThan(BODY);
  });
});

describe('passeggiate', () => {
  it.each([11, 42, 99])(
    'venti minuti senza attraversare niente e nessuno (seme %i)',
    { timeout: 30_000 },
    (seed) => {
      const { world, run, acts } = sim(seed);
      let most = 0;
      let closest = 9;
      let tight = 9;
      let stuck = 0;
      const trips = new Set<string>();
      run(1200, () => {
        const out = world.walkers.filter(isAway);
        most = Math.max(most, out.length);
        for (const w of out) {
          trips.add(w.slug);
          if (w.phase === 'walk' || w.phase === 'stand') tight = Math.min(tight, clearance(w));
          stuck = Math.max(stuck, w.waiting);
          for (const o of out) if (o !== w) closest = Math.min(closest, Math.hypot(o.x - w.x, o.z - w.z));
        }
      });
      expect(most).toBeLessThanOrEqual(4);
      expect(most).toBeGreaterThan(1);
      expect(trips.size).toBeGreaterThan(12);
      expect(tight).toBeGreaterThan(BODY);
      expect(closest).toBeGreaterThan(0.5);
      expect(stuck).toBeLessThan(12);
      // qualcuno si è incontrato e si è salutato, sempre in due
      const pairs = acts.filter((a) => a.mate);
      expect(pairs.length).toBeGreaterThan(2);
      for (const a of pairs)
        expect(acts.some((b) => b.slug === a.mate && b.move === a.move && b.at === a.at)).toBe(true);
    },
  );

  it('i piedi non pattinano: il passo avanza quanto la strada', () => {
    const { world, run } = sim(5, { max: 1 });
    let road = 0;
    let steps = 0;
    const last = new Map<string, { x: number; z: number; t: number }>();
    run(200, () => {
      for (const w of world.walkers) {
        const p = last.get(w.slug);
        if (p && w.phase === 'walk' && w.motion.mode === 'cammina' && w.speed > 0.6) {
          road += Math.hypot(w.x - p.x, w.z - p.z);
          steps += (w.motion.time - p.t + 0.66) % 0.66;
        }
        last.set(w.slug, { x: w.x, z: w.z, t: w.motion.time });
      }
    });
    expect(road).toBeGreaterThan(10);
    expect((steps / 0.66) * 0.44).toBeCloseTo(road, 1);
  });

  it('chi riceve lavoro torna subito alla postazione, e di corsa', () => {
    const busy = new Set<string>();
    const s = sim(21, { idle: (slug) => !busy.has(slug) });
    s.run(14);
    const w = s.world.walkers.find((x) => x.phase === 'walk' || x.phase === 'stand');
    if (!w) throw new Error('nessuno in giro');
    busy.add(w.slug);
    let ran = false;
    let took = 0;
    s.run(14, () => {
      if (isAway(w)) took += DT;
      ran ||= w.motion.mode === 'corre';
    });
    expect(ran).toBe(true);
    expect(w.phase).toBe('home');
    expect(took).toBeLessThan(12);
    expect(w.x).toBe(w.home.x);
    expect(w.motion.mode).toBe('home');
    // e finché lavora non riparte
    s.run(120, () => expect(w.phase).toBe('home'));
  });

  it('spegnendo le passeggiate rientrano tutti e nessuno riparte', () => {
    const s = sim(3);
    s.run(40);
    expect(s.world.walkers.some(isAway)).toBe(true);
    s.input.max = 0;
    s.run(60);
    expect(s.world.walkers.some(isAway)).toBe(false);
    for (const w of s.world.walkers) expect([w.x, w.z, w.y]).toEqual([w.home.x, w.home.z, w.home.y]);
  });

  it('chi viene scelto mentre passeggia si ferma e resta lì finché è scelto', () => {
    const s = sim(8);
    s.run(16);
    const w = s.world.walkers.find((x) => x.phase === 'walk');
    if (!w) throw new Error('nessuno cammina');
    s.input.held = w.slug;
    s.run(3);
    const at = [w.x, w.z];
    expect(w.motion.mode).toBe('stand');
    s.run(20);
    expect([w.x, w.z]).toEqual(at);
    s.input.held = null;
    s.input.max = 0;
    s.run(60);
    expect(w.phase).toBe('home');
  });

  it('in pista: scavalca il bancone, aspetta di essere lasciato, rientra', () => {
    const s = sim(4, { max: 0 });
    expect(callOnStage(s.world, 'tony-stark')).toBe(true);
    expect(callOnStage(s.world, 'tony-stark')).toBe(false);
    const w = s.world.bySlug.get('tony-stark');
    s.input.held = 'tony-stark';
    s.run(1.3);
    expect(w?.phase).toBe('stand');
    expect(w && Math.hypot(w.x - w.gate.x, w.z - w.gate.z)).toBeLessThan(1e-6);
    s.run(30);
    expect(w?.phase).toBe('stand');
    s.input.held = null;
    s.run(6);
    expect(w?.phase).toBe('home');
  });
});
