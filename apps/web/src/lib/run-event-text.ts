/**
 * Testo degli eventi di una run per chi guarda il Live: frasi semplici al posto di JSON grezzo e di termini tecnici.
 * Il dettaglio tecnico (se c'è) va in un "Dettagli" chiuso; l'evento originale non cambia.
 */

export interface HumanEvent {
  /** Frase per la persona. */
  text: string;
  /** Testo tecnico da mostrare solo a richiesta. */
  details?: string;
  /** 'warn': da mostrare in colore di avviso, con icona. */
  tone?: 'warn';
  /** Riga in più, visibile (non nei Dettagli), per esempio ciò che l'agente ha scritto sull'avvertenza. */
  note?: string;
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

/** "Voti di qualità: piano logico 4,7 · agenti giusti 4,7" (+ la sintesi dell'autocritica). */
export function humanizeScores(obj: Record<string, unknown>): HumanEvent | null {
  const scores = obj.scores;
  if (!scores || typeof scores !== 'object') return null;
  const parts = Object.entries(scores as Record<string, unknown>)
    .filter((e): e is [string, number] => typeof e[1] === 'number')
    .map(([id, v]) => `${criterion(id)} ${num1(v)}`);
  if (parts.length === 0) return null;
  const summary = typeof obj.summary === 'string' && obj.summary.trim() ? ` ${obj.summary.trim()}` : '';
  return { text: `Voti di qualità: ${parts.join(' · ')}.${summary}`, details: JSON.stringify(obj, null, 2) };
}

/** Messaggio dell'agente: se è il giudizio di autocritica in JSON lo traduce, altrimenti resta com'è. */
export function humanizeAgentText(text: string): HumanEvent | null {
  const obj = parseJsonObject(text);
  return obj ? humanizeScores(obj) : null;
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

/** Strumento e risultato: il nome dello strumento in chiaro, il contenuto grezzo (spesso JSON) solo nei dettagli. */
export function humanizeTool(
  kind: 'tool_use' | 'tool_result',
  message: string,
  data?: unknown,
): HumanEvent | null {
  if (kind === 'tool_use') {
    // l'input dello strumento (percorsi del computer, URL, dati dei contatti, id interni) non si mostra: lo vedrebbero anche i Viewer
    void data;
    return { text: `Uso lo strumento ${message}` };
  }
  const t = message.trim();
  if (t.startsWith('errore')) return { text: 'Lo strumento ha risposto con un errore.', details: message };
  if (t.startsWith('{') || t.startsWith('[')) return { text: 'Lo strumento ha risposto.', details: message };
  return null;
}

/** Fase di lavoro: il nome del modello tra parentesi ("(sonnet)") è un dettaglio tecnico, non serve a chi guarda. */
export function humanizePhase(message: string): HumanEvent | null {
  const t = message.replace(/\s*\((sonnet|opus|haiku)\)\s*$/i, '');
  return t === message ? null : { text: t };
}
