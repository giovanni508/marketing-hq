import { inflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { pngToIco, renderIcon } from '../src/icons.ts';

describe('icone generate dal codice', () => {
  it('il PNG è valido, della dimensione chiesta e con pixel trasparenti agli angoli', () => {
    const png = renderIcon(32, 'ok');
    expect(png.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');
    expect(png.readUInt32BE(16)).toBe(32);
    expect(png.readUInt32BE(20)).toBe(32);
    const idatLen = png.readUInt32BE(33);
    const raw = inflateSync(png.subarray(41, 41 + idatLen));
    expect(raw.length).toBe((32 * 4 + 1) * 32);
    expect(raw[1 + 3]).toBe(0); // angolo in alto a sinistra: alfa 0
  });

  it('gli stati hanno colori diversi nel puntino', () => {
    const a = renderIcon(16, 'off');
    const b = renderIcon(16, 'ok');
    const c = renderIcon(16, null);
    expect(a.equals(b)).toBe(false);
    expect(b.equals(c)).toBe(false);
  });

  it('l ico contiene le immagini con gli scarti giusti', () => {
    const ico = pngToIco([
      { size: 16, png: renderIcon(16) },
      { size: 256, png: renderIcon(256) },
    ]);
    expect(ico.readUInt16LE(2)).toBe(1);
    expect(ico.readUInt16LE(4)).toBe(2);
    expect(ico[6]).toBe(16);
    expect(ico[16 + 6]).toBe(0); // 256 si scrive 0
    expect(ico.readUInt32LE(6 + 12)).toBe(6 + 32);
  });
});
