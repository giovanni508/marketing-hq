import { isEvidence, labelOf, MACHINE_PARTS, type Path } from './payload-view.ts';

/**
 * Correggere una bozza che porta con sé anche ciò che parte: la chiamata al servizio (`mcp`) o i passi nel browser
 * (`browser`). Il testo che si legge e quello che parte stanno in due punti diversi: qui si trova dove ogni testo
 * compare in ciò che parte, e la modifica si riporta lì una volta sola, quando si salva. Dove non si può sapere con
 * certezza non si indovina: quel testo non si cambia da qui (decisione 544).
 *
 * Funzioni pure, usate dall'editor (cosa si può correggere, cosa partirà) e dal server (cosa si salva).
 */

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Nomi che dicono al computer quale strumento usare: non sono testi, anche se una parola coincide. */
const TOOL_KEYS = new Set(['operationId', 'tool', 'card', 'kind']);
/** Sotto questa lunghezza un testo si cerca solo uguale, mai dentro a un altro: «Prova» sta in troppe frasi. */
const MIN_INSIDE = 12;

interface Leaf {
  path: Path;
  value: unknown;
}

function leaves(v: unknown, path: Path = [], out: Leaf[] = []): Leaf[] {
  if (Array.isArray(v) && v.length)
    v.forEach((x, i) => {
      leaves(x, [...path, i], out);
    });
  else if (isObj(v) && Object.keys(v).length)
    for (const [k, x] of Object.entries(v)) leaves(x, [...path, k], out);
  else out.push({ path, value: v });
  return out;
}

/** La parte che esegue il computer; null = la bozza non ne ha, e si corregge liberamente. */
export function machineOf(payload: unknown): Obj | null {
  if (!isObj(payload)) return null;
  const has = MACHINE_PARTS.filter((k) => isObj(payload[k]) || Array.isArray(payload[k]));
  return has.length ? Object.fromEntries(has.map((k) => [k, payload[k]])) : null;
}

/** Ciò che si legge: tutto il resto, senza le prove a sostegno (fonti, conti), che non partono mai. */
function shownLeaves(payload: unknown): Map<string, Leaf> {
  const rest = isObj(payload)
    ? Object.fromEntries(Object.entries(payload).filter(([k]) => !(MACHINE_PARTS as string[]).includes(k)))
    : payload;
  return new Map(
    leaves(rest)
      .filter((l) => !isEvidence(l.path))
      .map((l) => [JSON.stringify(l.path), l]),
  );
}

const machineTexts = (machine: Obj): string[] => [
  ...new Set(
    leaves(machine).flatMap((l) =>
      typeof l.value === 'string' && l.value.trim() && !TOOL_KEYS.has(String(l.path.at(-1))) ? [l.value] : [],
    ),
  ),
];

interface Span {
  text: string;
  start: number;
}

/** Dove sta `text` dentro `s`, senza sovrapposizioni. */
function positions(s: string, text: string): number[] {
  const out: number[] = [];
  for (let at = s.indexOf(text); at >= 0; at = s.indexOf(text, at + text.length)) out.push(at);
  return out;
}

/**
 * Per ogni testo che parte, quali dei testi che si leggono contiene e dove. `clear` = i testi di cui si è certi: scritti
 * una volta sola in ciò che si legge, e ritrovati senza dubbi in ciò che parte.
 */
function linksOf(payload: unknown, machine: Obj): { spans: Map<string, Span[]>; clear: Set<string> } {
  const times = new Map<string, number>();
  for (const { value } of shownLeaves(payload).values())
    if (typeof value === 'string' && value.trim()) times.set(value, (times.get(value) ?? 0) + 1);
  const long = [...times.keys()].filter((t) => t.length >= MIN_INSIDE).sort((a, b) => b.length - a.length);
  const spans = new Map<string, Span[]>();
  const found = new Set<string>();
  const doubtful = new Set([...times].filter(([, n]) => n > 1).map(([t]) => t));
  for (const s of machineTexts(machine)) {
    const here: Span[] = [];
    // un testo che è già, per intero, uno di quelli che si leggono è suo: gli altri che ci stanno dentro non c'entrano
    if (times.has(s)) here.push({ text: s, start: 0 });
    else
      for (const text of long) {
        const free = positions(s, text).filter(
          (at) => !here.some((x) => at < x.start + x.text.length && x.start < at + text.length),
        );
        // due volte nella stessa frase: non si sa se vanno cambiate tutte e due
        if (free.length > 1) doubtful.add(text);
        here.push(...free.map((start) => ({ text, start })));
      }
    if (here.length === 0) continue;
    spans.set(s, here);
    for (const x of here) found.add(x.text);
  }
  return { spans, clear: new Set([...found].filter((t) => !doubtful.has(t))) };
}

