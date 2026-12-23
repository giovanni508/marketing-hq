import { dateTime, eur } from './fmt.ts';

/**
 * Il contenuto di una bozza raccontato a chi la approva: niente parentesi e virgolette. Funzioni pure: leggono
 * qualunque forma (ogni agente ha i suoi campi) e non buttano via niente, perché chi approva deve vedere tutto.
 */

export type PayloadNode =
  | { t: 'testo'; text: string }
  | { t: 'link'; url: string }
  | { t: 'pagina'; html: string }
  | { t: 'elenco'; items: string[] }
  | { t: 'gruppo'; rows: PayloadRow[] }
  | { t: 'schede'; items: Array<{ title: string; rows: PayloadRow[] }> };
export interface PayloadRow {
  key: string;
  label: string;
  node: PayloadNode;
}

export type Path = Array<string | number>;
type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Sigle, parole con l'accento e termini che scritti com'erano non si capiscono. */
const WORDS: Readonly<Record<string, string>> = {
  cta: 'pulsante',
  seo: 'SEO',
  crm: 'CRM',
  iva: 'IVA',
  html: 'HTML',
  url: 'indirizzo',
  dm: 'messaggio privato',
  kpi: 'KPI',
  cpl: 'CPL',
  ctr: 'CTR',
  roas: 'ROAS',
  ghl: 'GHL',
  sms: 'SMS',
  utm: 'UTM',
  id: 'codice',
  hook: 'apertura',
  copy: 'testo',
  caption: 'didascalia',
  quantita: 'quantità',
  disponibilita: 'disponibilità',
  priorita: 'priorità',
  attivita: 'attività',
  validita: 'validità',
  conformita: 'conformità',
  qualita: 'qualità',
  novita: 'novità',
  opportunita: 'opportunità',
  pubblicita: 'pubblicità',
  redditivita: 'redditività',
  creativita: 'creatività',
  citta: 'città',
  perche: 'perché',
};
const WHOLE: Readonly<Record<string, string>> = {
  form: 'Modulo',
  alt: 'Testo alternativo',
  estratto_recensione: 'La recensione',
  cta_meta: 'Pulsante su Meta',
  seo: 'Come appare su Google',
  mediaUrls: 'Immagini e video',
  scheduledAt: 'Quando esce',
  channel: 'Canale',
  itemRef: 'Contenuto del piano',
  data_ora: 'Quando esce',
  invio_dalle: 'Non parte prima di',
  // campi dei servizi, così come partono
  name: 'Nome',
  message: 'Testo',
  subjectLine: 'Oggetto',
  previewText: 'Anteprima nella casella',
  editorContent: 'L’email',
  fromName: 'Da parte di',
  fromEmail: 'Indirizzo del mittente',
  stages: 'Stage',
  status: 'Stato',
  objective: 'Obiettivo',
  value: 'Valore',
  options: 'Scelte',
  dataType: 'Tipo di campo',
  daily_budget: 'Budget al giorno, in centesimi',
};

const UNITS: ReadonlyArray<[RegExp, (n: number) => string]> = [
  [/_eur$/, (n) => eur(n)],
  [/_percentuale$/, (n) => `${it(n)}%`],
  [/_secondi$/, (n) => `${it(n)} secondi`],
  [/_minuti$/, (n) => `${it(n)} minuti`],
  [/_giorni$/, (n) => `${it(n)} giorni`],
];
const it = (n: number) => new Intl.NumberFormat('it-IT', { maximumFractionDigits: 2 }).format(n);

/** «nota_sotto_cta» diventa «Nota sotto pulsante», «prezzo_eur» diventa «Prezzo». */
export function labelOf(key: string): string {
  const whole = WHOLE[key];
  if (whole) return whole;
  const bare = UNITS.reduce((k, [re]) => k.replace(re, ''), key);
  const words = bare
    .replace(/([a-z\d])([A-Z])/g, '$1 $2')
    .split(/[_\s-]+/)
    .filter(Boolean)
    .map((w) => WORDS[w.toLowerCase()] ?? (/^[A-Z\d]+$/.test(w) && w.length > 1 ? w : w.toLowerCase()));
  const s = words.join(' ');
  return s ? s.charAt(0).toUpperCase() + s.slice(1) : key;
}

const HTML = /^\s*(<!doctype html|<html[\s>])/i;
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;
/** Giorno e ora già locali, come li scrivono gli agenti: «2026-12-23 11:00». */
const LOCAL = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}:\d{2})$/;

/** Un valore solo, scritto per una persona; null = non dice niente (vuoto). */
function scalar(key: string, v: unknown): string | null {
  if (v == null || v === '') return null;
  if (typeof v === 'boolean') return v ? 'Sì' : 'No';
  if (typeof v === 'number') return UNITS.find(([re]) => re.test(key))?.[1](v) ?? it(v);
  if (typeof v !== 'string') return null;
  if (ISO.test(v) && !Number.isNaN(Date.parse(v))) return dateTime(v);
  return v.trim().replace(LOCAL, '$3/$2/$1, $4') || null;
}

