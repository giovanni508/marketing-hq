import { BODY, clearance, findPath, isFree, type Pt, pathLength, pointAt } from './floor';
import type { Motion } from './motion';
import { type MoveId, RUN, VAULT, WALK } from './moves';

/**
 * Le passeggiate: chi è in pausa ogni tanto scavalca il bancone, fa un giro, magari incontra qualcuno, e torna al suo
 * posto. Qui c'è solo la simulazione (posizioni, passi, precedenze), senza three e senza React: chi la disegna è
 * `strolls-stage.tsx`. Chi riceve lavoro torna di corsa; chi viene scelto si ferma e si gira verso chi guarda.
 */
export interface Home extends Pt {
  slug: string;
  /** Direzione in cui guarda la postazione (unitaria). */
  fx: number;
  fz: number;
  /** Altezza della pedana dietro al bancone. */
  y: number;
}
interface Stop extends Pt {
  /** Cosa guarda da fermo. */
  look: Pt;
  seconds: number;
  act: MoveId | null;
  mate: string | null;
}
type Phase = 'home' | 'out' | 'walk' | 'stand' | 'dock' | 'in' | 'back' | 'settle';

export interface Walker extends Pt {
  slug: string;
  home: Home;
  gate: Pt;
  phase: Phase;
  /** Secondi nella fase. */
  t: number;
  y: number;
  /** Direzione in cui guarda, in radianti (0 = verso chi guarda la stanza). */
  heading: number;
  speed: number;
  path: Pt[] | null;
  /** Metri fatti e lunghezza della strada. */
  s: number;
  len: number;
  stops: Stop[];
  /** Torna di corsa: c'è lavoro. */
  hurry: boolean;
  /** Chiamato in pista per una mossa: resta lì finché serve, poi rientra con un salto indietro. */
  stage: boolean;
  held: boolean;
  acted: boolean;
  /** Fase del passo, 0..1. */
  gait: number;
  waiting: number;
  replanIn: number;
  motion: Motion;
}
export interface StrollInput {
  /** L'agente è in pausa davvero e acceso: solo così va a spasso. */
  idle: (slug: string) => boolean;
  /** Sta facendo una mossa: mentre la fa non cammina. */
  playing: (slug: string) => boolean;
  /** Scelto da chi guarda: se è in giro si ferma. */
  held: string | null;
  /** Quanti in giro insieme (0 = passeggiate spente: chi è fuori rientra). */
  max: number;
  /** Fa partire una mossa (saluti, inchini) di chi passeggia; `mate` = a chi lo dice a voce. */
  act: (slug: string, move: MoveId, mate: string | null) => void;
  random: () => number;
}
export interface StrollWorld {
  walkers: Walker[];
  bySlug: Map<string, Walker>;
  /** Secondi alla prossima partenza. */
  next: number;
}

/** Quanto davanti alla postazione si atterra: oltre il bancone. */
export const GATE = 1.5;
const WALK_SPEED = WALK.meters / WALK.seconds;
const RUN_SPEED = RUN.meters / RUN.seconds;
const TURN = 4.4;
/** Distanza a cui ci si ferma a salutare. */
export const MEET = 0.86;
/** Ingombro di un altro agente quando si cerca una strada che lo eviti. */
const OTHER = 0.3;
const VIEWER: Pt = { x: 0, z: 15.5 };

const d2 = (a: Pt, b: Pt) => Math.hypot(a.x - b.x, a.z - b.z);
const angleTo = (a: Pt, b: Pt) => Math.atan2(b.x - a.x, b.z - a.z);
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
const smooth = (x: number) => {
  const k = Math.min(1, Math.max(0, x));
  return k * k * (3 - 2 * k);
};

