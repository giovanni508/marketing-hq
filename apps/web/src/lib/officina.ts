/**
 * La funzione che racconta l'Officina (decisione 507): da run, eventi, messaggi dal vivo, chat e piani ricava i banchi
 * di lavoro e la conversazione. È pura: stessi fatti, in qualunque ordine arrivino, stessa uscita; senza orologi né rete.
 *
 * Regole: mai input o risultati grezzi degli strumenti (decisione 212); dal revisore si usa `score.data`, non il suo
 * JSON; dell'agente la prosa prima della consegna; ogni riga ha un id stabile, così la lista non salta; una cosa si dice
 * una volta sola (ciò che racconta la chat non lo ripete il sistema); niente frasi che non si possono sapere.
 */
import {
  type ChatMessage,
  cutText,
  heroNameOf,
  type JsonValue,
  liveText,
  plainLine,
  publicText,
  publicUrl,
  type RunEvent,
  type RunLive,
  readLiveDelivery,
  replyProse,
  sourceHost,
  urlKey,
} from '@hq/core/browser';
import { automationsOf } from '../data/agent-manifests.ts';
import type { PlanRunView, RunView } from '../data/types.ts';
import { humanizeBrowserStep, humanizeLog, isBrowserToolName } from './run-event-text.ts';
import { runSources } from './run-sources.ts';
import { isPostponed } from './run-status.ts';

export type BenchStep = 'capisce' | 'cerca' | 'costruisce' | 'rivede' | 'consegna';

export const BENCH_STEPS: ReadonlyArray<{ key: BenchStep; label: string }> = [
  { key: 'capisce', label: 'Capisce' },
  { key: 'cerca', label: 'Cerca' },
  { key: 'costruisce', label: 'Costruisce' },
  { key: 'rivede', label: 'Rivede' },
  { key: 'consegna', label: 'Consegna' },
];

export interface SourceLink {
  label: string;
  url: string;
  /** Es. «letta, non citata»: la pagina l'ha aggiunta il sistema. */
  note?: string | null;
}

export interface BenchPlan {
  draftId: string;
  /** Il passo di questo banco, da 1. */
  position: number;
  total: number;
  /** Chi viene dopo, es. «Kai: Annunci Meta»; null se è l'ultimo. */
  next: string | null;
}

/** Il banco di un agente al lavoro. */
export interface Bench {
  runId: string;
  agentSlug: string;
  clientId: string | null;
  clientName: string | null;
  /** Cosa sta facendo: nome dell'automazione, passo del piano o richiesta. */
  title: string;
  startedAt: string;
  attempt: number;
  step: BenchStep;
  steps: Array<{ key: BenchStep; label: string; state: 'fatto' | 'ora' | 'dopo' }>;
  /** La frase del momento. */
  now: string;
  /** Da quando non arriva niente (almeno 30 secondi), altrimenti null. */
  quietSince: string | null;
  /**
   * Ciò che sta costruendo. `content` è testo non controllato: un `html` si mostra solo in un iframe isolato
   * (`sandbox` senza script né stessa origine), tutto il resto come testo semplice.
   */
  building: { kind: 'html' | 'testo' | 'browser'; name: string; content: string; complete: boolean } | null;
  sources: SourceLink[];
  plan: BenchPlan | null;
  /** Chi guarda può fermarlo (null se non si sa: decide il server). */
  canStop: boolean | null;
}

/**
 * Chi aspetta: un lancio in coda, un passo del piano in attesa del suo turno, una consegna da approvare, un passo che
 * ha fatto una domanda e tiene fermo il piano finché non si risponde.
 */
export interface Waiting {
  id: string;
  runId: string | null;
  agentSlug: string;
  clientId: string | null;
  clientName: string | null;
  title: string;
  kind: 'coda' | 'turno' | 'approvazione' | 'risposta';
  since: string | null;
  planDraftId: string | null;
  /** Solo per `risposta`: cosa chiede l'agente e il numero del passo da cui riprendere. */
  question: string | null;
  stepN: number | null;
  drafts: Array<{ id: string; title: string }>;
  sources: SourceLink[];
}

/** Lavori chiusi oggi. */
export interface Finished {
  runId: string;
  agentSlug: string;
  clientId: string | null;
  clientName: string | null;
  title: string;
  status: 'succeeded' | 'failed' | 'cancelled';
  finishedAt: string;
  summary: string | null;
  drafts: Array<{ id: string; title: string }>;
  files: Array<{ name: string; url: string }>;
  sources: SourceLink[];
}

/** Una battuta della conversazione. */
export interface TalkLine {
  id: string;
  at: string;
  runId: string | null;
  who:
    | { kind: 'agente'; slug: string }
    | { kind: 'revisore'; slug: string }
    | { kind: 'persona'; name: string }
    | { kind: 'sistema' };
  /** A chi si rivolge, se lo dice. */
  to: string | null;
  text: string;
  tone: 'normale' | 'bene' | 'attenzione' | 'fatica';
  /** Sta ancora scrivendo. */
  live: boolean;
}