const TITLES = [
  'titolo',
  'nome',
  'title',
  'name',
  'oggetto',
  'dato',
  'termine',
  'domanda',
  'azione',
  'variante',
  'file',
  'descrizione',
  'angolo',
  'hook',
  'testo',
  'id',
];

/** Il nome di una voce di un elenco: il suo titolo, o il numero. */
function titleOf(o: Obj, i: number): { title: string; used: string | null } {
  for (const k of TITLES) {
    const v = o[k];
    if (typeof v !== 'string' || !v.trim() || v.length > 110) continue;
    return { title: k === 'variante' ? `Variante ${v.trim()}` : v.trim(), used: k };
  }
  const n = o.numero ?? o.ordine;
  return { title: typeof n === 'number' ? `Numero ${n}` : `Voce ${i + 1}`, used: null };
}

/** Due voci con lo stesso nome (due annunci con lo stesso titolo) si distinguono con un numero. */
function titlesOf(list: readonly unknown[]): string[] {
  const seen = new Map<string, number>();
  return list.map((x, i) => {
    const { title } = titleOf(isObj(x) ? x : {}, i);
    const n = (seen.get(title) ?? 0) + 1;
    seen.set(title, n);
    return n > 1 ? `${title} (${n})` : title;
  });
}

function nodeOf(key: string, v: unknown, depth: number): PayloadNode | null {
  if (typeof v === 'string' && HTML.test(v)) return { t: 'pagina', html: v };
  if (typeof v === 'string' && /^https?:\/\/\S+$/.test(v.trim())) return { t: 'link', url: v.trim() };
  if (Array.isArray(v)) {
    const items = v.filter((x) => x != null && x !== '');
    if (items.length === 0) return null;
    if (items.every((x) => !isObj(x) && !Array.isArray(x)))
      return { t: 'elenco', items: items.map((x) => scalar(key, x) ?? '').filter(Boolean) };
    return {
      t: 'schede',
      items: items.map((x, i) => {
        const o = isObj(x) ? x : { voci: x };
        const { title, used } = titleOf(o, i);
        // il codice di una voce che ha già un nome serve solo al computer: resta nei dati completi
        return { title, rows: rowsOf(o, depth + 1, used ? [used, 'id'] : []) };
      }),
    };
  }
  if (isObj(v)) {
    const rows = rowsOf(v, depth + 1);
    return rows.length ? { t: 'gruppo', rows } : null;
  }
  const text = scalar(key, v);
  return text == null ? null : { t: 'testo', text };
}

function rowsOf(o: Obj, depth: number, skip: readonly string[] = []): PayloadRow[] {
  if (depth > 6) return [{ key: 'altro', label: 'Altro', node: { t: 'testo', text: JSON.stringify(o) } }];
  return Object.entries(o).flatMap(([key, v]) => {
    if (skip.includes(key)) return [];
    const node = nodeOf(key, v, depth);
    return node ? [{ key, label: labelOf(key), node }] : [];
  });
}

/** Codici e riferimenti che servono al computer, non a chi decide: stanno in fondo, chiusi. */
const TECHNICAL = /(^id$|Id$|Ids$|_id$|^idVarianti$|^itemRef$|^uuid$|^versione_schema$)/;

/** Ciò su cui si regge la consegna (conti, controlli, pubblico): si legge dopo i contenuti veri. */
const SUPPORT =
  /^(brief|pubblico|offerta|obiettivo|test|calcoli|controll[oi]|verific[ah]e?|verifiche|fonti|metriche|specifiche|immagini|da_confermare|note|prerequisiti|ipotesi)/;
const contentFirst = <T>(list: readonly T[], keyOf: (x: T) => string): T[] => [
  ...list.filter((x) => !SUPPORT.test(keyOf(x))),
  ...list.filter((x) => SUPPORT.test(keyOf(x))),
];

/**
 * Cosa mostrare di una bozza: `brief` = le cose dette in due parole, `parts` = ciò che si apre (testi lunghi, elenchi,
 * gruppi), `technical` = i codici.
 */
export function payloadView(
  payload: unknown,
  skip: readonly string[] = [],
): { brief: PayloadRow[]; parts: PayloadRow[]; technical: PayloadRow[] } {
  const rows = isObj(payload)
    ? rowsOf(payload, 0, skip)
    : [payload].flatMap((v) => {
        const node = nodeOf('contenuto', v, 0);
        return node ? [{ key: 'contenuto', label: 'Contenuto', node }] : [];
      });
  const technical = rows.filter((r) => TECHNICAL.test(r.key));
  const rest = rows.filter((r) => !technical.includes(r));
  const short = (r: PayloadRow) =>
    (r.node.t === 'testo' && r.node.text.length <= 160 && !r.node.text.includes('\n')) ||
    r.node.t === 'link' ||
    (r.node.t === 'elenco' && r.node.items.length <= 6 && r.node.items.join(', ').length <= 120);
  return {
    brief: rest.filter(short),
    parts: contentFirst(
      rest.filter((r) => !short(r)),
      (r) => r.key,
    ),
    technical,
  };
}

