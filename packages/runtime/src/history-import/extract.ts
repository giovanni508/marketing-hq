import { type ClientImportItemKind, HISTORY_IMPORT_LIMITS } from '@hq/core';
import { DEFAULT_TEXT_LIMITS, defaultExtractors, extractText, type TextExtractors } from '@hq/drive';
import { addCounts, type MinimizeResult, minimizePersonalData } from './minimize.ts';
import {
  looksLikeTelegram,
  looksLikeWhatsApp,
  parseEml,
  parseMbox,
  parseTelegram,
  parseWhatsApp,
} from './parsers.ts';
import { listZip, readZipEntry, ZipLimitError } from './zip.ts';

/**
 * Dal file al testo da leggere, tutto in locale e in codice (niente Claude, niente rete): riconosce il formato,
 * estrae il testo (WhatsApp, Telegram, email, pdf, docx, testo, zip), toglie i dati personali e restituisce parti
 * pronte da spezzare in pezzi. Le parti sono DATI: chi le usa le mette solo dentro `<dati_esterni>`.
 */

export interface ExtractedPart {
  /** Etichetta breve per il prompt (nome del file o `archivio/voce`), già ripulita dai dati personali. */
  label: string;
  kind: ClientImportItemKind;
  text: string;
}

export interface Extraction {
  kind: ClientImportItemKind;
  parts: ExtractedPart[];
  /** Perché non c'è testo: `unsupported` (formato non leggibile), `metadata_only` (immagini, audio, video), `zip_limits`. */
  reason: 'unsupported' | 'metadata_only' | 'zip_limits' | 'empty' | null;
  warnings: string[];
  /** Dati personali sostituiti (per tipo). */
  removed: MinimizeResult['counts'];
}

export interface ExtractOptions {
  extractors?: TextExtractors;
  maxChars?: number;
}

const EXT = (name: string): string => name.toLowerCase().match(/\.([a-z0-9]{1,8})$/)?.[1] ?? '';
const IMAGE = new Set([
  'jpg',
  'jpeg',
  'png',
  'gif',
  'webp',
  'heic',
  'heif',
  'bmp',
  'tif',
  'tiff',
  'svg',
  'raw',
  'psd',
  'ai',
]);
const AUDIO = new Set(['mp3', 'm4a', 'wav', 'ogg', 'opus', 'aac', 'flac', 'amr']);
const VIDEO = new Set(['mp4', 'mov', 'avi', 'mkv', 'webm', 'm4v', '3gp']);
const SHEET = new Set(['csv', 'tsv', 'xls', 'xlsx', 'ods', 'numbers']);
const TEXTLIKE = new Set(['txt', 'md', 'markdown', 'json', 'html', 'htm', 'xml', 'srt', 'vtt', 'log', 'rtf']);

/** Tipo di file per l'elenco dell'import (decide anche cosa si legge). */
export function itemKindOf(name: string, mimeType: string | null): ClientImportItemKind {
  const ext = EXT(name);
  const mime = (mimeType ?? '').toLowerCase();
  if (ext === 'zip' || mime === 'application/zip') return 'archive';
  if (ext === 'eml' || ext === 'mbox' || ext === 'mbx' || mime === 'message/rfc822') return 'email';
  if (IMAGE.has(ext) || mime.startsWith('image/')) return 'image';
  if (AUDIO.has(ext) || mime.startsWith('audio/')) return 'audio';
  if (VIDEO.has(ext) || mime.startsWith('video/')) return 'video';
  if (SHEET.has(ext)) return 'spreadsheet';
  if (ext === 'pdf' || ext === 'docx' || TEXTLIKE.has(ext) || mime.startsWith('text/')) return 'document';
  return 'other';
}

/** Come `itemKindOf`, ma guarda anche i primi byte: una chat `.txt` è WhatsApp, un `result.json` di Telegram è Telegram. */
export function itemKindOfContent(
  name: string,
  mimeType: string | null,
  bytes: Uint8Array | null,
): ClientImportItemKind {
  const kind = itemKindOf(name, mimeType);
  if (!bytes || kind !== 'document') return kind;
  const ext = EXT(name);
  if (ext === 'txt' || ext === 'log')
    return looksLikeWhatsApp(decode(bytes.subarray(0, 40_000))) ? 'whatsapp' : kind;
  if (ext === 'json') return looksLikeTelegram(decode(bytes.subarray(0, 400_000))) ? 'telegram' : kind;
  return kind;
}

function decode(bytes: Uint8Array): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes.subarray(2));
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes.subarray(2));
  return new TextDecoder('utf-8').decode(bytes).replace(/^\uFEFF/, '');
}