export interface OfficinaInput {
  runs: ReadonlyArray<Pick<RunView, 'run' | 'client' | 'canStop' | 'pendingDrafts'>>;
  events: ReadonlyArray<RunEvent>;
  /** L'ultimo messaggio dal vivo di ogni run; `at` è l'ora di arrivo, sull'orologio di `now`. */
  live: ReadonlyArray<RunLive>;
  messages: ReadonlyArray<ChatMessage>;
  plans: ReadonlyArray<PlanRunView>;
  now: Date | string;
  /**
   * Per ogni run, quando è arrivata l'ultima novità sull'orologio di `now`. Senza, il silenzio si misura dagli orari del
   * database, che con un orologio del computer sbagliato non tornano.
   */
  heard?: Readonly<Record<string, string>>;
}

export interface OfficinaView {
  benches: Bench[];
  waiting: Waiting[];
  finished: Finished[];
  /** In ordine di tempo, al massimo `TALK_MAX` (le più recenti); in fondo ciò che succede adesso. */
  talk: TalkLine[];
}

export const TALK_MAX = 200;
export const QUIET_SECONDS = [30, 60, 120] as const;
/** Chi scrive manda parole ogni 2,5 secondi: dopo 8 di silenzio «sta scrivendo» non è più vero. */
const WRITING_FRESH_MS = 8_000;
/** Chi ragiona, usa uno strumento o aspetta Claude può tacere di più. */
const LIVE_FRESH_MS = 30_000;
/** Quanto si aspetta che una notizia la dia la chat, prima di scriverla come riga del sistema. */
const CHAT_FIRST_MS = 10_000;
const SOURCES_MAX = 20;

// ------------------------------------------------------------------ testo sicuro
const clip = (s: string, n: number): string => (s.length > n ? `${cutText(s, n - 1).trimEnd()}…` : s);

/** Caratteri che non si vedono o che girano il verso della scrittura; non l'unione delle emoji. */
const UNSEEN = /(?!\s|\u200d|[\u{e0020}-\u{e007f}])[\p{Cc}\p{Cf}]/gu;
/** Oltre, una frase non serve più a chi legge: si guarda solo l'inizio. */
const SAFE_WINDOW = 8_000;

/** Toglie da una frase del modello indirizzi, percorsi del computer, contatti e codici: una riga di testo semplice. */
export function safeText(text: string, max = 600): string {
  let head = text;
  if (text.length > SAFE_WINDOW) {
    // l'ultima parola, tagliata, non si tiene: potrebbe essere mezzo indirizzo
    let end = SAFE_WINDOW;
    while (end > 0 && !/\s/.test(text[end] as string)) end--;
    head = cutText(text, end || SAFE_WINDOW);
  }
  return clip(plainLine(publicText(head.replace(UNSEEN, ''))), max);
}

/** L'ultima frase detta, dalla fine del testo. */
function lastSentence(text: string): string {
  const tail = text.length > 1200 ? text.slice(-1200).replace(/^\S+/, '') : text;
  const sentences = safeText(tail, 1200).split(/(?<=[.!?…])\s+/);
  return clip(sentences.filter(Boolean).at(-1) ?? '', 140);
}

/** Le parole di un blocco di testo dell'agente, senza consegna né codice. */
interface Prose {
  line: string;
  last: string;
  /** Le ultime parole, scritte come nel testo dal vivo. */
  tail: string;
}
/** Gli eventi non cambiano: la prosa di ognuno si ripulisce una volta sola. */
const proses = new WeakMap<RunEvent, Prose>();
function proseOf(e: RunEvent): Prose {
  let p = proses.get(e);
  if (!p) {
    const words = replyProse(e.message);
    p = { line: safeText(words), last: lastSentence(words), tail: liveText(words) };
    proses.set(e, p);
  }
  return p;
}

/** Solo lettere e cifre, e dove finisce ognuna: spazi, punti ed elenchi cambiano tra una riga e il dal vivo. */
function letters(s: string): { text: string; ends: number[] } {
  let text = '';
  const ends: number[] = [];
  for (const m of s.matchAll(/[\p{L}\p{N}]/gu)) {
    text += m[0];
    while (ends.length < text.length) ends.push(m.index + m[0].length);
  }
  return { text, ends };
}

/**
 * Il testo dal vivo riparte dall'inizio della fase: si toglie ciò che nella conversazione è già una riga. `told` sono
 * le parole salvate della fase in corso e di quella prima (un messaggio può arrivare a cavallo).
 */
