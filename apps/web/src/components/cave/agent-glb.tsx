'use client';

import { useAnimations, useGLTF } from '@react-three/drei';
import { useFrame, useThree } from '@react-three/fiber';
import { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js';
import type { AgentAnimState } from '@/data/types';
import { animRate, type CharacterLod, partVisible, pxPerMeter } from './character-lod';
import { mergeSkinnedByShader, pruneClips } from './character-merge';
import { convertMaterials, disposeAll } from './toon';

useGLTF.setDecoderPath('/draco/');

const FADE = 0.4;
const ONCE: AgentAnimState[] = ['celebrate'];

/** Espressioni (morph target del volto) per stato. I valori sono pesi 0..1 raggiunti con smorzamento. */
const EXPRESSION: Record<AgentAnimState, Record<string, number>> = {
  idle: {},
  working: { focused: 0.85 },
  talking: { happy: 0.25 },
  waiting: { surprised: 0.15 },
  celebrate: { happy: 1 },
  error: { worried: 0.6, surprised: 0.3 },
};
const EXPRESSION_KEYS = ['happy', 'focused', 'surprised', 'worried', 'viseme_A', 'viseme_O', 'viseme_closed'];

interface Props {
  url: string;
  state: AgentAnimState;
  /** Se true l'agente guarda la camera (look_*) quando attende. */
  lookAtCamera?: boolean;
  /** Quanto lavoro fare per i personaggi piccoli o fuori campo (vedi `character-lod.ts`); senza, tutto sempre. */
  lod?: CharacterLod;
}

/** Parti che si possono nascondere quando sono sotto il pixel: non il viso (morph), non i materiali speciali. */
const CULLABLE_SKIP = new Set(['outline', 'additive', 'hologram', 'hologram_solid', 'glass']);
interface Part {
  mesh: THREE.Mesh;
  radius: number;
  shown: boolean;
}
const FULL_LOD: CharacterLod = { animHz: 0, cullPx: 0 };

/**
 * Personaggio dal GLB (contratto assets/3d/README.md): materiali convertiti, clip con crossfade,
 * espressioni coerenti con lo stato, sbattere di palpebre periodico, sguardo verso la camera in attesa.
 */
export function GlbAgent({ url, state: dataState, lookAtCamera = true, lod = FULL_LOD }: Props) {
  const gltf = useGLTF(url);
  // appiglio per i test (scripts/eroi-verifica.mjs): `__hqAgents.get(slug).force('working')` simula lo stato senza toccare i dati
  const [forced, setForced] = useState<AgentAnimState | null>(null);
  const state = forced ?? dataState;
  const root = useRef<THREE.Group>(null);
  const { scene, created, geos, faces, holos, parts, clips } = useMemo(() => {
    const sc = cloneSkinned(gltf.scene);
    const conv = convertMaterials(sc, { space: 'camera', faceOffsets: true });
    // una mesh (e uno scheletro) per famiglia di shader invece di una per parte; `?merge=off` per i confronti
    const noMerge = new URLSearchParams(window.location.search).get('merge') === 'off';
    const merged = noMerge ? null : mergeSkinnedByShader(sc);
    if (merged) conv.created.push(...merged.created);
    const geos = merged?.geometries ?? [];
    const fs: THREE.Mesh[] = [];
    sc.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh && m.morphTargetDictionary && 'blink' in m.morphTargetDictionary) fs.push(m);
    });
    // display olografico da polso (materiale `hologram`): la luce ne segue lo stato
    const hs = conv.created.filter(
      (m): m is THREE.MeshBasicMaterial => (m.userData as { kind?: string }).kind === 'hologram',
    );
    for (const h of hs) h.userData.baseColor = h.color.clone();
    // parti che da lontano si possono togliere: raggio in metri (posa di riposo, scala relativa al personaggio)
    sc.updateMatrixWorld(true);
    const ps: Part[] = [];
    sc.traverse((o) => {
      const m = o as THREE.SkinnedMesh;
      if (!m.isSkinnedMesh || m.morphTargetDictionary || m.userData.merged) return;
      const mats = Array.isArray(m.material) ? m.material : [m.material];
      if (mats.some((x) => CULLABLE_SKIP.has((x.userData as { kind?: string }).kind ?? ''))) return;
      if (!m.geometry.boundingSphere) m.geometry.computeBoundingSphere();
      const r = (m.geometry.boundingSphere?.radius ?? 0) * m.matrixWorld.getMaxScaleOnAxis();
      ps.push({ mesh: m, radius: r, shown: true });
    });
    return {
      scene: sc,
      created: conv.created,
      geos,
      faces: fs,
      holos: hs,
      parts: ps,
      clips: merged ? pruneClips(gltf.animations, sc) : gltf.animations,
    };
  }, [gltf.scene, gltf.animations]);
  // R3F non libera i `<primitive>`: materiali, geometrie unite e scheletri clonati si rilasciano qui (smontaggio al cambio cliente)
  useEffect(
    () => () => {
      disposeAll(created);
      for (const g of geos) g.dispose();
      scene.traverse((o) => {
        (o as THREE.SkinnedMesh).skeleton?.dispose();
      });
    },
    [created, geos, scene],
  );

  const { actions, mixer } = useAnimations(clips, root);
  const current = useRef<THREE.AnimationAction | null>(null);

  // LOD: fuori campo non si disegna né si anima; da lontano il mixer gira a frequenza ridotta e le parti minuscole si tolgono
  const { camera, size } = useThree();
  const lodState = useRef({ inView: true, rate: 0, acc: 0, hidden: 0, pxPerM: 0, next: 0 });
  const frustum = useMemo(() => new THREE.Frustum(), []);
  const vp = useMemo(() => new THREE.Matrix4(), []);
  const sphere = useMemo(() => new THREE.Sphere(), []);
  const wpos = useMemo(() => new THREE.Vector3(), []);
  useEffect(() => {
    const orig = mixer.update.bind(mixer);
    const st = lodState.current;
    mixer.update = (dt: number) => {
      if (!st.inView) return mixer;
      st.acc += dt;
      if (st.rate > 0 && st.acc < 1 / st.rate) return mixer;
      const step = st.acc;
      st.acc = 0;
      return orig(step);
    };
    return () => {
      mixer.update = orig as typeof mixer.update;
    };
  }, [mixer]);
  useFrame(({ clock }) => {
    const g = root.current;
    if (!g) return;
    const st = lodState.current;
    g.getWorldPosition(wpos);
    vp.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    frustum.setFromProjectionMatrix(vp);
    sphere.center.set(wpos.x, wpos.y + 0.8, wpos.z);
    sphere.radius = 1.7;
    const inView = frustum.intersectsSphere(sphere);
    if (inView !== st.inView) {
      st.inView = inView;
      g.visible = inView;
    }
    if (!inView) return;
    const fov = (camera as THREE.PerspectiveCamera).fov;
    st.pxPerM = pxPerMeter(camera.position.distanceTo(wpos), fov, size.height);
    st.rate = animRate(st.pxPerM, lod);
    // le parti si rivalutano qualche volta al secondo (la camera si muove piano)
    if (clock.elapsedTime >= st.next) {
      st.next = clock.elapsedTime + 0.3;
      let hidden = 0;
      for (const p of parts) {
        const show = partVisible(p.radius, st.pxPerM, lod, p.shown);
        if (show !== p.shown) {
          p.shown = show;
          p.mesh.visible = show;
        }
        if (!show) hidden++;
      }
      st.hidden = hidden;
    }
  });

  useEffect(() => {
    const w = window as unknown as { __hqAgents?: Map<string, unknown> };
    const slug =
      url
        .split('/')
        .pop()
        ?.replace(/\.glb$/, '') ?? url;
    w.__hqAgents ??= new Map();
    w.__hqAgents.set(slug, {
      scene,
      actions,
      mixer,
      current,
      force: setForced,
      clips,
      lod: lodState.current,
    });
    return () => void w.__hqAgents?.delete(slug);
  }, [url, scene, actions, mixer, clips]);

  useEffect(() => {
    const next = actions[state] ?? actions.idle;
    if (!next || next === current.current) return;
    const first = current.current === null;
    next.reset();
    next.setLoop(ONCE.includes(state) ? THREE.LoopOnce : THREE.LoopRepeat, Number.POSITIVE_INFINITY);
    next.clampWhenFinished = true;
    next.enabled = true;
    if (first) next.time = Math.random() * next.getClip().duration;
    next.fadeIn(first ? 0.01 : FADE).play();
    current.current?.fadeOut(FADE);
    current.current = next;
  }, [state, actions]);

  // a fine "celebrate" (LoopOnce) si torna dolcemente alla posa di riposo
  useEffect(() => {
    const onDone = (e: { action: THREE.AnimationAction }) => {
      if (e.action === current.current && ONCE.includes(state) && actions.idle) {
        actions.idle.reset().fadeIn(0.6).play();
        e.action.fadeOut(0.6);
        current.current = actions.idle;
      }
    };
    mixer.addEventListener('finished', onDone as never);
    return () => mixer.removeEventListener('finished', onDone as never);
  }, [mixer, state, actions]);

  const expr = useRef<Record<string, number>>({});
  const blink = useRef({ next: 1 + Math.random() * 3, t: -1 });
  const tmp = useMemo(() => new THREE.Vector3(), []);
  const lookW = useRef({ L: 0, R: 0, up: 0 });

  // ologramma: respira mentre lavora, tremola in errore, si ferma quando attende; sotto prefers-reduced-motion resta fisso
  useFrame(({ clock }) => {
    if (!holos.length) return;
    const t = clock.elapsedTime;
    const reduce =
      typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const k = reduce
      ? 1
      : state === 'working'
        ? 1 + Math.sin(t * 7) * 0.12
        : state === 'error'
          ? (Math.sin(t * 43) > 0.55 ? 0.25 : 1) * (0.7 + Math.random() * 0.3)
          : state === 'waiting'
            ? 1 + Math.sin(t * 3) * 0.2
            : 1;
    for (const h of holos) h.color.copy(h.userData.baseColor as THREE.Color).multiplyScalar(k);
  });

  // dopo il mixer: sovrappone le espressioni (massimo tra clip e stato)
  useFrame(({ camera, clock }, dt) => {
    if (!faces.length || !lodState.current.inView) return;
    const k = 1 - Math.exp(-8 * dt);
    const target: Record<string, number> = { ...EXPRESSION[state] };
    if (state === 'talking') {
      const t = clock.elapsedTime;
      target.viseme_A = Math.max(0, Math.sin(t * 11)) * 0.7;
      target.viseme_O = Math.max(0, Math.sin(t * 7 + 1.3)) * 0.5;
    }
    if (state === 'error') target.surprised = 0.25 + (Math.sin(clock.elapsedTime * 3) * 0.5 + 0.5) * 0.35;
    for (const key of EXPRESSION_KEYS) {
      const cur = expr.current[key] ?? 0;
      expr.current[key] = cur + ((target[key] ?? 0) - cur) * k;
    }
    // palpebra
    const b = blink.current;
    b.next -= dt;
    if (b.next <= 0 && b.t < 0) b.t = 0;
    let blinkW = 0;
    if (b.t >= 0) {
      b.t += dt;
      blinkW = Math.sin(Math.min(1, b.t / 0.16) * Math.PI);
      if (b.t >= 0.16) {
        b.t = -1;
        b.next = 2.4 + Math.random() * 3.2;
      }
    }
    // sguardo verso la camera quando attende
    let wl = 0;
    let wr = 0;
    let wu = 0;
    if (lookAtCamera && state === 'waiting' && root.current) {
      tmp.copy(camera.position);
      root.current.worldToLocal(tmp);
      tmp.y -= 0.95;
      // il personaggio guarda +Z: +X è la sua sinistra
      const az = Math.atan2(tmp.x, Math.max(0.2, tmp.z));
      wl = THREE.MathUtils.clamp(az / 0.6, 0, 1);
      wr = THREE.MathUtils.clamp(-az / 0.6, 0, 1);
      wu = THREE.MathUtils.clamp(Math.atan2(tmp.y, Math.hypot(tmp.x, tmp.z)) / 0.5, 0, 1);
    }
    const lw = lookW.current;
    lw.L += (wl - lw.L) * k;
    lw.R += (wr - lw.R) * k;
    lw.up += (wu - lw.up) * k;
    for (const f of faces) {
      const dict = f.morphTargetDictionary as Record<string, number>;
      const inf = f.morphTargetInfluences as number[];
      const put = (name: string, v: number) => {
        const i = dict[name];
        if (i !== undefined && v > (inf[i] ?? 0)) inf[i] = v;
      };
      for (const key of EXPRESSION_KEYS) put(key, expr.current[key] ?? 0);
      put('blink', blinkW);
      put('look_L', lw.L);
      put('look_R', lw.R);
      put('look_up', lw.up);
    }
  });

  return (
    <group ref={root}>
      <primitive object={scene} />
    </group>
  );
}
