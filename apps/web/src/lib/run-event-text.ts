/**
 * Testo degli eventi di una run per chi guarda il Live: frasi semplici al posto di JSON grezzo e di termini tecnici.
 * Il dettaglio tecnico (se c'è) va in un "Dettagli" chiuso; l'evento originale non cambia.
 */
import { type RunEvent, type RunStatus, runStationStatus } from '@hq/core/browser';

export interface HumanEvent {
  /** Frase per la persona. */
  text: string;
  /** Testo tecnico da mostrare solo a richiesta. */
  details?: string;
  /** 'warn': da mostrare in colore di avviso, con icona. */
  tone?: 'warn';
  /** Riga in più, visibile (non nei Dettagli), per esempio ciò che l'agente ha scritto sull'avvertenza. */
  note?: string;
  /** Collegamento (solo `https://`), per esempio lo screenshot del browser nell'archivio del cliente. */
  link?: { href: string; label: string };
}

const BROWSER_PREFIX = 'mcp__hq-browser__';

/** Il nome dello strumento è del browser degli agenti? */
export const isBrowserToolName = (name: string): boolean => name.startsWith(BROWSER_PREFIX);

interface BrowserEventData {
  action?: string;
  url?: string;
  element?: string;
}
const browserData = (data: unknown): BrowserEventData => {
  const b = data && typeof data === 'object' ? (data as { browser?: unknown }).browser : null;
  return b && typeof b === 'object' ? (b as BrowserEventData) : {};
};
/** Indirizzo per la persona: senza protocollo, query né frammento (possono contenere token). */
const shownUrl = (url: string | undefined): string => {
  if (!url) return 'una pagina';
  try {
    const u = new URL(url);
    return `${u.host}${u.pathname === '/' ? '' : u.pathname}`;
  } catch {
    return 'una pagina';
  }
};
const quoted = (s: string | undefined): string =>
  s ? `\u00ab${clip(s.replace(/\s+/g, ' ').trim(), 60)}\u00bb` : 'un elemento';

/**
 * Passo del browser in una frase (decisione 264): mai i valori scritti, mai la query degli indirizzi, mai l'input
 * grezzo dello strumento. Nessun campo di password: la persona non li scrive con l'agente.
 */
export function humanizeBrowserStep(data: unknown): string {
  const b = browserData(data);
  switch (b.action) {
    case 'navigate':
      return `Apro ${shownUrl(b.url)}`;
    case 'navigate_back':
      return 'Torno alla pagina precedente';
    case 'snapshot':
      return 'Leggo la pagina';
    case 'take_screenshot':
      return 'Faccio uno screenshot della pagina';
    case 'hover':
      return `Passo sopra ${quoted(b.element)}`;
    case 'click':
      return `Clicco ${quoted(b.element)}`;
    case 'type':
    case 'fill_form':
      return `Compilo ${quoted(b.element)} con il valore approvato`;
    case 'select_option':
      return `Scelgo il valore approvato in ${quoted(b.element)}`;
    case 'file_upload':
      return 'Carico il file approvato';
    case 'handle_dialog':
      return 'Rispondo al messaggio della pagina';
    case 'press_key':
      return 'Premo un tasto';
    case 'wait_for':
      return 'Aspetto che la pagina sia pronta';
    case 'tabs':
      return 'Cambio scheda';
    case 'close':
      return 'Chiudo il browser';
    default:
      return 'Uso il browser';
  }
}

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);

const num1 = (n: number) => n.toFixed(1).replace('.', ',');
const criterion = (id: string) => id.replace(/[-_]+/g, ' ');

/** Estrae un oggetto JSON dal testo (anche dentro un blocco ```), o null. */
function parseJsonObject(text: string): Record<string, unknown> | null {
  const t = text
    .trim()
    .replace(/^```\s*json\s*/i, '')
    .replace(/^```\s*/, '')
    .replace(/```\s*$/, '')
    .trim();
  if (!t.startsWith('{') || !t.endsWith('}')) return null;
  try {
    const v: unknown = JSON.parse(t);
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** Il voto di un criterio: un numero, oppure `{score, evidence}` come scrive il revisore vero. */
const scoreOf = (v: unknown): number | null => {
  const n = v && typeof v === 'object' ? (v as { score?: unknown }).score : v;
  return typeof n === 'number' ? n : null;
};

/** "Voti di qualità: piano logico 4,7 · agenti giusti 4,7" (+ la sintesi dell'autocritica). */
export function humanizeScores(obj: Record<string, unknown>): HumanEvent | null {
  const scores = obj.scores;
  if (!scores || typeof scores !== 'object') return null;
  const parts = Object.entries(scores as Record<string, unknown>).flatMap(([id, v]) => {
    const n = scoreOf(v);
    return n === null ? [] : [`${criterion(id)} ${num1(n)}`];
  });
  if (parts.length === 0) return null;
  const summary = typeof obj.summary === 'string' && obj.summary.trim() ? ` ${obj.summary.trim()}` : '';
  return { text: `Voti di qualità: ${parts.join(' · ')}.${summary}`, details: JSON.stringify(obj, null, 2) };
}

/**
 * Messaggio dell'agente: se è il giudizio di autocritica in JSON lo traduce, altrimenti resta com'è. Un giudizio
 * tagliato a 4000 caratteri non si legge più: non si mostra il JSON, e i voti veri sono nell'evento `score`.
 */
export function humanizeAgentText(text: string): HumanEvent | null {
  const obj = parseJsonObject(text);
  if (obj) return humanizeScores(obj);
  if (/^\s*(```\s*json\s*)?\{\s*"scores"\s*:/.test(text))
    return { text: 'Il revisore ha dato i suoi voti.', details: text };
  return null;
}