export function createStrolls(homes: Home[], motion: (slug: string) => Motion): StrollWorld {
  const walkers = homes.map<Walker>((h) => {
    const m = motion(h.slug);
    m.mode = 'home';
    m.time = 0;
    return {
      slug: h.slug,
      home: h,
      gate: { x: h.x + h.fx * GATE, z: h.z + h.fz * GATE },
      phase: 'home',
      t: 0,
      x: h.x,
      z: h.z,
      y: h.y,
      heading: Math.atan2(h.fx, h.fz),
      speed: 0,
      path: null,
      s: 0,
      len: 0,
      stops: [],
      hurry: false,
      stage: false,
      held: false,
      acted: false,
      gait: 0,
      waiting: 0,
      replanIn: 0,
      motion: m,
    };
  });
  return { walkers, bySlug: new Map(walkers.map((w) => [w.slug, w])), next: 5 };
}

export const isAway = (w: Walker) => w.phase !== 'home';
const homeHeading = (w: Walker) => Math.atan2(w.home.fx, w.home.fz);
/** Lo spazio che occupa: chi sta saltando il bancone occupa già il punto d'arrivo. */
const spotOf = (w: Walker): Pt => (w.phase === 'out' || w.phase === 'in' || w.phase === 'back' ? w.gate : w);

const go = (w: Walker, phase: Phase) => {
  w.phase = phase;
  w.t = 0;
  w.waiting = 0;
};

/**
 * Da che parte si gira chi viene fermato: verso chi guarda, purché davanti a lui ci sia posto per la camera (non la
 * consolle al centro, non le pareti delle postazioni).
 */
export function faceViewer(p: Pt): number {
  const want = angleTo(p, VIEWER);
  let best = want;
  let score = Number.NEGATIVE_INFINITY;
  for (let i = 0; i < 16; i++) {
    const a = want + (i * Math.PI) / 8;
    let room = 9;
    for (let k = 1; k <= 6; k++) {
      const q = { x: p.x + Math.sin(a) * 0.5 * k, z: p.z + Math.cos(a) * 0.5 * k };
      const r = Math.hypot(q.x, q.z);
      room = Math.min(room, r - 2.5, q.z < 3 ? 8 - r : 9);
    }
    const v = Math.cos(a - want) + (room < 0 ? -3 : 0);
    if (v > score + 1e-6) {
      score = v;
      best = a;
    }
  }
  return wrap(best);
}

// ------------------------------------------------------------ dove andare
const other = (w: StrollWorld, me: Walker | null, near = 99) =>
  w.walkers
    .filter((o) => o !== me && isAway(o) && (!me || d2(spotOf(o), me) < near))
    .map((o) => ({ ...spotOf(o), r: OTHER }));

function pickStop(world: StrollWorld, me: Walker, rnd: () => number): Stop | null {
  for (let n = 0; n < 12; n++) {
    const kind = rnd();
    let s: Stop;
    if (kind < 0.36) {
      // sul bordo della pedana, a guardare il globo
      const a = rnd() * Math.PI * 2;
      const r = 3.5 + rnd() * 0.25;
      s = {
        x: Math.sin(a) * r,
        z: Math.cos(a) * r,
        look: { x: 0, z: 0 },
        seconds: 2.5 + rnd() * 3,
        act: null,
        mate: null,
      };
    } else if (kind < 0.62) {
      // davanti, dove li si vede bene: qualcuno saluta, qualcuno si esibisce
      const act = rnd();
      s = {
        x: (rnd() - 0.5) * 9,
        z: 4.3 + rnd() * 3.2,
        look: VIEWER,
        seconds: 2 + rnd() * 2.5,
        act:
          act < 0.45
            ? 'saluto'
            : act < 0.55
              ? 'inchino'
              : act < 0.63
                ? 'dondolo'
                : act < 0.7
                  ? 'giravolta'
                  : null,
        mate: null,
      };
    } else if (kind < 0.8) {
      // sotto la parete dei numeri
      s = {
        x: (rnd() - 0.5) * 6,
        z: -4.4 - rnd() * 1.2,
        look: { x: 0, z: -14 },
        seconds: 3 + rnd() * 3,
        act: null,
        mate: null,
      };
    } else {
      const a = (rnd() - 0.5) * 4.6;
      const r = 4.3 + rnd() * 1.3;
      s = {
        x: Math.sin(a) * r,
        z: -Math.cos(a) * r,
        look: { x: 0, z: 0 },
        seconds: 2 + rnd() * 2,
        act: null,
        mate: null,
      };
    }
    if (!isFree(s) || d2(s, me) < 1.6) continue;
    const busy = world.walkers.some(
      (o) => o !== me && isAway(o) && (d2(spotOf(o), s) < 1.1 || o.stops.some((q) => d2(q, s) < 1.1)),
    );
    if (!busy) return s;
  }
  return null;
}