/**
 * Quali testi si possono correggere da qui; null = tutti, perché la bozza non porta niente che parte da solo.
 * `value` è il testo che c'è adesso in quel punto.
 */
export function editableTexts(payload: unknown): ((value: string | null) => boolean) | null {
  const machine = machineOf(payload);
  if (!machine) return null;
  const { clear } = linksOf(payload, machine);
  return (value) => value != null && clear.has(value);
}

/**
 * Il controllo sulla pagina prima di un passo («deve vedere…») spesso cita solo l'inizio del testo appena scritto: dopo la
 * modifica cita l'inizio di quello nuovo, o il browser si fermerebbe davanti a un testo giusto.
 */
function checkOf(s: string, spans: Map<string, Span[]>, changes: Map<string, string>): string {
  if (s.length < MIN_INSIDE || spans.has(s)) return s;
  for (const [from, to] of changes) if (from.includes(s) && !to.includes(s)) return beginning(to, s.length);
  return s;
}

export interface AlignedEdit {
  /** Il contenuto da salvare: ciò che parte dice le stesse cose di ciò che si legge. */
  payload: unknown;
  /** Campi svuotati: partirebbe un testo vuoto. */
  empty: string[];
  /** Campi cambiati solo in ciò che si legge: in ciò che parte non si sa dove cambiarli. */
  onlyShown: string[];
  /** Campi diversi tra ciò che si legge e ciò che parte (parte riscritta a mano nei dati completi). */
  different: string[];
}

const nameOf = (path: Path): string => {
  const top = labelOf(String(path[0] ?? 'contenuto'));
  const last = [...path].reverse().find((k) => typeof k === 'string') as string | undefined;
  return last && path.length > 1 && labelOf(last) !== top ? `${top}, ${labelOf(last)}` : top;
};

const mapTexts = (v: unknown, to: (s: string, key: string) => string, key = ''): unknown => {
  if (typeof v === 'string') return TOOL_KEYS.has(key) ? v : to(v, key);
  if (Array.isArray(v)) return v.map((x) => mapTexts(x, to, key));
  if (isObj(v)) return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, mapTexts(x, to, k)]));
  return v;
};

/** L'inizio di un testo, su una riga sola e senza parole a metà. */
function beginning(text: string, max: number): string {
  const line = text.trim().split('\n')[0] ?? '';
  if (line.length <= max) return line;
  const cut = line.slice(0, max + 1);
  return cut.slice(0, cut.lastIndexOf(' ') > max / 2 ? cut.lastIndexOf(' ') : max).trimEnd();
}

/** Quanto possono essere lunghi, nel piano del browser, il testo da ritrovare nella pagina e la frase finale. */
const PAGE_CHECK = 200;
const EFFECT = 300;

function sameJson(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (Array.isArray(a) && Array.isArray(b))
    return a.length === b.length && a.every((x, i) => sameJson(x, b[i]));
  if (!isObj(a) || !isObj(b)) return false;
  const keys = Object.keys(a);
  return (
    keys.length === Object.keys(b).length && keys.every((k) => Object.hasOwn(b, k) && sameJson(a[k], b[k]))
  );
}

/**
 * Porta la modifica in ciò che parte. `base` è la bozza com'è adesso sul server, `next` com'è dopo la modifica. Rifarlo
 * su un contenuto già riportato non cambia niente: l'editor lo usa per mostrare cosa partirà, il server per salvarlo.
 */
