import type { Id } from '../contracts/common.ts';
import { cutText, wellFormed } from '../text.ts';

/**
 * File di testo di una bozza (tabella `draft_files`, decisione 505): contenuto di landing, email, piani, per vederli
 * prima di approvare. Fuori dai contratti: è un deposito di sola aggiunta.
 */
export const DRAFT_FILE_MAX_CHARS = 200_000;

export type DraftFileMime = 'text/html' | 'text/markdown' | 'text/plain' | 'text/csv' | 'application/json';

export interface DraftFile {
  name: string;
  mime: DraftFileMime;
  content: string;
  position: number;
}

export interface DraftFileRepository {
  add(workspaceId: Id, draftId: Id, files: DraftFile[]): Promise<void>;
  /** In ordine di posizione. */
  list(workspaceId: Id, draftId: Id): Promise<DraftFile[]>;
}

const MIME: Record<string, DraftFileMime> = {
  html: 'text/html',
  md: 'text/markdown',
  txt: 'text/plain',
  csv: 'text/csv',
  json: 'application/json',
};

/** Nome del file con la sua estensione, una volta sola (il titolo può già averla). */
export const draftFileName = (title: string, format: string): string =>
  title.toLowerCase().endsWith(`.${format}`) ? title : `${title}.${format}`;

/** Dai file della consegna alle righe da salvare: solo i formati di testo, entro il tetto. */
export function draftFilesOf(files: ReadonlyArray<{ title: string; format: string; content: string }>): {
  rows: DraftFile[];
  skipped: string[];
} {
  const rows: DraftFile[] = [];
  const skipped: string[] = [];
  for (const f of files) {
    const mime = MIME[f.format];
    const name = cutText(draftFileName(wellFormed(f.title), f.format), 200);
    const content = wellFormed(f.content);
    // Postgres conta i caratteri, non le unità UTF-16
    if (!mime || [...content].length > DRAFT_FILE_MAX_CHARS) skipped.push(name);
    else rows.push({ name, mime, content, position: rows.length });
  }
  return { rows, skipped };
}
