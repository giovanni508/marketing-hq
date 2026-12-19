import { CHAT_AGENT_TEXT_MAX } from '../contracts/chat.ts';

/**
 * Ripulitura dei messaggi di chat (funzione pura, anche nel browser).
 * - niente HTML: i tag spariscono, `<` e `>` diventano `‹` `›` (il DB rifiuta comunque `<` e `>`);
 * - link solo verso Drive/Documenti Google e verso gli host dell'app; gli altri diventano "[link rimosso]",
 *   le email "[email rimossa]";
 * - niente testi dei clienti copiati: un messaggio che riprende 6 parole di fila da un testo esterno letto nella run
 *   (recensione, email, materiale) è scartato; le citazioni lunghe diventano «…»;
 * - testo tagliato al limite (280 per agenti e sistema), su uno spazio, con "…".
 */

export type ChatSanitizeChange = 'html_removed' | 'link_removed' | 'quote_removed' | 'truncated';

export type ChatSanitizeResult =
  | { ok: true; text: string; changes: ChatSanitizeChange[] }
  | { ok: false; reason: 'empty' | 'copied_external'; changes: ChatSanitizeChange[] };

export interface ChatSanitizeOptions {
  /** Lunghezza massima in caratteri (default 280). */
  maxLength?: number;
  /** Host ammessi nei link oltre a Drive e Documenti Google (es. l'host dell'app). Solo `https`. */
  allowedHosts?: readonly string[];
  /** Testi esterni letti nella run: un messaggio che ne copia un pezzo si scarta. */
  externalTexts?: readonly string[];
  /**
   * Nessun link, nemmeno verso Drive, Documenti Google o l'app (risposte tra agenti, contratti 1.5): una risposta
   * scritta senza strumenti non ha link propri, quindi ogni link verrebbe dal messaggio ricevuto o dal contesto.
   */
  noLinks?: boolean;
}

/** Host sempre ammessi nei link della chat. */
export const CHAT_ALLOWED_HOSTS: readonly string[] = ['drive.google.com', 'docs.google.com'];

/** Citazioni più lunghe di così (caratteri) si tolgono (le frasi del narratore tengono i titoli entro questo limite). */
export const CHAT_QUOTE_MAX = 40;
const QUOTE_MAX = CHAT_QUOTE_MAX;
/** Parole consecutive in comune con un testo esterno oltre le quali il messaggio è una copia. */
const SHINGLE = 6;

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);?/gi, (m, body: string) => {
    if (body[0] === '#') {
      const code =
        body[1]?.toLowerCase() === 'x' ? Number.parseInt(body.slice(2), 16) : Number(body.slice(1));
      return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : m;
    }
    return ENTITIES[body.toLowerCase()] ?? m;
  });
}

const TLDS =
  'com|it|net|org|io|eu|info|biz|co|me|app|dev|ly|gl|to|ai|xyz|shop|store|online|site|link|click|page|ru|cn|de|fr|es|uk|' +
  'us|ch|at|be|nl|pl|pt|gr|ro|se|no|dk|fi|cz|sk|hu|ie|lu|sm|va|li|mt|hr|si|tv|cc|ws|su|tk|ml|ga|cf|gq|top|club|live|' +
  'news|blog|website|space|fun|icu|vip|pro|mobi|cloud|email|ink|life|today|world|zip|mov|br|in|jp|au|ca|mx|ar';
const LINK_RE = new RegExp(
  [
    // 1 etichetta, 2 url di un link markdown (anche immagine)
    String.raw`!?\[([^\]\n]{0,200})\]\(([^)\s]{1,2000})\)`,
    // 3 email
    String.raw`([\p{L}\p{N}._%+-]+@[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)+)`,
    // 4 url con schema http(s)
    String.raw`(https?:\/\/[^\s<>"'«»“”]+)`,
    // 5 schemi pericolosi o non web
    String.raw`((?:javascript|data|vbscript|file|ftp|mailto|tel):[^\s]*)`,
    // 6 www.
    String.raw`(www\.[^\s<>"'«»“”]+)`,
    // 7 dominio senza schema
    String.raw`((?<![\p{L}\p{N}@.\/-])(?:[a-z0-9-]+\.)+(?:${TLDS})\b(?:\/[^\s<>"'«»“”]*)?)`,
    // 8 qualunque dominio seguito da un percorso (es. `offerte.example.ag/promo`)
    String.raw`((?<![\p{L}\p{N}@.\/-])(?:[a-z0-9-]+\.)+[a-z]{2,24}\/[^\s<>"'«»“”]*)`,
  ].join('|'),
  'giu',
);

function isAllowedUrl(raw: string, allowedHosts: readonly string[]): boolean {
  try {
    const u = new URL(raw);
    if (u.protocol !== 'https:') return false;
    const host = u.hostname.toLowerCase();
    return [...CHAT_ALLOWED_HOSTS, ...allowedHosts].some((h) => h.toLowerCase() === host);
  } catch {
    return false;
  }
}

/** Separa la punteggiatura finale da un url (`…/view,` → `…/view` + `,`). */
function splitTrailing(url: string): [string, string] {
  const m = /[.,;:!?)\]]+$/.exec(url);
  return m ? [url.slice(0, m.index), m[0]] : [url, ''];
}

function normalizeWords(s: string): string[] {
  return (
    s
      // forma di compatibilità: lettere a larghezza piena, legature e simili diventano lettere normali
      .normalize('NFKD')
      .replace(/\p{M}+/gu, '')
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]+/gu, ' ')
      .trim()
      .split(' ')
      .filter(Boolean)
  );
}

