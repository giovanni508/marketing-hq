import { useThree } from '@react-three/fiber';
import { type RefObject, useEffect, useMemo } from 'react';
import * as THREE from 'three';
import { panBy } from './orbit';
import { turnView, view, viewChanged, zoomView } from './view-store';

/** Pixel prima che un clic diventi un trascinamento. */
export const DRAG_PX = 6;
const TURN = 0.0052;
const TILT = 0.0042;

/**
 * Rotella, pizzico e trascinamento sulla scena. Attivi solo nella schermata Caverna: altrove la scena fa da sfondo e non
 * deve prendersi né la rotella né le dita.
 */
export function useViewInput(on: boolean, look: RefObject<THREE.Vector3>): void {
  const gl = useThree((s) => s.gl);
  const camera = useThree((s) => s.camera);
  const kit = useMemo(
    () => ({
      ray: new THREE.Raycaster(),
      ndc: new THREE.Vector2(),
      floor: new THREE.Plane(new THREE.Vector3(0, 1, 0), -0.4),
      hit: new THREE.Vector3(),
    }),
    [],
  );
  useEffect(() => {
    if (!on) return;
    const el = gl.domElement;
    const before = el.style.touchAction;
    el.style.touchAction = 'none';
    const fingers = new Map<number, { x: number; y: number }>();
    let from: { x: number; y: number } | null = null;
    let mode: 'gira' | 'sposta' = 'gira';
    let moved = false;
    let pinch: { d: number; x: number; y: number } | null = null;

    /** Il punto del pavimento sotto al puntatore: avvicinandosi resta lì. */
    const under = (x: number, y: number): THREE.Vector3 | null => {
      const r = el.getBoundingClientRect();
      kit.ndc.set(((x - r.left) / r.width) * 2 - 1, -((y - r.top) / r.height) * 2 + 1);
      kit.ray.setFromCamera(kit.ndc, camera);
      const p = kit.ray.ray.intersectPlane(kit.floor, kit.hit);
      return p && p.length() < 16 ? p : null;
    };
    const metersPerPx = () => {
      const cam = camera as THREE.PerspectiveCamera;
      const d = cam.position.distanceTo(look.current);
      return (2 * d * Math.tan((cam.fov * Math.PI) / 360)) / el.clientHeight;
    };
    const slide = (dx: number, dy: number) => {
      const at = Math.atan2(camera.position.x - look.current.x, camera.position.z - look.current.z);
      panBy(view.goal, dx, dy, view.kind, { yaw: at, metersPerPx: metersPerPx() });
      viewChanged(12);
    };
    const release = () => {
      from = null;
      pinch = null;
      view.dragging = false;
      el.style.cursor = '';
    };

    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      // righe e pagine (Firefox, mouse con scatti) riportate a pixel; il pizzico del trackpad arriva con Ctrl
      const px = e.deltaY * (e.deltaMode === 1 ? 30 : e.deltaMode === 2 ? 300 : 1);
      const step = Math.max(-160, Math.min(160, px)) * (e.ctrlKey ? 0.009 : 0.0016);
      zoomView(Math.exp(step), look.current, under(e.clientX, e.clientY), 9);
    };
    const down = (e: PointerEvent) => {
      if (e.pointerType === 'touch') {
        fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
        if (fingers.size > 2) return;
      }
      from = { x: e.clientX, y: e.clientY };
      moved = false;
      pinch = null;
      mode = e.button === 2 || e.button === 1 || e.shiftKey ? 'sposta' : 'gira';
      if (e.button === 1) e.preventDefault();
    };
    const move = (e: PointerEvent) => {
      if (!from) return;
      const f = fingers.get(e.pointerId);
      if (f) {
        f.x = e.clientX;
        f.y = e.clientY;
      }
      if (fingers.size >= 2) {
        const [a, b] = [...fingers.values()] as [{ x: number; y: number }, { x: number; y: number }];
        const now = {
          d: Math.max(20, Math.hypot(a.x - b.x, a.y - b.y)),
          x: (a.x + b.x) / 2,
          y: (a.y + b.y) / 2,
        };
        if (pinch) {
          view.dragging = true;
          zoomView(pinch.d / now.d, look.current, under(now.x, now.y), 12);
          slide(now.x - pinch.x, now.y - pinch.y);
        }
        pinch = now;
        moved = true;
        return;
      }
      if (e.pointerType !== 'touch' && e.buttons === 0) return release();
      const dx = e.clientX - from.x;
      const dy = e.clientY - from.y;
      if (!moved) {
        if (Math.hypot(dx, dy) < DRAG_PX) return;
        moved = true;
        view.dragging = true;
        el.style.cursor = 'grabbing';
        // il trascinamento continua anche se il puntatore passa sopra a una scheda
        try {
          el.setPointerCapture(e.pointerId);
        } catch {
          /* il puntatore non c'è più */
        }
      }
      from = { x: e.clientX, y: e.clientY };
      if (mode === 'sposta') slide(dx, dy);
      else turnView(-dx * TURN, dy * TILT);
    };
    const up = (e: PointerEvent) => {
      fingers.delete(e.pointerId);
      const left = [...fingers.values()][0];
      if (left) {
        // tolto un dito: si continua con l'altro, senza salti
        from = { ...left };
        pinch = null;
        return;
      }
      release();
    };
    const menu = (e: Event) => e.preventDefault();

    el.addEventListener('wheel', wheel, { passive: false });
    el.addEventListener('pointerdown', down);
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
    el.addEventListener('contextmenu', menu);
    return () => {
      el.style.touchAction = before;
      release();
      el.removeEventListener('wheel', wheel);
      el.removeEventListener('pointerdown', down);
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', up);
      el.removeEventListener('pointercancel', up);
      el.removeEventListener('contextmenu', menu);
    };
  }, [on, gl, camera, look, kit]);
}