/** Estrae il testo di UN file non zip. */
async function extractOne(
  name: string,
  mimeType: string | null,
  bytes: Uint8Array,
  opts: Required<ExtractOptions>,
): Promise<{
  kind: ClientImportItemKind;
  text: string | null;
  reason: Extraction['reason'];
  warning?: string;
}> {
  const ext = EXT(name);
  const kind = itemKindOf(name, mimeType);
  if (kind === 'image' || kind === 'audio' || kind === 'video')
    return { kind, text: null, reason: 'metadata_only' };
  if (ext === 'eml') return { kind: 'email', text: parseEml(decode(bytes)).text, reason: null };
  if (ext === 'mbox' || ext === 'mbx')
    return { kind: 'email', text: parseMbox(decode(bytes)).text, reason: null };
  if (ext === 'pdf' || ext === 'docx') {
    try {
      const text = await extractText({ name, mimeType: mimeType ?? '', bytes }, opts.extractors, {
        ...DEFAULT_TEXT_LIMITS,
        maxSourceBytes: HISTORY_IMPORT_LIMITS.maxFileBytes,
        maxChars: opts.maxChars,
      });
      return text
        ? { kind: 'document', text, reason: null }
        : { kind: 'document', text: null, reason: 'empty' };
    } catch (e) {
      return { kind: 'document', text: null, reason: 'unsupported', warning: (e as Error).message };
    }
  }
  if (ext === 'xls' || ext === 'xlsx' || ext === 'ods' || ext === 'numbers')
    return { kind: 'spreadsheet', text: null, reason: 'unsupported' };
  if (kind === 'document' || kind === 'spreadsheet' || (kind === 'other' && looksText(bytes))) {
    const text = decode(bytes).replace(/\r\n?/g, '\n');
    if (ext === 'json' && looksLikeTelegram(text)) {
      const tg = parseTelegram(text);
      if (tg) return { kind: 'telegram', text: tg.text, reason: null };
    }
    if ((ext === 'txt' || ext === 'log' || ext === '') && looksLikeWhatsApp(text))
      return { kind: 'whatsapp', text: parseWhatsApp(text).text, reason: null };
    return { kind: kind === 'other' ? 'document' : kind, text, reason: null };
  }
  return { kind, text: null, reason: 'unsupported' };
}

/** Un file è testo se i primi KB non hanno byte NUL né troppi caratteri di sostituzione. */
function looksText(bytes: Uint8Array): boolean {
  const head = bytes.subarray(0, 4096);
  if (head.length === 0) return false;
  if (head.includes(0)) return false;
  const s = new TextDecoder('utf-8').decode(head);
  return (s.match(/\uFFFD/g)?.length ?? 0) / Math.max(s.length, 1) < 0.02;
}

/** Voci di un archivio che si leggono (il resto, in genere media, si ignora senza decomprimerlo). */
const ZIP_READABLE = new Set([
  'txt',
  'json',
  'eml',
  'mbox',
  'md',
  'csv',
  'html',
  'htm',
  'pdf',
  'docx',
  'log',
]);
/** Tetto di byte decompressi per voce e in totale per archivio. */
const ZIP_ENTRY_MAX = 64 * 1024 * 1024;
const ZIP_TOTAL_MAX = 256 * 1024 * 1024;

export async function extractFile(
  input: { name: string; mimeType: string | null; bytes: Uint8Array },
  options: ExtractOptions = {},
): Promise<Extraction> {
  const opts: Required<ExtractOptions> = {
    extractors: options.extractors ?? defaultExtractors,
    maxChars: options.maxChars ?? HISTORY_IMPORT_LIMITS.maxTextCharsPerFile,
  };
  const warnings: string[] = [];
  let removed: MinimizeResult['counts'] = {};
  const parts: ExtractedPart[] = [];
  let chars = 0;
  let truncated = false;
  const add = (label: string, kind: ClientImportItemKind, text: string) => {
    if (truncated || !text.trim()) return;
    const m = minimizePersonalData(text);
    removed = addCounts(removed, m.counts);
    let t = m.text;
    if (chars + t.length > opts.maxChars) {
      t = t.slice(0, Math.max(0, opts.maxChars - chars));
      truncated = true;
      warnings.push(`testo troncato oltre ${opts.maxChars} caratteri`);
    }
    chars += t.length;
    if (t.trim()) parts.push({ label: minimizePersonalData(label).text, kind, text: t });
  };

  const kind = itemKindOf(input.name, input.mimeType);
  if (kind === 'archive') {
    let entries: ReturnType<typeof listZip>;
    try {
      entries = listZip(input.bytes);
    } catch (e) {
      if (e instanceof ZipLimitError)
        return { kind, parts: [], reason: 'zip_limits', warnings: [e.message], removed };
      throw e;
    }
    let budget = ZIP_TOTAL_MAX;
    let ignored = 0;
    for (const entry of entries) {
      if (entry.isDirectory || /(^|\/)__MACOSX\//.test(entry.name) || /(^|\/)\.DS_Store$/.test(entry.name))
        continue;
      const ext = EXT(entry.name);
      if (!ZIP_READABLE.has(ext)) {
        ignored++;
        continue;
      }
      try {
        const data = readZipEntry(input.bytes, entry, Math.min(ZIP_ENTRY_MAX, budget));
        budget -= data.length;
        const one = await extractOne(entry.name, null, data, opts);
        if (one.warning) warnings.push(one.warning);
        if (one.text) {
          add(`${input.name}/${entry.name}`, one.kind, one.text);
        }
      } catch (e) {
        if (e instanceof ZipLimitError) {
          warnings.push(e.message);
          if (budget <= 0) break;
        } else warnings.push(`"${entry.name}" non letto`);
      }
    }
    if (ignored > 0) warnings.push(`${ignored} file multimediali o di altro tipo nell'archivio ignorati`);
    return {
      kind,
      parts,
      reason:
        parts.length === 0
          ? warnings.some((w) => /sospett|troppo|archivio/.test(w))
            ? 'zip_limits'
            : 'empty'
          : null,
      warnings,
      removed,
    };
  }

  const one = await extractOne(input.name, input.mimeType, input.bytes, opts);
  if (one.warning) warnings.push(one.warning);
  if (one.text) add(input.name, one.kind, one.text);
  return {
    kind: one.kind,
    parts,
    reason: parts.length === 0 ? (one.reason ?? 'empty') : null,
    warnings,
    removed,
  };
}
