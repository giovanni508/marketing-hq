import { DriveError } from './errors.ts';
import { pptxText, xlsxText } from './office.ts';
import { assertZipWithinLimit } from './zip.ts';

export { assertZipWithinLimit };

/**
 * Limiti per i file non fidati (caricati dal cliente o da chiunque abbia accesso alla cartella).
 * Un file oltre i limiti non si legge: l'agente vede il nome e il link, non il contenuto.
 */
export interface TextLimits {
  /** Dimensione massima del file da scaricare e analizzare. */
  maxSourceBytes: number;
  /** Totale massimo decompresso di un .docx, .xlsx o .pptx (difesa dagli zip bomb, verificato decomprimendo davvero). */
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

export function assertSourceSize(
  name: string,
  size: number | null | undefined,
  limits: Pick<TextLimits, 'maxSourceBytes'>,
): void {
  if (size != null && size > limits.maxSourceBytes)
    throw new DriveError(
      'unsupported',
      `"${name}" è troppo grande da leggere (${Math.ceil(size / 1024 / 1024)} MB, limite ${Math.floor(limits.maxSourceBytes / 1024 / 1024)} MB)`,
    );
}

const TEXT_EXT = /\.(txt|md|markdown|csv|json|html?|xml|srt|vtt)$/i;
const OFFICE = 'application/vnd.openxmlformats-officedocument';
const DOCX_MIME = `${OFFICE}.wordprocessingml.document`;
export const XLSX_MIME = `${OFFICE}.spreadsheetml.sheet`;
const PPTX_MIME = `${OFFICE}.presentationml.presentation`;

export type TextKind = 'text' | 'pdf' | 'docx' | 'xlsx' | 'pptx' | 'unsupported';

export function detectTextKind(name: string, mimeType: string): TextKind {
  const mime = mimeType.toLowerCase();
  if (mime.startsWith('text/') || mime === 'application/json' || TEXT_EXT.test(name)) return 'text';
  if (mime === 'application/pdf' || /\.pdf$/i.test(name)) return 'pdf';
  if (mime === DOCX_MIME || /\.docx$/i.test(name)) return 'docx';
  if (mime === XLSX_MIME || /\.xlsx$/i.test(name)) return 'xlsx';
  if (mime === PPTX_MIME || /\.pptx$/i.test(name)) return 'pptx';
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

/** Testo estratto da txt/md/pdf/docx/xlsx/pptx; null per i tipi non leggibili (immagini, video, …). */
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
      case 'xlsx':
        text = xlsxText(input.bytes, limits);
        break;
      case 'pptx':
        text = pptxText(input.bytes, limits);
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
