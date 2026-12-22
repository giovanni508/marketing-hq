/**
 * Toglie le metà di un'emoji rimaste sole (un taglio può cadere in mezzo alla coppia) e i caratteri nulli: Postgres
 * rifiuta la riga che li contiene e un messaggio di Realtime con dentro una metà sola non è JSON valido per il server.
 */
export const wellFormed = (s: string): string => s.replace(/\p{Surrogate}/gu, '').replaceAll('\0', '');

/** I primi `max` caratteri, senza spezzare un'emoji. */
export const cutText = (s: string, max: number): string => {
  if (s.length <= max) return s;
  const last = s.charCodeAt(max - 1);
  return s.slice(0, last >= 0xd800 && last <= 0xdbff ? max - 1 : max);
};

const inWord = (c: string | undefined): boolean => c !== undefined && /[\p{L}\p{N}]/u.test(c);

/**
 * Una frase su una riga sola, senza segni di Markdown: un elenco diventa «uno · due»; restano gli hashtag e i trattini
 * bassi dentro le parole. Tempo lineare anche su testi ostili.
 */
export const plainLine = (text: string): string =>
  text
    .replace(/\[([^[\]]*)\]\([^()\n]{0,300}\)/g, '$1')
    .replace(/(^|\n)[ \t]*(?:#{1,6}|>)[ \t]+/g, '$1')
    .replace(/(^|\n)[ \t]*[-*+][ \t]+/g, '$1· ')
    .replace(/[*`]+/g, '')
    .replace(/_+/g, (m, at: number, all: string) =>
      inWord(all[at - 1]) && inWord(all[at + m.length]) ? m : '',
    )
    .replace(/\s+/g, ' ')
    .replace(/^ ?· /, '')
    .trim();

/** La punteggiatura che chiude la frase resta, anche attaccata a ciò che si toglie. */
const CLOSING = /[.,;:!?)\]]+$/;
const HIDDEN: ReadonlyArray<readonly [RegExp, string]> = [
  [/(?<![\w.-])(?:https?:\/\/|www\.)[^\s<>"»”]+/gi, 'un indirizzo'],
  // percorsi: Windows (le cartelle possono avere spazi), di rete, relativi, Unix
  [
    /(?<![A-Za-z0-9])[A-Za-z]:(?:\\+(?:[^\\/:*?"<>|\r\n»”]{1,80}\\+)*|\/)(?:[^\\/:*?"<>|\r\n»”]{1,80}?\.[A-Za-z]\w{0,4}\b|[^\s<>"»”]*)/g,
    'un file',
  ],
  [/\\\\[^\s<>"»”]+/g, 'un file'],
  [/(?<![\w.+-])[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, 'un indirizzo email'],
  [/(?<![\w./-])(?:[\w.-]+\/)+[\w.-]+\.[A-Za-z]\w{0,4}\b/g, 'un file'],
  [/(?<![\w/])~?(?:\/[\w.@-]+){2,}\/?/g, 'un file'],
  // telefoni con il prefisso e cellulari italiani, anche a gruppi; 350.000.000 è una quantità
  [/(?<![\w+])\+\d{2,3}(?:[ ./-]?\d){7,12}(?!\d)/g, 'un numero'],
  [/(?<![\w.,/+-])(?!\d{3}(?:\.\d{3})+(?!\.?\d))3\d{2}(?:[ ./-]?\d){6,7}(?!\d)/g, 'un numero'],
];
const UUID = /[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}/i;
/** Un identificativo o una chiave d'accesso: tutto cifre, oppure lettere e cifre mescolate a lungo. */
const isCode = (w: string): boolean =>
  /^\d{12,}$/.test(w) ||
  UUID.test(w) ||
  w.split(/[-_.]/).some((p) => p.length >= 20 && /\d/.test(p) && /[A-Za-z]/.test(p));

/**
 * Una frase del modello senza ciò che non deve uscire dal computer di chi lavora (decisione 212): indirizzi, percorsi,
 * contatti, identificativi e chiavi. Tempo lineare anche su testi ostili. Ripetibile senza effetti.
 */
export function publicText(text: string): string {
  const hide = (label: string) => (m: string) => `${label}${CLOSING.exec(m)?.[0] ?? ''}`;
  let out = text;
  for (const [pattern, label] of HIDDEN) out = out.replace(pattern, hide(label));
  // `#offerta2026…` è un hashtag, non un codice
  return out.replace(/[\w.#-]{12,}/g, (w) => {
    const tail = CLOSING.exec(w)?.[0] ?? '';
    return !w.startsWith('#') && isCode(w.slice(0, w.length - tail.length)) ? `un codice${tail}` : w;
  });
}
