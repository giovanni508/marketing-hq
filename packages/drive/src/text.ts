import { inflateRawSync } from 'node:zlib';
import { DriveError } from './errors.ts';

/**
 * Limiti per i file non fidati (caricati dal cliente o da chiunque abbia accesso alla cartella).
 * Un file oltre i limiti non si legge: l'agente vede il nome e il link, non il contenuto.
 */
export interface TextLimits {
  /** Dimensione massima del file da scaricare e analizzare. */
  maxSourceBytes: number;
  /** Totale massimo decompresso di un .docx (difesa dagli zip bomb, verificato decomprimendo davvero). */
  maxUnzippedBytes: number;
  /** Pagine massime lette da un PDF. */
  maxPdfPages: number;
  /** Caratteri massimi restituiti all'agente. */
  maxChars: number;
}

export const DEFAULT_TEXT_LIMITS: TextLimits = {
  maxSourceBytes: 20 * 1024 * 1024,
  maxUnzippedBytes: 60 * 1024 * 1024,
  maxPdfPages: 300,
  maxChars: 300_000,
};

export function assertSourceSize(name: string, size: number | null | undefined, limits: TextLimits): void {
  if (size != null && size > limits.maxSourceBytes)
    throw new DriveError(
      'unsupported',
      `"${name}" è troppo grande da leggere (${Math.ceil(size / 1024 / 1024)} MB, limite ${Math.floor(limits.maxSourceBytes / 1024 / 1024)} MB)`,
    );
}

/**
 * Controlla un archivio zip (.docx) prima di passarlo a mammoth: decomprime ogni voce con un tetto sul
 * totale, così le dimensioni dichiarate nell'archivio (falsificabili) non contano.
 */
export function assertZipWithinLimit(bytes: Uint8Array, maxUnzippedBytes: number): void {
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
    const local = buf.readUInt32LE(p + 42);
    p += 46 + buf.readUInt16LE(p + 28) + buf.readUInt16LE(p + 30) + buf.readUInt16LE(p + 32);
    if (local + 30 > buf.length || buf.readUInt32LE(local) !== 0x04034b50)
      throw new Error('archivio zip non valido');
    const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    if (compressed === 0xffffffff || start + compressed > buf.length)
      throw new Error('archivio zip non valido');
    let size: number;
    if (method === 0) size = compressed;
    else if (method === 8) {
      try {
        size = inflateRawSync(buf.subarray(start, start + compressed), {
          maxOutputLength: Math.max(1, budget),
        }).length;
      } catch (cause) {
        if ((cause as NodeJS.ErrnoException).code === 'ERR_BUFFER_TOO_LARGE' || cause instanceof RangeError)
          throw new DriveError('unsupported', 'documento troppo grande una volta decompresso', { cause });
        throw cause;
      }
    } else throw new Error(`compressione zip non supportata (${method})`);
    budget -= size;
    if (budget < 0) throw new DriveError('unsupported', 'documento troppo grande una volta decompresso');
  }
}

const TEXT_EXT = /\.(txt|md|markdown|csv|json|html?|xml|srt|vtt)$/i;
const DOCX_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

export type TextKind = 'text' | 'pdf' | 'docx' | 'unsupported';

export function detectTextKind(name: string, mimeType: string): TextKind {
  const mime = mimeType.toLowerCase();
  if (mime.startsWith('text/') || mime === 'application/json' || TEXT_EXT.test(name)) return 'text';
  if (mime === 'application/pdf' || /\.pdf$/i.test(name)) return 'pdf';
  if (mime === DOCX_MIME || /\.docx$/i.test(name)) return 'docx';
  return 'unsupported';
}

export interface TextExtractors {
  pdf(bytes: Uint8Array, limits?: TextLimits): Promise<string>;
  docx(bytes: Uint8Array): Promise<string>;
}

/** Estrattori reali (caricati solo quando servono, per non appesantire l'avvio). */
export const defaultExtractors: TextExtractors = {
  async pdf(bytes, limits = DEFAULT_TEXT_LIMITS) {
    const { getDocumentProxy } = await import('unpdf');
    const pdf = await getDocumentProxy(new Uint8Array(bytes));
    try {
      const pages: string[] = [];
      let chars = 0;
      const last = Math.min(pdf.numPages, limits.maxPdfPages);
      for (let i = 1; i <= last && chars < limits.maxChars; i++) {
        const content = await (await pdf.getPage(i)).getTextContent();
        const text = content.items.map((it) => ('str' in it ? it.str : '')).join(' ');
        pages.push(text);
        chars += text.length;
      }
      return pages.join('\n');
    } finally {
      await pdf.loadingTask.destroy();
    }
  },
  async docx(bytes) {
    const mammoth = await import('mammoth');
    const { value } = await mammoth.extractRawText({ buffer: Buffer.from(bytes) });
    return value;
  },
};

/** Testo estratto da txt/md/pdf/docx; null per i tipi non leggibili (immagini, video, …). */
export async function extractText(
  input: { name: string; mimeType: string; bytes: Uint8Array },
  extractors: TextExtractors = defaultExtractors,
  limits: TextLimits = DEFAULT_TEXT_LIMITS,
): Promise<string | null> {
  const kind = detectTextKind(input.name, input.mimeType);
  if (kind === 'unsupported') return null;
  assertSourceSize(input.name, input.bytes.byteLength, limits);
  try {
    let text: string;
    switch (kind) {
      case 'text':
        text = new TextDecoder('utf-8').decode(input.bytes);
        break;
      case 'pdf':
        text = await extractors.pdf(input.bytes, limits);
        break;
      case 'docx':
        assertZipWithinLimit(input.bytes, limits.maxUnzippedBytes);
        text = await extractors.docx(input.bytes);
        break;
    }
    const clean = text
      .replace(/^\uFEFF/, '')
      .replace(/\r\n?/g, '\n')
      .trim();
    return clean.length > limits.maxChars
      ? `${clean.slice(0, limits.maxChars)}\n\n[… testo troncato: il file è più lungo di ${limits.maxChars} caratteri]`
      : clean;
  } catch (cause) {
    if (cause instanceof DriveError) throw cause;
    throw new DriveError('unsupported', `impossibile estrarre il testo da "${input.name}"`, { cause });
  }
}
