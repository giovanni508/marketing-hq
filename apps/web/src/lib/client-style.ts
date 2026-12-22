import { checkPublicUrl, STYLE_LIMITS, type StyleGhlStatus, type StyleRunPhase } from '@hq/core/browser';
import type { NewStyleExampleInput } from '../data/types.ts';

/**
 * «Stile e lavori già fatti» (decisioni 431-438): regole condivise dalla scheda e dalle fixture. Sono le stesse del
 * DB (`add_client_style_example`), che resta l'unico controllo che conta: qui servono a dire subito cosa non va.
 */

/** Come si tratta un file scelto: testo letto nel browser (HTML, .eml, .txt, .md), file nel bucket (PDF, immagini), o no. */
export type StyleFileKind = 'text' | 'binary' | 'unsupported';

const TEXT_EXT = /\.(html?|eml|txt|md|mjml)$/i;
const BINARY_EXT = /\.(pdf|png|jpe?g|webp|gif)$/i;

export const STYLE_FILE_ACCEPT = '.html,.htm,.eml,.txt,.md,.mjml,.pdf,.png,.jpg,.jpeg,.webp,.gif';

export function styleFileKind(file: { name: string; type?: string }): StyleFileKind {
  if (TEXT_EXT.test(file.name) || /^text\/|message\/rfc822/.test(file.type ?? '')) return 'text';
  if (BINARY_EXT.test(file.name) || /^(application\/pdf|image\/)/.test(file.type ?? '')) return 'binary';
  return 'unsupported';
}

/** Problema del file prima di leggerlo/caricarlo, o `null`. */
export function styleFileProblem(file: { name: string; size: number; type?: string }): string | null {
  const kind = styleFileKind(file);
  if (kind === 'unsupported')
    return 'Formato non supportato: usa HTML, .eml, testo, PDF o un’immagine (PNG, JPG, WebP).';
  if (file.size === 0) return 'Il file è vuoto.';
  if (kind === 'text' && file.size > STYLE_LIMITS.maxTextFileBytes)
    return `I file di testo e HTML sono al massimo ${STYLE_LIMITS.maxTextFileBytes / 1024 / 1024} MB.`;
  if (file.size > STYLE_LIMITS.maxFileBytes)
    return `Il file supera ${STYLE_LIMITS.maxFileBytes / 1024 / 1024} MB.`;
  return null;
}

const hasControl = (s: string) => [...s].some((ch) => ch.charCodeAt(0) < 32 || ch.charCodeAt(0) === 127);

/** Problema di un nuovo esempio, o `null`. */
export function styleExampleProblem(input: NewStyleExampleInput): string | null {
  const title = input.title.trim();
  if (!title) return 'Dai un titolo all’esempio, per esempio «Landing prova gratuita».';
  if (title.length > STYLE_LIMITS.maxTitle || hasControl(title))
    return `Il titolo è al massimo ${STYLE_LIMITS.maxTitle} caratteri, su una riga.`;
  const note = input.note?.trim() ?? '';
  if (note.length > STYLE_LIMITS.maxNote || hasControl(note))
    return `La nota è al massimo ${STYLE_LIMITS.maxNote} caratteri, su una riga.`;
  const src = input.source;
  if (src.type === 'link') {
    if (src.url.trim().length > STYLE_LIMITS.maxUrl) return 'Indirizzo troppo lungo.';
    const u = checkPublicUrl(src.url.trim());
    return u.ok ? null : u.reason;
  }
  if (src.type === 'testo') {
    if (!src.content.trim()) return 'Incolla il testo (o l’HTML) dell’esempio.';
    if (src.content.length > STYLE_LIMITS.maxContentChars)
      return `Testo troppo lungo: al massimo ${STYLE_LIMITS.maxContentChars.toLocaleString('it-IT')} caratteri.`;
    return null;
  }
  if (src.content != null) {
    if (!src.content.trim()) return 'Il file è vuoto.';
    if (src.content.length > STYLE_LIMITS.maxContentChars)
      return `Il file ha più di ${STYLE_LIMITS.maxContentChars.toLocaleString('it-IT')} caratteri di testo.`;
    return null;
  }
  return styleFileProblem({ name: src.fileName, size: src.size, type: src.mimeType });
}

