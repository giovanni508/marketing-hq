'use client';

import { Html, PerformanceMonitor, Sparkles, useGLTF, useTexture } from '@react-three/drei';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { Bloom, EffectComposer, ToneMapping } from '@react-three/postprocessing';
import { ToneMappingMode } from 'postprocessing';
import {
  Component,
  memo,
  type ReactNode,
  Suspense,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import * as THREE from 'three';
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js';
import type { Bubble } from '@/components/chat/use-chat';
import caveParams from '@/data/generated/cave-params.json' with { type: 'json' };
import stationMap from '@/data/generated/stations.json' with { type: 'json' };
import type { AgentAnimState, AgentStation, WallMetrics } from '@/data/types';
import { useAssetExists, useReducedMotion } from '@/lib/hooks';
import { inkOf } from '@/lib/ink';
import { GlbAgent } from './agent-glb';
import type { CharacterLod } from './character-lod';
import { createCaveEnvironment } from './environment';
import { PlayBubble } from './play/bubble';
import { PlayEffects } from './play/effects';
import { motionOf } from './play/motion';
import { keepFree, pitchRange, placeCamera, START_VIEW, type ViewControl } from './play/orbit';
import { endPlay, usePlay } from './play/play-store';
import type { Home } from './play/strolls';
import { livePoses, type Pose, Strolls, spotGroups } from './play/strolls-stage';
import { DRAG_PX, useViewInput } from './play/view-input';
import { resetView, view } from './play/view-store';
import {
  createLiveScreen,
  type LiveScreen,
  paintArchive,
  paintConsole,
  paintConsoleSide,
  paintKpiWall,
  paintMaps,
  paintStation,
  quadAspect,
} from './screens';
import { type StageInsets, stageDpr, viewShift } from './stage-geometry';
import { convertMaterials, createToonMaterial, disposeAll, mergeByMaterial } from './toon';
import type { Quality } from './use-cave-mode';

/**
 * Caverna 3D (React Three Fiber) sul contratto di assets/3d/README.md:
 *  - `public/models/cave.glb`: ambiente con postazioni `station_01…24`, ancore `anchor_station_XX`, schermi `screen_*`,
 *    FX additivi e neon. Lo slug dell'agente → numero postazione viene da `assets/3d/shared/stations.json`
 *    (copiato da `pnpm --filter @hq/web sync-assets`).
 *  - `public/models/agents/<slug>.glb`: personaggio con clip `idle`, `working`, `talking`, `waiting`, `celebrate`, `error`.
 *    Senza GLB (tutti tranne Kai/Tony Stark) resta il segnaposto chibi.
 * Caverna v3 realistica: materiali PBR del GLB (niente toon), luce diffusa gia' cotta nella lightmap (seconda UV),
 * environment map generata in locale, nebbia esponenziale, bloom sugli emissivi, FX additivi regolabili per livello di
 * qualita'. Personaggi in cel shading con contorni e rim acqua: nessuna luce dinamica, la luce "disegnata" e' nello shader.
 */

type StationNumbers = Record<string, { n: string; color: string; label: string }>;
const NUMBERS = stationMap as StationNumbers;
const FOG = caveParams.fog.color;
const FOG_DENSITY = caveParams.fog.density;
/** Il GLB porta i neon a emissive_strength 6 (HDR); in tempo reale, con bloom e tone mapping ACES, un po' meno. */
const NEON_GAIN = 0.75;

/**
 * Profili di qualita' (README 3D: bloom e FX additivi sono i costi principali oltre al fill-rate).
 * `fxLight` scala i coni dei fari e la foschia (0 = nascosti), `fxHolo` tiene o toglie gli ologrammi del globo e del terreno.
 * `lod` e' il lavoro per i 19 personaggi (vedi `character-lod.ts`): con tutti in scena sono ~1350 draw call, il costo vero.
 */
export const QUALITY_PROFILE: Record<
  Quality,
  {
    bloom: boolean;
    msaa: number;
    fxLight: number;
    fxHolo: boolean;
    sparkles: number;
    lod: CharacterLod;
  }
> = {
  alta: {
    bloom: true,
    msaa: 4,
    fxLight: 1,
    fxHolo: true,
    sparkles: 40,
    lod: { animHz: 0, cullPx: 0 },
  },
  media: {
    bloom: false,
    msaa: 0,
    fxLight: 0.55,
    fxHolo: true,
    sparkles: 0,
    lod: { animHz: 30, cullPx: 1 },
  },
  bassa: {
    bloom: false,
    msaa: 0,
    fxLight: 0,
    fxHolo: true,
    sparkles: 0,
    lod: { animHz: 20, cullPx: 2 },
  },
};

/** Sotto questi fps (media di una finestra del monitor) si scende di un livello di qualita'... */
const DECLINE_FPS = 45;
/** ...e se a "bassa" si resta sotto questi, per due finestre, si passa al 2D. */
const SLOW_FPS = 28;

interface SceneProps {
  stations: AgentStation[];
  offForClient: string[];
  approvals: number;
  /** Eroe su cui sta la camera; null = vista d'insieme. */
  selected: string | null;
  onSelect: (slug: string | null) => void;
  wall: WallMetrics;
  /** Fumetti della chat sopra la testa degli eroi che hanno appena scritto (per slug dell'agente). */
  bubbles?: Record<string, Bubble> | undefined;
  quality: Quality;
  /** Gli fps calano: scendere di un livello di qualità. Risponde `false` se non c'è più un livello sotto. */
  onDecline?: (() => boolean) | undefined;
  /** Già al livello più basso e ancora a scatti: la pagina passa al 2D. */
  onSlow?: (() => void) | undefined;
  /** Contesto WebGL perso e non tornato. */
  onLost?: () => void;
  /** La scena non si è caricata (GLB mancante o errore di rendering): non è un problema di WebGL. */
  onError?: () => void;
  /** Ambiente caricato: il primo fotogramma vero è sullo schermo. */
  onReady?: () => void;
  /** Quanto coprono le barre e le schede sui quattro lati: la scena si centra in ciò che resta. */
  insets: StageInsets;
  /** Schermata Caverna: gli eroi si cliccano e hanno il nome. Altrove la scena fa da sfondo. */
  interactive: boolean;
  /** `false`: c'è una scheda davanti, la scena si ferma (nessun fotogramma da calcolare). */
  running: boolean;
}

class Boundary extends Component<{ onError: () => void; children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  override componentDidCatch() {
    this.props.onError();
  }
  override render() {
    return this.state.failed ? null : this.props.children;
  }
}

/** Dopo l'avvio e dopo ogni pausa: compilazione degli shader e ripartenza non contano come "va a scatti". */
const SETTLE_MS = 6000;

function CaveScene(props: SceneProps) {
  const prof = QUALITY_PROFILE[props.quality];
  const settledFrom = useRef(performance.now());
  const lowWindows = useRef(0);
  const [size, setSize] = useState(() => ({ w: window.innerWidth, h: window.innerHeight }));
  useEffect(() => {
    const f = () => setSize({ w: window.innerWidth, h: window.innerHeight });
    window.addEventListener('resize', f);
    return () => window.removeEventListener('resize', f);
  }, []);
  // biome-ignore lint/correctness/useExhaustiveDependencies: ogni ripartenza rimette da capo il conto degli fps
  useEffect(() => {
    settledFrom.current = performance.now();
    lowWindows.current = 0;
  }, [props.running]);
  return (
    // `isolate`: le etichette HTML (drei Html, z-index fino a 20) restano in questo contesto di
    // impilamento, sotto la consolle, la scheda della postazione e l'intestazione fissa.
    // Tone mapping ACES (nel composer quando c'e' il bloom, sul renderer altrimenti): stesso aspetto nei due casi.
    <Canvas
      className="!absolute inset-0 isolate"
      // mai "always": chi disegna è `Ticker`, che si ferma quando la scena è coperta da una scheda
      frameloop="demand"
      dpr={stageDpr(props.quality, size.w, size.h, window.devicePixelRatio)}
      camera={{ fov: BASE_FOV, position: [0, 7.6, 15.5], near: 0.3, far: 90 }}
      gl={{
        antialias: true,
        powerPreference: 'high-performance',
        toneMapping: THREE.ACESFilmicToneMapping,
        toneMappingExposure: 1.18,
      }}
      onCreated={({ gl, scene, camera }) => {
        // appigli per le misure e per i test con Playwright (scripts/eroi-shots.mjs)
        const w = window as unknown as {
          __hqGl?: THREE.WebGLRenderer;
          __hqScene?: THREE.Scene;
          __hqCam?: THREE.Camera;
          __hqAnchors?: Map<string, Pose>;
          __hqLive?: Map<string, Pose>;
        };
        w.__hqGl = gl;
        w.__hqScene = scene;
        w.__hqCam = camera;
        w.__hqAnchors = anchorPoses;
        w.__hqLive = livePoses;
        // Contesto perso: three lo ripristina da solo se il browser lo restituisce. Si passa al 2D solo se non torna
        // entro qualche secondo (prima il 2D scattava al primo evento, anche transitorio).
        let timer: ReturnType<typeof setTimeout> | undefined;
        gl.domElement.addEventListener('webglcontextlost', (e) => {
          e.preventDefault();
          timer = setTimeout(() => props.onLost?.(), 3500);
        });
        gl.domElement.addEventListener('webglcontextrestored', () => clearTimeout(timer));
      }}
      onPointerMissed={() => {
        if (props.interactive) props.onSelect(null);
      }}
    >
      <Ticker running={props.running} />
      {props.running && (props.onDecline || props.onSlow) ? (
        <PerformanceMonitor
          bounds={() => [DECLINE_FPS, 400]}
          onDecline={(api) => {
            // i primi secondi includono compilazione degli shader e decodifica: non contano
            if (performance.now() - settledFrom.current < SETTLE_MS) return;
            if (props.onDecline?.()) {
              lowWindows.current = 0;
              return;
            }
            // gia' al livello piu' basso (o scelto a mano): il 2D solo se e' davvero a scatti, non per 30-45 fps
            if (api.fps >= SLOW_FPS) return;
            lowWindows.current += 1;
            if (lowWindows.current >= 2) props.onSlow?.();
          }}
        />
      ) : null}
      <color attach="background" args={['#0a0c1c']} />
      <fogExp2 attach="fog" args={[FOG, FOG_DENSITY]} />
      <ambientLight intensity={0.05} />
      <CameraRig {...props} />
      <Boundary onError={() => props.onError?.()}>
        <Suspense fallback={null}>
          <CaveEnvironment intensity={0.32} />
          <CaveWorld {...props} />
        </Suspense>
      </Boundary>
      {prof.bloom ? (
        <EffectComposer multisampling={prof.msaa} enableNormalPass={false}>
          <Bloom
            mipmapBlur
            luminanceThreshold={caveParams.bloom.threshold}
            luminanceSmoothing={0.2}
            intensity={caveParams.bloom.strength * 0.8}
            radius={caveParams.bloom.radius}
          />
          <ToneMapping mode={ToneMappingMode.ACES_FILMIC} />
        </EffectComposer>
      ) : null}
    </Canvas>
  );
}

export default memo(CaveScene);

/** Tiene viva la scena un fotogramma dopo l'altro; ferma tutto quando `running` è falso. */
function Ticker({ running }: { running: boolean }) {
  const invalidate = useThree((s) => s.invalidate);
  const on = useRef(running);
  on.current = running;
  useFrame(() => {
    if (on.current) invalidate();
  });
  useEffect(() => {
    if (running) invalidate();
  }, [running, invalidate]);
  return null;
}

/** Environment map locale (PMREM) per i riflessi; si rilascia con la scena. */
function CaveEnvironment({ intensity }: { intensity: number }) {
  const { gl, scene } = useThree();
  useEffect(() => {
    const tex = createCaveEnvironment(gl);
    scene.environment = tex;
    scene.environmentIntensity = intensity;
    return () => {
      scene.environment = null;
      tex.dispose();
    };
  }, [gl, scene, intensity]);
  return null;
}

// ------------------------------------------------------------ camera
/** Vista d'insieme: tutta la Caverna, la parete dei numeri in fondo e i 19 posti ad arco. */
const OVERVIEW = { pos: new THREE.Vector3(0, 7.6, 15.5), look: new THREE.Vector3(0, 2.2, -4) };
const BASE_FOV = 49;
/** Posizioni delle ancore nel mondo, condivise tra scena e camera. */
const anchorPoses = new Map<string, Pose>();

/**
 * Primo piano di un eroe: di tre quarti, all'altezza degli occhi, con i neon delle postazioni vicine sullo sfondo.
 * `side` è verso il centro della stanza, così dietro all'eroe si vede l'arco delle altre postazioni e non il muro.
 */
const CLOSE = { front: 2.75, side: 1.25, eye: 1.52, look: 0.74 };

const VIEW_KEYS = ['yaw', 'pitch', 'zoom', 'panX', 'panZ'] as const;

function CameraRig({ selected, insets, interactive }: SceneProps) {
  const { camera, pointer, size } = useThree();
  const look = useRef(OVERVIEW.look.clone());
  const shift = useRef({ x: 0, y: 0, w: 0, h: 0 });
  const goal = useRef(insets);
  goal.current = insets;
  const desiredPos = useMemo(() => new THREE.Vector3(), []);
  const desiredLook = useMemo(() => new THREE.Vector3(), []);
  const right = useMemo(() => new THREE.Vector3(), []);
  // l'inquadratura di partenza (insieme o primo piano) si muove come sempre; sopra ci va quello che sceglie chi guarda
  const base = useMemo(() => ({ pos: OVERVIEW.pos.clone(), look: OVERVIEW.look.clone() }), []);
  const shown = useMemo<ViewControl>(() => ({ ...START_VIEW }), []);
  const who = useRef<string | null | undefined>(undefined);
  const wantPos = useMemo(() => new THREE.Vector3(), []);
  const wantLook = useMemo(() => new THREE.Vector3(), []);
  useViewInput(interactive, look);
  useFrame((_, elapsed) => {
    // dopo una pausa il primo intervallo è lunghissimo: la camera non deve saltare
    const dt = Math.min(elapsed, 0.1);
    const cam = camera as THREE.PerspectiveCamera;
    const k = 2.6;
    // campo orizzontale almeno come un 16:9: sugli schermi più quadrati si allarga il verticale
    const fov =
      2 *
      Math.atan(Math.tan((BASE_FOV * Math.PI) / 360) * Math.max(1, 1.78 / (size.width / size.height)) ** 0.6);
    const f = (fov * 180) / Math.PI;
    // il centro dell'inquadratura sta al centro dello spazio libero, non della finestra
    const want = viewShift(goal.current);
    const sh = shift.current;
    const first = sh.w === 0;
    const x = first ? want.x : THREE.MathUtils.damp(sh.x, want.x, k, dt);
    const y = first ? want.y : THREE.MathUtils.damp(sh.y, want.y, k, dt);
    if (
      Math.abs(cam.fov - f) > 0.01 ||
      Math.abs(x - sh.x) > 0.05 ||
      Math.abs(y - sh.y) > 0.05 ||
      sh.w !== size.width ||
      sh.h !== size.height
    ) {
      cam.fov = f;
      cam.setViewOffset(size.width, size.height, x, y, size.width, size.height);
      shift.current = { x, y, w: size.width, h: size.height };
    }
    if (who.current !== selected) {
      // si riparte da dove la camera si trova adesso: niente salti, qualunque giro si fosse fatto
      if (who.current !== undefined) {
        base.pos.copy(camera.position);
        base.look.copy(look.current);
      }
      who.current = selected;
      resetView(selected ? 'agente' : 'insieme');
      Object.assign(shown, START_VIEW);
    }
    const home = selected ? anchorPoses.get(selected) : undefined;
    const live = selected ? livePoses.get(selected) : undefined;
    const pose = live ?? home;
    if (pose) {
      right.set(pose.fwd.z, 0, -pose.fwd.x).normalize();
      // il lato che guarda verso il centro della stanza
      const inward = (home ?? pose).pos.x > 0.1 ? -1 : 1;
      desiredPos
        .copy(pose.pos)
        .addScaledVector(pose.fwd, CLOSE.front)
        .addScaledVector(right, CLOSE.side * inward);
      desiredPos.y = CLOSE.eye;
      desiredLook.copy(pose.pos);
      desiredLook.y = CLOSE.look;
      // in giro per la stanza la consolle o una parete possono stare proprio dove andrebbe la camera
      if (live) keepFree(desiredPos, desiredLook);
    } else {
      desiredPos.copy(OVERVIEW.pos);
      desiredLook.copy(OVERVIEW.look);
    }
    // da vicino e mentre si trascina la camera non segue il puntatore: lo sta già guidando la mano
    const par = view.dragging
      ? 0
      : (!interactive && !pose ? 0 : pose ? 0.16 : 0.6) * Math.min(1, shown.zoom ** 2);
    desiredPos.x += pointer.x * par;
    desiredPos.y += pointer.y * par * 0.4;
    const damp = THREE.MathUtils.damp;
    base.pos.x = damp(base.pos.x, desiredPos.x, k, dt);
    base.pos.y = damp(base.pos.y, desiredPos.y, k, dt);
    base.pos.z = damp(base.pos.z, desiredPos.z, k, dt);
    base.look.x = damp(base.look.x, desiredLook.x, k, dt);
    base.look.y = damp(base.look.y, desiredLook.y, k, dt);
    base.look.z = damp(base.look.z, desiredLook.z, k, dt);
    pitchRange(desiredPos, desiredLook, view.kind, view.pitch);
    for (const key of VIEW_KEYS) {
      const v = damp(shown[key], view.goal[key], view.ease, dt);
      shown[key] = Math.abs(v - view.goal[key]) < 1e-4 ? view.goal[key] : v;
    }
    wantPos.copy(base.pos);
    wantLook.copy(base.look);
    // tornando all'insieme da vicino si passa sopra alla consolle, non dentro
    const r = Math.hypot(wantPos.x, wantPos.z);
    if (r < 4.6) wantPos.y = Math.max(wantPos.y, 2.7 * THREE.MathUtils.smoothstep(4.6 - r, 0, 1.4));
    placeCamera(wantPos, wantLook, shown, view.kind);
    camera.position.lerp(wantPos, 1 - Math.exp(-18 * dt));
    look.current.lerp(wantLook, 1 - Math.exp(-18 * dt));
    camera.lookAt(look.current);
  });
  return null;
}

// ------------------------------------------------------------ mondo
interface ScreenSet {
  kpi: LiveScreen | null;
  console: LiveScreen | null;
  left: LiveScreen | null;
  right: LiveScreen | null;
  maps: LiveScreen | null;
  mapsWall: LiveScreen | null;
  archive: LiveScreen | null;
  station: Map<string, LiveScreen>;
}

function CaveWorld(props: SceneProps) {
  const { stations, offForClient, approvals, selected, onSelect, wall, quality, bubbles, interactive } =
    props;
  const ready = useRef(props.onReady);
  ready.current = props.onReady;
  const prof = QUALITY_PROFILE[quality];
  // `?lod=off` (diagnostica e misure): tutti i personaggi interi, per confrontare con e senza LOD
  const noLod = useMemo(() => new URLSearchParams(window.location.search).get('lod') === 'off', []);
  const gltf = useGLTF('/models/cave.glb');
  const lightmap = useTexture('/models/cave_lightmap.webp');
  const cave = useMemo(() => {
    const scene = cloneSkinned(gltf.scene);
    // materiali PBR del loader (clonati), niente toon; lightmap sulla seconda UV, AO gia' nel GLB
    const conv = convertMaterials(scene, { space: 'world', realistic: true });
    lightmap.flipY = false;
    lightmap.colorSpace = THREE.SRGBColorSpace;
    lightmap.channel = 1;
    lightmap.anisotropy = 4;
    lightmap.needsUpdate = true;
    for (const m of conv.created) {
      const mm = m as THREE.MeshStandardMaterial;
      if ((mm.userData as { kind?: string }).kind !== 'pbr') continue;
      mm.lightMap = lightmap;
      // report.json: lightMapIntensity = lightmap_scale * PI
      mm.lightMapIntensity = caveParams.lightmapScale * Math.PI;
      mm.aoMapIntensity = 0.5;
      mm.needsUpdate = true;
    }
    // una draw call per materiale (le primitive multi-materiale del GLB si spezzano e si riuniscono)
    mergeByMaterial(scene);
    scene.updateMatrixWorld(true);
    const meshByMat = new Map<string, THREE.Mesh>();
    const fxLight: THREE.Mesh[] = [];
    const fxHolo: THREE.Mesh[] = [];
    scene.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh || Array.isArray(m.material)) return;
      const name = m.material.name;
      meshByMat.set(name, m);
      if ((m.material.userData as { kind?: string }).kind !== 'additive') return;
      (name.startsWith('fx_holo') ? fxHolo : fxLight).push(m);
    });
    const anchors = new Map<string, { pos: THREE.Vector3; quat: THREE.Quaternion }>();
    for (const [slug, v] of Object.entries(NUMBERS)) {
      const a = scene.getObjectByName(`anchor_station_${v.n}`);
      if (!a) continue;
      const pos = new THREE.Vector3();
      const quat = new THREE.Quaternion();
      a.getWorldPosition(pos);
      a.getWorldQuaternion(quat);
      anchors.set(slug, { pos, quat });
      anchorPoses.set(slug, {
        pos,
        fwd: new THREE.Vector3(0, 0, 1).applyQuaternion(quat).setY(0).normalize(),
      });
    }
    return { scene, mats: conv.byName, created: conv.created, meshByMat, anchors, fxLight, fxHolo };
  }, [gltf.scene, lightmap]);
  useEffect(() => () => disposeAll(cave.created), [cave]);

  // le postazioni come le conosce chi va a spasso: contano quali sono, non lo stato di chi ci sta
  const slugs = stations.map((st) => st.entry.slug).join();
  const homes = useMemo<Home[]>(
    () =>
      slugs.split(',').flatMap((slug) => {
        const p = cave.anchors.has(slug) ? anchorPoses.get(slug) : undefined;
        return p ? [{ slug, x: p.pos.x, y: p.pos.y, z: p.pos.z, fx: p.fwd.x, fz: p.fwd.z }] : [];
      }),
    [cave, slugs],
  );
  const reduced = useReducedMotion();

  // schermi dinamici
  const screens = useRef<ScreenSet | null>(null);
  useEffect(() => {
    const mk = (name: string, w: number, fromBehind = false): LiveScreen | null => {
      const mesh = cave.meshByMat.get(name);
      const mat = cave.mats.get(name) as THREE.MeshStandardMaterial | undefined;
      if (!mesh || !mat) return null;
      const s = createLiveScreen(w, Math.round(w / quadAspect(mesh)));
      if (fromBehind) {
        // la consolle guarda la squadra e noi la vediamo da dietro: senza ribaltarla si leggerebbe allo specchio
        s.tex.wrapS = THREE.RepeatWrapping;
        s.tex.repeat.x = -1;
      }
      // schermo emissivo PBR: la canvas va sull'`emissiveMap` (il bloom prende le parti chiare)
      mat.emissiveMap = s.tex;
      mat.emissive.set(0xffffff);
      mat.emissiveIntensity = 0.85;
      mat.needsUpdate = true;
      return s;
    };
    const set: ScreenSet = {
      kpi: mk('screen_kpi_wall', 2048),
      console: mk('screen_console', 640, true),
      left: mk('screen_console_left', 416, true),
      right: mk('screen_console_right', 416, true),
      maps: mk('screen_maps', 480),
      mapsWall: mk('screen_maps_wall', 480),
      archive: mk('screen_archive', 416),
      station: new Map(),
    };
    for (const v of Object.values(NUMBERS)) {
      const s = mk(`screen_station_${v.n}`, 384);
      if (s) set.station.set(v.n, s);
    }
    screens.current = set;
    if (set.maps) paintMaps(set.maps, 0);
    if (set.mapsWall) paintMaps(set.mapsWall, 0, true);
    if (set.archive) paintArchive(set.archive);
    const all = [
      set.kpi,
      set.console,
      set.left,
      set.right,
      set.maps,
      set.mapsWall,
      set.archive,
      ...set.station.values(),
    ];
    return () => {
      screens.current = null;
      for (const s of all) s?.tex.dispose();
    };
  }, [cave]);

  const live = useRef({ stations, offForClient, approvals, wall });
  live.current = { stations, offForClient, approvals, wall };
  const last = useRef({ slow: 0, fast: 0 });
  const [version, setVersion] = useState(0);
  // ridisegna gli schermi statici quando cambiano i dati
  // biome-ignore lint/correctness/useExhaustiveDependencies: il segnale di aggiornamento è proprio il cambio dei dati
  useEffect(() => setVersion((v) => v + 1), [stations, offForClient, approvals, wall]);

  const stationMode = (st: AgentStation) =>
    !st.available ? 'soon' : offForClient.includes(st.entry.slug) ? 'client-off' : 'on';

  useFrame(({ clock }) => {
    const set = screens.current;
    if (!set) return;
    const t = clock.elapsedTime;
    const L = live.current;
    // ~8 volte al secondo: schermi delle postazioni al lavoro
    if (t - last.current.fast > 0.125) {
      last.current.fast = t;
      for (const st of L.stations) {
        const n = NUMBERS[st.entry.slug]?.n;
        const s = n ? set.station.get(n) : undefined;
        if (s && st.state === 'working' && stationMode2(st, L.offForClient) === 'on')
          paintStation(s, st, 'on', t);
      }
    }
    // una volta al secondo: parete KPI, consolle (impulso delle approvazioni)
    if (t - last.current.slow > 1) {
      last.current.slow = t;
      if (set.kpi) paintKpiWall(set.kpi, L.wall, t);
      if (set.console) paintConsole(set.console, L.approvals, t);
      if (set.left) paintConsoleSide(set.left, L.wall, 'left', t);
      if (set.right) paintConsoleSide(set.right, L.wall, 'right', t);
    }
  });

  // schermi non animati delle postazioni, neon e FX per le postazioni spente
  // biome-ignore lint/correctness/useExhaustiveDependencies: `version` forza il ridisegno
  useEffect(() => {
    const set = screens.current;
    if (!set) return;
    for (const st of stations) {
      const n = NUMBERS[st.entry.slug]?.n;
      if (!n) continue;
      const mode = stationMode(st);
      const s = set.station.get(n);
      if (s) paintStation(s, st, mode, 0);
      const neon = cave.mats.get(`neon_station_${n}`) as THREE.MeshStandardMaterial | undefined;
      if (neon) {
        neon.userData.baseEmissive = neon.userData.baseEmissive ?? neon.emissiveIntensity;
        neon.emissiveIntensity = (neon.userData.baseEmissive as number) * (mode === 'on' ? NEON_GAIN : 0.18);
      }
      const fx = cave.mats.get(`fx_station_${n}`) as THREE.MeshBasicMaterial | undefined;
      if (fx) {
        fx.userData.baseOpacity = fx.userData.baseOpacity ?? fx.opacity;
        const base = fx.userData.baseOpacity as number;
        fx.opacity = mode === 'on' ? base * prof.fxLight : 0;
      }
    }
    if (set.kpi) paintKpiWall(set.kpi, wall, 0);
    if (set.console) paintConsole(set.console, approvals, 0);
    if (set.left) paintConsoleSide(set.left, wall, 'left', 0);
    if (set.right) paintConsoleSide(set.right, wall, 'right', 0);
  }, [version, cave, prof.fxLight]);

  // livello di qualita': coni dei fari e foschia (scalati o nascosti), ologrammi del globo e del terreno
  useEffect(() => {
    for (const m of cave.fxLight) {
      const mat = m.material as THREE.MeshBasicMaterial;
      if (mat.name.startsWith('fx_station_')) {
        m.visible = prof.fxLight > 0;
        continue;
      }
      mat.userData.baseOpacity = mat.userData.baseOpacity ?? mat.opacity;
      mat.opacity = (mat.userData.baseOpacity as number) * prof.fxLight;
      m.visible = prof.fxLight > 0;
    }
    for (const m of cave.fxHolo) m.visible = prof.fxHolo;
  }, [cave, prof.fxLight, prof.fxHolo]);

  useEffect(() => {
    // due fotogrammi: il primo compila gli shader, dal secondo l'immagine è quella vera
    let second = 0;
    const first = requestAnimationFrame(() => {
      second = requestAnimationFrame(() => {
        performance.mark('hq-cave-ready');
        ready.current?.();
      });
    });
    return () => {
      cancelAnimationFrame(first);
      cancelAnimationFrame(second);
    };
  }, []);

  return (
    <>
      <primitive object={cave.scene} />
      {stations.map((st) => {
        const a = cave.anchors.get(st.entry.slug);
        if (!a) return null;
        const off = stationMode(st) !== 'on';
        return (
          <Spot
            key={st.entry.slug}
            station={st}
            pos={a.pos}
            quat={a.quat}
            off={off}
            offClient={offForClient.includes(st.entry.slug)}
            bubble={bubbles?.[st.entry.slug]}
            lod={noLod ? QUALITY_PROFILE.alta.lod : prof.lod}
            selected={selected === st.entry.slug}
            anySelected={selected !== null}
            interactive={interactive}
            onSelect={onSelect}
          />
        );
      })}
      <Strolls
        homes={homes}
        stations={stations}
        offForClient={offForClient}
        selected={selected}
        interactive={interactive}
        quality={quality}
        reduced={reduced}
      />
      {reduced ? null : <PlayEffects />}
      {prof.sparkles > 0 ? (
        <Sparkles
          count={prof.sparkles}
          scale={[22, 8, 22]}
          size={2}
          speed={0.2}
          opacity={0.35}
          color="#9fb4ff"
          position={[0, 4, -2]}
        />
      ) : null}
    </>
  );
}

