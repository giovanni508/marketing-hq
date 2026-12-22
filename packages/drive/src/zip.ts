import { inflateRawSync } from 'node:zlib';
import { DriveError } from './errors.ts';

/**
 * Legge un archivio zip (.docx, .xlsx, .pptx) decomprimendo davvero ogni voce con un tetto sul totale: le dimensioni
 * dichiarate nell'archivio sono falsificabili e non contano. Restituisce solo le voci chieste.
 */
export function readZipEntries(
  bytes: Uint8Array,
  maxUnzippedBytes: number,
  wanted: (name: string) => boolean = () => false,
): Map<string, Buffer> {
  const out = new Map<string, Buffer>();
  const buf = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 22 - 0xffff); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error('archivio zip non valido');
  const entries = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  let budget = maxUnzippedBytes;
  for (let n = 0; n < entries; n++) {
    if (p + 46 > buf.length || buf.readUInt32LE(p) !== 0x02014b50) throw new Error('archivio zip non valido');
    const method = buf.readUInt16LE(p + 10);
    const compressed = buf.readUInt32LE(p + 20);
    const nameLength = buf.readUInt16LE(p + 28);
    const local = buf.readUInt32LE(p + 42);
    const name = buf.subarray(p + 46, p + 46 + nameLength).toString('utf8');
    p += 46 + nameLength + buf.readUInt16LE(p + 30) + buf.readUInt16LE(p + 32);
    if (local + 30 > buf.length || buf.readUInt32LE(local) !== 0x04034b50)
      throw new Error('archivio zip non valido');
    const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    if (compressed === 0xffffffff || start + compressed > buf.length)
      throw new Error('archivio zip non valido');
    let data: Buffer;
    if (method === 0) data = buf.subarray(start, start + compressed);
    else if (method === 8) {
      try {
        data = inflateRawSync(buf.subarray(start, start + compressed), {
          maxOutputLength: Math.max(1, budget),
        });
      } catch (cause) {
        if ((cause as NodeJS.ErrnoException).code === 'ERR_BUFFER_TOO_LARGE' || cause instanceof RangeError)
          throw new DriveError('unsupported', 'documento troppo grande una volta decompresso', { cause });
        throw cause;
      }
    } else throw new Error(`compressione zip non supportata (${method})`);
    budget -= data.length;
    if (budget < 0) throw new DriveError('unsupported', 'documento troppo grande una volta decompresso');
    if (wanted(name)) out.set(name, data);
  }
  return out;
}

/**
 * Controlla un archivio zip (.docx) prima di passarlo a mammoth: decomprime ogni voce con un tetto sul
 * totale, così le dimensioni dichiarate nell'archivio (falsificabili) non contano.
 */
export function assertZipWithinLimit(bytes: Uint8Array, maxUnzippedBytes: number): void {
  readZipEntries(bytes, maxUnzippedBytes);
}
