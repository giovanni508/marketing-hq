import { useFrame } from '@react-three/fiber';
import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import type { AgentStation } from '@/data/types';
import type { Quality } from '../use-cave-mode';
import { motionOf } from './motion';
import type { MoveId } from './moves';
import { isActing, type PlayRequest, startPlay } from './play-store';
import { usePlayPref } from './prefs';
import { setDirector } from './stage-calls';
import {
  callOnStage,
  createStrolls,
  faceViewer,
  type Home,
  isAway,
  readyOnStage,
  type StrollInput,
  stepStrolls,
  type Walker,
} from './strolls';

export type Pose = { pos: THREE.Vector3; fwd: THREE.Vector3 };
/** Dove sono davvero gli agenti in giro (chi è al suo posto non c'è): la camera segue questi. */
export const livePoses = new Map<string, Pose>();
/** I gruppi delle postazioni: chi cammina sposta tutto il suo gruppo, quindi anche nome, fumetto, anello e area cliccabile. */
export const spotGroups = new Map<string, THREE.Group>();

/** Quanti a passeggio insieme: pochi, e meno se il computer fatica. */
const MAX: Record<Quality, number> = { alta: 4, media: 3, bassa: 2 };
/** Mosse che si vedono solo a figura intera: prima si scavalca il bancone. */
const SHOW: ReadonlySet<MoveId> = new Set<MoveId>([
  'inchino',
  'capriola',
  'giravolta',
  'dondolo',
  'saltelli',
  'robot',
  'flessioni',
]);

const UP = new THREE.Vector3(0, 1, 0);

export function Strolls({
  homes,
  stations,
  offForClient,
  selected,
  interactive,
  quality,
  reduced,
}: {
  homes: Home[];
  stations: AgentStation[];
  offForClient: string[];
  selected: string | null;
  interactive: boolean;
  quality: Quality;
  reduced: boolean;
}) {
  const [on] = usePlayPref('passeggiate');
  const world = useMemo(() => createStrolls(homes, motionOf), [homes]);
  const pending = useRef(new Map<string, PlayRequest>());
  const names = useMemo(() => new Map(stations.map((s) => [s.entry.slug, s.entry.hero.name])), [stations]);
  const free = useMemo(
    () =>
      new Set(
        stations
          .filter((s) => s.available && s.state === 'idle' && !offForClient.includes(s.entry.slug))
          .map((s) => s.entry.slug),
      ),
    [stations, offForClient],
  );
  const live = useRef({ free, names });
  live.current = { free, names };
  const input = useRef<StrollInput>({
    idle: (slug) => live.current.free.has(slug),
    playing: isActing,
    held: null,
    max: 0,
    act: (slug, move, mate) =>
      startPlay({
        slug,
        move,
        prank: null,
        line: mate ? `Ciao, ${live.current.names.get(mate) ?? 'collega'}!` : null,
        lineMs: 2200,
      }),
    random: Math.random,
  });
  input.current.held = interactive ? selected : null;
  // nella pagina di un agente la camera sta sulla sua postazione: chi è in giro rientra
  const visiting = !interactive && selected !== null;
  input.current.max = on && !reduced && !visiting ? MAX[quality] : 0;

  useEffect(() => {
    setDirector((r) => {
      const w = world.bySlug.get(r.slug);
      if (!w) return false;
      if (w.phase === 'home') {
        // gli scherzi si fanno dove si trova; per le mosse intere prima si scavalca il bancone
        if (
          r.prank ||
          !r.move ||
          !SHOW.has(r.move) ||
          !live.current.free.has(r.slug) ||
          !callOnStage(world, r.slug)
        )
          return false;
        pending.current.set(r.slug, r);
        return true;
      }
      // a metà di un salto o mentre rientra: la mossa aspetta che abbia i piedi per terra
      if (w.phase === 'walk' || w.phase === 'stand') return false;
      pending.current.set(r.slug, r);
      return true;
    });
    return () => setDirector(null);
  }, [world]);

  useEffect(
    () => () => {
      livePoses.clear();
      for (const w of world.walkers) {
        w.motion.mode = 'home';
        const g = spotGroups.get(w.slug);
        g?.position.set(w.home.x, w.home.y, w.home.z);
        g?.quaternion.setFromAxisAngle(UP, Math.atan2(w.home.fx, w.home.fz));
      }
    },
    [world],
  );

  const placed = useRef(new Set<string>());
  useFrame((_, elapsed) => {
    const dt = Math.min(elapsed, 0.1);
    const n = dt > 0.034 ? Math.ceil(dt / 0.034) : 1;
    for (let i = 0; i < n; i++) stepStrolls(world, dt / n, input.current);
    for (const w of world.walkers) {
      const away = isAway(w);
      if (!away && !placed.current.has(w.slug)) continue;
      const g = spotGroups.get(w.slug);
      if (g) {
        g.position.set(w.x, w.y, w.z);
        g.quaternion.setFromAxisAngle(UP, w.heading);
      }
      if (away) {
        placed.current.add(w.slug);
        pose(w);
      } else {
        placed.current.delete(w.slug);
        livePoses.delete(w.slug);
      }
    }
    if (pending.current.size === 0) return;
    for (const [slug, r] of pending.current) {
      const w = world.bySlug.get(slug);
      if (!w || w.phase === 'home' || w.phase === 'walk' || readyOnStage(w)) {
        pending.current.delete(slug);
        // intanto è arrivato del lavoro vero: il gioco si lascia perdere
        if (live.current.free.has(slug)) startPlay(r);
      }
    }
  });
  return null;
}

/** Da dove la camera guarda chi è in giro: di fronte se si è fermato per noi, altrimenti dal lato della sala. */
function pose(w: Walker): void {
  let p = livePoses.get(w.slug);
  if (!p) {
    p = { pos: new THREE.Vector3(), fwd: new THREE.Vector3() };
    livePoses.set(w.slug, p);
  }
  // mentre scavalca il bancone la camera va già dove atterra, così non lo perde di vista
  if (w.phase === 'out') p.pos.set(w.gate.x, 0, w.gate.z);
  else if (w.phase === 'in' || w.phase === 'back') p.pos.set(w.home.x, w.home.y, w.home.z);
  else p.pos.set(w.x, w.y, w.z);
  if (w.held) {
    const h = faceViewer(w);
    p.fwd.set(Math.sin(h), 0, Math.cos(h));
  } else p.fwd.set(w.home.fx, 0, w.home.fz);
}