const stationMode2 = (st: AgentStation, offForClient: string[]) =>
  !st.available ? 'soon' : offForClient.includes(st.entry.slug) ? 'client-off' : 'on';

// ------------------------------------------------------------ postazione
function Spot({
  station,
  pos,
  quat,
  off,
  offClient,
  bubble,
  lod,
  selected,
  anySelected,
  interactive,
  onSelect,
}: {
  station: AgentStation;
  pos: THREE.Vector3;
  quat: THREE.Quaternion;
  off: boolean;
  offClient: boolean;
  bubble?: Bubble | undefined;
  lod: CharacterLod;
  selected: boolean;
  /** La camera sta su un eroe (questo o un altro): i nomi della vista d'insieme si spengono. */
  anySelected: boolean;
  interactive: boolean;
  onSelect: (slug: string | null) => void;
}) {
  const e = station.entry;
  const lit = !off;
  const glbUrl = `/models/agents/${e.slug}.glb`;
  const hasGlb = useAssetExists(glbUrl);
  const [hover, setHover] = useState(false);
  // le etichette HTML (drei Html) si montano dopo il primo render: evita la gara di montaggio dei root React interni
  const [labelReady, setLabelReady] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setLabelReady(true), 150);
    return () => clearTimeout(t);
  }, []);
  // la scena smette di essere cliccabile (si apre una scheda) mentre il puntatore è su un eroe: il cursore torna normale
  useEffect(() => {
    if (!hover) return;
    if (!interactive) {
      setHover(false);
      return;
    }
    document.body.style.cursor = 'pointer';
    return () => {
      document.body.style.cursor = '';
    };
  }, [hover, interactive]);
  const ring = useRef<THREE.Mesh>(null);
  // chi va a spasso sposta tutto il gruppo: nome, fumetto, anello e area cliccabile vanno con lui
  const group = useRef<THREE.Group>(null);
  useLayoutEffect(() => {
    const g = group.current;
    if (!g) return;
    spotGroups.set(e.slug, g);
    return () => void spotGroups.delete(e.slug);
  }, [e.slug]);
  const play = usePlay(e.slug);
  // uno stato nuovo (lavoro, messaggio, errore) vince sul gioco
  const before = useRef(station.state);
  useEffect(() => {
    if (before.current === station.state) return;
    before.current = station.state;
    endPlay(e.slug);
  }, [station.state, e.slug]);
  useFrame(({ clock }) => {
    const r = ring.current;
    if (!r) return;
    // l'anello della postazione si disegna solo se selezionata o sotto il puntatore
    r.visible = selected || hover;
    (r.material as THREE.MeshBasicMaterial).opacity = selected
      ? 0.75 + Math.sin(clock.elapsedTime * 4) * 0.2
      : 0.55;
  });
  return (
    <group ref={group} position={pos} quaternion={quat}>
      <mesh ref={ring} visible={false} rotation-x={-Math.PI / 2} position={[0, 0.07, 0.15]}>
        <ringGeometry args={[0.85, 1.0, 40]} />
        <meshBasicMaterial
          color={e.color}
          transparent
          opacity={0}
          depthWrite={false}
          toneMapped={false}
          fog={false}
        />
      </mesh>
      {hasGlb && lit ? (
        <Suspense fallback={<PlaceholderAgent color={e.color} state={station.state} lit />}>
          <GlbAgent url={glbUrl} state={station.state} lod={lod} play={play} motion={motionOf(e.slug)} />
        </Suspense>
      ) : (
        <PlaceholderAgent color={e.color} state={station.state} lit={lit} />
      )}
      {/* area cliccabile (mesh di R3F; l'alternativa da tastiera sono i pulsanti nascosti in CaveView). Larga 1,24 m:
          le postazioni distano 1,31 m, così un clic non prende mai il vicino */}
      {interactive ? (
        // biome-ignore lint/a11y/noStaticElementInteractions: mesh Three.js
        <mesh
          visible={false}
          position={[0, 0.95, 0.3]}
          onClick={(ev) => {
            ev.stopPropagation();
            // fine di un trascinamento: si stava girando la stanza, non scegliendo un eroe
            if (ev.delta > DRAG_PX) return;
            onSelect(selected ? null : e.slug);
          }}
          onPointerOver={(ev) => {
            ev.stopPropagation();
            if (!view.dragging) setHover(true);
          }}
          onPointerOut={() => setHover(false)}
        >
          <boxGeometry args={[1.24, 2.1, 1.2]} />
          <meshBasicMaterial transparent opacity={0} depthWrite={false} />
        </mesh>
      ) : null}
      {labelReady && lit && bubble ? (
        // il fumetto della chat: l'ultimo messaggio dell'eroe, sopra la testa (la punta della coda sul punto 3D)
        <Html position={[0, 1.72, 0.1]} zIndexRange={[24, 21]} style={{ pointerEvents: 'none' }}>
          <div
            style={{ transform: 'translate(-22px, calc(-100% - 8px))', width: 'max-content', maxWidth: 230 }}
          >
            <div
              key={bubble.id}
              data-testid="cave-bubble"
              role="status"
              className="balloon balloon-tail px-3 py-2 text-[12.5px] leading-snug shadow-float motion-safe:animate-rise"
              style={{
                borderColor: `color-mix(in oklab, ${bubble.kind === 'alert' ? 'var(--color-bad)' : e.color} 55%, transparent)`,
                fontWeight: bubble.kind === 'result' ? 600 : 450,
              }}
            >
              <span className="mb-0.5 block text-[11px] font-semibold" style={{ color: inkOf(e.color) }}>
                {e.hero.name}
              </span>
              <span className="line-clamp-4 [overflow-wrap:anywhere]">{bubble.text}</span>
            </div>
          </div>
        </Html>
      ) : labelReady && lit && interactive && play?.line ? (
        // la battuta del gioco: solo se non c'è un messaggio vero, che viene prima
        <Html
          position={[0, selected ? 1.44 : 1.62, 0.1]}
          zIndexRange={[24, 21]}
          style={{ pointerEvents: 'none' }}
        >
          <PlayBubble key={play.id} play={play} color={e.color} name={e.hero.name} left={selected} />
        </Html>
      ) : labelReady && interactive && !anySelected && (lit || hover) ? (
        <Html
          position={[0, 1.62, 0.1]}
          center
          zIndexRange={[hover ? 20 : 10, 0]}
          style={{ pointerEvents: 'none' }}
        >
          <Tag station={station} hover={hover} offClient={offClient} />
        </Html>
      ) : null}
    </group>
  );
}

