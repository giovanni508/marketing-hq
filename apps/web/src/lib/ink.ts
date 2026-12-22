/** Il fondo più chiaro su cui si scrive il nome di un agente (`--color-surface-3`): letto lì, si legge ovunque. */
const LIGHTEST = [0x26, 0x2e, 0x54] as const;
const ENOUGH = 4.6;

const channel = (v: number): number => {
  const x = v / 255;
  return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
};
const luminance = (rgb: readonly number[]): number =>
  0.2126 * channel(rgb[0] ?? 0) + 0.7152 * channel(rgb[1] ?? 0) + 0.0722 * channel(rgb[2] ?? 0);

export const contrast = (a: readonly number[], b: readonly number[]): number => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
};
export const rgbOf = (hex: string): number[] =>
  [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16));

const known = new Map<string, string>();

/** Il colore di un agente quando è testo: lo stesso, schiarito solo quanto serve per leggersi (contrasto ≥ 4,5). */
export function inkOf(color: string): string {
  if (!/^#[0-9a-f]{6}$/i.test(color)) return color;
  const before = known.get(color);
  if (before) return before;
  const base = rgbOf(color);
  let rgb = base;
  for (let t = 0.04; contrast(rgb, LIGHTEST) < ENOUGH && t <= 1; t += 0.04)
    rgb = base.map((v) => Math.round(v + (255 - v) * t));
  const ink = `#${rgb.map((v) => v.toString(16).padStart(2, '0')).join('')}`;
  known.set(color, ink);
  return ink;
}