export function alignEdit(base: unknown, next: unknown): AlignedEdit {
  const machine = machineOf(base);
  if (!machine || !isObj(next)) return { payload: next, empty: [], onlyShown: [], different: [] };
  const { spans, clear } = linksOf(base, machine);
  const mine = machineOf(next);
  const byHand = !sameJson(machine, mine);
  const before = shownLeaves(base);
  const after = shownLeaves(next);

  const changes = new Map<string, string>();
  const empty = new Set<string>();
  const onlyShown = new Set<string>();
  for (const k of new Set([...before.keys(), ...after.keys()])) {
    const a = before.get(k);
    const b = after.get(k);
    if (a && b && a.value === b.value) continue;
    const name = nameOf((a ?? (b as Leaf)).path);
    if (typeof a?.value !== 'string' || typeof b?.value !== 'string' || !clear.has(a.value)) {
      // chi ha riscritto a mano anche ciò che parte ha già pensato a tutti e due i punti
      if (!byHand) onlyShown.add(name);
    } else if (!b.value.trim()) empty.add(name);
    else changes.set(a.value, b.value);
  }

  const rewritten = new Map(
    [...spans].map(([s, list]) => [
      s,
      [...list]
        .sort((x, y) => y.start - x.start)
        .reduce((t, x) => {
          const to = changes.get(x.text);
          return to === undefined ? t : t.slice(0, x.start) + to + t.slice(x.start + x.text.length);
        }, s),
    ]),
  );
  const parts = mine
    ? (mapTexts(mine, (s, key) => {
        const now = rewritten.get(s) ?? s;
        if (key === 'textIncludes')
          return now === s ? checkOf(s, spans, changes) : beginning(now, PAGE_CHECK);
        return key === 'effect' && now !== s && now.length > EFFECT ? `${beginning(now, EFFECT - 1)}…` : now;
      }) as Obj)
    : null;

  // ciò che si legge deve ritrovarsi in ciò che parte: può mancare solo se quella parte è stata riscritta a mano
  const different = new Set<string>();
  if (byHand) {
    const texts = parts ? machineTexts(parts) : [];
    for (const [k, a] of before) {
      const now = after.get(k)?.value;
      if (typeof a.value !== 'string' || !clear.has(a.value)) continue;
      if (typeof now === 'string' && now.trim() && !texts.some((s) => s.includes(now)))
        different.add(nameOf(a.path));
    }
  }
  return {
    payload: parts ? { ...next, ...parts } : next,
    empty: [...empty],
    onlyShown: [...onlyShown],
    different: [...different],
  };
}

/** «Titolo», «Testo» e altri 3. */
export function nameList(names: readonly string[], max = 4): string {
  const shown = names.slice(0, max).map((n) => `«${n}»`);
  const more = names.length - shown.length;
  if (more > 0) return `${shown.join(', ')} e ${more === 1 ? 'un altro' : `altri ${more}`}`;
  return shown.length > 1 ? `${shown.slice(0, -1).join(', ')} e ${shown.at(-1)}` : (shown[0] ?? '');
}

/** Perché la modifica non si può salvare, detto a chi la sta scrivendo; null = si può. */
export function editProblem(r: AlignedEdit): string | null {
  const one = (l: readonly string[]) => l.length === 1;
  if (r.empty.length)
    return one(r.empty)
      ? `Il campo ${nameList(r.empty)} è vuoto: scrivi il testo nuovo o rimetti quello di prima.`
      : `I campi ${nameList(r.empty)} sono vuoti: scrivi il testo nuovo o rimetti quello di prima.`;
  if (r.onlyShown.length)
    return `${nameList(r.onlyShown)} ${one(r.onlyShown) ? 'cambia' : 'cambiano'} solo in ciò che leggi: ciò che parte resterebbe com’era. Per cambiarl${one(r.onlyShown) ? 'o' : 'i'} davvero scegli «Rifiuta» e scrivi cosa vuoi diverso.`;
  if (r.different.length)
    return `${nameList(r.different)} non ${one(r.different) ? 'è uguale' : 'sono uguali'} in ciò che leggi e in ciò che parte: scrivi lo stesso testo in tutti e due i punti.`;
  return null;
}