const DOT: Partial<Record<AgentAnimState, string>> = {
  working: 'var(--color-live)',
  talking: 'var(--color-live)',
  celebrate: 'var(--color-ok)',
  waiting: 'var(--color-signal)',
  error: 'var(--color-bad)',
};

/** Il nome sopra la testa: sempre visibile, con la spia di cosa sta facendo. Al passaggio del mouse dice anche il ruolo. */
function Tag({ station, hover, offClient }: { station: AgentStation; hover: boolean; offClient: boolean }) {
  const e = station.entry;
  const dot = DOT[station.state];
  const busy = station.state === 'working' || station.state === 'talking';
  return (
    <div
      className="flex flex-col items-center whitespace-nowrap rounded-[10px] border px-2 py-[3px] text-[12px] font-semibold leading-tight transition-[scale,background-color] duration-200 ease-out-quart"
      style={{
        color: e.color,
        scale: hover ? '1.12' : '1',
        background: `color-mix(in oklab, var(--color-cave) ${hover ? 94 : 72}%, transparent)`,
        borderColor: `color-mix(in oklab, ${e.color} ${hover || busy ? 60 : 24}%, transparent)`,
      }}
    >
      <span className="flex items-center gap-1.5">
        {dot && !offClient ? (
          <span
            className={
              busy ? 'h-1.5 w-1.5 rounded-full motion-safe:animate-breathe' : 'h-1.5 w-1.5 rounded-full'
            }
            style={{ background: dot }}
          />
        ) : null}
        {e.hero.name}
      </span>
      {hover ? (
        <span className="text-[10.5px] font-medium text-text-dim">
          {!station.available ? 'in arrivo' : offClient ? 'spento per il cliente' : e.role}
        </span>
      ) : null}
    </div>
  );
}

