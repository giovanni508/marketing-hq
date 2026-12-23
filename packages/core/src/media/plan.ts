import type { JsonValue } from '../contracts/index.ts';
import { type MediaKind, type MediaSize, mediaModel, mediaModelNames } from './models.ts';

/**
 * Le generazioni di una bozza di spesa (decisione 554): cosa si genera, con quale modello e con quale prompt, letto dal
 * contenuto approvato. Dopo l'ok il computer genera queste voci e nient'altro.
 */
export interface MediaItem {
  /** Stabile tra un tentativo e l'altro: "V1_1080x1350", "clip-2". */
  id: string;
  /** Come la legge una persona: "V1, 1080×1350". */
  label: string;
  kind: MediaKind;
  model: string;
  prompt: string;
  size: MediaSize;
  seconds: number | null;
  /** File su Drive da cui partire (percorso logico o link), se il modello ne vuole uno. */
  startImage: string | null;
}

export interface MediaPlan {
  service: 'muapi';
  items: MediaItem[];
}

const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() !== '' ? v : null);
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

function sizeOf(format: string | null): MediaSize | null {
  const m = /^([0-9]{3,4})x([0-9]{3,4})$/.exec(format ?? '');
  return m ? { width: Number(m[1]), height: Number(m[2]) } : null;
}
const times = (format: string) => format.replace('x', '×');

type Reader = (p: Record<string, unknown>) => { items: MediaItem[]; issues: string[] };

/** Un'immagine per variante e formato: tutte, una volta sola. */
const statics: Reader = (p) => {
  const issues: string[] = [];
  const items: MediaItem[] = [];
  const wanted = arr(p.idVarianti).flatMap((v) => arr(p.formati).map((f) => `${v}_${f}`));
  for (const [i, raw] of arr(p.generazioni).entries()) {
    const g = isObj(raw) ? raw : {};
    const variant = str(g.variante);
    const format = str(g.formato);
    const prompt = str(g.prompt);
    const size = sizeOf(format);
    if (!variant || !format || !size || !prompt) {
      issues.push(`generazione ${i + 1}: servono variante, formato e prompt`);
      continue;
    }
    const id = `${variant}_${format}`;
    if (!wanted.includes(id))
      issues.push(`generazione ${i + 1}: ${variant} ${format} non è tra idVarianti × formati`);
    if (items.some((x) => x.id === id)) issues.push(`generazione ${i + 1}: ${variant} ${format} è ripetuta`);
    items.push({
      id,
      label: `${variant}, ${times(format)}`,
      kind: 'image',
      model: str(g.modello) ?? str(p.modello) ?? '',
      prompt,
      size,
      seconds: null,
      startImage: str(g.immagine_di_partenza),
    });
  }
  const missing = wanted.filter((id) => !items.some((x) => x.id === id));
  if (missing.length > 0)
    issues.push(`in "generazioni" manca il prompt di: ${missing.join(', ').replaceAll('_', ' ')}`);
  return { items, issues };
};

const clips: Reader = (p) => {
  const size = sizeOf(str(p.formato)) ?? { width: 1080, height: 1920 };
  const items = arr(p.generazioni).map((raw, i): MediaItem => {
    const g = isObj(raw) ? raw : {};
    const scenes = arr(g.scene).filter((n) => typeof n === 'number');
    return {
      id: `clip-${i + 1}`,
      label: `clip ${i + 1}${scenes.length > 0 ? ` (${scenes.length === 1 ? 'scena' : 'scene'} ${scenes.join(', ')})` : ''}`,
      kind: 'video',
      model: str(g.modello) ?? '',
      prompt: str(g.prompt) ?? '',
      size,
      seconds: typeof g.durata_secondi === 'number' ? g.durata_secondi : null,
      startImage: str(g.immagine_di_partenza),
    };
  });
  return { items, issues: [] };
};

const READERS: Record<string, Reader> = {
  'creativita-statiche': statics,
  'script-video-ads': clips,
};

function modelIssues(items: readonly MediaItem[]): string[] {
  const issues: string[] = [];
  for (const it of items) {
    const m = mediaModel(it.model);
    if (!m || m.kind !== it.kind) {
      issues.push(
        `${it.label}: HQ non sa generare ${it.kind === 'image' ? 'immagini' : 'video'} con il modello "${it.model}". Usa uno di questi: ${mediaModelNames(it.kind).join(', ')}`,
      );
      continue;
    }
    if (it.prompt.trim() === '') issues.push(`${it.label}: manca il prompt`);
    if (m.startImage === 'required' && !it.startImage)
      issues.push(
        `${it.label}: "${it.model}" parte da un'immagine, serve immagine_di_partenza (un file su Drive), oppure un modello che parte dal solo testo`,
      );
    if (m.startImage === 'none' && it.startImage)
      issues.push(`${it.label}: "${it.model}" non accetta un'immagine di partenza`);
    if (m.seconds && it.seconds !== null && !m.seconds.includes(it.seconds))
      issues.push(`${it.label}: "${it.model}" dura ${m.seconds.join(' o ')} secondi, non ${it.seconds}`);
  }
  return issues;
}

