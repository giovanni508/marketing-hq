import { z } from 'zod';
import { Id } from '../contracts/common.ts';
import {
  TELEGRAM_VOICE_MAX_BYTES,
  TELEGRAM_VOICE_MAX_SECONDS,
  type TranscriptResult,
} from '../contracts/telegram.ts';
import { hasHiddenChars } from './render.ts';

/**
 * Dettatura dall'app (decisioni 177-179): la casella degli ordini della Caverna ha un microfono. Il vocale segue lo
 * STESSO percorso dei vocali di Telegram (job `transcription` preso da un computer con la capacità `transcriber`,
 * whisper.cpp in locale), ma il testo non diventa una proposta: torna alla persona, che lo rilegge nella casella e
 * decide lei se inviarlo. Questo file sta fuori da `contracts/` perché non ne cambia i tipi: il payload è un JSON del job.
 */

export const DICTATION_MAX_SECONDS = TELEGRAM_VOICE_MAX_SECONDS;
export const DICTATION_MAX_BYTES = TELEGRAM_VOICE_MAX_BYTES;
/** Il testo dettato finisce nella casella degli ordini (stesso tetto di `orderToFury`). */
export const DICTATION_MAX_TEXT = 4000;
/** Il trascrittore finto non ascolta: in simulazione il testo è questo, e dice di essere finto. */
export const DICTATION_SIMULATED_MARK = '[trascrizione simulata]';
export const DICTATION_SIMULATED_TEXT = `${DICTATION_SIMULATED_MARK} prepara gli annunci di Natale`;
/** Messaggio del pulsante spento quando whisper.cpp non c'è (rimanda alla guida). */
export const DICTATION_NEEDS_WHISPER = 'Per dettare serve whisper.cpp sul computer: vedi la guida';

/** Formati che `MediaRecorder` produce (Chrome/Android: webm/opus; Safari: mp4/aac; Firefox: ogg/opus). */
export type DictationFormat = 'webm' | 'mp4' | 'ogg';
export const DICTATION_MIME: Record<DictationFormat, string> = {
  webm: 'audio/webm',
  mp4: 'audio/mp4',
  ogg: 'audio/ogg',
};

/** Tipo MIME senza parametri (`audio/webm;codecs=opus` -> `audio/webm`), in minuscolo. */
export const baseMime = (mime: string): string => mime.split(';')[0]?.trim().toLowerCase() ?? '';

/**
 * Formato dai primi byte, non dal tipo dichiarato (che arriva dal browser): EBML (webm), `ftyp` (mp4/m4a), `OggS`.
 * Tutto il resto, wav e mp3 compresi, non è ammesso per la dettatura: nessun microfono li produce.
 */
export function sniffDictationFormat(bytes: Uint8Array): DictationFormat | null {
  const at = (i: number, s: string) => [...s].every((c, k) => bytes[i + k] === c.charCodeAt(0));
  if (bytes.length < 12) return null;
  if (bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3) return 'webm';
  if (at(4, 'ftyp')) return 'mp4';
  if (at(0, 'OggS')) return 'ogg';
  return null;
}

export type DictationAudioCheck =
  { ok: true; format: DictationFormat; mimeType: string } | { ok: false; message: string };

/** Controllo di tipo, dimensione, durata e contenuto prima di conservare o convertire qualunque cosa. */
export function checkDictationAudio(input: {
  audio: Uint8Array;
  mimeType: string;
  durationSeconds: number;
}): DictationAudioCheck {
  if (!Number.isFinite(input.durationSeconds) || input.durationSeconds < 1)
    return { ok: false, message: 'Il vocale è troppo breve.' };
  if (input.durationSeconds > DICTATION_MAX_SECONDS)
    return { ok: false, message: `Il vocale può durare al massimo ${DICTATION_MAX_SECONDS} secondi.` };
  if (input.audio.byteLength === 0) return { ok: false, message: 'Il vocale è vuoto.' };
  if (input.audio.byteLength > DICTATION_MAX_BYTES)
    return { ok: false, message: 'Il vocale è troppo grande: registra più corto.' };
  const declared = baseMime(input.mimeType);
  const format = sniffDictationFormat(input.audio);
  if (!format || DICTATION_MIME[format] !== declared)
    return { ok: false, message: 'Formato audio non supportato.' };
  return { ok: true, format, mimeType: DICTATION_MIME[format] };
}

