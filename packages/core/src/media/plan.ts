import type { JsonValue } from '../contracts/index.ts';
import { DEFAULT_TIME_ZONE } from '../defaults/time.ts';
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
  /**
   * Foto del cliente da portare al formato (decisione 565): si ritaglia sul computer, senza modello, senza MuAPI e senza
   * spesa.
   */
  adapt?: true;
  /** Come si chiama il file, se «Creatività V1» non dice cosa è. */
  name?: string;
}

/** Una scena del reel: la clip appena generata, un video o una foto del cliente, o il solo testo su un colore (573). */
export interface MontageScene {
  number: number;
  seconds: number;
  /** Testo che si legge sopra la scena. */
  text: string | null;
  source: { clip: string } | { file: string } | { background: string };
}

/** Le scene da unire in un solo video quando le clip sono pronte (decisione 565). */
export interface MontagePlan {
  itemRef: string;
  /** Come si chiama il file: «Reel 10-01 18.00». */
  name: string;
  size: MediaSize;
  scenes: MontageScene[];
}

export interface MediaPlan {
  service: 'muapi';
  items: MediaItem[];
  montage?: MontagePlan;
}

/** Il piano manda qualcosa a MuAPI: se sono solo foto e video del cliente, MuAPI non serve e non si spende. */
export const needsMediaService = (plan: Pick<MediaPlan, 'items'>): boolean =>
  plan.items.some((i) => !i.adapt);

const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() !== '' ? v : null);
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

function sizeOf(format: string | null): MediaSize | null {
  const m = /^([0-9]{3,4})x([0-9]{3,4})$/.exec(format ?? '');
  return m ? { width: Number(m[1]), height: Number(m[2]) } : null;
}
const times = (format: string) => format.replace('x', '×');

type Reader = (p: Record<string, unknown>) => {
  items: MediaItem[];
  issues: string[];
  montage?: MontagePlan;
};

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

/** "05/01 18:00": giorno e ora come li ha scritti il piano; un'ora universale («Z») si legge in Italia. */
function whenOf(iso: string | null): string | null {
  const at = iso?.endsWith('Z') ? new Date(iso) : null;
  const local =
    at && !Number.isNaN(at.getTime())
      ? new Intl.DateTimeFormat('sv-SE', {
          timeZone: DEFAULT_TIME_ZONE,
          dateStyle: 'short',
          timeStyle: 'short',
        })
          .format(at)
          .replace(' ', 'T')
      : (iso ?? '');
  const m = /^\d{4}-(\d{2})-(\d{2})T(\d{2}:\d{2})/.exec(local);
  return m ? `${m[2]}/${m[1]} ${m[3]}` : null;
}

/** Lo stesso giorno e ora in un nome di file: "05-01 18.00". */
const fileWhen = (when: string): string => when.replace('/', '-').replace(':', '.');

/** Le immagini dei post del mese: quelle da generare e le foto del cliente da portare al formato. */
const socialVisuals: Reader = (p) => {
  const issues: string[] = [];
  const items: MediaItem[] = [];
  const seen = new Set<string>();
  const names = new Set<string>();
  for (const [i, raw] of arr(p.contenuti).entries()) {
    const c = isObj(raw) ? raw : {};
    const v = isObj(c.visual) ? c.visual : {};
    const ref = str(c.itemRef);
    const size = sizeOf(str(v.formato));
    const when = whenOf(str(c.data_ora)) ?? ref;
    const count = typeof v.immagini === 'number' ? v.immagini : 0;
    if (!ref || !size || count < 1) {
      issues.push(`contenuto ${i + 1}: servono itemRef, formato e numero di immagini`);
      continue;
    }
    if (seen.has(ref)) issues.push(`contenuto ${i + 1}: l'uscita ${ref} compare due volte`);
    seen.add(ref);
    // su Drive si riconosce dal giorno in cui esce; due uscite alla stessa ora si distinguono dal riferimento
    const day = `Post ${fileWhen(when ?? ref)}`;
    const name = names.has(day) ? `${day} ${ref}` : day;
    names.add(day);
    const photos = arr(v.materiali_drive).map(str);
    const prompts = arr(v.prompt).map(str);
    const own = v.fonte === 'foto-cliente';
    const retouch = v.fonte === 'foto-cliente-ritoccata';
    if (own && photos.length !== count)
      issues.push(
        `${when}: ${count} immagini ma ${photos.length} foto in materiali_drive, ne serve una per immagine`,
      );
    if (retouch && photos.length !== count && photos.length !== 1)
      issues.push(`${when}: servono ${count} foto da ritoccare in materiali_drive, o una sola per tutte`);
    if (!own && prompts.length !== count)
      issues.push(`${when}: ${count} immagini ma ${prompts.length} prompt, ne serve uno per immagine`);
    for (let k = 0; k < count; k++) {
      const label = count === 1 ? `${when}` : `${when}, immagine ${k + 1} di ${count}`;
      items.push({
        id: `${ref}_${k + 1}`,
        label,
        kind: 'image',
        model: own ? '' : (str(v.modello) ?? ''),
        prompt: own ? '' : (prompts[k] ?? ''),
        size,
        seconds: null,
        startImage: own ? (photos[k] ?? null) : retouch ? (photos[k] ?? photos[0] ?? null) : null,
        name: count === 1 ? name : `${name} immagine ${k + 1}`,
        ...(own ? { adapt: true as const } : {}),
      });
    }
  }
  return { items, issues };
};