/**
 * Testo esterno come lo leggerebbe una persona: i risultati degli strumenti arrivano spesso come JSON (`\\n`, `\\u00e8`) o
 * HTML (`&egrave;`, tag), che altrimenti spezzerebbero le parole e renderebbero inutile il confronto.
 */
function readableExternal(s: string): string {
  return decodeEntities(
    s
      .replace(/\\u([0-9a-f]{4})/gi, (_m, h: string) => String.fromCharCode(Number.parseInt(h, 16)))
      .replace(/\\[nrtbf]/g, ' ')
      .replace(/\\(.)/g, '$1'),
  )
    .replace(/<[^>]*>/g, ' ')
    .replace(/[\u00AD\u200B-\u200F\u2060-\u2064\uFEFF]/g, '');
}

function copiesExternal(text: string, externals: readonly string[]): boolean {
  const words = normalizeWords(text);
  if (words.length === 0) return false;
  for (const ext of externals) {
    const extWords = normalizeWords(readableExternal(ext));
    if (extWords.length === 0) continue;
    if (words.length < SHINGLE) {
      const joined = words.join(' ');
      if (joined.length >= 30 && ` ${extWords.join(' ')} `.includes(` ${joined} `)) return true;
      continue;
    }
    const grams = new Set<string>();
    for (let i = 0; i + SHINGLE <= extWords.length; i++) grams.add(extWords.slice(i, i + SHINGLE).join(' '));
    for (let i = 0; i + SHINGLE <= words.length; i++)
      if (grams.has(words.slice(i, i + SHINGLE).join(' '))) return true;
  }
  return false;
}

function truncate(text: string, max: number): string {
  const chars = [...text];
  if (chars.length <= max) return text;
  const cut = chars.slice(0, max - 1).join('');
  const space = cut.search(/\s\S*$/);
  const base = space > 0 && [...cut.slice(0, space)].length >= max - 40 ? cut.slice(0, space) : cut;
  return `${base.trimEnd()}…`;
}

export function sanitizeChatText(input: string, options: ChatSanitizeOptions = {}): ChatSanitizeResult {
  const max = options.maxLength ?? CHAT_AGENT_TEXT_MAX;
  const allowed = options.allowedHosts ?? [];
  const linkOk = (u: string): boolean => options.noLinks !== true && isAllowedUrl(u, allowed);
  const changes = new Set<ChatSanitizeChange>();

  // 1. caratteri: forma canonica, niente controlli (tranne a capo e tab)
  let t = input
    .normalize('NFC')
    .replace(/\r\n?/g, '\n')
    // biome-ignore lint/suspicious/noControlCharactersInRegex: si tolgono proprio i caratteri di controllo
    .replace(/[\u0000-\u0008\u000B-\u001F\u007F\u200B-\u200F\u202A-\u202E\u2060-\u2064\uFEFF]/g, '')
    // altri invisibili: trattino morbido, segni arabi e mongoli di formato
    .replace(/[\u00AD\u061C\u180E]/g, '')
    // combining grapheme joiner (invisibile), a parte: in una classe di caratteri si legherebbe al precedente
    .replaceAll('\u034F', '');

  // 2. HTML: entità decodificate, script/style e tag tolti, `<` `>` rimasti neutralizzati
  const beforeHtml = t;
  t = decodeEntities(t)
    .replace(/<!--[\s\S]*?(?:-->|$)/g, '')
    .replace(/<(script|style|iframe|object|embed)\b[\s\S]*?(?:<\/\1\s*>|$)/gi, '')
    .replace(/<\/?[a-z][^>]*>?/gi, '')
    .replace(/</g, '‹')
    .replace(/>/g, '›');
  if (t !== decodeEntities(beforeHtml)) changes.add('html_removed');

  // 3. link: solo Drive/Documenti Google e gli host dell'app, in https
  t = t.replace(
    LINK_RE,
    (
      m,
      label?: string,
      mdUrl?: string,
      email?: string,
      url?: string,
      scheme?: string,
      www?: string,
      bare?: string,
      pathed?: string,
    ) => {
      if (mdUrl !== undefined) {
        if (linkOk(mdUrl)) return `${label ?? ''} (${mdUrl})`.trim();
        changes.add('link_removed');
        return `${label ? `${label} ` : ''}[link rimosso]`;
      }
      if (email !== undefined) {
        changes.add('link_removed');
        return '[email rimossa]';
      }
      if (url !== undefined) {
        const [u, tail] = splitTrailing(url);
        if (linkOk(u)) return `${u}${tail}`;
        changes.add('link_removed');
        return `[link rimosso]${tail}`;
      }
      const other = scheme ?? www ?? bare ?? pathed;
      if (other !== undefined) {
        const [, tail] = splitTrailing(other);
        changes.add('link_removed');
        return `[link rimosso]${tail}`;
      }
      return m;
    },
  );

  // 4. spazi
  t = t
    .replace(/[ \t\u00A0]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  // 5. testi dei clienti copiati: il messaggio si scarta (prima di togliere le citazioni)
  if (options.externalTexts?.length && copiesExternal(t, options.externalTexts))
    return { ok: false, reason: 'copied_external', changes: [...changes] };

  // 6. citazioni lunghe
  t = t.replace(/«([^»]*)»|“([^”]*)”|"([^"\n]*)"/g, (m, a?: string, b?: string, c?: string) => {
    const inner = a ?? b ?? c ?? '';
    if ([...inner].length <= QUOTE_MAX) return m;
    changes.add('quote_removed');
    return '«…»';
  });

  if (t === '' || !/[\p{L}\p{N}]/u.test(t)) return { ok: false, reason: 'empty', changes: [...changes] };

  // 7. lunghezza
  const cut = truncate(t, max);
  if (cut !== t) changes.add('truncated');
  return { ok: true, text: cut, changes: [...changes] };
}
