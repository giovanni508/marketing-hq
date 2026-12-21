import type { StyleExampleKind, StyleGhlStatus, StyleGuideReply, StyleHints } from '@hq/core';
import type { GhlStyleExample, StyleRepository } from '@hq/db';

/** Ciò che il gestore usa del repository dello stile (sessione della persona di questo computer). */
export type StyleStorePort = Pick<StyleRepository, 'getRun' | 'listExamples' | 'report' | 'reportGhl'>;

/** Lettura di una pagina pubblica (anti-SSRF): `SafePageFetcher` sul computer, un finto nei test. */
export interface PageFetcher {
  fetch(url: string, signal?: AbortSignal): Promise<{ url: string; html: string }>;
}

export class PageFetchError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PageFetchError';
  }
}

/** Esito della lettura da GHL (in sola lettura, con il connettore di chi chiede). */
export interface StyleGhlResult {
  status: Exclude<StyleGhlStatus, 'no_location'>;
  /** Frase per il registro del computer (mai mostrata come istruzione). */
  detail?: string | null;
  examples: GhlStyleExample[];
  /** Chiamate negate dalla guardia (per il registro). */
  blocked?: number;
}

export interface StyleGhlReader {
  read(input: { locationId: string; clientName: string }, signal: AbortSignal): Promise<StyleGhlResult>;
}

/** Un esempio già letto e ripulito, pronto per chi scrive la guida (testo = DATO). */
export interface ReadExample {
  index: number;
  kind: StyleExampleKind;
  origin: string;
  title: string;
  note: string | null;
  text: string;
}

export interface StyleWriteInput {
  runId: string;
  clientName: string;
  examples: ReadExample[];
  hints: StyleHints;
  signal?: AbortSignal;
}

/** Chi scrive la guida: `ClaudeStyleWriter` (una chiamata senza strumenti) o un finto. */
export interface StyleGuideWriter {
  write(input: StyleWriteInput): Promise<StyleGuideReply>;
}

export class StyleWriteError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'StyleWriteError';
  }
}
