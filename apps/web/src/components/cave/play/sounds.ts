import { CLAP_MS, CRACK_MS } from './game';
import { onPlay, type Prank } from './play-store';
import { playPref } from './prefs';

/**
 * I suoni del gioco: brevi, bassi, generati al momento (nessun file). Si chiamano solo da un clic, così il browser li
 * permette e nessuno sente niente che non abbia chiesto lui.
 */
const VOLUME = 0.16;
let ctx: AudioContext | null = null;
let out: GainNode | null = null;
let noise: AudioBuffer | null = null;

function audio(): { c: AudioContext; to: GainNode; hiss: AudioBuffer } | null {
  try {
    if (!ctx) {
      ctx = new AudioContext();
      out = ctx.createGain();
      out.gain.value = VOLUME;
      out.connect(ctx.destination);
      noise = ctx.createBuffer(1, ctx.sampleRate * 0.5, ctx.sampleRate);
      const d = noise.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    }
    if (ctx.state === 'suspended') void ctx.resume();
    return out && noise ? { c: ctx, to: out, hiss: noise } : null;
  } catch {
    // audio non disponibile: il gioco va avanti in silenzio
    return null;
  }
}

/** Un soffio di rumore filtrato: `f0` → `f1` in `len` secondi. */
function whoosh(
  at: number,
  len: number,
  f0: number,
  f1: number,
  gain: number,
  q: number,
  attack = 0.5,
): void {
  const a = audio();
  if (!a) return;
  const t = a.c.currentTime + at;
  const src = a.c.createBufferSource();
  src.buffer = a.hiss;
  const band = a.c.createBiquadFilter();
  band.type = 'bandpass';
  band.Q.value = q;
  band.frequency.setValueAtTime(f0, t);
  band.frequency.exponentialRampToValueAtTime(f1, t + len);
  const g = a.c.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(gain, t + Math.max(0.002, len * attack));
  g.gain.exponentialRampToValueAtTime(0.0001, t + len);
  src.connect(band).connect(g).connect(a.to);
  src.start(t, Math.random() * 0.1, len + 0.02);
}
function note(
  at: number,
  freq: number,
  len: number,
  gain: number,
  type: OscillatorType = 'sine',
  to = freq,
): void {
  const a = audio();
  if (!a) return;
  const t = a.c.currentTime + at;
  const o = a.c.createOscillator();
  o.type = type;
  o.frequency.setValueAtTime(freq, t);
  o.frequency.exponentialRampToValueAtTime(to, t + len);
  const g = a.c.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(gain, t + 0.012);
  g.gain.exponentialRampToValueAtTime(0.0001, t + len);
  o.connect(g).connect(a.to);
  o.start(t);
  o.stop(t + len + 0.02);
}

let listening = false;
/** Da chiamare nel clic: apre l'audio (il browser lo permette solo lì) e da quel momento ogni scherzo ha il suo suono. */
export function readySounds(): void {
  if (!playPref('suoni')) return;
  audio();
  if (listening) return;
  listening = true;
  onPlay((p) => {
    if (p.prank) playSound(p.prank);
  });
}

function playSound(prank: Prank): void {
  if (!playPref('suoni') || !ctx) return;
  switch (prank) {
    case 'frusta': {
      const crack = CRACK_MS / 1000;
      whoosh(0.05, crack - 0.05, 380, 2400, 0.5, 1.2, 0.85);
      whoosh(crack, 0.07, 5200, 1700, 1.6, 0.6, 0.03);
      note(crack, 1500, 0.05, 0.35, 'triangle', 220);
      break;
    }
    case 'cinque': {
      const clap = CLAP_MS / 1000;
      whoosh(clap - 0.12, 0.12, 500, 1100, 0.18, 1, 0.8);
      whoosh(clap, 0.09, 1900, 900, 1.3, 0.8, 0.03);
      break;
    }
    case 'solletico':
      for (let i = 0; i < 5; i++) note(0.12 + i * 0.14, 720 + (i % 2) * 190, 0.09, 0.22, 'triangle', 980);
      break;
    case 'complimento':
      note(0.1, 659, 0.35, 0.28);
      note(0.24, 988, 0.5, 0.26);
      break;
  }
}

/** Quando la scena se ne va si spegne anche l'audio (il prossimo clic lo riapre). */
export function closeSounds(): void {
  void ctx?.close().catch(() => undefined);
  ctx = null;
  out = null;
  noise = null;
}