function unsaid(live: string, told: readonly [string, string]): string {
  const words = letters(live);
  const [now, before] = told.map((t) => letters(t).text) as [string, string];
  if (now.includes(words.text) || before.includes(words.text)) return '';
  const last = now.slice(-60);
  if (!last) return live;
  // una frase corta può ricomparire dentro le parole nuove: vale la prima volta che c'è
  const at = last.length < 20 ? words.text.indexOf(last) : words.text.lastIndexOf(last);
  if (at < 0) return live;
  return live.slice(words.ends[at + last.length - 1]).replace(/^[\s.,;:!?…·»”")]+/, '');
}

/** Il nome di un file su Drive senza data e agente davanti: quelli si vedono già. */
export const fileLabel = (name: string): string =>
  clip(name.replace(/^\d{4}-\d{2}-\d{2}_[a-z0-9-]+_/, '').trim(), 120);
/** Lo stesso nome senza estensione, dove il tipo di file si capisce già da come è mostrato. */
export const fileTitle = (name: string): string =>
  fileLabel(name).replace(/\.(?:html?|md|csv|json|txt)$/i, '');

/** Indirizzo pubblico da mostrare come fonte: solo http(s), senza credenziali, query, frammento o segmenti opachi. */
export function publicSourceUrl(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return null;
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
  if (u.username || u.password) return null;
  const host = u.hostname;
  if (!host.includes('.') || /^[\d.]+$/.test(host) || host.startsWith('[')) return null;
  if (/\.(local|internal|localhost)$/i.test(host)) return null;
  const opaque = u.pathname.split('/').some((s) => s.length >= 24 && !s.includes('-') && /\d/.test(s));
  return opaque || u.pathname === '/' ? u.origin : `${u.origin}${u.pathname}`;
}

/** Indirizzo di una pagina vista durante il lavoro: pulito come le fonti della consegna, mai di una rete interna. */
const seenUrl = (raw: unknown): string | null => (publicSourceUrl(raw) ? publicUrl(raw) : null);

const sourceOf = (url: string): SourceLink => ({
  url,
  label: clip((url.split('?')[0] ?? url).replace(/^https?:\/\/(www\.)?/, ''), 70),
});

const obj = (v: unknown): Record<string, unknown> =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
const str = (v: unknown): string => (typeof v === 'string' ? v : '');
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

const SEARCH_PREFIX = 'Web search results';

/** Run salvate prima della decisione 493: gli indirizzi di una ricerca stanno solo nel testo del risultato. */
const searchLinks = (e: Pick<RunEvent, 'message'>): string[] =>
  e.message.startsWith(SEARCH_PREFIX)
    ? [...e.message.matchAll(/"url"\s*:\s*"(https?:[^"\\]+)"/g)].flatMap((m) => seenUrl(m[1]) ?? [])
    : [];

/** Le pagine che il computer ha annotato sul risultato di uno strumento (decisione 493): aperte, trovate, fallite. */
function webOf(e: Pick<RunEvent, 'data'>): { seen: string[]; failed: string[] } {
  const d = obj(e.data);
  return {
    seen: list(d.web).flatMap((p) => seenUrl(obj(p).url) ?? []),
    failed: list(d.webFailed).flatMap((u) => seenUrl(u) ?? []),
  };
}

/**
 * L'evento senza ciò che l'Officina non deve mostrare: input degli strumenti (resta solo l'indirizzo pubblico di una
 * pagina letta) e risultati grezzi (restano gli indirizzi trovati da una ricerca). Ripetibile senza effetti.
 */
export function slimRunEvent(e: RunEvent): RunEvent {
  if (e.kind === 'tool_use') {
    if (isBrowserToolName(e.message)) return e;
    const url = e.message === 'WebFetch' ? seenUrl(obj(e.data).url) : null;
    return { ...e, data: url ? { url } : null };
  }
  if (e.kind === 'tool_result') {
    const d = obj(e.data);
    const web = webOf(e);
    const message = e.message.startsWith('errore')
      ? e.message === 'errore del browser'
        ? e.message
        : 'errore'
      : e.message === 'Pagina letta'
        ? e.message
        : 'risposta';
    const data: Record<string, JsonValue> = {};
    if (typeof d.toolUseId === 'string') data.toolUseId = d.toolUseId;
    if (typeof d.esito === 'string') data.esito = d.esito;
    const pages = [
      ...list(d.web).flatMap((p) => {
        const url = seenUrl(obj(p).url);
        return url ? [{ url, via: str(obj(p).via) }] : [];
      }),
      ...searchLinks(e).map((url) => ({ url, via: 'search' })),
    ].slice(0, SOURCES_MAX);
    if (pages.length) data.web = pages;
    if (web.failed.length) data.webFailed = web.failed;
    return { ...e, message, data };
  }
  return e;
}

// ------------------------------------------------------------------ lettura di una run
interface RunStory {
  step: BenchStep;
  attempt: number;
  /** A che punto è (vedi `rankOf`): un messaggio dal vivo rimasto indietro non vale più. */
  rank: number;
  /** Ultima frase dell'agente nella fase in corso. */
  said: string;
  /** Le ultime parole salvate della fase in corso e di quella prima, per non ripeterle dal vivo. */
  told: [string, string];
  phaseLine: string;
  lastAt: string | null;
  browser: string | null;
  sources: SourceLink[];
  drafts: Array<{ id: string; title: string }>;
  files: Array<{ name: string; url: string }>;
  talk: TalkLine[];
  /** Le righe che può dire anche la chat: bozza pronta (con il suo id) ed errore che chiude la run. */
  ready: Map<string, string>;
  closing: string | null;
}

/** L'ordine delle fasi: materiali, bozza e autocritica del tentativo 1, poi del 2… */
const rankOf = (phase: string, attempt: number): number =>
  attempt * 2 + (phase === 'critique' ? 1 : phase === 'light' ? -1 : 0);

const WEB_OR_DATA = (tool: string): boolean =>
  tool === 'WebSearch' || tool === 'WebFetch' || tool.startsWith('mcp__');

const httpsUrl = (v: unknown): string | null => (/^https:\/\//.test(str(v)) ? str(v) : null);

function readRun(slug: string, events: RunEvent[], executing = false): RunStory {
  const s: RunStory = {
    step: 'capisce',
    attempt: 1,
    rank: 0,
    said: '',
    told: ['', ''],
    phaseLine: 'Sto leggendo la richiesta e il contesto.',
    lastAt: null,
    browser: null,
    sources: [],
    drafts: [],
    files: [],
    talk: [],
    ready: new Map(),
    closing: null,
  };
  let phase = '';
  let revision = false;
  const seenSources = new Set<string>();
  const addSource = (url: string) => {
    const key = urlKey(url) ?? url;
    if (seenSources.has(key) || s.sources.length >= SOURCES_MAX) return;
    seenSources.add(key);
    s.sources.push(sourceOf(url));
  };
  const dropSource = (url: string) => {
    const key = urlKey(url) ?? url;
    if (seenSources.delete(key)) s.sources = s.sources.filter((x) => (urlKey(x.url) ?? x.url) !== key);
  };
  const line = (e: RunEvent, suffix: string, l: Omit<TalkLine, 'id' | 'at' | 'runId' | 'live'>) => {
    if (l.text) s.talk.push({ id: `e:${e.id}${suffix}`, at: e.createdAt, runId: e.runId, live: false, ...l });
  };
  const agente = { kind: 'agente', slug } as const;
  const revisore = { kind: 'revisore', slug } as const;
  const sistema = { kind: 'sistema' } as const;

  for (const e of events) {
    s.lastAt = e.createdAt;
    const d = obj(e.data);
    switch (e.kind) {
      case 'phase': {
        const attempt = /\(tentativo (\d+)\)/.exec(e.message);
        if (attempt) s.attempt = Math.max(s.attempt, Number(attempt[1]));
        if (e.message.includes(': completata')) break;
        phase = str(d.phase);
        s.rank = rankOf(phase, attempt ? Number(attempt[1]) : 1);
        s.told = ['', s.told[0]];
        revision = /^Revisione/.test(e.message);
        s.said = '';
        s.browser = null;
        if (phase === 'critique') {
          s.step = 'rivede';
          s.phaseLine = 'Il revisore sta rileggendo la bozza.';
        } else if (phase === 'light') {
          s.phaseLine = 'Sto riassumendo i materiali.';
        } else if (/^Fonti mancanti/.test(e.message)) {
          s.phaseLine = 'Sto indicando le fonti che ho usato.';
        } else if (revision || /^Correzione/.test(e.message)) {
          s.step = 'costruisce';
          s.phaseLine = 'Sto correggendo la bozza.';
        } else if (phase) {
          s.phaseLine = executing ? 'Sto eseguendo ciò che è stato approvato.' : 'Sto preparando la bozza.';
        }
        break;
      }
      case 'text': {
        if (phase === 'critique' || phase === 'light') break;
        const writing = /```\s*json\s+hq-output/i.test(e.message);
        if (writing) s.step = 'costruisce';
        const prose = proseOf(e);
        if (!prose.line) break;
        s.said = prose.last;
        s.told[0] = `${s.told[0]} ${prose.tail}`.slice(-1000).trim();
        line(e, '', {
          who: agente,
          to: revision && writing ? 'Revisore' : null,
          text: prose.line,
          tone: 'normale',
        });
        break;
      }
      case 'tool_use': {
        s.said = '';
        if (WEB_OR_DATA(e.message) && s.step === 'capisce') s.step = 'cerca';
        s.browser = isBrowserToolName(e.message) ? humanizeBrowserStep(e.data) : null;
        const url = e.message === 'WebFetch' ? seenUrl(d.url) : null;
        if (url) addSource(url);
        break;
      }
      case 'tool_result': {
        const web = webOf(e);
        for (const url of web.failed) dropSource(url);
        for (const url of [...web.seen, ...searchLinks(e)]) addSource(url);
        break;
      }
      case 'score': {
        const passed = d.passed === true;
        if (typeof d.attempt === 'number') s.attempt = Math.max(s.attempt, d.attempt);
        const issues = list(d.issues).flatMap((i) => (typeof i === 'string' && i.trim() ? [i] : []));
        const summary =
          safeText(str(d.summary)) || (passed ? 'Va bene, può passare.' : 'Non passa ancora: va corretta.');
        const to = heroNameOf(slug);
        line(e, ':s', { who: revisore, to, text: summary, tone: passed ? 'bene' : 'attenzione' });
        if (!passed)
          for (const [n, issue] of issues.slice(0, 6).entries())
            line(e, `:i${n}`, { who: revisore, to, text: safeText(issue), tone: 'attenzione' });
        s.step = passed ? 'consegna' : 'costruisce';
        s.phaseLine = passed ? 'Sto preparando la consegna.' : 'Sto correggendo la bozza.';
        s.said = '';
        // il giudizio chiude l'autocritica: quel che dice ancora il dal vivo è già superato
        s.rank = rankOf('draft', s.attempt + 1);
        break;
      }
      case 'log': {
        const draft = obj(d.draft);
        const file = obj(d.driveFile);
        if (str(draft.id)) {
          if (s.ready.has(str(draft.id))) break;
          const title = safeText(str(draft.title), 160);
          s.drafts.push({ id: str(draft.id), title });
          s.ready.set(str(draft.id), `e:${e.id}`);
          s.step = 'consegna';
          line(e, '', { who: sistema, to: null, text: `Bozza pronta: «${title}».`, tone: 'bene' });
        } else if (str(file.name)) {
          const url = httpsUrl(file.url);
          if (url) s.files.push({ name: fileLabel(str(file.name)), url });
          s.step = 'consegna';
          line(e, '', {
            who: sistema,
            to: null,
            text: `Salvato su Drive: ${fileLabel(str(file.name))}`,
            tone: 'bene',
          });
        } else if (e.message.startsWith('Avvertenza (')) {
          const h = humanizeLog(e.message, e.data);
          if (h) line(e, '', { who: sistema, to: null, text: safeText(h.text, 240), tone: 'attenzione' });
        } else if (e.message.startsWith('La consegna non cita')) {
          line(e, '', {
            who: sistema,
            to: null,
            text: 'Mancano le fonti: le chiedo prima di andare avanti.',
            tone: 'attenzione',
          });
        } else if (e.message.startsWith('Guardia: negato')) {
          line(e, '', {
            who: sistema,
            to: null,
            text: 'Un passo non ammesso è stato bloccato.',
            tone: 'attenzione',
          });
        }
        break;
      }
      case 'error': {
        // il testo di un errore tecnico può portare percorsi o risposte grezze: solo le frasi scritte da noi
        const known =
          /^(Qualità insufficiente|Un controllo di sicurezza|Run interrotta|Salvataggio su Drive)/.test(
            e.message,
          );
        s.closing = `e:${e.id}`;
        line(e, '', {
          who: sistema,
          to: null,
          text: known ? safeText(e.message, 240) : 'Qualcosa è andato storto: i dettagli sono nel Live.',
          tone: 'attenzione',
        });
        break;
      }
    }
  }
  return s;
}

// ------------------------------------------------------------------ insieme
const capital = (s: string): string => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);
const sentence = (s: string): string => (s && !/[.!?…]$/.test(s) ? `${s}.` : s);

/** Da quanto non arriva niente, a scatti: la frase non cambia a ogni ricalcolo. */
const duration = (seconds: number): string =>
  seconds >= 7200
    ? `${Math.floor(seconds / 3600)} ore`
    : seconds >= 120
      ? `${Math.floor(seconds / 60)} minuti`
      : seconds >= 60
        ? 'un minuto'
        : `${QUIET_SECONDS[0]} secondi`;

const ROME = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Rome' });
/** Il giorno di Roma cambia solo allo scoccare di un'ora: si calcola una volta per ora. */
const days = new Map<number, string>();
function romeDay(iso: string): string {
  const hour = Math.floor(Date.parse(iso) / 3_600_000);
  if (Number.isNaN(hour)) return '';
  let day = days.get(hour);
  if (!day) {
    day = ROME.format(hour * 3_600_000);
    days.set(hour, day);
  }
  return day;
}

/** Una run nata dall'ok a una bozza: esegue ciò che è stato approvato, non prepara niente di nuovo. */
const executes = (view: Pick<RunView, 'run'>): boolean => str(obj(view.run.input).approvedDraftId) !== '';

function titleOf(view: Pick<RunView, 'run'>, planTitle: string | null): string {
  if (planTitle) return planTitle;
  if (executes(view)) return 'Esecuzione della bozza approvata';
  const { run } = view;
  const automation = run.automationId
    ? automationsOf(run.agentSlug).find((a) => a.id === run.automationId)
    : undefined;
  if (automation) return automation.name;
  const asked = str(obj(run.input).instructions).trim();
  return asked ? safeText(asked, 90) : 'Lavoro su richiesta';
}

function planStepOf(plans: ReadonlyArray<PlanRunView>, runId: string) {
  for (const plan of plans) {
    const index = plan.steps.findIndex((s) => s.liveId === runId);
    if (index < 0) continue;
    const step = plan.steps[index] as PlanRunView['steps'][number];
    const next = plan.steps.slice(index + 1).find((s) => s.state !== 'skipped');
    return {
      title: step.title,
      plan: {
        draftId: plan.draftId,
        position: index + 1,
        total: plan.steps.length,
        // il titolo del passo comincia già con il nome di chi lo fa (`planStepTitle`)
        next: next?.title ?? null,
      } satisfies BenchPlan,
    };
  }
  return null;
}

/** Le fonti citate nella consegna: titolo della pagina e sito. */
const outputSources = (output: unknown): SourceLink[] =>
  runSources(output).flatMap((s) =>
    s.url
      ? [
          {
            url: s.url,
            label: clip(safeText(s.label, 90) || (sourceHost(s.url) ?? sourceOf(s.url).label), 90),
            ...(s.note ? { note: s.note } : {}),
          },
        ]
      : [],
  );

const outputFiles = (output: unknown): Array<{ name: string; url: string }> =>
  list(obj(output).files).flatMap((f) => {
    const url = httpsUrl(obj(f).url);
    return url ? [{ name: fileLabel(str(obj(f).name)), url }] : [];
  });

const uniqueBy = <T>(items: T[], key: (t: T) => string): T[] => [
  ...new Map(items.map((i) => [key(i), i])).values(),
];

const order = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
/** Senza doppioni e sempre nello stesso ordine (ora, poi id), comunque siano arrivati. */
const inOrder = <T>(items: ReadonlyArray<T>, at: (t: T) => string, id: (t: T) => string): T[] =>
  uniqueBy([...items], id)
    .map((item) => ({ item, t: Date.parse(at(item)) || 0, id: id(item) }))
    .sort((a, b) => a.t - b.t || order(a.id, b.id))
    .map((x) => x.item);

/** Gli eventi di ogni run, in ordine e senza doppioni. */
function eventsByRun(events: ReadonlyArray<RunEvent>): Map<string, RunEvent[]> {
  const byRun = new Map<string, RunEvent[]>();
  for (const e of events) {
    const l = byRun.get(e.runId);
    if (l) l.push(e);
    else byRun.set(e.runId, [e]);
  }
  for (const [id, l] of byRun) {
    l.sort((a, b) => a.seq - b.seq || order(a.id, b.id));
    byRun.set(
      id,
      l.filter((e, i) => e.id !== l[i - 1]?.id),
    );
  }
  return byRun;
}

function chatLine(m: ChatMessage): TalkLine {
  const mention = m.mentions[0];
  const to = mention
    ? mention.type === 'agent'
      ? heroNameOf(mention.agentSlug)
      : mention.label.replace(/^@/, '')
    : null;
  return {
    id: `chat:${m.id}`,
    at: m.createdAt,
    runId: m.runId,
    who:
      m.author.type === 'agent'
        ? { kind: 'agente', slug: m.author.agentSlug }
        : m.author.type === 'person'
          ? { kind: 'persona', name: m.authorName }
          : { kind: 'sistema' },
    to,
    text: m.text,
    tone: m.kind === 'alert' ? 'attenzione' : m.kind === 'result' ? 'bene' : 'normale',
    live: false,
  };
}

/** Le notizie che la chat ha già dato: bozze annunciate dal loro agente, run chiuse da un errore o da uno Stop. */
function chatNews(messages: readonly ChatMessage[]): { drafts: Set<string>; ended: Set<string> } {
  const drafts = new Set<string>();
  const ended = new Set<string>();
  for (const m of messages) {
    if (m.draftId && m.kind === 'result' && m.author.type === 'agent') drafts.add(m.draftId);
    if (m.runId && m.author.type !== 'person' && (m.kind === 'alert' || m.author.type === 'system'))
      ended.add(m.runId);
  }
  return { drafts, ended };
}

export function officinaView(input: OfficinaInput): OfficinaView {
  const nowMs = new Date(input.now).getTime();
  const today = romeDay(new Date(nowMs).toISOString());

  const byRun = eventsByRun(input.events);
  // un messaggio per run: il più recente
  const liveOf = new Map(
    inOrder(
      input.live,
      (l) => l.at,
      (l) => `${l.runId} ${l.at} ${l.chars}`,
    ).map((l) => [l.runId, l]),
  );
  const messages = inOrder(
    input.messages,
    (m) => m.createdAt,
    (m) => m.id,
  );
  const plans = inOrder(
    input.plans,
    (p) => p.startedAt ?? '',
    (p) => p.id,
  );
  const runs = inOrder(
    input.runs,
    (r) => r.run.createdAt,
    (r) => r.run.id,
  );

  const benches: Bench[] = [];
  const waiting: Waiting[] = [];
  const finished: Finished[] = [];
  const talk: TalkLine[] = messages.filter((m) => romeDay(m.createdAt) === today).map(chatLine);
  /** Ciò che succede adesso: sempre dopo le righe salvate. */
  const nowTalk: TalkLine[] = [];
  const inChat = chatNews(messages);
  const recent = (l: TalkLine): boolean => nowMs - Date.parse(l.at) < CHAT_FIRST_MS;

  for (const view of runs) {
    const { run, client } = view;
    const inPlan = planStepOf(plans, run.id);
    const title = titleOf(view, inPlan?.title ?? null);
    const who = {
      agentSlug: run.agentSlug,
      clientId: run.clientId,
      clientName: client?.name ?? null,
      title,
    };
    if (run.status === 'queued') {
      waiting.push({
        id: `run:${run.id}`,
        runId: run.id,
        ...who,
        kind: 'coda',
        since: run.createdAt,
        planDraftId: inPlan?.plan.draftId ?? null,
        question: null,
        stepN: null,
        drafts: [],
        sources: [],
      });
      continue;
    }
    const running = run.status === 'running';
    const endedAt = run.finishedAt ?? run.createdAt;
    const endedToday = !running && romeDay(endedAt) === today;
    // una run resta «in attesa di approvazione» anche quando le sue bozze sono decise: contano quelle da decidere
    const pending = run.status === 'awaiting_approval' ? view.pendingDrafts : undefined;
    if (!running && !endedToday && !pending?.length) continue;
    const story = readRun(run.agentSlug, byRun.get(run.id) ?? [], executes(view));
    if (running || endedToday) {
      // una notizia che dà la chat non si ripete; se la chat tace, dopo un momento la dice il sistema
      const news = new Map([...story.ready].map(([draftId, id]) => [id, inChat.drafts.has(draftId)]));
      const ended = run.status === 'failed' || run.status === 'cancelled';
      if (story.closing) news.set(story.closing, ended && inChat.ended.has(run.id));
      talk.push(
        ...story.talk.filter((l) => {
          const told = news.get(l.id);
          return told === undefined || (!told && !recent(l));
        }),
      );
    }
    if (pending?.length) story.drafts = pending.map((d) => ({ id: d.id, title: safeText(d.title, 160) }));
    // a lavoro finito contano le fonti citate (hanno il titolo); prima, le pagine viste
    const sources = uniqueBy(
      [...story.sources, ...outputSources(run.output)],
      (s) => urlKey(s.url) ?? s.url,
    ).slice(0, SOURCES_MAX);
    if (run.status === 'awaiting_approval' && pending?.length !== 0) {
      waiting.push({
        id: `run:${run.id}`,
        runId: run.id,
        ...who,
        kind: 'approvazione',
        since: run.finishedAt,
        planDraftId: inPlan?.plan.draftId ?? null,
        question: null,
        stepN: null,
        drafts: story.drafts,
        sources,
      });
      continue;
    }
    // fermato dal limite di Claude: è di nuovo in coda, non è finito
    if (!running && isPostponed(run)) continue;
    if (!running) {
      finished.push({
        runId: run.id,
        ...who,
        status: run.status === 'failed' || run.status === 'cancelled' ? run.status : 'succeeded',
        finishedAt: endedAt,
        summary: safeText(str(obj(run.output).summary), 280) || null,
        drafts: story.drafts,
        files: uniqueBy([...story.files, ...outputFiles(run.output)], (f) => f.url),
        sources,
      });
      continue;
    }

    // ------------------------------------------------ al lavoro
    const startedAt = run.startedAt ?? run.createdAt;
    const live = liveOf.get(run.id);
    // un messaggio dal vivo vale finché è fresco e finché una fase salvata non lo supera (niente confronti tra orologi)
    const fresh =
      live &&
      nowMs - Date.parse(live.at) < (live.state === 'scrive' ? WRITING_FRESH_MS : LIVE_FRESH_MS) &&
      rankOf(live.phase, live.attempt) >= story.rank
        ? live
        : null;
    const lastAt =
      input.heard?.[run.id] ??
      [story.lastAt, live?.at ?? null, startedAt]
        .filter((x): x is string => !!x)
        .reduce((a, b) => (Date.parse(a) >= Date.parse(b) ? a : b));
    const quiet = Math.floor((nowMs - Date.parse(lastAt)) / 1000);

    let step = story.step;
    if (fresh) {
      if (fresh.phase === 'critique') step = 'rivede';
      else if (step === 'rivede') step = 'costruisce';
      else if (
        step !== 'consegna' &&
        (fresh.artifact || /^sta (scrivendo|preparando)/.test(fresh.doing ?? ''))
      )
        step = 'costruisce';
    }
    const at = BENCH_STEPS.findIndex((s) => s.key === step);

    const spoken = fresh ? lastSentence(fresh.text) : '';
    const quietStep = [...QUIET_SECONDS].reverse().find((s) => quiet >= s);
    let now: string;
    // il computer può essersi spento: si dice solo ciò che si sa
    if (quietStep) now = `Nessuna novità da ${duration(quiet)}: il lavoro risulta ancora aperto.`;
    else if (fresh?.state === 'attende') now = 'Claude è occupato: riprovo tra poco.';
    else if (fresh?.doing) now = sentence(capital(safeText(fresh.doing, 160)));
    else if (spoken && fresh?.phase !== 'critique') now = spoken;
    else now = story.said || story.browser || story.phaseLine;

    // l'anteprima resta anche se il messaggio non è più fresco
    const artifact = live?.artifact ?? null;
    const building: Bench['building'] = artifact
      ? { ...artifact, name: safeText(artifact.name, 120) || 'file' }
      : story.browser
        ? { kind: 'browser', name: 'Browser', content: story.browser, complete: false }
        : null;

    benches.push({
      runId: run.id,
      ...who,
      startedAt,
      // il dal vivo può precedere le righe salvate di un tentativo, non di più
      attempt: Math.max(story.attempt, Math.min(fresh?.attempt ?? 1, story.attempt + 1), run.attempts || 1),
      step,
      steps: BENCH_STEPS.map((s, i) => ({ ...s, state: i < at ? 'fatto' : i === at ? 'ora' : 'dopo' })),
      now,
      quietSince: quietStep ? lastAt : null,
      building,
      sources,
      plan: inPlan?.plan ?? null,
      canStop: view.canStop ?? null,
    });

    if (quietStep) {
      nowTalk.push({
        id: `wait:${run.id}`,
        at: new Date(Date.parse(lastAt) + quietStep * 1000).toISOString(),
        runId: run.id,
        who: { kind: 'sistema' },
        to: null,
        text: `${heroNameOf(run.agentSlug)}: nessuna novità da ${duration(quiet)}, il lavoro risulta ancora aperto.`,
        tone: 'fatica',
        live: false,
      });
    } else if (fresh && fresh.state === 'scrive' && fresh.phase !== 'light') {
      const text = safeText(unsaid(readLiveDelivery(fresh.text).text, story.told), 400);
      if (text)
        nowTalk.push({
          id: `live:${run.id}`,
          at: fresh.at,
          runId: run.id,
          who: { kind: fresh.phase === 'critique' ? 'revisore' : 'agente', slug: run.agentSlug },
          to: fresh.phase === 'critique' ? heroNameOf(run.agentSlug) : null,
          text,
          tone: 'normale',
          live: true,
        });
    }
  }

  // i passi dei piani: chi ha fatto una domanda tiene fermo il piano, gli altri aspettano il loro turno
  for (const plan of plans) {
    const clientName = input.runs.find((r) => r.client?.id === plan.clientId)?.client?.name ?? null;
    const asking =
      plan.status === 'needs_input' ? plan.steps.findLast((s) => s.state === 'needs_input') : null;
    if (asking)
      waiting.unshift({
        id: `ask:${plan.id}:${asking.n}`,
        runId: asking.liveId,
        agentSlug: asking.agentSlug,
        clientId: plan.clientId,
        clientName,
        title: asking.title,
        kind: 'risposta',
        since: plan.finishedAt,
        planDraftId: plan.draftId,
        question: safeText(
          asking.question ?? asking.reason ?? 'Serve una tua risposta per andare avanti.',
          1000,
        ),
        stepN: asking.n,
        drafts: [],
        sources: [],
      });
    if (plan.status !== 'running') continue;
    plan.steps.forEach((step, i) => {
      if (step.state !== 'waiting') return;
      waiting.push({
        id: `plan:${plan.id}:${i}`,
        runId: null,
        agentSlug: step.agentSlug,
        clientId: plan.clientId,
        clientName,
        title: step.title,
        kind: 'turno',
        since: plan.startedAt,
        planDraftId: plan.draftId,
        question: null,
        stepN: null,
        drafts: [],
        sources: [],
      });
    });
  }

  const lines = talk
    .map((line) => ({ line, t: Date.parse(line.at) }))
    .sort((a, b) => a.t - b.t)
    .map((x) => x.line);
  return {
    benches,
    waiting,
    finished: inOrder(
      finished,
      (f) => f.finishedAt,
      (f) => f.runId,
    ).reverse(),
    talk: [...lines, ...nowTalk].slice(-TALK_MAX),
  };
}
