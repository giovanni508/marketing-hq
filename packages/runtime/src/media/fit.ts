import { type AdaptedMedia, type MediaSize, type MediaType, mediaType } from '@hq/core';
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

/**
 * Una foto del cliente al formato del post (decisione 565). Il ritaglio segue il soggetto, non il centro: spesso è una
 * foto orizzontale che diventa verticale. I dati del file si tolgono: una foto di telefono dice anche dove è stata fatta.
 */
export async function fitPhoto(
  photo: { name: string; bytes: Uint8Array },
  size: MediaSize,
): Promise<AdaptedMedia> {
  const type = mediaType(photo.bytes);
  if (type === null || type === 'mp4') throw new Error(`"${photo.name}" non è un'immagine PNG, JPG o WebP`);
  const sharp = await import('sharp').then(
    (m) => m.default,
    () => null,
  );
  if (!sharp) throw new Error('questo computer non sa ritagliare le foto');
  const image = sharp(photo.bytes, { limitInputPixels: 64_000_000 });
  const { width, height } = (await image.metadata()).autoOrient;
  const fitted = image
    .autoOrient()
    .resize(size.width, size.height, { fit: 'cover', position: sharp.strategy.attention });
  const extension = type === 'png' ? 'png' : 'jpg';
  const out = await (extension === 'png'
    ? fitted.png()
    : fitted.flatten({ background: '#ffffff' }).jpeg({ quality: 92 })
  ).toBuffer();
  const small = Math.min(width / size.width, height / size.height) < SOFT;
  return {
    content: new Uint8Array(out),
    extension,
    ...(small ? { note: `ingrandita: la foto è ${width}×${height}` } : {}),
  };
}
