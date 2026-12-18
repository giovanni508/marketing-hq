import { DriveError } from './errors.ts';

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
  pdf(bytes: Uint8Array): Promise<string>;
  docx(bytes: Uint8Array): Promise<string>;
}

/** Estrattori reali (caricati solo quando servono, per non appesantire l'avvio). */
export const defaultExtractors: TextExtractors = {
  async pdf(bytes) {
    const { extractText, getDocumentProxy } = await import('unpdf');
    const pdf = await getDocumentProxy(new Uint8Array(bytes));
    const { text } = await extractText(pdf, { mergePages: true });
    return text;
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
): Promise<string | null> {
  const kind = detectTextKind(input.name, input.mimeType);
  try {
    let text: string;
    switch (kind) {
      case 'text':
        text = new TextDecoder('utf-8').decode(input.bytes);
        break;
      case 'pdf':
        text = await extractors.pdf(input.bytes);
        break;
      case 'docx':
        text = await extractors.docx(input.bytes);
        break;
      default:
        return null;
    }
    return text
      .replace(/^\uFEFF/, '')
      .replace(/\r\n?/g, '\n')
      .trim();
  } catch (cause) {
    throw new DriveError('unsupported', `impossibile estrarre il testo da "${input.name}"`, { cause });
  }
}