/** Payload del job `transcription` di una dettatura (nessun audio dentro). */
export const DictationJobPayload = z.object({
  dictationId: Id,
  storagePath: z.string().min(1).max(300),
  mimeType: z.enum(['audio/webm', 'audio/mp4', 'audio/ogg']),
  durationSeconds: z.number().int().min(1).max(DICTATION_MAX_SECONDS),
  language: z.literal('it'),
});
export type DictationJobPayload = z.infer<typeof DictationJobPayload>;

export type DictationStatus = 'transcribing' | 'done' | 'failed';

/** Stato di una dettatura come lo vede la persona (si legge una volta sola: poi la riga sparisce). */
export interface DictationState {
  id: Id;
  status: DictationStatus;
  text: string | null;
  error: string | null;
  /** Percorso dell'audio da cancellare dallo Storage (lo cancella il server fidato, mai la persona). */
  storagePath: string | null;
}

/** Lato DB delle dettature, con la sessione della persona (o del computer che trascrive) e le sue RLS. */
export interface DictationRepository {
  /**
   * RPC `start_dictation`, SOLO ruolo di servizio (server fidato): id e percorso (`dictation/<ws>/<id>.<ext>`) li genera
   * il server per la persona indicata; non Viewer, formato e durata, un computer DELLA PERSONA con `transcriber`.
   */
  start(input: {
    userId: Id;
    workspaceId: Id;
    dictationId: Id;
    storagePath: string;
    mimeType: string;
    durationSeconds: number;
  }): Promise<{ status: 'ok' | 'no_transcriber' | 'rate_limited'; jobId: Id | null }>;
  /** RPC `take_dictation`: lo stato; se è finita (o scaduta) la riga viene tolta. Solo il proprietario. */
  take(dictationId: Id): Promise<DictationState | null>;
  /** Pulizia periodica (servizio): righe vecchie di 10 minuti, job annullati; l'audio lo cancella il server PRIMA di `purge`. */
  stale(): Promise<Array<{ id: Id; storagePath: string }>>;
  /** Toglie le righe (già senza audio) vecchie di oltre 10 minuti. */
  purge(ids: Id[]): Promise<number>;
  /** RPC `cancel_dictation`: annulla job e riga. Solo il proprietario. */
  cancel(dictationId: Id): Promise<DictationState | null>;
  /** RPC `submit_dictation_transcript`: dal computer che tiene il job. Chiude il job. */
  submitTranscript(jobId: Id, deviceId: Id, result: TranscriptResult): Promise<void>;
}

/**
 * Testo trascritto = dato. Stesso controllo dei caratteri nascosti degli ordini di Telegram (decisioni 161-162) prima
 * di mostrarlo: se non è pulito non si mostra nulla.
 */
export function cleanDictatedText(text: string): { ok: true; text: string } | { ok: false; message: string } {
  const t = text.normalize('NFC').replace(/\r\n?/g, '\n').trim();
  if (!t) return { ok: false, message: 'Non ho sentito nulla: riprova o scrivi l\u2019ordine.' };
  if (t.length > DICTATION_MAX_TEXT)
    return { ok: false, message: 'Il testo è troppo lungo: registra più corto.' };
  if (hasHiddenChars(t))
    return { ok: false, message: 'Il testo contiene caratteri nascosti o di controllo: riscrivilo a mano.' };
  return { ok: true, text: t };
}
