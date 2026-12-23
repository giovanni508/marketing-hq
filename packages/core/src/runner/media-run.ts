import type { DriveLink } from '../contracts/index.ts';
import { drivePath } from '../media/drive-path.ts';
import type { MediaGenerator, MediaOutcome } from '../media/generator.ts';
import { type MediaItem, type MediaItemResult, type MontageResult, mediaCount } from '../media/plan.ts';

/** Generazioni insieme: di più il servizio le rifiuta, di meno un pacchetto da 18 immagini dura troppo. */
export const MEDIA_CONCURRENCY = 3;

export interface GenerateMediaInput {
  draftId: string;
  items: readonly MediaItem[];
  /** Esito dei tentativi precedenti: ciò che è già salvato non si rifà e non si ripaga. */
  previous: readonly MediaItemResult[];
  /** Il Capo ha controllato che le generazioni incerte non sono avvenute. Vale solo per quelle. */
  resend: boolean;
  signal: AbortSignal;
  generator: MediaGenerator;
  /** Immagine di partenza, o foto da portare al formato, da Drive. Se lancia un errore, la voce non parte: niente spesa. */
  startImage(item: MediaItem): Promise<{ name: string; bytes: Uint8Array }>;
  /** Salva il file nella cartella del cliente. */
  save(item: MediaItem, out: Extract<MediaOutcome, { state: 'ready' }>): Promise<DriveLink>;
  /** Una spesa certa, una volta sola per voce. */
  paid(item: MediaItem): Promise<void>;
  /**
   * Scrive sulla bozza a che punto è ogni voce, prima di ogni invio e dopo ogni risposta: se questo computer si ferma, un
   * altro riparte da lì. Se lancia un errore prima di un invio, nessun altro invio parte.
   */
  checkpoint(results: MediaItemResult[]): Promise<void>;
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
  const doubt = (item: MediaItem) => before.get(item.id)?.stato === 'da-verificare';
  /** Si rimanda solo ciò che era incerto: chi ha già il numero della richiesta si riprende con quello. */
  const again = (item: MediaItem) => i.resend && (doubt(item) || !before.has(item.id));
  const baseOf = (item: MediaItem) => {
    const prev = before.get(item.id);
    const known = !again(item);
    return {
      id: item.id,
      etichetta: item.label,
      richiesta: (known && prev?.richiesta) || null,
      file: null,
      pagata: (known && prev?.pagata) || false,
    };
  };
  const results = new Map<string, MediaItemResult>();
  let stopped: string | null = null;

  // le scritture partono in ordine: l'ultima è sempre la fotografia più recente
  let writes: Promise<void> = Promise.resolve();
  const mark = (r: MediaItemResult): Promise<void> => {
    results.set(r.id, r);
    const now = i.items.map((item) => results.get(item.id) as MediaItemResult);
    const write = writes.then(() => i.checkpoint(now));
    writes = write.catch(() => {});
    return write;
  };

