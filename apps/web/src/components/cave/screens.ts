import * as THREE from 'three';
import type { AgentAnimState, AgentStation, WallMetrics } from '@/data/types';

/**
 * Contenuti live degli schermi `screen_*` della Caverna: ogni schermo è un quad con UV 0-1,
 * quindi basta una `CanvasTexture` con la stessa proporzione del quad. Le texture del GLB sono `flipY = false`.
 */
export interface LiveScreen {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  tex: THREE.CanvasTexture;
  w: number;
  h: number;
}

export function createLiveScreen(w: number, h: number): LiveScreen {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d') as CanvasRenderingContext2D;
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.flipY = false;
  tex.anisotropy = 4;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  return { canvas, ctx, tex, w, h };
}

const BG = '#070b14';
const TEXT = '#e8edf4';
const DIM = '#9fb0c8';
const SANS = '600 {s}px "Geist Variable", system-ui, sans-serif';
const MONO = '700 {s}px "Geist Mono Variable", ui-monospace, monospace';
const font = (tpl: string, s: number) => tpl.replace('{s}', String(s));

function scanlines(g: CanvasRenderingContext2D, w: number, h: number, a = 0.06) {
  g.globalAlpha = a;
  g.fillStyle = '#000';
  for (let y = 0; y < h; y += 3) g.fillRect(0, y, w, 1);
  g.globalAlpha = 1;
}

/** Serie decorativa ma stabile: stessa forma ad ogni ridisegno per lo stesso seme. */
function series(seed: number, n: number): number[] {
  let s = Math.abs(Math.floor(seed * 1000)) + 7;
  const out: number[] = [];
  let v = 0.5;
  for (let i = 0; i < n; i++) {
    s = (s * 1664525 + 1013904223) % 4294967296;
    v = Math.min(0.95, Math.max(0.12, v + (s / 4294967296 - 0.5) * 0.45));
    out.push(v);
  }
  return out;
}

function fitText(g: CanvasRenderingContext2D, text: string, maxW: number) {
  if (g.measureText(text).width <= maxW) return text;
  let t = text;
  while (t.length > 1 && g.measureText(`${t}…`).width > maxW) t = t.slice(0, -1);
  return `${t}…`;
}

// ------------------------------------------------------------ parete KPI
export function paintKpiWall(s: LiveScreen, wall: WallMetrics, tick: number) {
  const { ctx: g, w, h } = s;
  g.fillStyle = BG;
  g.fillRect(0, 0, w, h);
  const tiles = [
    {
      l: 'SPESA ADS OGGI',
      v: `${Math.round(wall.adsSpendTodayEur)} €`,
      d: `${wall.adsSpendDeltaPct >= 0 ? '+' : ''}${wall.adsSpendDeltaPct}% su ieri`,
      c: '#ff5c6c',
      seed: wall.adsSpendTodayEur,
    },
    {
      l: 'LEAD NUOVI',
      v: String(wall.newLeads),
      d: `${wall.leadsDelta >= 0 ? '+' : ''}${wall.leadsDelta} su ieri`,
      c: '#52e08a',
      seed: wall.newLeads,
    },
    {
      l: 'RECENSIONI',
      v: `${wall.reviews.newCount} nuove`,
      d: `media ${wall.reviews.average.toFixed(1)}`,
      c: '#6f8dff',
      seed: wall.reviews.average,
    },
    {
      l: 'COSTI AI OGGI',
      v: `${wall.aiCostTodayEur.toFixed(1)} €`,
      d: 'equivalente API',
      c: '#d86bff',
      seed: wall.aiCostTodayEur,
    },
    {
      l: 'CONNETTORI',
      v: `${wall.connectors.green} ok`,
      d: `${wall.connectors.yellow + wall.connectors.red} da vedere`,
      c: '#ffc247',
      seed: wall.connectors.green,
    },
  ];
  const tw = w / tiles.length;
  for (const [i, t] of tiles.entries()) {
    const x = i * tw;
    g.fillStyle = t.c;
    g.globalAlpha = 0.1;
    g.fillRect(x + 10, 14, tw - 20, h - 28);
    g.globalAlpha = 1;
    g.fillStyle = t.c;
    g.fillRect(x + 10, 14, tw - 20, 8);
    g.textBaseline = 'alphabetic';
    g.font = font(SANS, 25);
    g.fillStyle = DIM;
    g.fillText(t.l, x + 30, 68);
    g.font = font(MONO, 76);
    g.fillStyle = TEXT;
    g.fillText(fitText(g, t.v, tw - 60), x + 30, 158);
    g.font = font(SANS, 28);
    g.fillStyle = t.c;
    g.fillText(t.d, x + 30, 204);
    // mini grafico a barre
    const bars = series(t.seed + i, 14);
    const bx = x + 30;
    const bw = (tw - 80) / bars.length;
    const base = h - 42;
    for (const [j, b] of bars.entries()) {
      const last = j === bars.length - 1;
      g.fillStyle = t.c;
      g.globalAlpha = last ? 0.95 : 0.55;
      const bh = b * 190 * (last ? 1 + Math.sin(tick * 2) * 0.04 : 1);
      g.fillRect(bx + j * bw, base - bh, bw - 5, bh);
    }
    g.globalAlpha = 1;
  }
  scanlines(g, w, h);
  s.tex.needsUpdate = true;
}

