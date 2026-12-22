/**
 * La funzione che racconta l'Officina (decisione 507): da run, eventi, messaggi dal vivo, chat e piani ricava i banchi
 * di lavoro e la conversazione. È pura: stesso ingresso, stessa uscita, senza orologi né rete.
 *
 * Regole: mai input o risultati grezzi degli strumenti (decisione 212); dal revisore si usa `score.data`, non il suo
 * JSON; dell'agente la prosa prima della consegna; ogni riga ha un id stabile, così la lista non salta.
 */
import {
  type ChatMessage,
  heroNameOf,
  type JsonValue,
  liveText,
  type RunEvent,
  type RunLive,
  readLiveDelivery,
} from '@hq/core/browser';
import { automationsOf } from '../data/agent-manifests.ts';
import type { PlanRunView, RunView } from '../data/types.ts';
import { humanizeBrowserStep, humanizeLog, isBrowserToolName } from './run-event-text.ts';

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
}

/** Chi aspetta: un lancio in coda, un passo del piano in attesa del suo turno, una consegna da approvare. */
export interface Waiting {
  id: string;
  runId: string | null;
  agentSlug: string;
  clientId: string | null;
  clientName: string | null;
  title: string;
  kind: 'coda' | 'turno' | 'approvazione';
  since: string | null;
  planDraftId: string | null;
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
  runs: ReadonlyArray<Pick<RunView, 'run' | 'client'>>;
  events: ReadonlyArray<RunEvent>;
  /** L'ultimo messaggio dal vivo di ogni run. */
  live: ReadonlyArray<RunLive>;
  messages: ReadonlyArray<ChatMessage>;
  plans: ReadonlyArray<PlanRunView>;
  now: Date | string;
}

export interface OfficinaView {
  benches: Bench[];
  waiting: Waiting[];
  finished: Finished[];
  /** In ordine di tempo, al massimo `TALK_MAX` (le più recenti). */
  talk: TalkLine[];
}

export const TALK_MAX = 200;
export const QUIET_SECONDS = [30, 60, 120] as const;
const LIVE_FRESH_MS = 30_000;
/** Il database e il browser hanno orologi diversi: un evento di poco "più nuovo" non spegne il dal vivo. */
const CLOCK_SKEW_MS = 5_000;
const SOURCES_MAX = 20;

// ------------------------------------------------------------------ testo sicuro
const clip = (s: string, n: number): string => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);