/** Quante cose ci sono dentro una parte chiusa: «4», o niente se è un testo o un gruppo solo. */
export const countOf = (n: PayloadNode): number | null =>
  n.t === 'schede' || n.t === 'elenco' ? n.items.length : null;

// ------------------------------------------------------------ modifica campo per campo
export interface DraftField {
  path: Path;
  label: string;
  /** Il gruppo a cui appartiene («Varianti, Parti con tre mesi»); null = in cima. */
  group: string | null;
  value: string;
  long: boolean;
}

/** Ciò che parte da solo dopo l'ok: la chiamata al servizio e i passi nel browser. Seguono i testi (`payload-edit.ts`). */
export const MACHINE_PARTS: string[] = ['mcp', 'browser'];
const MACHINE = new Set([...MACHINE_PARTS, 'originalPayload']);
/** Prove e conti a sostegno: correggerli a mano li renderebbe falsi. */
const EVIDENCE = /^(fonte|fonti|calcoli|calcolo|dato|controllo|verifiche)/;
export const isEvidence = (path: Path): boolean =>
  path.some((k) => typeof k === 'string' && EVIDENCE.test(k));
/** Scritto da altri o già approvato altrove (il commento a cui si risponde, l'annuncio, il disegno): si legge e basta. */
const OUTSIDE = new Set([
  'commento',
  'estratto_recensione',
  'autore',
  'nome_contatto',
  'origine',
  'opportunita',
  'annuncio',
  'workflow',
  'metriche',
  'soglia',
  'lead',
  'fattura',
  'controlli',
  'pacchetto',
  'design_approvato',
]);
/** Costanti di un servizio (BOOK_NOW): non sono testo. */
const CONSTANT = /^[A-Z][A-Z\d]*(_[A-Z\d]+)+$/;

/** I testi che si possono correggere a mano, nell'ordine in cui compaiono. Numeri, codici e date restano com'erano. */
export function draftFields(payload: unknown): DraftField[] {
  const out: DraftField[] = [];
  const walk = (v: unknown, path: Path, group: string[]) => {
    const key = [...path].reverse().find((k) => typeof k === 'string') as string | undefined;
    if (typeof v === 'string') {
      if (!key || !v.trim() || TECHNICAL.test(key) || ISO.test(v) || HTML.test(v) || CONSTANT.test(v)) return;
      const n = path.at(-1);
      out.push({
        path,
        label: typeof n === 'number' ? `${labelOf(key)}, ${n + 1}` : labelOf(key),
        group: group.length ? group.join(', ') : null,
        value: v,
        long: v.length > 90 || v.includes('\n'),
      });
    } else if (Array.isArray(v)) {
      const titles = titlesOf(v);
      v.forEach((x, i) => {
        walk(x, [...path, i], isObj(x) ? [...group, titles[i] as string] : group);
      });
    } else if (isObj(v))
      for (const [k, x] of Object.entries(v)) {
        if ((path.length === 0 && (MACHINE.has(k) || OUTSIDE.has(k))) || EVIDENCE.test(k)) continue;
        const nested = isObj(x) || (Array.isArray(x) && x.some(isObj));
        walk(x, [...path, k], nested ? [...group, labelOf(k)] : group);
      }
  };
  walk(payload, [], []);
  return contentFirst(out, (f) => (f.group ? String(f.path[0]) : ''));
}

/** Gli stessi testi, riuniti per gruppo nell'ordine in cui compaiono. */
export function fieldGroups(
  fields: readonly DraftField[],
): Array<{ title: string | null; fields: DraftField[] }> {
  const out = new Map<string | null, DraftField[]>();
  for (const f of fields) out.set(f.group, [...(out.get(f.group) ?? []), f]);
  return [...out].map(([title, list]) => ({ title, fields: list }));
}

/** Il testo che sta in un punto del contenuto; null = lì non c'è un testo. */
export function textAt(payload: unknown, path: Path): string | null {
  const v = path.reduce<unknown>(
    (x, k) => (x == null ? undefined : (x as Record<string | number, unknown>)[k]),
    payload,
  );
  return typeof v === 'string' ? v : null;
}

/** Cambia un testo, e solo quello. Ciò che parte da solo si riallinea quando si salva (`alignEdit`). */
export function withText(v: unknown, path: Path, value: string): unknown {
  const [k, ...rest] = path;
  if (k === undefined) return value;
  if (Array.isArray(v)) return v.map((x, i) => (i === k ? withText(x, rest, value) : x));
  if (isObj(v)) return { ...v, [k]: withText(v[k as string], rest, value) };
  return v;
}
