/**
 * Stato del modulo "vocale finto" del telefono simulato. Dopo l'invio riuscito la casella del testo si svuota e la
 * spunta "inoltrato" si toglie (come per il testo); la durata resta, perché di solito si ripete. Se l'invio fallisce
 * (`onSend` risponde false) il compositore non arriva qui: il testo resta e si può riprovare.
 */
export interface VoiceForm {
  say: string;
  secs: string;
  forwarded: boolean;
}

export const voiceFormAfterSend = (prev: VoiceForm): VoiceForm => ({ ...prev, say: '', forwarded: false });