/** Due agenti in pausa si danno appuntamento: un punto libero più o meno a metà strada. */
function planMeeting(world: StrollWorld, a: Walker, b: Walker, rnd: () => number): boolean {
  for (let n = 0; n < 16; n++) {
    const ang = rnd() * Math.PI * 2;
    const c = { x: (rnd() - 0.5) * 9, z: rnd() < 0.55 ? 3.9 + rnd() * 3 : -5.6 + rnd() * 9 };
    const hx = (Math.sin(ang) * MEET) / 2;
    const hz = (Math.cos(ang) * MEET) / 2;
    const pa = { x: c.x + hx, z: c.z + hz };
    const pb = { x: c.x - hx, z: c.z - hz };
    if (!isFree(pa) || !isFree(pb)) continue;
    if (d2(a.gate, c) > 9 || d2(b.gate, c) > 9) continue;
    if (
      world.walkers.some(
        (o) =>
          o !== a && o !== b && isAway(o) && (d2(spotOf(o), c) < 1.6 || o.stops.some((q) => d2(q, c) < 1.6)),
      )
    )
      continue;
    // ognuno dalla parte da cui arriva: non si incrociano
    const swap = d2(a.gate, pa) + d2(b.gate, pb) > d2(a.gate, pb) + d2(b.gate, pa);
    // di solito si salutano; ogni tanto un inchino, ogni tanto ballano insieme
    const mood = rnd();
    const act: MoveId = mood < 0.62 ? 'saluto' : mood < 0.8 ? 'inchino' : 'saltelli';
    const stop = (at: Pt, look: Pt, mate: string): Stop => ({ ...at, look, seconds: 1.2, act, mate });
    a.stops = [swap ? stop(pb, pa, b.slug) : stop(pa, pb, b.slug)];
    b.stops = [swap ? stop(pa, pb, a.slug) : stop(pb, pa, a.slug)];
    return true;
  }
  return false;
}

function route(world: StrollWorld, w: Walker, to: Pt): boolean {
  // copie: la strada non deve cambiare mentre chi la percorre si muove
  const start = { x: w.x, z: w.z };
  const goal = { x: to.x, z: to.z };
  // chi è vicino si evita; chi è lontano intanto si sarà spostato
  const near = other(world, w, 2.6).filter((o) => d2(o, goal) > 0.75 && d2(o, start) > 0.35);
  const path = findPath(start, goal, near) ?? findPath(start, goal);
  if (!path) return false;
  w.path = path;
  w.s = 0;
  w.len = pathLength(path);
  return true;
}
const goalOf = (w: Walker): Pt => w.stops[0] ?? w.gate;
function walkOn(world: StrollWorld, w: Walker): void {
  go(w, 'walk');
  if (!route(world, w, goalOf(w))) {
    // meta irraggiungibile: si torna a casa
    w.stops = [];
    route(world, w, w.gate);
  }
}

// ------------------------------------------------------------ comandi da fuori
/** Manda un agente in pista davanti al suo bancone; risponde `false` se ora non può (lavora, o è già in giro). */
export function callOnStage(world: StrollWorld, slug: string): boolean {
  const w = world.bySlug.get(slug);
  if (w?.phase !== 'home') return false;
  if (other(world, null).some((o) => d2(o, w.gate) < 0.8)) return false;
  w.stage = true;
  w.stops = [];
  w.hurry = false;
  go(w, 'out');
  return true;
}
/** È fuori, fermo e girato: può esibirsi. */
export const readyOnStage = (w: Walker): boolean => w.phase === 'stand' && w.motion.mode === 'stand';

