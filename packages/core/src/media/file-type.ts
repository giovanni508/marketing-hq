export type MediaType = 'png' | 'jpg' | 'webp' | 'mp4';

/** Che file è davvero, dai primi byte: il nome, l'indirizzo e il tipo dichiarato non bastano. */
export function mediaType(b: Uint8Array): MediaType | null {
  const ascii = (from: number, to: number) => String.fromCharCode(...b.subarray(from, to));
  if (b[0] === 0x89 && ascii(1, 4) === 'PNG') return 'png';
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpg';
  if (ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') return 'webp';
  if (ascii(4, 8) === 'ftyp') return 'mp4';
  return null;
}
