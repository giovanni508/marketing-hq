import { describe, expect, it } from 'vitest';
import { realHomes } from './glb-fixture.ts';
import {
  blocked,
  clampView,
  keepFree,
  LIMITS,
  pitchRange,
  placeCamera,
  ROOM,
  START_VIEW,
  type V3,
  type ViewControl,
  type ViewKind,
  zoomBy,
} from './orbit.ts';

const START = (): { pos: V3; look: V3 } => ({
  pos: { x: 0, y: 7.6, z: 15.5 },
  look: { x: 0, y: 2.2, z: -4 },
});
/** Il primo piano di `cave-scene.tsx`. */
const close = (h: ReturnType<typeof realHomes>[number]) => {
  const side = h.x > 0.1 ? -1 : 1;
  return {
    pos: { x: h.x + h.fx * 2.75 + h.fz * 1.25 * side, y: 1.52, z: h.z + h.fz * 2.75 - h.fx * 1.25 * side },
    look: { x: h.x, y: 0.74, z: h.z },
  };
};
const lucky = (seed: number) => {
  let s = seed;
  return () => {
    s = (s * 16807) % 2147483647;
    return s / 2147483647;
  };
};
const any = (rnd: () => number, kind: ViewKind): ViewControl =>
  clampView(
    {
      yaw: rnd() * 4 - 2,
      pitch: rnd() * 2 - 1,
      zoom: rnd() * 2.5,
      panX: rnd() * 18 - 9,
      panZ: rnd() * 18 - 9,
    },
    kind,
  );
const dist = (a: V3, b: V3) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

describe('camera della Caverna', () => {
  it('senza tocchi l’inquadratura è esattamente quella di sempre', () => {
    const { pos, look } = START();
    placeCamera(pos, look, START_VIEW, 'insieme');
    expect({ pos, look }).toEqual(START());
  });

  it('da qualunque parte si giri, dall’insieme, non esce dalla stanza e non entra in muri e arredi', () => {
    const rnd = lucky(11);
    for (let i = 0; i < 20000; i++) {
      const { pos, look } = START();
      placeCamera(pos, look, any(rnd, 'insieme'), 'insieme');
      expect(blocked(pos.x, pos.y, pos.z), JSON.stringify(pos)).toBe(false);
      expect(Math.hypot(pos.x, pos.z)).toBeLessThanOrEqual(ROOM.r);
      expect(pos.y).toBeGreaterThanOrEqual(ROOM.minY);
      expect(dist(pos, look)).toBeGreaterThan(0.9);
    }
  });

  it('lo stesso attorno a ognuna delle 19 postazioni', () => {
    const rnd = lucky(5);
    for (const h of realHomes())
      for (let i = 0; i < 600; i++) {
        const { pos, look } = close(h);
        placeCamera(pos, look, any(rnd, 'agente'), 'agente');
        expect(blocked(pos.x, pos.y, pos.z), `${h.slug} ${JSON.stringify(pos)}`).toBe(false);
      }
  });

  it('un tocco appena accennato non fa saltare l’inquadratura', () => {
    const tiny = { ...START_VIEW, yaw: 0.001 };
    for (const h of realHomes()) {
      const a = close(h);
      const b = close(h);
      placeCamera(b.pos, b.look, tiny, 'agente');
      expect(dist(a.pos, b.pos), h.slug).toBeLessThan(0.05);
    }
    const a = START();
    const b = START();
    placeCamera(b.pos, b.look, tiny, 'insieme');
    expect(dist(a.pos, b.pos)).toBeLessThan(0.05);
  });

  it('avvicinandosi il punto sotto al puntatore resta al centro del movimento; allontanandosi si torna all’insieme', () => {
    const v = { ...START_VIEW };
    const { look } = START();
    zoomBy(v, 0.5, 'insieme', look, { x: 4, y: 0, z: -4 });
    expect(v.panX).toBeGreaterThan(1.5);
    expect(v.zoom).toBeCloseTo(0.5);
    for (let i = 0; i < 40; i++) zoomBy(v, 1.2, 'insieme');
    expect(v).toEqual(START_VIEW);
    for (let i = 0; i < 40; i++) zoomBy(v, 0.7, 'insieme');
    expect(v.zoom).toBe(LIMITS.insieme.minZoom);
  });

  it('l’inclinazione possibile comprende sempre quella di partenza', () => {
    const r = { min: 0, max: 0 };
    const { pos, look } = START();
    pitchRange(pos, look, 'insieme', r);
    expect(r.min).toBeLessThan(0);
    expect(r.max).toBeGreaterThan(0);
  });

  it('chi segue un agente in giro resta in un punto libero', () => {
    const rnd = lucky(3);
    for (let i = 0; i < 4000; i++) {
      const a = rnd() * Math.PI * 2;
      const r = 3.3 + rnd() * 3.6;
      const look = { x: Math.sin(a) * r, y: 0.74, z: Math.cos(a) * r };
      const b = rnd() * Math.PI * 2;
      const pos = { x: look.x + Math.sin(b) * 3, y: 1.52, z: look.z + Math.cos(b) * 3 };
      keepFree(pos, look);
      expect(blocked(pos.x, pos.y, pos.z), JSON.stringify({ look, pos })).toBe(false);
    }
  });
});
