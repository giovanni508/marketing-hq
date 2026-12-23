import type { Id } from '../contracts/index.ts';
import type { MediaSize } from './models.ts';
import type { MediaItem } from './plan.ts';

export interface MediaRequest {
  draftId: Id;
  item: MediaItem;
  /** Immagine di partenza, già letta da Drive. */
  startImage: { name: string; bytes: Uint8Array } | null;
  /** Richiesta già inviata da un tentativo precedente (anche su un altro computer): si riprende, non si ripaga. */
  requestId: string | null;
  /**
   * Il Capo ha controllato sul servizio che questa generazione incerta non è avvenuta: solo allora si può rifare un invio
   * di cui non si conosce l'esito. Con `requestId` presente, quella richiesta non vale più.
   */
  resend: boolean;
  signal: AbortSignal;
  /**
   * Da chiamare subito prima dell'invio: scrive sulla bozza che sta partendo, così un altro computer non rimanda ciò che
   * questo aveva già pagato. Se lancia un errore, l'invio non parte.
   */
  sending(): Promise<void>;
  /** Da chiamare appena il servizio dà il numero della richiesta. Non lancia errori. */
  accepted(requestId: string): Promise<void>;
}

export type MediaOutcome =
  | {
      state: 'ready';
      requestId: string | null;
      content: Uint8Array;
      extension: 'png' | 'jpg' | 'mp4';
      /** Cosa non è come chiesto, detto a chi guarda il file (es. non ritagliato). */
      note?: string;
    }
  /** Non riuscita di sicuro. Con `requestId` un nuovo tentativo riprende la stessa richiesta. */
  | {
      state: 'failed';
      reason: string;
      requestId: string | null;
      /** Non è riuscita ma il servizio l'ha addebitata, e non risulta un rimborso. */
      charged?: boolean;
      /** Le altre voci fallirebbero uguali (credito finito, chiave mancante): inutile inviarle. */
      stop?: boolean;
    }
  /** L'invio potrebbe essere arrivato e quindi essere stato pagato: non si rifà da solo. */
  | { state: 'uncertain'; reason: string; requestId?: string | null };

/**
 * Chi genera le immagini e i video (decisione 554). Implementazione vera: `MuapiGenerator` di `@hq/runtime`, sul computer
 * di chi approva e con il suo account; nelle prove un finto. Mai due invii per la stessa voce della stessa bozza, salvo un
 * rifiuto certo o la conferma del Capo.
 */
export interface MediaGenerator {
  generate(request: MediaRequest): Promise<MediaOutcome>;
  /** Porta una foto del cliente al formato del post, sul computer: niente servizio, niente spesa (decisione 565). */
  adapt?(photo: { name: string; bytes: Uint8Array }, item: MediaItem): Promise<AdaptedMedia>;
  /** Unisce le scene di un reel in un solo video MP4, sul computer (decisione 565). */
  montage?(input: MontageRequest): Promise<AdaptedMedia>;
  /** Questo computer sa montare: si chiede prima di pagare le clip. */
  canMontage?(): Promise<boolean>;
}

export interface AdaptedMedia {
  content: Uint8Array;
  extension: 'png' | 'jpg' | 'mp4';
  note?: string;
}

/** Una scena da montare: un file con il suo testo sopra, o il solo testo su un colore pieno (`#RRGGBB`). */
export interface MontageSource {
  seconds: number;
  text: string | null;
  media: { name: string; bytes: Uint8Array } | { background: string };
}

export interface MontageRequest {
  size: MediaSize;
  scenes: MontageSource[];
  signal: AbortSignal;
}

/** Peso massimo di una clip o di un video del cliente da montare. */
export const MONTAGE_SOURCE_MAX_BYTES = 300 * 1024 * 1024;

/** Peso massimo di una foto del cliente da cui partire. */
export const MEDIA_START_IMAGE_MAX_BYTES = 20 * 1024 * 1024;

/**
 * Capacità del computer che sa generare: il programma `muapi` c'è e l'account è collegato. Non è la spia del connettore
 * «MuAPI», che riguarda gli strumenti degli agenti dentro Claude Code.
 */
export const MEDIA_CAPABILITY = 'media';