/** Toglie da una frase del modello indirizzi, percorsi del computer, email e cellulari. */
export function safeText(text: string, max = 600): string {
  const clean = text
    .replace(/\bhttps?:\/\/[^\s)»"”]+/gi, 'un indirizzo')
    .replace(/\b[A-Za-z]:[\\/][^\s»"”]+/g, 'un file')
    .replace(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, 'un indirizzo email')
    .replace(/(?<![\w.])(?:[\w.-]+\/)+[\w.-]+\.[A-Za-z]\w{0,4}\b/g, 'un file')
    .replace(/(?<![\w/])(?:\/[\w.@-]+){2,}\/?/g, 'un file')
    .replace(/\+\d{2}[\d .]{7,}\d|\b3\d{2}[ .]?\d{6,7}\b/g, 'un numero')
    .replace(/[*_`#]+/g, '')
    .replace(/[ \t]+/g, ' ')
    .replace(/\s*\n\s*/g, ' ')
    .trim();
  return clip(clean, max);
}

const lastSentence = (text: string): string =>
  safeText(
    text
      .split(/(?<=[.!?…])\s+/)
      .filter(Boolean)
      .at(-1) ?? '',
    140,
  );

/** La prosa di un blocco di testo dell'agente: ciò che sta prima della consegna, mai JSON. */
function proseOf(message: string): string {
  const at = message.search(/```\s*json/i);
  const head = (at < 0 ? message : message.slice(0, at)).trim();
  return head.startsWith('{') || head.startsWith('[') ? '' : safeText(head);
}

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

const sourceOf = (url: string): SourceLink => ({
  url,
  label: clip(url.replace(/^https?:\/\/(www\.)?/, ''), 70),
});

const obj = (v: unknown): Record<string, unknown> =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
const str = (v: unknown): string => (typeof v === 'string' ? v : '');
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

const SEARCH_PREFIX = 'Web search results';

/** Gli indirizzi trovati da una ricerca web (dal risultato dello strumento o dall'evento già alleggerito). */
function searchLinks(e: Pick<RunEvent, 'message' | 'data'>): string[] {
  const kept = list(obj(e.data).links).filter((u): u is string => typeof u === 'string');
  const found = e.message.startsWith(SEARCH_PREFIX)
    ? [...e.message.matchAll(/"url"\s*:\s*"(https?:[^"\\]+)"/g)].map((m) => m[1] as string)
    : [];
  return [...kept, ...found].flatMap((u) => publicSourceUrl(u) ?? []);
}

/**
 * L'evento senza ciò che l'Officina non deve mostrare: input degli strumenti (resta solo l'indirizzo pubblico di una
 * pagina letta) e risultati grezzi (restano gli indirizzi trovati da una ricerca). Ripetibile senza effetti.
 */
export function slimRunEvent(e: RunEvent): RunEvent {
  if (e.kind === 'tool_use') {
    if (isBrowserToolName(e.message)) return e;
    const url = e.message === 'WebFetch' ? publicSourceUrl(obj(e.data).url) : null;
    return { ...e, data: url ? { url } : null };
  }
  if (e.kind === 'tool_result') {
    const d = obj(e.data);
    const links = searchLinks(e).slice(0, SOURCES_MAX);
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
    if (links.length) data.links = links;
    return { ...e, message, data };
  }
  return e;
}

// ------------------------------------------------------------------ lettura di una run
interface RunStory {
  step: BenchStep;
  attempt: number;
  /** Ultima frase dell'agente nella fase in corso. */
  said: string;
  phaseLine: string;
  lastAt: string | null;
  browser: string | null;
  sources: SourceLink[];
  drafts: Array<{ id: string; title: string }>;
  files: Array<{ name: string; url: string }>;
  talk: TalkLine[];
}

const WEB_OR_DATA = (tool: string): boolean =>
  tool === 'WebSearch' || tool === 'WebFetch' || tool.startsWith('mcp__');

const httpsUrl = (v: unknown): string | null => (/^https:\/\//.test(str(v)) ? str(v) : null);

function readRun(slug: string, events: RunEvent[]): RunStory {
  const s: RunStory = {
    step: 'capisce',
    attempt: 1,
    said: '',
    phaseLine: 'Sto leggendo la richiesta e il contesto.',
    lastAt: null,
    browser: null,
    sources: [],
    drafts: [],
    files: [],
    talk: [],
  };
  let phase = '';
  let revision = false;
  const seenSources = new Set<string>();
  const addSource = (url: string) => {
    if (seenSources.has(url) || s.sources.length >= SOURCES_MAX) return;
    seenSources.add(url);
    s.sources.push(sourceOf(url));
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
    const attempt = /\(tentativo (\d+)\)/.exec(e.message);
    switch (e.kind) {
      case 'phase': {
        if (attempt) s.attempt = Math.max(s.attempt, Number(attempt[1]));
        if (e.message.includes(': completata')) break;
        phase = str(d.phase);
        revision = /^Revisione/.test(e.message);
        s.said = '';
        s.browser = null;
        if (phase === 'critique') {
          s.step = 'rivede';
          s.phaseLine = 'Il revisore sta rileggendo la bozza.';
        } else if (phase === 'light') {
          s.phaseLine = 'Sto riassumendo i materiali.';
        } else if (revision || /^Correzione/.test(e.message)) {
          s.step = 'costruisce';
          s.phaseLine = 'Sto correggendo la bozza.';
        } else if (phase) {
          s.phaseLine = 'Sto preparando la bozza.';
        }
        break;
      }
      case 'text': {
        if (phase === 'critique' || phase === 'light') break;
        const writing = /```\s*json\s+hq-output/i.test(e.message);
        if (writing) s.step = 'costruisce';
        const prose = proseOf(e.message);
        if (!prose) break;
        s.said = lastSentence(prose);
        line(e, '', {
          who: agente,
          to: revision && writing ? 'Revisore' : null,
          text: prose,
          tone: 'normale',
        });
        break;
      }
      case 'tool_use': {
        s.said = '';
        if (WEB_OR_DATA(e.message) && s.step === 'capisce') s.step = 'cerca';
        s.browser = isBrowserToolName(e.message) ? humanizeBrowserStep(e.data) : null;
        const url = e.message === 'WebFetch' ? publicSourceUrl(d.url) : null;
        if (url) addSource(url);
        break;
      }
      case 'tool_result': {
        for (const url of searchLinks(e)) addSource(url);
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
        break;
      }
      case 'log': {
        const draft = obj(d.draft);
        const file = obj(d.driveFile);
        if (str(draft.id)) {
          const title = safeText(str(draft.title), 160);
          s.drafts.push({ id: str(draft.id), title });
          s.step = 'consegna';
          line(e, '', { who: sistema, to: null, text: `Bozza pronta: «${title}».`, tone: 'bene' });
        } else if (str(file.name)) {
          const url = httpsUrl(file.url);
          if (url) s.files.push({ name: str(file.name), url });
          s.step = 'consegna';
          line(e, '', {
            who: sistema,
            to: null,
            text: `File salvato su Drive: ${safeText(str(file.name), 120)}.`,
            tone: 'bene',
          });
        } else if (e.message.startsWith('Avvertenza (')) {
          const h = humanizeLog(e.message, e.data);
          if (h) line(e, '', { who: sistema, to: null, text: safeText(h.text, 240), tone: 'attenzione' });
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

const duration = (seconds: number): string =>
  seconds >= 120 ? `${Math.floor(seconds / 60)} minuti` : seconds >= 60 ? 'un minuto' : `${seconds} secondi`;

const romeDay = (iso: string): string =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Rome' }).format(new Date(iso));

function titleOf(view: Pick<RunView, 'run'>, planTitle: string | null): string {
  if (planTitle) return planTitle;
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
        next: next ? `${heroNameOf(next.agentSlug)}: ${next.title}` : null,
      } satisfies BenchPlan,
    };
  }
  return null;
}

const outputSources = (output: unknown): SourceLink[] =>
  list(obj(output).sources).flatMap((s) => {
    const url = publicSourceUrl(obj(s).url);
    return url ? [{ url, label: safeText(str(obj(s).label), 90) || sourceOf(url).label }] : [];
  });

const outputFiles = (output: unknown): Array<{ name: string; url: string }> =>
  list(obj(output).files).flatMap((f) => {
    const url = httpsUrl(obj(f).url);
    return url ? [{ name: str(obj(f).name), url }] : [];
  });

const uniqueBy = <T>(items: T[], key: (t: T) => string): T[] => [
  ...new Map(items.map((i) => [key(i), i])).values(),
];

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

export function officinaView(input: OfficinaInput): OfficinaView {
  const nowMs = new Date(input.now).getTime();
  const today = romeDay(new Date(nowMs).toISOString());

  const byRun = new Map<string, RunEvent[]>();
  for (const e of uniqueBy([...input.events], (e) => e.id)) {
    const l = byRun.get(e.runId);
    if (l) l.push(e);
    else byRun.set(e.runId, [e]);
  }
  for (const l of byRun.values()) l.sort((a, b) => a.seq - b.seq);
  const liveOf = new Map(input.live.map((l) => [l.runId, l]));

  const benches: Bench[] = [];
  const waiting: Waiting[] = [];
  const finished: Finished[] = [];
  const talk: TalkLine[] = input.messages.filter((m) => romeDay(m.createdAt) === today).map(chatLine);

  const runs = [...input.runs].sort((a, b) => a.run.createdAt.localeCompare(b.run.createdAt));
  for (const view of runs) {
    const { run, client } = view;
    const inPlan = planStepOf(input.plans, run.id);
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
        drafts: [],
        sources: [],
      });
      continue;
    }
    const running = run.status === 'running';
    const endedAt = run.finishedAt ?? run.createdAt;
    if (!running && romeDay(endedAt) !== today) continue;
    const story = readRun(run.agentSlug, byRun.get(run.id) ?? []);
    talk.push(...story.talk);
    const sources = uniqueBy([...story.sources, ...outputSources(run.output)], (s) => s.url).slice(
      0,
      SOURCES_MAX,
    );
    if (run.status === 'awaiting_approval') {
      waiting.push({
        id: `run:${run.id}`,
        runId: run.id,
        ...who,
        kind: 'approvazione',
        since: run.finishedAt,
        planDraftId: inPlan?.plan.draftId ?? null,
        drafts: story.drafts,
        sources,
      });
      continue;
    }
    if (run.status === 'succeeded' || run.status === 'failed' || run.status === 'cancelled') {
      finished.push({
        runId: run.id,
        ...who,
        status: run.status,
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
    // un messaggio dal vivo vale finché è fresco e non è superato da un evento salvato
    const fresh =
      live &&
      nowMs - Date.parse(live.at) < LIVE_FRESH_MS &&
      (!story.lastAt || Date.parse(story.lastAt) - Date.parse(live.at) <= CLOCK_SKEW_MS)
        ? live
        : null;
    const lastAt = [story.lastAt, live?.at ?? null, startedAt]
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
    if (quietStep) now = `Ci sto ancora lavorando: nessuna novità da ${duration(quietStep)}.`;
    else if (fresh?.state === 'attende') now = 'Claude è occupato: riprovo tra poco.';
    else if (fresh?.doing) now = sentence(capital(safeText(fresh.doing, 160)));
    else if (spoken && fresh?.phase !== 'critique') now = spoken;
    else now = story.said || story.browser || story.phaseLine;

    // l'anteprima resta anche se il messaggio non è più fresco
    const artifact = live?.artifact ?? null;
    const building: Bench['building'] = artifact
      ? { ...artifact }
      : story.browser
        ? { kind: 'browser', name: 'Browser', content: story.browser, complete: false }
        : null;

    benches.push({
      runId: run.id,
      ...who,
      startedAt,
      attempt: Math.max(story.attempt, fresh?.attempt ?? 1, run.attempts || 1),
      step,
      steps: BENCH_STEPS.map((s, i) => ({ ...s, state: i < at ? 'fatto' : i === at ? 'ora' : 'dopo' })),
      now,
      quietSince: quietStep ? lastAt : null,
      building,
      sources,
      plan: inPlan?.plan ?? null,
    });

    if (quietStep) {
      talk.push({
        id: `wait:${run.id}`,
        at: new Date(Date.parse(lastAt) + quietStep * 1000).toISOString(),
        runId: run.id,
        who: { kind: 'sistema' },
        to: null,
        text: `${heroNameOf(run.agentSlug)} sta ancora lavorando: nessuna novità da ${duration(quietStep)}.`,
        tone: 'fatica',
        live: false,
      });
    } else if (fresh && fresh.state === 'scrive') {
      const text = safeText(liveText(readLiveDelivery(fresh.text).text || fresh.text), 400);
      if (text)
        talk.push({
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

  // i passi dei piani in corso che aspettano il loro turno
  for (const plan of input.plans) {
    if (plan.status !== 'running') continue;
    const clientName = input.runs.find((r) => r.client?.id === plan.clientId)?.client?.name ?? null;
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
        drafts: [],
        sources: [],
      });
    });
  }

  finished.sort((a, b) => b.finishedAt.localeCompare(a.finishedAt));
  talk.sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  return { benches, waiting, finished, talk: talk.slice(-TALK_MAX) };
}
