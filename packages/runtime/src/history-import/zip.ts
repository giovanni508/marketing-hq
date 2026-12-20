import { inflateRawSync } from 'node:zlib';
import { HISTORY_IMPORT_LIMITS } from '@hq/core';

/**
 * Lettura prudente degli archivi zip dello storico (esportazioni WhatsApp con i media, cartelle compresse): limiti di
 * `HISTORY_IMPORT_LIMITS.zip` (voci, byte decompressi, rapporto 100:1, niente zip dentro zip). Le dimensioni
 * dichiarate nell'archivio si possono falsificare: ogni voce che si legge si decomprime con un tetto sui byte
 * davvero prodotti. Le voci che non servono (immagini, video, audio) non si decomprimono mai.
 */

export class ZipLimitError extends Error {
  readonly reason = 'zip_limits';
  constructor(message: string) {
    super(message);
    this.name = 'ZipLimitError';
  }
}

export interface ZipEntry {
  name: string;
  /** Dimensione dichiarata dopo la decompressione. */
  size: number;
  compressedSize: number;
  method: number;
  encrypted: boolean;
  isDirectory: boolean;
  /** Posizione dell'intestazione locale (uso interno). */
  offset: number;
}

const SIG_EOCD = 0x06054b50;
const SIG_CEN = 0x02014b50;
const SIG_LOC = 0x04034b50;

/** Elenca le voci dell'archivio e applica i limiti sull'elenco (numero, totale dichiarato, rapporto, annidamento). */
export function listZip(bytes: Uint8Array, limits = HISTORY_IMPORT_LIMITS.zip): ZipEntry[] {
  const buf = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 22 - 0xffff); i--) {
    if (buf.readUInt32LE(i) === SIG_EOCD) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new ZipLimitError('archivio zip non valido');
  const count = buf.readUInt16LE(eocd + 10);
  if (count === 0xffff || buf.readUInt32LE(eocd + 16) === 0xffffffff)
    throw new ZipLimitError('archivio zip64 non supportato');
  if (count > limits.maxEntries)
    throw new ZipLimitError(`troppe voci nell'archivio (${count} su ${limits.maxEntries})`);
  const entries: ZipEntry[] = [];
  let p = buf.readUInt32LE(eocd + 16);
  let declared = 0;
  for (let n = 0; n < count; n++) {
    if (p + 46 > buf.length || buf.readUInt32LE(p) !== SIG_CEN)
      throw new ZipLimitError('archivio zip non valido');
    const flags = buf.readUInt16LE(p + 8);
    const method = buf.readUInt16LE(p + 10);
    const compressed = buf.readUInt32LE(p + 20);
    const size = buf.readUInt32LE(p + 24);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const offset = buf.readUInt32LE(p + 42);
    if (compressed === 0xffffffff || size === 0xffffffff || offset === 0xffffffff)
      throw new ZipLimitError('archivio zip64 non supportato');
    const name = buf.toString(flags & 0x800 ? 'utf8' : 'latin1', p + 46, p + 46 + nameLen);
    p += 46 + nameLen + extraLen + commentLen;
    const isDirectory = name.endsWith('/');
    declared += size;
    if (declared > limits.maxUncompressedBytes)
      throw new ZipLimitError('archivio troppo grande una volta decompresso');
    if (!isDirectory && size > 1024 && compressed > 0 && size / compressed > limits.maxRatio)
      throw new ZipLimitError(`rapporto di compressione sospetto in "${name}" (oltre ${limits.maxRatio}:1)`);
    if (!isDirectory && size > 1024 && compressed === 0)
      throw new ZipLimitError(`voce "${name}" dichiarata senza dati compressi`);
    if (!limits.nested && /\.(zip|jar|7z|rar|tar|gz|tgz|bz2)$/i.test(name))
      throw new ZipLimitError(`archivio dentro l'archivio ("${name}"): non si apre`);
    entries.push({
      name,
      size,
      compressedSize: compressed,
      method,
      encrypted: (flags & 1) !== 0,
      isDirectory,
      offset,
    });
  }
  return entries;
}

/** Decomprime una voce con un tetto sui byte prodotti (anche se l'archivio dichiara meno). */
export function readZipEntry(bytes: Uint8Array, entry: ZipEntry, maxBytes: number): Uint8Array {
  if (entry.encrypted) throw new ZipLimitError(`"${entry.name}" è protetta da password`);
  const buf = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const o = entry.offset;
  if (o + 30 > buf.length || buf.readUInt32LE(o) !== SIG_LOC)
    throw new ZipLimitError('archivio zip non valido');
  const start = o + 30 + buf.readUInt16LE(o + 26) + buf.readUInt16LE(o + 28);
  const end = start + entry.compressedSize;
  if (end > buf.length) throw new ZipLimitError('archivio zip non valido');
  const raw = buf.subarray(start, end);
  if (entry.method === 0) {
    if (raw.length > maxBytes) throw new ZipLimitError(`"${entry.name}" è troppo grande`);
    return new Uint8Array(raw);
  }
  if (entry.method !== 8) throw new ZipLimitError(`compressione non supportata in "${entry.name}"`);
  try {
    return new Uint8Array(inflateRawSync(raw, { maxOutputLength: maxBytes }));
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ERR_BUFFER_TOO_LARGE' || e instanceof RangeError)
      throw new ZipLimitError(`"${entry.name}" è troppo grande una volta decompressa`);
    throw new ZipLimitError(`"${entry.name}" non si decomprime`);
  }
}