// ------------------------------------------------------------ segnaposto
const SKIN = '#f3c9a5';
const SKIN_SHADE = '#dca285';
const INK = '#261B30';

/** Segnaposto chibi per gli agenti senza GLB: capsula + sfera con lo stesso toon dei personaggi. */
function PlaceholderAgent({ color, state, lit }: { color: string; state: AgentAnimState; lit: boolean }) {
  const root = useRef<THREE.Group>(null);
  const head = useRef<THREE.Group>(null);
  const armL = useRef<THREE.Group>(null);
  const armR = useRef<THREE.Group>(null);
  const phase = useMemo(() => Math.random() * 6, []);
  const mats = useMemo(() => {
    const c = new THREE.Color(lit ? color : '#232b3b');
    const mk = (hex: THREE.ColorRepresentation, shade: THREE.ColorRepresentation) =>
      createToonMaterial({ lit: hex, shade, space: 'camera', rim: lit ? 0.4 : 0 });
    const hair = c.clone().multiplyScalar(0.55);
    return {
      body: mk(c, c.clone().multiplyScalar(0.68)),
      skin: mk(lit ? SKIN : '#2c3547', lit ? SKIN_SHADE : '#222a3a'),
      hair: mk(hair, hair.clone().multiplyScalar(0.7)),
      ink: new THREE.MeshBasicMaterial({ color: INK, side: THREE.BackSide, toneMapped: false, fog: false }),
      eye: new THREE.MeshBasicMaterial({ color: INK, toneMapped: false }),
    };
  }, [color, lit]);
  useEffect(() => () => disposeAll(Object.values(mats)), [mats]);

  useFrame(({ clock }) => {
    const t = clock.elapsedTime + phase;
    const r = root.current;
    const h = head.current;
    const aL = armL.current;
    const aR = armR.current;
    if (!r || !h || !aL || !aR) return;
    r.position.set(0, 0, 0);
    r.rotation.set(0, 0, 0);
    h.rotation.set(0, 0, 0);
    aL.rotation.set(-0.15, 0, 0.15);
    aR.rotation.set(-0.15, 0, -0.15);
    if (!lit) return;
    switch (state) {
      case 'idle':
        r.position.y = Math.sin(t * 1.6) * 0.02;
        h.rotation.z = Math.sin(t * 0.8) * 0.05;
        break;
      case 'working':
        r.rotation.x = 0.12;
        aL.rotation.x = -1.2 + Math.sin(t * 13) * 0.2;
        aR.rotation.x = -1.2 + Math.sin(t * 13 + 1.7) * 0.2;
        h.rotation.x = 0.15;
        break;
      case 'talking':
        h.rotation.x = Math.sin(t * 11) * 0.07;
        aR.rotation.z = -0.6 + Math.sin(t * 5) * 0.3;
        break;
      case 'waiting':
        aR.rotation.z = -2.7 + Math.sin(t * 6) * 0.35;
        h.rotation.z = Math.sin(t * 2) * 0.1;
        break;
      case 'celebrate':
        r.position.y = Math.abs(Math.sin(t * 5)) * 0.3;
        aL.rotation.z = 2.6;
        aR.rotation.z = -2.6;
        break;
      case 'error':
        r.position.x = Math.sin(t * 40) * 0.02;
        h.rotation.x = 0.35;
        break;
    }
  });

  // scala come Kai (1,13 m): le proporzioni sono quelle del segnaposto originale ridotte
  const S = 0.62;
  return (
    <group ref={root} scale={S}>
      <Shell
        geom={<capsuleGeometry args={[0.3, 0.5, 4, 10]} />}
        mat={mats.body}
        ink={mats.ink}
        at={[0, 0.82, 0]}
        outline={lit}
      />
      <group ref={armL} position={[-0.38, 1.05, 0]}>
        <Shell
          geom={<capsuleGeometry args={[0.09, 0.3, 3, 6]} />}
          mat={mats.body}
          ink={mats.ink}
          at={[0, -0.22, 0]}
          outline={lit}
        />
      </group>
      <group ref={armR} position={[0.38, 1.05, 0]}>
        <Shell
          geom={<capsuleGeometry args={[0.09, 0.3, 3, 6]} />}
          mat={mats.body}
          ink={mats.ink}
          at={[0, -0.22, 0]}
          outline={lit}
        />
      </group>
      <group ref={head} position-y={1.62}>
        <Shell
          geom={<sphereGeometry args={[0.4, 16, 12]} />}
          mat={mats.skin}
          ink={mats.ink}
          at={[0, 0, 0]}
          outline={lit}
        />
        {lit ? (
          <>
            <mesh position={[0, 0.06, -0.02]} rotation-x={-0.25} material={mats.hair}>
              <sphereGeometry args={[0.43, 16, 10, 0, Math.PI * 2, 0, Math.PI * 0.55]} />
            </mesh>
            {[-0.14, 0.14].map((ex) => (
              <mesh key={ex} position={[ex, -0.02, 0.36]} material={mats.eye}>
                <sphereGeometry args={[0.055, 8, 6]} />
              </mesh>
            ))}
          </>
        ) : null}
      </group>
    </group>
  );
}

function Shell({
  geom,
  mat,
  ink,
  at,
  outline,
}: {
  geom: ReactNode;
  mat: THREE.Material;
  ink: THREE.Material;
  at: [number, number, number];
  outline: boolean;
}) {
  return (
    <group position={at}>
      <mesh material={mat}>{geom}</mesh>
      {outline ? (
        <mesh material={ink} scale={1.07}>
          {geom}
        </mesh>
      ) : null}
    </group>
  );
}
