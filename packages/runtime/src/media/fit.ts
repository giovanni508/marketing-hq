import type { MediaSize } from '@hq/core';
import type { MediaType } from './download.ts';
import type { MediaFile } from './journal.ts';

/** Sotto questa misura rispetto al formato chiesto, ingrandire si vede. */
const SOFT = 0.75;

/**
 * Porta l'immagine al formato esatto dell'annuncio: i modelli danno proporzioni vicine, non i pixel. Ritaglia dal centro
 * ciò che avanza e tiene i dati del file (anche quelli che dicono che è generata). Se il pezzo che ritaglia non c'è su
 * questo computer, il file resta com'è e si dice.
 */
export async function fitImage(
  bytes: Uint8Array,
  type: Exclude<MediaType, 'mp4'>,
  size: MediaSize,
): Promise<MediaFile> {
  const want = `${size.width}×${size.height}`;
  const sharp = await import('sharp').then(
    (m) => m.default,
    () => null,
  );
  if (!sharp) {
    if (type === 'webp') throw new Error('questo computer non sa convertire il formato WebP');
    return { content: bytes, extension: type, note: `da ritagliare a ${want}` };
  }
  // un'immagine enorme dichiarata in pochi byte non deve riempire la memoria
  const image = sharp(bytes, { limitInputPixels: 64_000_000 });
  const { width = 0, height = 0 } = await image.metadata();
  const extension = type === 'png' ? 'png' : 'jpg';
  if (width === size.width && height === size.height && type !== 'webp') return { content: bytes, extension };
  const fitted = image.resize(size.width, size.height, { fit: 'cover' }).keepMetadata();
  const out = await (extension === 'png' ? fitted.png() : fitted.jpeg({ quality: 92 })).toBuffer();
  const small = Math.min(width / size.width, height / size.height) < SOFT;
  return {
    content: new Uint8Array(out),
    extension,
    ...(small ? { note: `ingrandita: generata a ${width}×${height}` } : {}),
  };
}