/**
 * Avanzamento di una run da ciò che è successo davvero (fase e revisione), non da quanti eventi sono arrivati
 * (decisione 509): 0 in coda, 1 a run chiusa.
 */
export function runProgress(
  events: ReadonlyArray<Pick<RunEvent, 'kind' | 'message' | 'data'>>,
  status: RunStatus,
): number {
  if (status === 'queued') return 0;
  return status === 'running' ? runStationStatus(events).progress : 1;
}

const WARNING_SUBJECT = (source: string | null | undefined): string => {
  const s = (source ?? '').toLowerCase();
  if (s.startsWith('recension')) return 'una recensione';
  if (s.startsWith('email') || s.startsWith('mail')) return 'un\u2019email';
  if (s.startsWith('material') || s.startsWith('file') || s.startsWith('document')) return 'un documento';
  return 'un contenuto esterno';
};

/** Evento di log, di fase o di errore: lo traduce se è uno dei messaggi tecnici noti. */
export function humanizeLog(message: string, data?: unknown): HumanEvent | null {
  const warn = /^Avvertenza \(([\w-]+)\):\s*(.*)$/s.exec(message);
  if (warn) {
    const [, type, detail] = warn;
    const src =
      data && typeof data === 'object' && 'source' in data
        ? String((data as { source?: unknown }).source ?? '')
        : '';
    if (type === 'prompt_injection')
      return {
        text: `Attenzione: ${WARNING_SUBJECT(src)} conteneva istruzioni nascoste, ignorate.`,
        tone: 'warn',
        ...(detail?.trim() ? { note: clip(detail.trim().replace(/\s+/g, ' '), 200) } : {}),
        details: message,
      };
    return {
      text: `Attenzione: ${clip(detail?.trim() || 'qualcosa nei dati va controllato.', 200)}`,
      tone: 'warn',
      details: message,
    };
  }
  const shot =
    data && typeof data === 'object'
      ? (data as { browserShot?: { name?: unknown; url?: unknown } }).browserShot
      : null;
  if (shot && typeof shot.url === 'string' && /^https:\/\//.test(shot.url))
    return {
      text: 'Screenshot del browser salvato nell\u2019archivio del cliente.',
      link: { href: shot.url, label: typeof shot.name === 'string' ? shot.name : 'Apri lo screenshot' },
    };
  const guard = /^Guardia: (consentito|negato) mcp__hq-browser__(\w+): (.*)$/s.exec(message);
  if (guard) {
    const denied = guard[1] === 'negato';
    return {
      text: denied
        ? `Il browser ha negato un passo (${guard[2]?.replace(/^browser_/, '').replace(/_/g, ' ')}): ${clip((guard[3] ?? '').trim(), 220)}`
        : `Passo del browser ammesso dalla guardia: ${clip((guard[3] ?? '').trim(), 160)}`,
      ...(denied ? { tone: 'warn' as const } : {}),
      details: message,
    };
  }
  if (/^Chat: messaggio \d+ scartato perch[eé] copia un testo esterno/.test(message))
    return { text: 'Un messaggio di chat è stato tolto perché copiava un testo esterno.', details: message };
  if (/^Chat: messaggio \d+ vuoto dopo la ripulitura/.test(message))
    return { text: 'Un messaggio di chat è stato tolto perché era vuoto.', details: message };
  const cleaned = /^Chat: messaggio \d+ ripulito/.test(message);
  if (cleaned)
    return { text: 'Un messaggio di chat è stato ripulito prima di pubblicarlo.', details: message };
  const kept = /^Chat: tenuti i primi (\d+) messaggi su (\d+)/.exec(message);
  if (kept) return { text: `In chat sono andati solo i primi ${kept[1]} messaggi su ${kept[2]}.` };
  if (/^Chat: messaggio \d+ non pubblicato/.test(message))
    return { text: 'Un messaggio di chat non è stato pubblicato.', details: message };
  return null;
}

/** Strumento e risultato: il nome dello strumento in chiaro; mai il suo input né ciò che ha risposto. */
export function humanizeTool(
  kind: 'tool_use' | 'tool_result',
  message: string,
  data?: unknown,
): HumanEvent | null {
  if (isBrowserToolName(message)) return { text: humanizeBrowserStep(data) };
  if (kind === 'tool_result' && message === 'Pagina letta') return { text: 'La pagina ha risposto.' };
  if (kind === 'tool_result' && message === 'errore del browser')
    return { text: 'Il browser ha risposto con un errore.', tone: 'warn' };
  if (kind === 'tool_use') {
    // l'input dello strumento (percorsi del computer, URL, dati dei contatti, id interni) non si mostra: lo vedrebbero anche i Viewer
    void data;
    return { text: `Uso lo strumento ${message}` };
  }
  // il risultato grezzo (pagine, contatti, percorsi) non si mostra, nemmeno nei dettagli: lo vedrebbero i Viewer
  const t = message.trim();
  if (t.startsWith('errore')) return { text: 'Lo strumento ha risposto con un errore.', tone: 'warn' };
  return { text: 'Lo strumento ha risposto.' };
}

/** Fase di lavoro: il nome del modello tra parentesi ("(sonnet)") è un dettaglio tecnico, non serve a chi guarda. */
export function humanizePhase(message: string): HumanEvent | null {
  const t = message.replace(/\s*\((sonnet|opus|haiku)\)\s*$/i, '');
  return t === message ? null : { text: t };
}