  const one = async (item: MediaItem): Promise<MediaItemResult> => {
    const base = baseOf(item);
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
        return failed(`${item.adapt ? 'foto' : 'immagine di partenza'} non leggibile: ${reasonOf(e)}`);
      }
    await i.onStart?.(item);
    let out: MediaOutcome;
    if (item.adapt)
      try {
        // una foto del cliente si ritaglia qui: nessun invio, nessuna spesa
        if (!startImage || !i.generator.adapt) throw new Error('questo computer non sa preparare le foto');
        out = { state: 'ready', requestId: null, ...(await i.generator.adapt(startImage, item)) };
      } catch (e) {
        return failed(reasonOf(e));
      }
    else
      try {
        out = await i.generator.generate({
          draftId: i.draftId,
          item,
          startImage,
          requestId: before.get(item.id)?.richiesta ?? null,
          resend: again(item),
          signal: i.signal,
          sending: () => mark({ ...base, stato: 'da-verificare', motivo: 'invio interrotto a metà' }),
          accepted: async (requestId) => {
            base.richiesta = requestId;
            await mark({ ...base, stato: 'non-riuscita', motivo: 'già inviata: si riprende' }).catch(
              () => {},
            );
          },
        });
      } catch (e) {
        // chi genera traduce i suoi errori: uno che arriva fin qui non dice se l'invio è partito
        out = { state: 'uncertain', reason: reasonOf(e) };
      }
    if (out.state === 'uncertain')
      return {
        ...base,
        richiesta: out.requestId ?? base.richiesta,
        stato: 'da-verificare',
        motivo: out.reason,
      };
    const { requestId } = out;
    // pronta, o accettata dal servizio e ancora in corso: in tutti e due i casi è addebitata
    if (!item.adapt && !base.pagata && (out.state === 'ready' || requestId !== null || out.charged)) {
      await i.paid(item);
      base.pagata = true;
    }
    if (out.state === 'failed') {
      if (out.stop) stopped = out.reason;
      // richiesta chiusa: la prossima sarà un'altra, con la sua spesa
      return failed(out.reason, { richiesta: requestId, pagata: requestId !== null && base.pagata });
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
          return failed(`${item.adapt ? 'pronta' : 'generata'}, ma non salvata su Drive: ${reasonOf(e)}`, {
            richiesta: requestId,
          });
      }
  };

  const queue = i.items.filter((item) => {
    const prev = before.get(item.id);
    // salvata, o incerta senza la parola del Capo: in tutti e due i casi non si manda niente
    if (prev && (prev.stato === 'salvata' || (prev.stato === 'da-verificare' && !i.resend))) {
      results.set(item.id, prev);
      return false;
    }
    const base = baseOf(item);
    results.set(item.id, {
      ...base,
      stato: 'non-riuscita',
      motivo: base.richiesta ? 'già inviata: si riprende' : 'non ancora inviata',
    });
    return true;
  });
  const worker = async () => {
    for (let item = queue.shift(); item; item = queue.shift()) {
      const r = await one(item);
      await mark(r).catch(() => {});
      await i.onDone?.(item, r);
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, i.concurrency ?? MEDIA_CONCURRENCY) }, worker));
  await writes;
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

/** Un reel è pronto solo quando c'è il video finito: con le clip a posto manca ancora il montaggio. */
export function reelVerdict(clips: MediaVerdict, montage: MontageResult | null): MediaVerdict {
  if (!clips.ok) return clips;
  if (montage?.stato === 'salvata')
    return {
      ok: true,
      unverified: null,
      summary: `Reel pronto su Drive${montage.motivo ? ` (${montage.motivo})` : ''}`,
    };
  return {
    ok: false,
    unverified: null,
    summary: `Reel non montato${montage?.motivo ? `: ${montage.motivo}` : ''}. Con «Riprova» si rifà solo il montaggio`,
  };
}

export function mediaVerdict(items: readonly MediaItem[], results: readonly MediaItemResult[]): MediaVerdict {
  const by = (s: MediaItemResult['stato']) => results.filter((r) => r.stato === s);
  const saved = by('salvata').length;
  const failed = by('non-riuscita');
  const uncertain = by('da-verificare');
  const all = mediaCount(items);
  // viste dal Capo su MuAPI: ci sono, ma il file non è su Drive
  const away = by('salvata').filter((r) => !r.file).length;
  const some = saved - away === 0 ? 'Nessun file salvato' : `${saved - away} di ${all} su Drive`;
  if (uncertain.length > 0) {
    const note = `non si sa se il servizio ha ricevuto: ${list(uncertain)}. Controlla nella cronologia di MuAPI se ${uncertain.length === 1 ? 'è stata generata' : 'sono state generate'}`;
    return { ok: false, unverified: note, summary: `${some}. Da verificare: ${note}` };
  }
  if (failed.length > 0)
    return { ok: false, unverified: null, summary: `${some}. Non riuscite: ${list(failed)}` };
  return {
    ok: true,
    unverified: null,
    summary: away > 0 ? `${some}, il resto è su MuAPI` : `${all} ${readyWord(items)} su Drive`,
  };
}
