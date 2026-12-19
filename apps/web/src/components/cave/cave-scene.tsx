'use client';

import { Html, Outlines, PerformanceMonitor, Sparkles, useAnimations, useGLTF } from '@react-three/drei';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { type ReactNode, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js';
import type { AgentAnimState, AgentStation, WallMetrics } from '@/data/types';
import { useAssetExists } from '@/lib/hooks';
import { buildSlots, RING_RADIUS, type Slot } from './layout';

/**
 * Caverna 3D (React Three Fiber).
 * Punti di aggancio per il lavoro di Blender:
 *  - `public/models/cave.glb`: ambiente; se contiene nodi `station_<slug>` (es. `station_tony-stark`) la postazione si posiziona lì,
 *    altrimenti sull'anello procedurale. Il nodo `console` e i nodi `screen_*` sono facoltativi.
 *  - `public/models/agents/<slug>.glb`: personaggio con clip `idle`, `working`, `talking`, `waiting`, `celebrate`, `error`.
 *    Se il file non c'è, si usa il segnaposto chibi procedurale.
 * Materiali: `MeshToonMaterial` a 3 toni + contorno a inchiostro (inverted hull).
 */

const INK = '#04060a';

function useToonGradient() {
  const tex = useMemo(() => {
    const t = new THREE.DataTexture(new Uint8Array([70, 160, 255]), 3, 1, THREE.RedFormat);
    t.minFilter = THREE.NearestFilter;
    t.magFilter = THREE.NearestFilter;
    t.needsUpdate = true;
    return t;
  }, []);
  useEffect(() => () => tex.dispose(), [tex]);
  return tex;
}

interface SceneProps {
  stations: AgentStation[];
  offForClient: string[];
  approvals: number;
  selected: string | null;
  onSelect: (slug: string | null) => void;
  wall: WallMetrics;
  /** Chiamata se il dispositivo è troppo lento: la pagina passa al 2D. */
  onSlow?: () => void;
  onLost?: () => void;
}

export default function CaveScene(props: SceneProps) {
  return (
    // `isolate`: le etichette HTML (drei Html, z-index fino a 20) restano in questo contesto di
    // impilamento, sotto la consolle, la scheda della postazione e l'intestazione fissa.
    <Canvas
      className="!absolute inset-0 isolate"
      dpr={[1, 1.6]}
      camera={{ fov: 42, position: [0, 9, 17], near: 0.1, far: 80 }}
      gl={{ antialias: true, powerPreference: 'high-performance' }}
      onCreated={({ gl }) => {
        gl.domElement.addEventListener('webglcontextlost', (e) => {
          e.preventDefault();
          props.onLost?.();
        });
      }}
      onPointerMissed={() => props.onSelect(null)}
    >
      {props.onSlow ? <PerformanceMonitor flipflops={3} onFallback={props.onSlow} /> : null}
      <Content {...props} />
    </Canvas>
  );
}

function Content({ stations, offForClient, approvals, selected, onSelect, wall }: SceneProps) {
  const grad = useToonGradient();
  const slots = useMemo(() => buildSlots(stations), [stations]);
  const caveGlb = useAssetExists('/models/cave.glb');
  const [anchors, setAnchors] = useState<Record<string, { x: number; z: number; rotY: number }>>({});
  const sel = slots.find((s) => s.slug === selected) ?? null;
  const selAnchor = sel ? (anchors[sel.slug] ?? { x: sel.x, z: sel.z, rotY: -sel.angle }) : null;

  return (
    <>
      <color attach="background" args={['#070a0e']} />
      <fog attach="fog" args={['#070a0e', 16, 40]} />
      <ambientLight intensity={0.7} />
      <hemisphereLight args={['#6f8fb8', '#0b0f14', 0.55]} />
      <directionalLight position={[6, 12, 8]} intensity={1.25} />
      <CameraRig target={selAnchor} />
      {caveGlb ? (
        <Suspense fallback={null}>
          <CaveGlb grad={grad} onAnchors={setAnchors} />
        </Suspense>
      ) : (
        <ProceduralCave grad={grad} />
      )}
      <Wall wall={wall} />
      <ConsoleCore grad={grad} approvals={approvals} />
      {slots.map((slot) => {
        const st = stations.find((s) => s.entry.slug === slot.slug) as AgentStation;
        const a = anchors[slot.slug];
        return (
          <Station
            key={slot.slug}
            slot={slot}
            station={st}
            grad={grad}
            x={a?.x ?? slot.x}
            z={a?.z ?? slot.z}
            rotY={a?.rotY ?? -slot.angle}
            off={!st.available || offForClient.includes(slot.slug)}
            offClient={offForClient.includes(slot.slug)}
            selected={selected === slot.slug}
            onSelect={onSelect}
          />
        );
      })}
      <Sparkles
        count={70}
        scale={[20, 7, 20]}
        size={2.2}
        speed={0.25}
        opacity={0.5}
        color="#f1b855"
        position={[0, 3, 0]}
      />
    </>
  );
}

// ------------------------------------------------------------ camera
const OVERVIEW = { pos: new THREE.Vector3(0, 7.4, 13.2), look: new THREE.Vector3(0, 1.5, -3.2) };

function CameraRig({ target }: { target: { x: number; z: number; rotY: number } | null }) {
  const { camera, pointer } = useThree();
  const look = useRef(OVERVIEW.look.clone());
  const desiredPos = useMemo(() => new THREE.Vector3(), []);
  const desiredLook = useMemo(() => new THREE.Vector3(), []);
  useFrame((_, dt) => {
    if (target) {
      // la camera si mette davanti all'agente, tra l'agente e il centro, un po' in alto
      const fx = Math.sin(target.rotY);
      const fz = Math.cos(target.rotY);
      desiredPos.set(target.x + fx * 4.2 + fz * 1.7, 3.3, target.z + fz * 4.2 - fx * 1.7);
      desiredLook.set(target.x, 1.25, target.z);
    } else {
      desiredPos.copy(OVERVIEW.pos);
      desiredLook.copy(OVERVIEW.look);
    }
    desiredPos.x += pointer.x * 0.7;
    desiredPos.y += pointer.y * 0.3;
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

// ------------------------------------------------------------ ambiente
function ProceduralCave({ grad }: { grad: THREE.Texture }) {
  return (
    <group>
      <mesh rotation-x={-Math.PI / 2} position-y={-0.02}>
        <circleGeometry args={[12.5, 64]} />
        <meshToonMaterial color="#121a24" gradientMap={grad} />
      </mesh>
      <mesh rotation-x={-Math.PI / 2} position-y={0.005}>
        <ringGeometry args={[RING_RADIUS - 1.5, RING_RADIUS + 1.5, 96]} />
        <meshToonMaterial color="#17212c" gradientMap={grad} />
      </mesh>
      {[RING_RADIUS - 1.5, RING_RADIUS + 1.5, 3.2].map((r) => (
        <mesh key={r} rotation-x={-Math.PI / 2} position-y={0.012}>
          <torusGeometry args={[r, 0.035, 6, 128]} />
          <meshBasicMaterial color="#f1b855" transparent opacity={0.35} />
        </mesh>
      ))}
      {/* parete di roccia dietro la parete schermi */}
      <mesh position={[0, 4, -14.5]}>
        <boxGeometry args={[34, 12, 1]} />
        <meshToonMaterial color="#0f161f" gradientMap={grad} />
      </mesh>
      {[-1, 1].map((s) => (
        <mesh key={s} position={[s * 15, 3.5, -4]} rotation-y={s * -0.6}>
          <boxGeometry args={[1.2, 9, 22]} />
          <meshToonMaterial color="#0c121a" gradientMap={grad} />
        </mesh>
      ))}
    </group>
  );
}

function CaveGlb({
  grad,
  onAnchors,
}: {
  grad: THREE.Texture;
  onAnchors: (a: Record<string, { x: number; z: number; rotY: number }>) => void;
}) {
  const gltf = useGLTF('/models/cave.glb');
  const scene = useMemo(() => toonify(cloneSkinned(gltf.scene), grad, false), [gltf.scene, grad]);
  useEffect(() => () => disposeToon(scene), [scene]);
  useEffect(() => {
    const out: Record<string, { x: number; z: number; rotY: number }> = {};
    scene.traverse((o) => {
      if (o.name.startsWith('station_')) {
        const p = new THREE.Vector3();
        o.getWorldPosition(p);
        const q = new THREE.Quaternion();
        o.getWorldQuaternion(q);
        out[o.name.slice('station_'.length)] = {
          x: p.x,
          z: p.z,
          rotY: new THREE.Euler().setFromQuaternion(q, 'YXZ').y,
        };
      }
    });
    onAnchors(out);
  }, [scene, onAnchors]);
  return <primitive object={scene} />;
}

/**
 * Sostituisce i materiali del GLB con toon a 3 toni (+ contorno a scafo inverso sulle mesh rigide).
 * Le mesh si raccolgono prima di modificarle: aggiungere lo scafo durante `traverse` lo farebbe visitare
 * a sua volta, con uno scafo dello scafo all'infinito. I materiali creati qui si rilasciano con `disposeToon`
 * (geometrie e texture restano alla cache di `useGLTF`).
 */
function toonify(root: THREE.Object3D, grad: THREE.Texture, outline: boolean) {
  const meshes: THREE.Mesh[] = [];
  root.traverse((o) => {
    if ((o as THREE.Mesh).isMesh) meshes.push(o as THREE.Mesh);
  });
  const created: THREE.Material[] = [];
  for (const m of meshes) {
    const old = (Array.isArray(m.material) ? m.material[0] : m.material) as THREE.MeshStandardMaterial;
    const toon = new THREE.MeshToonMaterial({
      color: old?.color ?? '#888',
      map: old?.map ?? null,
      gradientMap: grad,
      emissive: old?.emissive ?? '#000',
      emissiveMap: old?.emissiveMap ?? null,
    });
    m.material = toon;
    created.push(toon);
    if (outline && !(m as THREE.SkinnedMesh).isSkinnedMesh) {
      const ink = new THREE.MeshBasicMaterial({ color: INK, side: THREE.BackSide });
      created.push(ink);
      const hull = new THREE.Mesh(m.geometry, ink);
      hull.scale.setScalar(1.035);
      m.add(hull);
    }
  }
  root.userData.toonMaterials = created;
  return root;
}

function disposeToon(root: THREE.Object3D) {
  for (const m of (root.userData.toonMaterials ?? []) as THREE.Material[]) m.dispose();
}

// ------------------------------------------------------------ parete schermi
function makeScreen(label: string, value: string, sub: string, color: string) {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 288;
  const g = c.getContext('2d') as CanvasRenderingContext2D;
  g.fillStyle = '#080c11';
  g.fillRect(0, 0, 512, 288);
  g.fillStyle = color;
  g.globalAlpha = 0.14;
  g.fillRect(0, 0, 512, 288);
  g.globalAlpha = 1;
  g.fillStyle = color;
  g.fillRect(0, 0, 512, 12);
  g.font = '600 30px system-ui, sans-serif';
  g.fillStyle = '#a2b0c3';
  g.fillText(label, 28, 70);
  g.font = '700 84px ui-monospace, monospace';
  g.fillStyle = '#e8edf4';
  g.fillText(value, 28, 170);
  g.font = '500 28px system-ui, sans-serif';
  g.fillStyle = color;
  g.fillText(sub, 28, 230);
  g.globalAlpha = 0.07;
  g.fillStyle = '#fff';
  for (let y = 0; y < 288; y += 4) g.fillRect(0, y, 512, 1);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function Wall({ wall }: { wall: WallMetrics }) {
  const items = useMemo(
    () => [
      {
        l: 'Spesa ads oggi',
        v: `${Math.round(wall.adsSpendTodayEur)} €`,
        s: `${wall.adsSpendDeltaPct}% su ieri`,
        c: '#f15555',
      },
      { l: 'Lead nuovi', v: String(wall.newLeads), s: `+${wall.leadsDelta} su ieri`, c: '#5fd38d' },
      {
        l: 'Recensioni',
        v: `${wall.reviews.newCount} nuove`,
        s: `media ${wall.reviews.average.toFixed(1)}`,
        c: '#5577f1',
      },
      { l: 'Costi AI oggi', v: `${wall.aiCostTodayEur.toFixed(1)} €`, s: 'equivalente API', c: '#c855f1' },
      {
        l: 'Connettori',
        v: `${wall.connectors.green} ok`,
        s: `${wall.connectors.yellow + wall.connectors.red} da vedere`,
        c: '#f1b855',
      },
    ],
    [wall],
  );
  const textures = useMemo(() => items.map((i) => makeScreen(i.l, i.v, i.s, i.c)), [items]);
  useEffect(
    () => () => {
      for (const t of textures) t.dispose();
    },
    [textures],
  );
  return (
    <group position={[0, 5.2, -13.6]}>
      {items.map((it, i) => (
        <group key={it.l} position={[(i - 2) * 4.5, 0, Math.abs(i - 2) * 0.5]} rotation-y={(2 - i) * 0.17}>
          <mesh>
            <boxGeometry args={[4.1, 2.45, 0.2]} />
            <meshBasicMaterial color="#04060a" />
          </mesh>
          <mesh position-z={0.11}>
            <planeGeometry args={[3.85, 2.17]} />
            <meshBasicMaterial map={textures[i]} toneMapped={false} />
          </mesh>
        </group>
      ))}
    </group>
  );
}

// ------------------------------------------------------------ consolle del capo
function ConsoleCore({ grad, approvals }: { grad: THREE.Texture; approvals: number }) {
  const holo = useRef<THREE.Mesh>(null);
  const ring = useRef<THREE.Mesh>(null);
  useFrame(({ clock }) => {
    const t = clock.elapsedTime;
    if (holo.current) {
      holo.current.rotation.y = t * 0.6;
      holo.current.rotation.x = t * 0.3;
    }
    if (ring.current && approvals > 0) ring.current.scale.setScalar(1 + (Math.sin(t * 3) * 0.5 + 0.5) * 0.18);
  });
  return (
    <group position={[0, 0, 0]}>
      <mesh position-y={0.2}>
        <cylinderGeometry args={[1.7, 1.9, 0.4, 6]} />
        <meshToonMaterial color="#202d3c" gradientMap={grad} />
        <Outlines thickness={0.04} color={INK} />
      </mesh>
      <mesh position={[0, 0.65, 0.5]} rotation-x={-0.4}>
        <boxGeometry args={[1.8, 0.14, 0.9]} />
        <meshToonMaterial color="#17212c" gradientMap={grad} />
        <Outlines thickness={0.03} color={INK} />
      </mesh>
      <mesh ref={ring} position-y={0.45} rotation-x={-Math.PI / 2}>
        <torusGeometry args={[1.45, 0.05, 8, 48]} />
        <meshBasicMaterial color="#f1b855" />
      </mesh>
      <mesh ref={holo} position-y={2}>
        <icosahedronGeometry args={[0.55, 0]} />
        <meshBasicMaterial color="#f1b855" wireframe />
      </mesh>
      <pointLight position={[0, 2, 0]} intensity={approvals > 0 ? 14 : 6} distance={9} color="#f1b855" />
    </group>
  );
}

// ------------------------------------------------------------ postazione
const SKIN = '#f3e3d0';

function Station({
  slot,
  station,
  grad,
  x,
  z,
  rotY,
  off,
  offClient,
  selected,
  onSelect,
}: {
  slot: Slot;
  station: AgentStation;
  grad: THREE.Texture;
  x: number;
  z: number;
  rotY: number;
  off: boolean;
  offClient: boolean;
  selected: boolean;
  onSelect: (slug: string | null) => void;
}) {
  const e = station.entry;
  const glbUrl = `/models/agents/${e.slug}.glb`;
  const hasGlb = useAssetExists(glbUrl);
  const [hover, setHover] = useState(false);
  // le etichette HTML (drei Html) si montano dopo il primo render: evita la gara di montaggio dei root React interni
  const [labelReady, setLabelReady] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setLabelReady(true), 120);
    return () => clearTimeout(t);
  }, []);
  const screenMat = useRef<THREE.MeshBasicMaterial>(null);
  const lit = !off;
  const pilot = slot.tier === 'pilot';
  const scale = pilot ? 1.18 : 1;

  useFrame(({ clock }) => {
    const m = screenMat.current;
    if (!m) return;
    const t = clock.elapsedTime;
    const base = lit ? (station.state === 'working' ? 0.75 + Math.sin(t * 9) * 0.12 : 0.62) : 0.12;
    m.opacity = base;
  });

  return (
    <group position={[x, 0, z]} rotation-y={rotY} scale={scale}>
      {/* base luminosa */}
      <mesh rotation-x={-Math.PI / 2} position-y={0.02}>
        <ringGeometry args={[1.05, 1.28, 40]} />
        <meshBasicMaterial color={e.color} transparent opacity={lit ? (selected ? 0.95 : 0.55) : 0.1} />
      </mesh>
      {/* scrivania */}
      <mesh position={[0, 0.42, 0.98]}>
        <boxGeometry args={[1.9, 0.84, 0.7]} />
        <meshToonMaterial color={lit ? '#202d3c' : '#141b24'} gradientMap={grad} />
        <Outlines thickness={0.03} color={INK} />
      </mesh>
      <mesh position={[0, 0.86, 0.98]}>
        <boxGeometry args={[1.94, 0.05, 0.74]} />
        <meshToonMaterial
          color={lit ? e.color : '#2b3b4e'}
          gradientMap={grad}
          emissive={e.color}
          emissiveIntensity={lit ? 0.25 : 0}
        />
      </mesh>
      {/* schermo */}
      <group position={[0, 1.2, 1.12]} rotation-x={-0.22}>
        <mesh>
          <boxGeometry args={[1.3, 0.62, 0.07]} />
          <meshToonMaterial color="#0b0f14" gradientMap={grad} />
          <Outlines thickness={0.025} color={INK} />
        </mesh>
        <mesh position-z={0.045}>
          <planeGeometry args={[1.16, 0.5]} />
          <meshBasicMaterial ref={screenMat} color={e.color} transparent opacity={0.6} toneMapped={false} />
        </mesh>
      </group>
      {lit ? (
        <pointLight
          position={[0, 1.6, 1.6]}
          intensity={station.state === 'idle' ? 3 : 7}
          distance={5}
          color={e.color}
        />
      ) : null}

      {/* personaggio */}
      <group position={[0, 0, 0]}>
        {hasGlb && lit ? (
          <Suspense fallback={<PlaceholderAgent color={e.color} state={station.state} grad={grad} lit />}>
            <GlbAgent url={glbUrl} state={station.state} grad={grad} />
          </Suspense>
        ) : (
          <PlaceholderAgent color={e.color} state={station.state} grad={grad} lit={lit} />
        )}
      </group>

      {/* area cliccabile (mesh di R3F, non un elemento DOM: l'alternativa da tastiera sono i pulsanti nascosti in CaveView) */}
      {/* biome-ignore lint/a11y/noStaticElementInteractions: mesh Three.js */}
      <mesh
        position={[0, 1.2, 0.5]}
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
        <boxGeometry args={[2.3, 2.6, 1.8]} />
        <meshBasicMaterial transparent opacity={0} depthWrite={false} />
      </mesh>

      {labelReady ? (
        <Html position={[0, 2.75, 0.4]} center zIndexRange={[20, 0]} style={{ pointerEvents: 'none' }}>
          <Label
            name={lit || pilot || hover || selected ? e.name : (e.name.split(' ')[0] ?? e.name)}
            color={e.color}
            lit={lit}
            hover={hover || selected}
            sub={!station.available ? 'in arrivo' : offClient ? 'spento per il cliente' : pilot ? e.role : ''}
          />
        </Html>
      ) : null}
    </group>
  );
}

function Label({
  name,
  color,
  lit,
  hover,
  sub,
}: {
  name: string;
  color: string;
  lit: boolean;
  hover: boolean;
  sub: string;
}): ReactNode {
  return (
    <div
      style={{
        font: `600 ${lit ? 12 : 10}px Geist Variable, system-ui, sans-serif`,
        opacity: lit || hover ? 1 : 0.72,
        color: lit ? color : '#8496ad',
        background: 'rgba(11,15,20,.82)',
        border: '2px solid #04060a',
        borderRadius: 3,
        padding: lit ? '2px 7px' : '1px 5px',
        whiteSpace: 'nowrap',
        textAlign: 'center',
        transform: hover ? 'scale(1.12)' : undefined,
        transition: 'transform .2s',
        boxShadow: lit ? `0 0 12px -2px ${color}88` : 'none',
      }}
    >
      {name}
      {sub && (lit || hover) ? (
        <span style={{ display: 'block', font: '500 10px system-ui', color: '#a2b0c3' }}>{sub}</span>
      ) : null}
    </div>
  );
}

/** Segnaposto chibi: capsula + sfera, toon + contorno. Sostituito dal GLB `agents/<slug>.glb` se presente. */
function PlaceholderAgent({
  color,
  state,
  grad,
  lit,
}: {
  color: string;
  state: AgentAnimState;
  grad: THREE.Texture;
  lit: boolean;
}) {
  const root = useRef<THREE.Group>(null);
  const head = useRef<THREE.Group>(null);
  const armL = useRef<THREE.Group>(null);
  const armR = useRef<THREE.Group>(null);
  const body = lit ? color : '#1d2631';
  const skin = lit ? SKIN : '#222c38';
  const hair = lit ? new THREE.Color(color).multiplyScalar(0.55).getStyle() : '#18202a';
  const phase = useMemo(() => Math.random() * 6, []);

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
        r.position.y = Math.sin(t * 2) * 0.015;
        break;
      case 'celebrate':
        r.position.y = Math.abs(Math.sin(t * 5)) * 0.4;
        aL.rotation.z = 2.6;
        aR.rotation.z = -2.6;
        r.rotation.y = Math.sin(t * 3) * 0.4;
        break;
      case 'error':
        r.position.x = Math.sin(t * 40) * 0.025;
        h.rotation.x = 0.35;
        aL.rotation.x = -0.4;
        aR.rotation.x = -0.4;
        break;
    }
  });

  const mat = (c: string, emissive?: string) => (
    <meshToonMaterial
      color={c}
      gradientMap={grad}
      emissive={emissive ?? '#000'}
      emissiveIntensity={emissive ? 0.45 : 0}
    />
  );
  const err = state === 'error' && lit ? '#7a1010' : undefined;
  return (
    <group ref={root} position={[0, 0, 0.05]}>
      <mesh position-y={0.82}>
        <capsuleGeometry args={[0.3, 0.5, 6, 14]} />
        {mat(body, err)}
        {lit ? <Outlines thickness={0.03} color={INK} /> : null}
      </mesh>
      <group ref={armL} position={[-0.38, 1.05, 0]}>
        <mesh position-y={-0.22}>
          <capsuleGeometry args={[0.09, 0.3, 4, 8]} />
          {mat(body)}
          {lit ? <Outlines thickness={0.02} color={INK} /> : null}
        </mesh>
      </group>
      <group ref={armR} position={[0.38, 1.05, 0]}>
        <mesh position-y={-0.22}>
          <capsuleGeometry args={[0.09, 0.3, 4, 8]} />
          {mat(body)}
          {lit ? <Outlines thickness={0.02} color={INK} /> : null}
        </mesh>
      </group>
      <group ref={head} position-y={1.62}>
        <mesh>
          <sphereGeometry args={[0.4, 24, 18]} />
          {mat(skin)}
          {lit ? <Outlines thickness={0.03} color={INK} /> : null}
        </mesh>
        <mesh position={[0, 0.06, -0.02]} rotation-x={-0.25}>
          <sphereGeometry args={[0.43, 24, 14, 0, Math.PI * 2, 0, Math.PI * 0.55]} />
          {mat(hair)}
          {lit ? <Outlines thickness={0.025} color={INK} /> : null}
        </mesh>
        {[-0.14, 0.14].map((ex) => (
          <group key={ex} position={[ex, -0.02, 0.35]}>
            <mesh>
              <sphereGeometry args={[0.055, 10, 8]} />
              <meshBasicMaterial color={lit ? INK : '#0b0f14'} />
            </mesh>
            {lit ? (
              <mesh position={[0.02, 0.025, 0.04]}>
                <sphereGeometry args={[0.018, 6, 6]} />
                <meshBasicMaterial color="#fff" />
              </mesh>
            ) : null}
          </group>
        ))}
      </group>
    </group>
  );
}

function GlbAgent({ url, state, grad }: { url: string; state: AgentAnimState; grad: THREE.Texture }) {
  const gltf = useGLTF(url);
  const root = useRef<THREE.Group>(null);
  const scene = useMemo(() => toonify(cloneSkinned(gltf.scene), grad, true), [gltf.scene, grad]);
  useEffect(() => () => disposeToon(scene), [scene]);
  const { actions, names } = useAnimations(gltf.animations, root);
  useEffect(() => {
    const pick = (s: AgentAnimState) =>
      names.find((n) => n.toLowerCase().endsWith(s)) ?? names.find((n) => n.toLowerCase().endsWith('idle'));
    const name = pick(state);
    const next = name ? actions[name] : undefined;
    if (!next) return;
    next.reset().fadeIn(0.35).play();
    return () => {
      next.fadeOut(0.35);
    };
  }, [state, actions, names]);
  return (
    <group ref={root}>
      <primitive object={scene} />
    </group>
  );
}
