import { crc32, deflateSync } from 'node:zlib';

/**
 * Icone disegnate dal codice (nessun file binario nel repository): un quadrato arrotondato blu con una "H" bianca e,
 * per la tray, un puntino di stato in basso a destra (grigio: non collegato, giallo: da guardare, verde: tutto bene).
 * `renderIcon` restituisce un PNG RGBA; `pngToIco` lo incapsula in un `.ico` (Windows accetta PNG dentro l'ico).
 */
export type IconStatus = 'off' | 'warn' | 'ok' | null;

const BLUE: [number, number, number] = [30, 58, 138];
const WHITE: [number, number, number] = [255, 255, 255];
const DOT: Record<Exclude<IconStatus, null>, [number, number, number]> = {
  off: [148, 163, 184],
  warn: [245, 158, 11],
  ok: [34, 197, 94],
};

function insideRoundedSquare(x: number, y: number, r: number): boolean {
  // coordinate in [0,1]; angoli arrotondati con raggio r
  const cx = Math.min(Math.max(x, r), 1 - r);
  const cy = Math.min(Math.max(y, r), 1 - r);
  return (x - cx) ** 2 + (y - cy) ** 2 <= r * r;
}

function insideH(x: number, y: number): boolean {
  // "H": due montanti e una barra, nel riquadro centrale
  const left = x >= 0.28 && x <= 0.4;
  const right = x >= 0.6 && x <= 0.72;
  const bar = x >= 0.28 && x <= 0.72 && y >= 0.45 && y <= 0.55;
  return y >= 0.25 && y <= 0.75 && (left || right || bar);
}

/** Colore (con alfa) del punto (x,y) in [0,1]². */
function sample(x: number, y: number, status: IconStatus): [number, number, number, number] {
  if (status) {
    const d = Math.hypot(x - 0.76, y - 0.76);
    if (d <= 0.24) return d <= 0.18 ? [...DOT[status], 255] : [255, 255, 255, 255];
  }
  if (!insideRoundedSquare(x, y, 0.2)) return [0, 0, 0, 0];
  return insideH(x, y) ? [...WHITE, 255] : [...BLUE, 255];
}

function chunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body) >>> 0);
  return Buffer.concat([len, body, crc]);
}

/** PNG RGBA `size`×`size` (supercampionamento 4×4 per i bordi). */
export function renderIcon(size: number, status: IconStatus = null): Buffer {
  const SS = 4;
  const raw = Buffer.alloc((size * 4 + 1) * size);
  for (let py = 0; py < size; py++) {
    const row = py * (size * 4 + 1);
    raw[row] = 0; // filtro "none"
    for (let px = 0; px < size; px++) {
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      for (let sy = 0; sy < SS; sy++) {
        for (let sx = 0; sx < SS; sx++) {
          const [cr, cg, cb, ca] = sample(
            (px + (sx + 0.5) / SS) / size,
            (py + (sy + 0.5) / SS) / size,
            status,
          );
          r += cr * ca;
          g += cg * ca;
          b += cb * ca;
          a += ca;
        }
      }
      const n = SS * SS;
      const o = row + 1 + px * 4;
      raw[o] = a > 0 ? Math.round(r / a) : 0;
      raw[o + 1] = a > 0 ? Math.round(g / a) : 0;
      raw[o + 2] = a > 0 ? Math.round(b / a) : 0;
      raw[o + 3] = Math.round(a / n);
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // 8 bit
  ihdr[9] = 6; // RGBA
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

/** `.ico` con una o più immagini PNG (dimensioni fino a 256). */
export function pngToIco(images: Array<{ size: number; png: Buffer }>): Buffer {
  const head = Buffer.alloc(6);
  head.writeUInt16LE(1, 2); // tipo: icona
  head.writeUInt16LE(images.length, 4);
  const dir = Buffer.alloc(16 * images.length);
  let offset = 6 + dir.length;
  images.forEach((img, i) => {
    const o = i * 16;
    dir[o] = img.size >= 256 ? 0 : img.size;
    dir[o + 1] = img.size >= 256 ? 0 : img.size;
    dir.writeUInt16LE(1, o + 4); // piani
    dir.writeUInt16LE(32, o + 6); // bit per pixel
    dir.writeUInt32LE(img.png.length, o + 8);
    dir.writeUInt32LE(offset, o + 12);
    offset += img.png.length;
  });
  return Buffer.concat([head, dir, ...images.map((i) => i.png)]);
}