export const STYLE_ORIGIN_LABEL: Record<string, string> = {
  link: 'Link',
  testo: 'Testo incollato',
  file: 'File',
  ghl: 'Da GoHighLevel',
};

export const STYLE_GHL_STATUS_LABEL: Record<StyleGhlStatus, string> = {
  ok: 'letto',
  not_connected: 'connettore GHL non collegato sul computer',
  needs_auth: 'connettore GHL da autorizzare in Claude',
  no_location: 'nessuna Location collegata al cliente',
  error: 'lettura non riuscita',
};

/** Colori dei badge, come quelli dello storico. */
export const STYLE_PHASE_COLOR: Record<StyleRunPhase, string | undefined> = {
  in_coda: 'var(--color-signal)',
  leggo_ghl: 'var(--color-info)',
  leggo_esempi: 'var(--color-info)',
  scrivo_guida: 'var(--color-info)',
  fatto: 'var(--color-ok)',
  errore: 'var(--color-bad)',
  annullato: undefined,
};

/** Avanzamento per la barra: fasi pesate, con gli esempi letti dentro «leggo gli esempi». */
export function styleProgress(run: {
  phase: StyleRunPhase;
  readGhl: boolean;
  examplesTotal: number;
  examplesRead: number;
}): number {
  switch (run.phase) {
    case 'in_coda':
      return 0.04;
    case 'leggo_ghl':
      return 0.15;
    case 'leggo_esempi': {
      const base = run.readGhl ? 0.3 : 0.12;
      const frac = run.examplesTotal > 0 ? run.examplesRead / run.examplesTotal : 0;
      return base + (0.7 - base) * Math.min(1, frac);
    }
    case 'scrivo_guida':
      return 0.82;
    default:
      return 1;
  }
}

/** Prima lettera maiuscola: i messaggi del DB iniziano in minuscolo. */
export const sentence = (s: string): string => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);

/** Byte in parole (12 KB, 3,4 MB). */
export function bytesLabel(n: number | null): string {
  if (n == null) return '';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
  return `${(n / 1024 / 1024).toFixed(1).replace('.', ',')} MB`;
}

/** Dopo quanto, in coda, dire che il computer di chi ha chiesto probabilmente è spento. */
export const STYLE_QUEUE_HINT_SECONDS = 20;

export function styleQueueWarning(phase: StyleRunPhase, elapsedMs: number): string | null {
  if (phase !== 'in_coda' || elapsedMs < STYLE_QUEUE_HINT_SECONDS * 1000) return null;
  return 'Il computer HQ di chi ha chiesto la guida non l’ha ancora presa: probabilmente è spento. Appena si accende, la preparazione parte da sola.';
}

/** Un blocco della guida, per mostrarla senza HTML (mai `dangerouslySetInnerHTML`: il testo viene da materiali esterni). */
export type GuideBlock =
  | { type: 'title'; text: string }
  | { type: 'heading'; text: string }
  | { type: 'note'; text: string }
  | { type: 'list'; items: string[] }
  | { type: 'text'; text: string };

/** Il Markdown della guida (`renderStyleGuide`) in blocchi: titoli, elenchi, note in corsivo, paragrafi. */
export function guideBlocks(body: string): GuideBlock[] {
  const out: GuideBlock[] = [];
  for (const raw of body.split('\n')) {
    const line = raw.trimEnd();
    if (!line.trim()) continue;
    if (line.startsWith('# ')) out.push({ type: 'title', text: line.slice(2).trim() });
    else if (line.startsWith('## ')) out.push({ type: 'heading', text: line.slice(3).trim() });
    else if (/^[-*] /.test(line)) {
      const last = out[out.length - 1];
      if (last?.type === 'list') last.items.push(line.slice(2).trim());
      else out.push({ type: 'list', items: [line.slice(2).trim()] });
    } else if (/^_.*_$/.test(line.trim()) && line.trim().length > 2)
      out.push({ type: 'note', text: line.trim().slice(1, -1) });
    else out.push({ type: 'text', text: line.trim() });
  }
  return out;
}