/**
 * Piano delle generazioni di una bozza. `null` = non è un'azione che genera, o la generazione non passa da MuAPI.
 * Con `issues` la bozza non si può generare da sola: alla creazione l'agente la corregge, una vecchia si fa a mano.
 */
export function readMediaPlan(
  actionId: string,
  payload: JsonValue | unknown,
): { plan: MediaPlan; issues: string[] } | null {
  const read = Object.hasOwn(READERS, actionId) ? READERS[actionId] : undefined;
  if (!read || !isObj(payload) || payload.servizio !== 'muapi') return null;
  const { items, issues } = read(payload);
  if (items.length === 0 && issues.length === 0) issues.push('nessuna generazione da fare');
  return { plan: { service: 'muapi', items }, issues: [...issues, ...modelIssues(items)] };
}

/** Il piano, solo se si può eseguire così com'è. */
export function mediaPlanOf(actionId: string, payload: JsonValue | unknown): MediaPlan | null {
  const read = readMediaPlan(actionId, payload);
  return read && read.issues.length === 0 ? read.plan : null;
}

/** Di cosa parla la spesa, per chi la approva: "6 immagini". */
export function mediaCount(items: ReadonlyArray<Pick<MediaItem, 'kind'>>): string {
  const n = items.length;
  if (items.every((i) => i.kind === 'video')) return `${n} video`;
  return n === 1 ? '1 immagine' : `${n} immagini`;
}

// ---------------------------------------------------------------------------
// Esito sulla bozza

export type MediaItemState = 'salvata' | 'non-riuscita' | 'da-verificare';

/** Una voce dell'esito, come resta in `executionResult.generazioni`. */
export interface MediaItemResult {
  id: string;
  etichetta: string;
  stato: MediaItemState;
  /** Id della richiesta sul servizio: con questo un nuovo tentativo riprende il file senza ripagarlo. */
  richiesta: string | null;
  file: { id: string; nome: string; url: string; percorso: string } | null;
  /** La spesa è già nel registro dei costi: un nuovo tentativo non la conta due volte. */
  pagata: boolean;
  motivo: string | null;
}

const STATES: readonly string[] = ['salvata', 'non-riuscita', 'da-verificare'];

/** Il Capo ha controllato sul servizio che le generazioni incerte non sono avvenute: si possono rifare. */
export function mediaResendAllowed(executionResult: JsonValue | unknown): boolean {
  if (!isObj(executionResult)) return false;
  // un tentativo rifiutato prima di partire non cancella ciò che il Capo ha detto
  if (executionResult.nonPartita === true) return mediaResendAllowed(executionResult.esitoPrecedente);
  return isObj(executionResult.conferma) && executionResult.conferma.esito === 'not_executed';
}

/** Il Capo ha visto le generazioni incerte sul servizio: ci sono, sono pagate, ma il file HQ non ce l'ha. */
const SEEN_BY_CAPO = 'c’è su MuAPI, ma non su Drive: scaricala da lì';

/** Restano da fare anche se le incerte ci sono: per queste la bozza torna a «Riprova» invece di chiudersi. */
export const mediaStillToDo = (results: readonly MediaItemResult[]): MediaItemResult[] =>
  results.filter((r) => r.stato === 'non-riuscita');

/** Le voci già fatte (o no) dai tentativi precedenti; vuoto se la bozza non ha ancora un esito di questo tipo. */
export function mediaResultsOf(executionResult: JsonValue | unknown): MediaItemResult[] {
  if (!isObj(executionResult)) return [];
  // dopo la verifica del Capo l'esito precedente sta dentro la conferma
  if (!Array.isArray(executionResult.generazioni)) {
    const before = mediaResultsOf(executionResult.esitoPrecedente);
    const said = isObj(executionResult.conferma) ? executionResult.conferma.esito : null;
    return said === 'executed' || said === 'partial'
      ? before.map((r) =>
          r.stato === 'da-verificare' ? { ...r, stato: 'salvata', pagata: true, motivo: SEEN_BY_CAPO } : r,
        )
      : before;
  }
  return executionResult.generazioni.filter(isObj).flatMap((r): MediaItemResult[] => {
    const id = str(r.id);
    if (!id || typeof r.stato !== 'string' || !STATES.includes(r.stato)) return [];
    const f = isObj(r.file) ? r.file : null;
    return [
      {
        id,
        etichetta: str(r.etichetta) ?? id,
        stato: r.stato as MediaItemState,
        richiesta: str(r.richiesta),
        file:
          f && str(f.nome) && str(f.url)
            ? {
                id: str(f.id) ?? '',
                nome: str(f.nome) as string,
                url: str(f.url) as string,
                percorso: str(f.percorso) ?? '',
              }
            : null,
        pagata: r.pagata === true,
        motivo: str(r.motivo),
      },
    ];
  });
}