// ------------------------------------------------------------ un passo di simulazione
function turnTo(w: Walker, heading: number, dt: number): boolean {
  const d = wrap(heading - w.heading);
  if (Math.abs(d) < 0.03) {
    w.heading = heading;
    return true;
  }
  const quick = w.hurry ? 2.2 : 1;
  const step = Math.sign(d) * Math.min(Math.abs(d), Math.min(TURN, 0.5 + Math.abs(d) * 5) * quick * dt);
  w.heading = wrap(w.heading + step);
  // girandosi muove i piedi
  w.gait = (w.gait + (Math.abs(step) * 0.2) / WALK.meters) % 1;
  return false;
}
const setMotion = (w: Walker, mode: Motion['mode'], time: number) => {
  w.motion.mode = mode;
  w.motion.time = time;
};
const stepping = (w: Walker) => setMotion(w, 'cammina', w.gait * WALK.seconds);

/** Chi ha la precedenza: prima chi corre al lavoro, poi l'ordine delle postazioni. */
const before = (world: StrollWorld, a: Walker, b: Walker) =>
  a.hurry !== b.hurry ? a.hurry : world.walkers.indexOf(a) < world.walkers.indexOf(b);

function inTheWay(world: StrollWorld, w: Walker): Walker | null {
  let best: Walker | null = null;
  // chi corre guarda più lontano
  let bd = w.hurry ? 2 : 1.35;
  const ux = Math.sin(w.heading);
  const uz = Math.cos(w.heading);
  for (const o of world.walkers) {
    if (o === w || !isAway(o) || o.phase === 'settle') continue;
    const p = spotOf(o);
    const d = d2(p, w);
    if (d >= bd) continue;
    const ahead = ((p.x - w.x) * ux + (p.z - w.z) * uz) / Math.max(d, 1e-6);
    // chi arriva di corsa conta da qualunque parte: gli si fa largo fermandosi
    const rushing = o.hurry && !w.hurry && o.speed > 0.3;
    if (
      rushing
        ? ((w.x - p.x) * Math.sin(o.heading) + (w.z - p.z) * Math.cos(o.heading)) / d < -0.1
        : ahead < 0.05
    )
      continue;
    bd = d;
    best = o;
  }
  return best;
}

const ahead: Pt = { x: 0, z: 0 };
const here: Pt = { x: 0, z: 0 };
function stepWalk(world: StrollWorld, w: Walker, dt: number, stop: boolean): void {
  const path = w.path;
  if (!path) return;
  const top = w.hurry ? RUN_SPEED : WALK_SPEED;
  pointAt(path, w.s + (w.hurry ? 0.5 : 0.3), ahead);
  const far = d2(ahead, w) > 0.02;
  const want = far ? angleTo(w, ahead) : w.heading;
  const off = Math.abs(wrap(want - w.heading));
  let goal = stop ? 0 : top;
  // prima ci si gira, poi si parte; in curva si rallenta
  goal *= off > 1.1 ? 0 : 1 - 0.45 * smooth(off / 1.1);
  goal = Math.min(goal, Math.sqrt(2 * (w.hurry ? 5 : 1.8) * Math.max(0, w.len - w.s)) + 0.06);
  const block = stop ? null : inTheWay(world, w);
  if (block) {
    const d = d2(spotOf(block), w);
    const still = block.speed < 0.08;
    w.replanIn -= dt;
    if (still || w.waiting > 2.2 || (w.hurry && !block.hurry)) {
      // fermo sulla mia strada: gli si gira intorno
      if (w.replanIn <= 0) {
        w.replanIn = 0.6;
        route(world, w, goalOf(w));
        pointAt(w.path as Pt[], 0.3, ahead);
      }
      const toIt = angleTo(w, spotOf(block));
      const facing = Math.cos(toIt - angleTo(w, ahead));
      if (d < 0.8 && facing > 0.4) goal = 0;
    } else if (before(world, block, w)) goal = 0;
    if (d < 0.7 && Math.cos(angleTo(w, spotOf(block)) - want) > 0.25) goal = 0;
    w.waiting = goal === 0 ? w.waiting + dt : 0;
  } else w.waiting = 0;
  const acc = goal < w.speed ? (w.hurry ? 9 : 4) : w.hurry ? 5 : 2;
  w.speed += Math.sign(goal - w.speed) * Math.min(Math.abs(goal - w.speed), acc * dt);
  if (off > 0.01 && (w.speed > 0.02 || !stop)) {
    const max = (w.hurry ? 8 : TURN) * dt;
    const turn = Math.sign(wrap(want - w.heading)) * Math.min(off, max, off * 9 * dt + 0.002);
    w.heading = wrap(w.heading + turn);
    if (w.speed < 0.15) w.gait = (w.gait + (Math.abs(turn) * 0.2) / WALK.meters) % 1;
  }
  const ds = Math.min(w.speed * dt, w.len - w.s);
  w.s += ds;
  pointAt(w.path as Pt[], w.s, here);
  w.x = here.x;
  w.z = here.z;
  const running = w.hurry && w.speed > WALK_SPEED * 1.35;
  w.gait = (w.gait + ds / (running ? RUN.meters : WALK.meters)) % 1;
  if (running) setMotion(w, 'corre', w.gait * RUN.seconds);
  else if (w.speed < 0.03 && off < 0.05) setMotion(w, 'stand', 0);
  else stepping(w);
}