/** Le clip di un reel e il montaggio: ogni scena è una clip generata, un file del cliente o solo testo. */
const reel: Reader = (p) => {
  const issues: string[] = [];
  const size = sizeOf(str(p.formato)) ?? { width: 1080, height: 1920 };
  const itemRef = str(p.itemRef) ?? 'reel';
  const name = `Reel ${fileWhen(whenOf(str(p.data_pubblicazione)) ?? itemRef)}`;
  const items = arr(p.generazioni).map((raw, i): MediaItem => {
    const g = isObj(raw) ? raw : {};
    return {
      id: `clip-${i + 1}`,
      label: `clip ${i + 1}${typeof g.scena === 'number' ? ` (scena ${g.scena})` : ''}`,
      kind: 'video',
      model: str(g.modello) ?? '',
      prompt: str(g.prompt) ?? '',
      size,
      seconds: typeof g.durata_secondi === 'number' ? g.durata_secondi : null,
      startImage: str(g.immagine_di_partenza),
      name: `${name} clip ${i + 1}`,
    };
  });
  const clipOf = new Map<number, string>();
  for (const [i, raw] of arr(p.generazioni).entries()) {
    const n = isObj(raw) && typeof raw.scena === 'number' ? raw.scena : null;
    if (n === null) continue;
    if (clipOf.has(n)) issues.push(`clip ${i + 1}: la scena ${n} ha già una clip`);
    clipOf.set(n, `clip-${i + 1}`);
  }
  const scenes: MontageScene[] = [];
  const numbers = new Set<number>();
  for (const [i, raw] of arr(p.scene).entries()) {
    const s = isObj(raw) ? raw : {};
    const number = typeof s.numero === 'number' ? s.numero : i + 1;
    const seconds = typeof s.durata_secondi === 'number' ? s.durata_secondi : 0;
    if (numbers.has(number)) issues.push(`la scena ${number} compare due volte`);
    numbers.add(number);
    const clip = clipOf.get(number);
    const file = str(s.materiale_drive);
    const text = str(s.testo_a_schermo);
    const background = str(s.colore_sfondo);
    const generated = s.fonte === 'generata';
    const words = s.fonte === 'testo';
    if (generated && !clip) issues.push(`la scena ${number} è da generare ma manca in "generazioni"`);
    if (!generated && clip)
      issues.push(
        `la scena ${number} ${words ? 'è di solo testo' : 'usa un file del cliente'} ma ha anche una generazione`,
      );
    if (words && file) issues.push(`la scena ${number} è di solo testo ma indica anche un file`);
    if (words && !(text && background))
      issues.push(`la scena ${number} è di solo testo: servono testo_a_schermo e colore_sfondo`);
    if (!generated && !words && !file) issues.push(`la scena ${number} non dice quale file del cliente usa`);
    const from = generated
      ? clip && { clip }
      : words
        ? text && background && { background }
        : file && { file };
    if (from) scenes.push({ number, seconds, text, source: from });
  }
  for (const n of clipOf.keys())
    if (!numbers.has(n)) issues.push(`c'è una generazione per la scena ${n}, che non esiste`);
  scenes.sort((a, b) => a.number - b.number);
  return { items, issues, ...(scenes.length > 0 ? { montage: { itemRef, name, size, scenes } } : {}) };
};

const READERS: Record<string, Reader> = {
  'creativita-statiche': statics,
  'script-video-ads': clips,
  'visual-e-caption': socialVisuals,
  'produzione-reel': reel,
};

function modelIssues(items: readonly MediaItem[]): string[] {
  const issues: string[] = [];
  for (const it of items) {
    if (it.adapt) continue;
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
  const { items, issues, montage } = read(payload);
  if (items.length === 0 && !montage && issues.length === 0) issues.push('nessuna generazione da fare');
  return {
    plan: { service: 'muapi', items, ...(montage ? { montage } : {}) },
    issues: [...issues, ...modelIssues(items)],
  };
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

/** Cosa si prepara dopo l'ok, per chi lo approva: "6 immagini", "1 reel con 2 clip nuove". */
export function mediaPlanText(plan: Pick<MediaPlan, 'items' | 'montage'>): string {
  if (!plan.montage) return mediaCount(plan.items);
  const n = plan.items.length;
  return n === 0 ? '1 reel' : `1 reel con ${n === 1 ? '1 clip nuova' : `${n} clip nuove`}`;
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

/** Il reel montato, come resta in `executionResult.montaggio`. */
export interface MontageResult {
  stato: 'salvata' | 'non-riuscita';
  file: MediaItemResult['file'];
  motivo: string | null;
}

const STATES: readonly string[] = ['salvata', 'non-riuscita', 'da-verificare'];

const fileOf = (v: unknown): MediaItemResult['file'] => {
  const f = isObj(v) ? v : null;
  return f && str(f.nome) && str(f.url)
    ? {
        id: str(f.id) ?? '',
        nome: str(f.nome) as string,
        url: str(f.url) as string,
        percorso: str(f.percorso) ?? '',
      }
    : null;
};

/** Il montaggio già fatto (o non riuscito) da un tentativo precedente. */
export function montageResultOf(executionResult: JsonValue | unknown): MontageResult | null {
  if (!isObj(executionResult)) return null;
  const m = executionResult.montaggio;
  if (!isObj(m)) return montageResultOf(executionResult.esitoPrecedente);
  const file = fileOf(m.file);
  return { stato: file ? 'salvata' : 'non-riuscita', file, motivo: str(m.motivo) };
}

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
    return [
      {
        id,
        etichetta: str(r.etichetta) ?? id,
        stato: r.stato as MediaItemState,
        richiesta: str(r.richiesta),
        file: fileOf(r.file),
        pagata: r.pagata === true,
        motivo: str(r.motivo),
      },
    ];
  });
}
