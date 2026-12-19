'use client';

import { Html, PerformanceMonitor, Sparkles, useGLTF, useTexture } from '@react-three/drei';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { Bloom, EffectComposer, ToneMapping } from '@react-three/postprocessing';
import { ToneMappingMode } from 'postprocessing';
import { Component, type ReactNode, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js';
import type { Bubble } from '@/components/chat/use-chat';
import caveParams from '@/data/generated/cave-params.json' with { type: 'json' };
import stationMap from '@/data/generated/stations.json' with { type: 'json' };
import type { AgentAnimState, AgentStation, WallMetrics } from '@/data/types';
import { useAssetExists } from '@/lib/hooks';
import { GlbAgent } from './agent-glb';
import type { CharacterLod } from './character-lod';
import { createCaveEnvironment } from './environment';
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
    dpr: [number, number];
    bloom: boolean;
    msaa: number;
    fxLight: number;
    fxHolo: boolean;
    sparkles: number;
    lod: CharacterLod;
  }
> = {
  alta: {
    dpr: [1, 1.5],
    bloom: true,
    msaa: 4,
    fxLight: 1,
    fxHolo: true,
    sparkles: 40,
    lod: { animHz: 0, cullPx: 0 },
  },
  media: {
    dpr: [1, 1.25],
    bloom: false,
    msaa: 0,
    fxLight: 0.55,
    fxHolo: true,
    sparkles: 0,
    lod: { animHz: 30, cullPx: 1 },
  },
  bassa: {
    dpr: [1, 1],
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
  selected: string | null;
  onSelect: (slug: string | null) => void;
  wall: WallMetrics;
  /** Fumetti della chat sopra la testa degli eroi che hanno appena scritto (per slug dell'agente). */
  bubbles?: Record<string, Bubble>;
  quality: Quality;
  /** Gli fps calano: scendere di un livello di qualità. Risponde `false` se non c'è più un livello sotto. */
  onDecline?: () => boolean;
  /** Già al livello più basso e ancora a scatti: la pagina passa al 2D. */
  onSlow?: () => void;
  /** Contesto WebGL perso e non tornato. */
  onLost?: () => void;
  /** La scena non si è caricata (GLB mancante o errore di rendering): non è un problema di WebGL. */
  onError?: () => void;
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

export default function CaveScene(props: SceneProps) {
  const prof = QUALITY_PROFILE[props.quality];
  const mounted = useRef(performance.now());
  const lowWindows = useRef(0);
  return (
    // `isolate`: le etichette HTML (drei Html, z-index fino a 20) restano in questo contesto di
    // impilamento, sotto la consolle, la scheda della postazione e l'intestazione fissa.
    // Tone mapping ACES (nel composer quando c'e' il bloom, sul renderer altrimenti): stesso aspetto nei due casi.
    <Canvas
      className="!absolute inset-0 isolate"
      dpr={prof.dpr}
      camera={{ fov: 49, position: [0, 7.6, 15.5], near: 0.3, far: 90 }}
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
        };
        w.__hqGl = gl;
        w.__hqScene = scene;
        w.__hqCam = camera;
        w.__hqAnchors = anchorPoses;
        // Contesto perso: three lo ripristina da solo se il browser lo restituisce. Si passa al 2D solo se non torna
        // entro qualche secondo (prima il 2D scattava al primo evento, anche transitorio).
        let timer: ReturnType<typeof setTimeout> | undefined;
        gl.domElement.addEventListener('webglcontextlost', (e) => {
          e.preventDefault();
          timer = setTimeout(() => props.onLost?.(), 3500);
        });
        gl.domElement.addEventListener('webglcontextrestored', () => clearTimeout(timer));
      }}
      onPointerMissed={() => props.onSelect(null)}
    >
      {props.onDecline || props.onSlow ? (
        <PerformanceMonitor
          bounds={() => [DECLINE_FPS, 400]}
          onDecline={(api) => {
            // i primi secondi includono compilazione degli shader e decodifica: non contano
            if (performance.now() - mounted.current < 6000) return;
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
const OVERVIEW = { pos: new THREE.Vector3(0, 7.6, 15.5), look: new THREE.Vector3(0, 2.2, -4) };
type Pose = { pos: THREE.Vector3; fwd: THREE.Vector3 };
/** Posizioni delle ancore nel mondo, condivise tra scena e camera. */
const anchorPoses = new Map<string, Pose>();

function CameraRig({ selected }: SceneProps) {
  const { camera, pointer, size } = useThree();
  const look = useRef(OVERVIEW.look.clone());
  const desiredPos = useMemo(() => new THREE.Vector3(), []);
  const desiredLook = useMemo(() => new THREE.Vector3(), []);
  const right = useMemo(() => new THREE.Vector3(), []);
  useFrame((_, dt) => {
    const cam = camera as THREE.PerspectiveCamera;
    // campo orizzontale almeno come un 16:9: sugli schermi più quadrati si allarga il verticale
    const fov =
      2 * Math.atan(Math.tan((49 * Math.PI) / 360) * Math.max(1, 1.78 / (size.width / size.height)) ** 0.6);
    const f = (fov * 180) / Math.PI;
    if (Math.abs(cam.fov - f) > 0.01) {
      cam.fov = f;
      cam.updateProjectionMatrix();
    }
    const pose = selected ? anchorPoses.get(selected) : undefined;
    if (pose) {
      // davanti alla postazione, verso il centro; il personaggio resta nella metà sinistra (la scheda sta in alto a destra)
      desiredPos.copy(pose.pos).addScaledVector(pose.fwd, 3.5);
      desiredPos.y = 2.3;
      desiredLook.copy(pose.pos);
      desiredLook.y = -0.05;
      right.set(pose.fwd.z, 0, -pose.fwd.x).normalize();
      desiredLook.addScaledVector(right, 1.15);
    } else {
      desiredPos.copy(OVERVIEW.pos);
      desiredLook.copy(OVERVIEW.look);
    }
    const par = pose ? 0.25 : 0.6;
    desiredPos.x += pointer.x * par;
    desiredPos.y += pointer.y * par * 0.4;
    const k = 2.6;
    camera.position.x = THREE.MathUtils.damp(camera.position.x, desiredPos.x, k, dt);
    camera.position.y = THREE.MathUtils.damp(camera.position.y, desiredPos.y, k, dt);
    camera.position.z = THREE.MathUtils.damp(camera.position.z, desiredPos.z, k, dt);
    look.current.x = THREE.MathUtils.damp(look.current.x, desiredLook.x, k, dt);
    look.current.y = THREE.MathUtils.damp(look.current.y, desiredLook.y, k, dt);
    look.current.z = THREE.MathUtils.damp(look.current.z, desiredLook.z, k, dt);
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
  const { stations, offForClient, approvals, selected, onSelect, wall, quality, bubbles } = props;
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

  // schermi dinamici
  const screens = useRef<ScreenSet | null>(null);
  useEffect(() => {
    const mk = (name: string, w: number): LiveScreen | null => {
      const mesh = cave.meshByMat.get(name);
      const mat = cave.mats.get(name) as THREE.MeshStandardMaterial | undefined;
      if (!mesh || !mat) return null;
      const s = createLiveScreen(w, Math.round(w / quadAspect(mesh)));
      // schermo emissivo PBR: la canvas va sull'`emissiveMap` (il bloom prende le parti chiare)
      mat.emissiveMap = s.tex;
      mat.emissive.set(0xffffff);
      mat.emissiveIntensity = 0.85;
      mat.needsUpdate = true;
      return s;
    };
    const set: ScreenSet = {
      kpi: mk('screen_kpi_wall', 2048),
      console: mk('screen_console', 640),
      left: mk('screen_console_left', 416),
      right: mk('screen_console_right', 416),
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
    requestAnimationFrame(() => performance.mark('hq-cave-ready'));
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
            onSelect={onSelect}
          />
        );
      })}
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
  const ring = useRef<THREE.Mesh>(null);
  useFrame(({ clock }) => {
    const r = ring.current;
    if (!r) return;
    // l'anello della postazione si disegna solo se selezionata o sotto il puntatore
    r.visible = selected || hover;
    (r.material as THREE.MeshBasicMaterial).opacity = selected
      ? 0.75 + Math.sin(clock.elapsedTime * 4) * 0.2
      : 0.55;
  });
  const showLabel = lit && hover && !selected;
  return (
    <group position={pos} quaternion={quat}>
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
          <GlbAgent url={glbUrl} state={station.state} lod={lod} />
        </Suspense>
      ) : (
        <PlaceholderAgent color={e.color} state={station.state} lit={lit} />
      )}
      {/* area cliccabile (mesh di R3F; l'alternativa da tastiera sono i pulsanti nascosti in CaveView) */}
      {/* biome-ignore lint/a11y/noStaticElementInteractions: mesh Three.js */}
      <mesh
        visible={false}
        position={[0, 0.85, 0.45]}
        onClick={(ev) => {
          ev.stopPropagation();
          onSelect(selected ? null : e.slug);
        }}
        onPointerOver={(ev) => {
          ev.stopPropagation();
          setHover(true);
          document.body.style.cursor = 'pointer';
        }}
        onPointerOut={() => {
          setHover(false);
          document.body.style.cursor = '';
        }}
      >
        <boxGeometry args={[1.5, 1.9, 1.4]} />
        <meshBasicMaterial transparent opacity={0} depthWrite={false} />
      </mesh>
      {labelReady && lit && bubble ? (
        // il fumetto della chat: l'ultimo messaggio dell'eroe, sopra la testa (la punta della coda sul punto 3D)
        <Html position={[0, 2.5, 0.1]} zIndexRange={[24, 0]} style={{ pointerEvents: 'none' }}>
          <div
            style={{ transform: 'translate(-22px, calc(-100% - 12px))', width: 'max-content', maxWidth: 210 }}
          >
            <div
              key={bubble.id}
              data-testid="cave-bubble"
              role="status"
              className="balloon balloon-tail motion-safe:animate-rise px-2.5 py-1.5 text-[12px] leading-snug"
              style={{
                boxShadow: `3px 3px 0 ${bubble.kind === 'alert' ? '#f2706f' : e.color}`,
                fontWeight: bubble.kind === 'result' ? 600 : 500,
              }}
            >
              <span
                style={{ display: 'block', font: '700 10px Geist Variable, system-ui', color: '#4a596b' }}
              >
                {e.hero.name}
              </span>
              <span
                style={{
                  display: '-webkit-box',
                  WebkitLineClamp: 4,
                  WebkitBoxOrient: 'vertical',
                  overflow: 'hidden',
                  overflowWrap: 'anywhere',
                }}
              >
                {bubble.text}
              </span>
            </div>
          </div>
        </Html>
      ) : null}
      {labelReady && showLabel ? (
        <Html position={[0, 2.25, 0.1]} center zIndexRange={[20, 0]} style={{ pointerEvents: 'none' }}>
          <Label
            name={e.name}
            color={e.color}
            hover={hover || selected}
            sub={!station.available ? 'in arrivo' : offClient ? 'spento per il cliente' : e.role}
          />
        </Html>
      ) : null}
    </group>
  );
}

function Label({ name, color, hover, sub }: { name: string; color: string; hover: boolean; sub: string }) {
  return (
    <div
      style={{
        font: '600 12px Geist Variable, system-ui, sans-serif',
        color,
        background: 'rgba(11,15,20,.84)',
        border: '2px solid #04060a',
        borderRadius: 3,
        padding: '2px 7px',
        whiteSpace: 'nowrap',
        textAlign: 'center',
        transform: hover ? 'scale(1.1)' : undefined,
        transition: 'transform .2s',
        boxShadow: `0 0 12px -2px ${color}88`,
      }}
    >
      {name}
      {sub && hover ? (
        <span style={{ display: 'block', font: '500 10px system-ui', color: '#a2b0c3' }}>{sub}</span>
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