/** Salto del bancone tra casa e pista; `k` 0..1 lungo il volo. */
function vault(
  w: Walker,
  t: number,
  from: Pt & { y: number },
  to: Pt & { y: number },
  back: boolean,
): boolean {
  const k = Math.min(1, Math.max(0, (t - VAULT.from) / (VAULT.to - VAULT.from)));
  w.x = from.x + (to.x - from.x) * k;
  w.z = from.z + (to.z - from.z) * k;
  w.y = from.y + (to.y - from.y) * k;
  setMotion(w, back ? 'rientra' : 'scavalca', Math.min(t, VAULT.seconds - 0.001));
  return t >= VAULT.seconds;
}

export function stepStrolls(world: StrollWorld, dt: number, input: StrollInput): void {
  let away = 0;
  for (const w of world.walkers) if (isAway(w)) away++;

  // chi parte
  world.next -= dt;
  if (input.max > 0 && world.next <= 0) {
    world.next = 3.5 + input.random() * 6;
    const room = input.max - away;
    const free = world.walkers.filter(
      (w) => w.phase === 'home' && w.slug !== input.held && input.idle(w.slug) && !input.playing(w.slug),
    );
    const pick = () => free.splice(Math.floor(input.random() * free.length), 1)[0];
    const clear = (w: Walker) => other(world, null).every((o) => d2(o, w.gate) > 1.2);
    const a = room > 0 && free.length ? pick() : undefined;
    if (a && clear(a)) {
      const b = room > 1 && free.length && input.random() < 0.42 ? pick() : undefined;
      if (b && clear(b) && d2(a.gate, b.gate) > 1.2 && planMeeting(world, a, b, input.random)) {
        for (const w of [a, b]) {
          w.hurry = false;
          w.stage = false;
          go(w, 'out');
        }
      } else {
        const first = pickStop(world, a, input.random);
        if (first) {
          a.stops = [first];
          a.hurry = false;
          a.stage = false;
          go(a, 'out');
        }
      }
    }
  }

  for (const w of world.walkers) {
    if (w.phase === 'home') continue;
    w.t += dt;
    const idle = input.idle(w.slug);
    const playing = input.playing(w.slug);
    const held = input.held === w.slug && idle;
    // c'è lavoro (o le passeggiate si sono spente): si torna, di corsa se è lavoro
    const goHome = !idle || (input.max <= 0 && !w.stage && !held);
    if (
      goHome &&
      (w.phase === 'walk' || w.phase === 'stand') &&
      (w.stops.length > 0 || w.hurry !== !idle || w.phase === 'stand')
    ) {
      w.hurry = !idle;
      w.stops = [];
      if (w.stage && w.phase === 'stand') go(w, 'back');
      else walkOn(world, w);
      w.stage = false;
    }

    switch (w.phase) {
      case 'out':
        if (vault(w, w.t, w.home, { ...w.gate, y: 0 }, false)) {
          w.speed = 0;
          if (w.stage) {
            w.acted = true;
            go(w, 'stand');
          } else walkOn(world, w);
        }
        break;
      case 'walk': {
        if (playing) {
          w.speed = 0;
          break;
        }
        if (held) {
          // scelto mentre cammina: finisce il passo, si gira verso chi guarda e aspetta
          w.held = true;
          if (w.speed > 0.05) stepWalk(world, w, dt, true);
          else {
            w.speed = 0;
            if (turnTo(w, faceViewer(w), dt)) setMotion(w, 'stand', 0);
            else stepping(w);
          }
          break;
        }
        if (w.held) {
          w.held = false;
          walkOn(world, w);
        }
        stepWalk(world, w, dt, false);
        if (w.len - w.s < 0.01) {
          w.speed = 0;
          w.acted = false;
          go(w, w.stops.length ? 'stand' : 'dock');
        } else if (w.waiting > 9) {
          // imbottigliato: rinuncia e torna a casa
          w.waiting = 0;
          w.stops = [];
          walkOn(world, w);
        }
        break;
      }
      case 'stand': {
        if (playing) {
          setMotion(w, 'stand', 0);
          w.t = Math.min(w.t, 1);
          break;
        }
        const s = w.stops[0];
        w.held = held && !w.stage;
        if (w.stage || held) {
          // in pista guarda davanti a sé (la camera è lì); fermato altrove si gira verso chi guarda
          const h = w.stage ? homeHeading(w) : faceViewer(w);
          if (turnTo(w, h, dt)) setMotion(w, 'stand', 0);
          else stepping(w);
          if (held) w.t = 0;
          else if (w.t > 1.6) go(w, 'back');
          break;
        }
        if (!s) {
          walkOn(world, w);
          break;
        }
        const turned = turnTo(w, angleTo(w, s.look), dt);
        if (turned) setMotion(w, 'stand', 0);
        else stepping(w);
        const mate = s.mate ? world.bySlug.get(s.mate) : null;
        const met =
          !mate || (mate.phase === 'stand' && mate.stops[0]?.mate === w.slug && mate.motion.mode === 'stand');
        if (turned && met && s.act && !w.acted && w.t > 0.25) {
          w.acted = true;
          w.t = 0;
          input.act(w.slug, s.act, s.mate);
          if (mate && !mate.acted) {
            mate.acted = true;
            mate.t = 0;
            // uno dei due saluta a voce, l'altro risponde con il gesto: due fumetti così vicini si coprirebbero
            input.act(mate.slug, s.act, null);
          }
          break;
        }
        const lonely = mate && !w.acted && (!isAway(mate) || mate.stops[0]?.mate !== w.slug || w.t > 14);
        if (lonely || (w.t > s.seconds && (w.acted || !s.act))) {
          w.stops.shift();
          // ogni tanto un'altra tappa prima di rientrare
          if (!mate && input.max > 0 && input.random() < 0.35) {
            const more = pickStop(world, w, input.random);
            if (more) w.stops.push(more);
          }
          walkOn(world, w);
        }
        break;
      }
      case 'dock':
        // davanti al bancone, girato verso la postazione
        if (turnTo(w, wrap(homeHeading(w) + Math.PI), dt)) go(w, 'in');
        else stepping(w);
        break;
      case 'in':
        if (vault(w, w.t, { ...w.gate, y: 0 }, w.home, false)) go(w, 'settle');
        break;
      case 'back':
        if (vault(w, w.t, { ...w.gate, y: 0 }, w.home, true)) go(w, 'settle');
        break;
      case 'settle':
        if (turnTo(w, homeHeading(w), dt)) {
          w.x = w.home.x;
          w.z = w.home.z;
          w.y = w.home.y;
          w.stage = false;
          w.hurry = false;
          w.stops = [];
          w.path = null;
          go(w, 'home');
          setMotion(w, 'home', 0);
        } else stepping(w);
        break;
    }
  }
}

/** Per le prove: quanto spazio resta tra un agente in giro e l'ostacolo più vicino, corpo compreso. */
export const spare = (w: Walker): number => clearance(w) - BODY;