// ------------------------------------------------------------ schermo della postazione
const STATE_TEXT: Record<AgentAnimState, string> = {
  idle: 'IN PAUSA',
  working: 'AL LAVORO',
  talking: 'PARLA',
  waiting: 'ATTENDE TE',
  celebrate: 'CONSEGNATO',
  error: 'ERRORE',
};

export function paintStation(
  s: LiveScreen,
  st: AgentStation,
  mode: 'on' | 'soon' | 'client-off',
  tick: number,
) {
  const { ctx: g, w, h } = s;
  const color = st.entry.color;
  g.fillStyle = BG;
  g.fillRect(0, 0, w, h);
  if (mode !== 'on') {
    g.fillStyle = color;
    g.globalAlpha = 0.08;
    g.fillRect(0, 0, w, h);
    g.globalAlpha = 0.5;
    g.fillRect(0, 0, w, 8);
    g.globalAlpha = 1;
    g.font = font(SANS, 30);
    g.fillStyle = DIM;
    g.textAlign = 'center';
    g.fillText(fitText(g, st.entry.name, w - 40), w / 2, h / 2 - 6);
    g.font = font(SANS, 24);
    g.fillStyle = '#6b7a90';
    g.fillText(mode === 'soon' ? 'in arrivo' : 'spento per il cliente', w / 2, h / 2 + 34);
    g.textAlign = 'left';
    s.tex.needsUpdate = true;
    return;
  }
  g.fillStyle = color;
  g.globalAlpha = 0.16;
  g.fillRect(0, 0, w, h);
  g.globalAlpha = 1;
  g.fillRect(0, 0, w, 12);
  g.textAlign = 'left';
  g.font = font(SANS, 32);
  g.fillStyle = TEXT;
  g.fillText(fitText(g, st.entry.name, w - 150), 24, 62);
  // stato
  const stateColor = st.state === 'error' ? '#ff5c6c' : st.state === 'waiting' ? '#ffc247' : color;
  g.font = font(SANS, 23);
  g.fillStyle = stateColor;
  g.fillText(STATE_TEXT[st.state], 24, 100);
  g.fillStyle = stateColor;
  g.beginPath();
  g.arc(w - 40, 52, 11 + (st.state === 'working' ? Math.sin(tick * 6) * 2.5 : 0), 0, Math.PI * 2);
  g.fill();
  // righe di "codice" che scorrono mentre lavora
  const lines = 6;
  for (let i = 0; i < lines; i++) {
    const base = (i * 37 + (st.state === 'working' ? Math.floor(tick * 6) * 11 : 0)) % 97;
    const len = 90 + ((base * 53) % 190);
    g.fillStyle = color;
    g.globalAlpha = st.state === 'idle' ? 0.12 : 0.32;
    g.fillRect(24, 124 + i * 22, Math.min(len, w - 48), 9);
  }
  g.globalAlpha = 1;
  // avanzamento
  if (st.progress != null) {
    g.fillStyle = 'rgba(255,255,255,0.12)';
    g.fillRect(24, h - 34, w - 48, 12);
    g.fillStyle = color;
    g.fillRect(24, h - 34, (w - 48) * st.progress, 12);
  } else if (st.message) {
    g.font = font(SANS, 20);
    g.fillStyle = DIM;
    g.fillText(fitText(g, st.message, w - 48), 24, h - 22);
  }
  scanlines(g, w, h, 0.07);
  s.tex.needsUpdate = true;
}

// ------------------------------------------------------------ consolle del Capo e sale
export function paintConsole(s: LiveScreen, approvals: number, tick: number) {
  const { ctx: g, w, h } = s;
  g.fillStyle = BG;
  g.fillRect(0, 0, w, h);
  const hot = approvals > 0;
  const c = hot ? '#ffc247' : '#52e0d0';
  g.fillStyle = c;
  g.globalAlpha = hot ? 0.12 + (Math.sin(tick * 3) * 0.5 + 0.5) * 0.12 : 0.08;
  g.fillRect(0, 0, w, h);
  g.globalAlpha = 1;
  g.fillRect(0, 0, w, 14);
  g.font = font(SANS, 30);
  g.fillStyle = DIM;
  g.fillText('CONSOLLE DEL CAPO', 36, 78);
  g.font = font(MONO, 190);
  g.fillStyle = c;
  g.fillText(String(approvals), 36, 270);
  g.font = font(SANS, 34);
  g.fillStyle = TEXT;
  g.fillText(approvals === 1 ? 'approvazione in attesa' : 'approvazioni in attesa', 36, 322);
  scanlines(g, w, h);
  s.tex.needsUpdate = true;
}

