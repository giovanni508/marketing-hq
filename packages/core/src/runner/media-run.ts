import type { DriveLink } from '../contracts/index.ts';
import { drivePath } from '../media/drive-path.ts';
import type { MediaGenerator, MediaOutcome } from '../media/generator.ts';
import { type MediaItem, type MediaItemResult, mediaCount } from '../media/plan.ts';

/** Generazioni insieme: di più il servizio le rifiuta, di meno un pacchetto da 18 immagini dura troppo. */
export const MEDIA_CONCURRENCY = 3;

export interface GenerateMediaInput {
  draftId: string;
  items: readonly MediaItem[];
  /** Esito dei tentativi precedenti: ciò che è già salvato non si rifà e non si ripaga. */
  previous: readonly MediaItemResult[];
  /** Il Capo ha controllato che le generazioni incerte non sono avvenute. */
  resend: boolean;
  signal: AbortSignal;
  generator: MediaGenerator;
  /** Immagine di partenza da Drive. Se lancia un errore, la voce non parte: niente spesa. */
  startImage(item: MediaItem): Promise<{ name: string; bytes: Uint8Array }>;
  /** Salva il file nella cartella del cliente. */
  save(item: MediaItem, out: Extract<MediaOutcome, { state: 'ready' }>): Promise<DriveLink>;
  /** Una spesa certa, una volta sola per voce. */
  paid(item: MediaItem): Promise<void>;
  onStart?(item: MediaItem): Promise<void>;
  onDone?(item: MediaItem, result: MediaItemResult): Promise<void>;
  concurrency?: number;
}

const reasonOf = (e: unknown) => (e instanceof Error ? e.message : String(e));

/**
 * Genera le voci di una bozza approvata (decisione 554). Ogni file pronto si salva subito: se il giro si ferma a metà,
 * il tentativo dopo riparte da ciò che manca. Restituisce una voce di esito per ogni generazione, nell'ordine del piano.
 */
export async function generateMedia(i: GenerateMediaInput): Promise<MediaItemResult[]> {
  const before = new Map(i.previous.map((r) => [r.id, r]));
  const results = new Map<string, MediaItemResult>();
  let stopped: string | null = null;

  const one = async (item: MediaItem): Promise<MediaItemResult> => {
    const prev = before.get(item.id);
    const base = {
      id: item.id,
      etichetta: item.label,
      richiesta: prev?.richiesta ?? null,
      file: null,
      pagata: prev?.pagata ?? false,
    };
    const failed = (motivo: string, over: Partial<MediaItemResult> = {}): MediaItemResult => ({
      ...base,
      stato: 'non-riuscita',
      motivo,
      ...over,
    });
    if (i.signal.aborted) return failed('non inviata: lavoro fermato con Stop');
    if (stopped) return failed(`non inviata: ${stopped}`);
    let startImage: { name: string; bytes: Uint8Array } | null = null;
    if (item.startImage)
      try {
        startImage = await i.startImage(item);
      } catch (e) {
        return failed(`immagine di partenza non leggibile: ${reasonOf(e)}`);
      }
    await i.onStart?.(item);
    let out: MediaOutcome;
    try {
      out = await i.generator.generate({
        draftId: i.draftId,
        item,
        startImage,
        requestId: base.richiesta,
        resend: i.resend,
        signal: i.signal,
      });
    } catch (e) {
      // chi genera traduce i suoi errori: uno che arriva fin qui non dice se l'invio è partito
      out = { state: 'uncertain', reason: reasonOf(e) };
    }
    if (out.state === 'uncertain') return { ...base, stato: 'da-verificare', motivo: out.reason };
    const { requestId } = out;
    // pronta, o accettata dal servizio e ancora in corso: in tutti e due i casi è addebitata
    if (!base.pagata && (out.state === 'ready' || requestId !== null)) {
      await i.paid(item);
      base.pagata = true;
    }
    if (out.state === 'failed') {
      if (out.stop) stopped = out.reason;
      return failed(out.reason, { richiesta: requestId });
    }
    for (let attempt = 1; ; attempt++)
      try {
        const link = await i.save(item, out);
        return {
          ...base,
          richiesta: requestId,
          stato: 'salvata',
          file: { id: link.fileId, nome: link.name, url: link.url, percorso: drivePath(link) },
          motivo: out.note ?? null,
        };
      } catch (e) {
        if (attempt === 2)
          return failed(`generata, ma non salvata su Drive: ${reasonOf(e)}`, { richiesta: requestId });
      }
  };

  const queue = i.items.filter((item) => {
    const prev = before.get(item.id);
    if (prev?.stato !== 'salvata') return true;
    results.set(item.id, prev);
    return false;
  });
  const worker = async () => {
    for (let item = queue.shift(); item; item = queue.shift()) {
      const r = await one(item);
      results.set(item.id, r);
      await i.onDone?.(item, r);
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, i.concurrency ?? MEDIA_CONCURRENCY) }, worker));
  return i.items.map((item) => results.get(item.id) as MediaItemResult);
}

export interface MediaVerdict {
  ok: boolean;
  /** Presente = esito da verificare: nessun nuovo tentativo finché il Capo non controlla sul servizio. */
  unverified: string | null;
  /** L'esito in una frase, per chi legge. */
  summary: string;
}

const list = (r: readonly MediaItemResult[]) =>
  r
    .slice(0, 4)
    .map((x) => `${x.etichetta}${x.motivo ? ` (${x.motivo})` : ''}`)
    .join('; ') + (r.length > 4 ? ` e altre ${r.length - 4}` : '');

/** "1 immagine pronta", "6 immagini pronte", "1 video pronto", "2 video pronti". */
const readyWord = (items: readonly MediaItem[]) => {
  const video = items.every((x) => x.kind === 'video');
  if (items.length === 1) return video ? 'pronto' : 'pronta';
  return video ? 'pronti' : 'pronte';
};

export function mediaVerdict(items: readonly MediaItem[], results: readonly MediaItemResult[]): MediaVerdict {
  const by = (s: MediaItemResult['stato']) => results.filter((r) => r.stato === s);
  const saved = by('salvata').length;
  const failed = by('non-riuscita');
  const uncertain = by('da-verificare');
  const all = mediaCount(items);
  const some = saved === 0 ? 'Nessun file salvato' : `${saved} di ${all} su Drive`;
  if (uncertain.length > 0) {
    const note = `non si sa se il servizio ha ricevuto: ${list(uncertain)}. Controlla nella cronologia di MuAPI se ${uncertain.length === 1 ? 'è stata generata' : 'sono state generate'}`;
    return { ok: false, unverified: note, summary: `${some}. Da verificare: ${note}` };
  }
  if (failed.length > 0)
    return { ok: false, unverified: null, summary: `${some}. Non riuscite: ${list(failed)}` };
  return {
    ok: true,
    unverified: null,
    summary: `${all} ${readyWord(items)} su Drive`,
  };
}
