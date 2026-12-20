import { createHash } from 'node:crypto';

/** Impronta SHA-256 (esadecimale minuscola) del contenuto: due file uguali per un cliente si leggono una volta sola. */
export const sha256Hex = (data: Uint8Array | string): string =>
  createHash('sha256')
    .update(typeof data === 'string' ? Buffer.from(data, 'utf8') : data)
    .digest('hex');