export function paintConsoleSide(s: LiveScreen, wall: WallMetrics, side: 'left' | 'right', tick: number) {
  const { ctx: g, w, h } = s;
  g.fillStyle = BG;
  g.fillRect(0, 0, w, h);
  const c = side === 'left' ? '#6f8dff' : '#52e08a';
  g.fillStyle = c;
  g.globalAlpha = 0.1;
  g.fillRect(0, 0, w, h);
  g.globalAlpha = 1;
  g.fillRect(0, 0, w, 10);
  g.font = font(SANS, 24);
  g.fillStyle = DIM;
  if (side === 'left') {
    g.fillText('ATTIVITÀ', 24, 56);
    const bars = series(wall.newLeads, 22);
    const bw = (w - 48) / bars.length;
    for (const [i, b] of bars.entries()) {
      g.fillStyle = c;
      g.globalAlpha = i === bars.length - 1 ? 1 : 0.55;
      const bh = b * (h - 130) * (i === bars.length - 1 ? 1 + Math.sin(tick * 3) * 0.05 : 1);
      g.fillRect(24 + i * bw, h - 24 - bh, bw - 4, bh);
    }
    g.globalAlpha = 1;
  } else {
    g.fillText('CONNETTORI', 24, 56);
    const rows: [string, number, string][] = [
      ['attivi', wall.connectors.green, '#52e08a'],
      ['attenzione', wall.connectors.yellow, '#ffc247'],
      ['fermi', wall.connectors.red, '#ff5c6c'],
    ];
    for (const [i, [l, n, col]] of rows.entries()) {
      g.fillStyle = col;
      g.beginPath();
      g.arc(40, 108 + i * 62, 12, 0, Math.PI * 2);
      g.fill();
      g.font = font(MONO, 40);
      g.fillStyle = TEXT;
      g.fillText(String(n), 72, 122 + i * 62);
      g.font = font(SANS, 24);
      g.fillStyle = DIM;
      g.fillText(l, 130, 120 + i * 62);
    }
  }
  scanlines(g, w, h);
  s.tex.needsUpdate = true;
}

export function paintMaps(s: LiveScreen, tick: number, wall = false) {
  const { ctx: g, w, h } = s;
  g.fillStyle = '#04141a';
  g.fillRect(0, 0, w, h);
  g.strokeStyle = '#27c3d6';
  g.globalAlpha = 0.25;
  g.lineWidth = 1;
  const step = wall ? 48 : 40;
  for (let x = 0; x <= w; x += step) {
    g.beginPath();
    g.moveTo(x, 0);
    g.lineTo(x, h);
    g.stroke();
  }
  for (let y = 0; y <= h; y += step) {
    g.beginPath();
    g.moveTo(0, y);
    g.lineTo(w, y);
    g.stroke();
  }
  g.globalAlpha = 1;
  const pts = series(wall ? 3 : 8, 18);
  for (const [i, p] of pts.entries()) {
    const x = ((i * 0.137 + 0.08) % 1) * w;
    const y = p * h;
    const pulse = (Math.sin(tick * 2 + i) * 0.5 + 0.5) * 6;
    g.fillStyle = i % 5 === 0 ? '#ffc247' : '#52e0d0';
    g.beginPath();
    g.arc(x, y, 5 + pulse * 0.4, 0, Math.PI * 2);
    g.fill();
  }
  scanlines(g, w, h);
  s.tex.needsUpdate = true;
}

export function paintArchive(s: LiveScreen) {
  const { ctx: g, w, h } = s;
  g.fillStyle = '#120d07';
  g.fillRect(0, 0, w, h);
  g.fillStyle = '#ffc247';
  g.globalAlpha = 0.12;
  g.fillRect(0, 0, w, h);
  g.globalAlpha = 1;
  g.fillRect(0, 0, w, 10);
  g.font = font(SANS, 24);
  g.fillStyle = DIM;
  g.fillText('ARCHIVIO · DRIVE', 24, 52);
  const names = ['01_Brand', '02_Contratti', '03_Marketing', '04_Report', '05_Materiali', '06_Fatture'];
  for (const [i, n] of names.entries()) {
    g.fillStyle = '#ffc247';
    g.globalAlpha = 0.85;
    g.fillRect(24, 84 + i * 40, 22, 16);
    g.globalAlpha = 1;
    g.font = font(MONO, 22);
    g.fillStyle = TEXT;
    g.fillText(n, 62, 100 + i * 40);
  }
  scanlines(g, w, h);
  s.tex.needsUpdate = true;
}

/** Proporzione (larghezza/altezza) di un quad dallo spazio del mondo. */
export function quadAspect(mesh: THREE.Mesh): number {
  mesh.geometry.computeBoundingBox();
  const size = new THREE.Vector3();
  (mesh.geometry.boundingBox as THREE.Box3).getSize(size);
  const e = [size.x, size.y, size.z].sort((a, b) => b - a);
  return (e[0] as number) / Math.max(e[1] as number, 1e-3);
}
