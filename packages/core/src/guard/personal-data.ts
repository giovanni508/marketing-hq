/**
 * Minimizzazione dei dati personali PRIMA che il testo arrivi a Claude (decisione 247): numeri di telefono, email,
 * IBAN, carte, codici fiscali, partite IVA e indirizzi di strada diventano segnaposto (`[telefono]`, `[email]`…).
 * Vale anche per ciò che Claude restituisce (la memoria non contiene recapiti). Funzioni pure, nessuna rete.
 *
 * La usano l'importazione dello storico, la guida di stile e la guardia (`ghl-reduce.ts`, decisione 548): lo carica anche
 * lo script dell'hook, quindi niente dipendenze.
 */

export type PersonalDataKind =
  'email' | 'iban' | 'carta' | 'codice fiscale' | 'partita iva' | 'telefono' | 'indirizzo' | 'link';

export interface MinimizeResult {
  text: string;
  /** Quante sostituzioni per tipo. */
  counts: Partial<Record<PersonalDataKind, number>>;
  total: number;
}

interface Rule {
  kind: PersonalDataKind;
  re: RegExp;
  to: string;
  /** False se ciò che la regola ha trovato non è un recapito: riceve i gruppi della regola e il testo che segue. */
  is?: (groups: readonly string[], after: string) => boolean;
}

const STREET =
  'via|viale|v\\.le|piazza|p\\.zza|piazzale|corso|c\\.so|largo|vicolo|strada|lungomare|lungotevere|contrada|localit[àa]';

/** "via" che vuol dire "per mezzo di": "prenoto via WhatsApp per le 10". */
const BY_MEANS_OF =
  /^(?:whats?app|wa|e-?mail|mail|sms|pec|telefon\w*|messagg\w*|chat|web|internet|app|fax|telegram|instagram|facebook|messenger|zoom|meet|teams|skype|bonifico|posta)(?!\p{L})/iu;
/** Parole che prima di un numero non chiudono il nome di una strada: "il corso delle 18", "un corso di 10 lezioni". */
const BEFORE_A_QUANTITY =
  /(?:^|\s)(?:alle|dalle|delle|le|ore|h|per|tra|fra|ogni|entro|circa|fino|almeno|massimo|solo|da|di|a|e|o|in|con|su|il|del|dal|nel)$/i;
/** Ciò che segue un numero che non è un civico: minuti, prezzi, durate, date. */
const NOT_A_HOUSE_NUMBER =
  /^(?:[:.,]\d|\s?(?:[€%°]|(?:euro|eur|volt[ae]|or[ae]|minut[io]|giorn[io]|settiman[ae]|mes[ei]|ann[io]|lezion[ei]|person[ae]|incontr[io]|sedut[ae]|allenament[io]|metri|km|kg|gennaio|febbraio|marzo|aprile|maggio|giugno|luglio|agosto|settembre|ottobre|novembre|dicembre)(?!\p{L})))/iu;

function isAddress([street = '', name = '']: readonly string[], after: string): boolean {
  if (NOT_A_HOUSE_NUMBER.test(after) || BEFORE_A_QUANTITY.test(name)) return false;
  if (/^via$/i.test(street) && BY_MEANS_OF.test(name)) return false;
  // "corso di pilates 3" è un corso, "corso di Porta Romana 3" una strada
  return !(/^corso$/i.test(street) && /^(?:di|del|della|dei|per|con)\s/i.test(name) && !/\p{Lu}/u.test(name));
}

/**
 * Tempo proporzionale alla lunghezza del testo, anche se è scritto apposta per rallentare: l'hook che toglie i recapiti
 * ha un tempo massimo, e se scade passa la risposta intera. Quindi un'email si cerca solo dall'inizio della parola, e gli
 * spazi in mezzo a una regola hanno un massimo.
 */
const RULES: readonly Rule[] = [
  {
    kind: 'email',
    re: /(?<![\p{L}\p{N}._%+-])[\p{L}\p{N}._%+-]+@[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)*\.[\p{L}]{2,}/giu,
    to: '[email]',
  },
  // link: restano il dominio, non il percorso né la query (token, link condivisi, reimpostazioni di password)
  { kind: 'link', re: /\bhttps?:\/\/(?:www\.)?([^\s/<>"')\]]+)[^\s<>"')\]]*/gi, to: '[link:$1]' },
  { kind: 'iban', re: /\b[A-Z]{2}\d{2}(?:[ ]?[A-Z0-9]{4}){3,7}(?:[ ]?[A-Z0-9]{1,4})?\b/g, to: '[iban]' },
  {
    kind: 'codice fiscale',
    re: /\b[A-Z]{6}\d{2}[A-EHLMPR-T]\d{2}[A-Z]\d{3}[A-Z]\b/gi,
    to: '[codice fiscale]',
  },
  {
    kind: 'partita iva',
    re: /\b(?:p\.?\s?iva|partita\s{1,20}iva|vat)\s{0,20}[:.]?\s{0,20}(?:IT)?\s?\d{11}\b/gi,
    to: '[partita iva]',
  },
  { kind: 'carta', re: /(?<![\d])(?:\d{4}[ -]){3}\d{4}(?![\d])/g, to: '[carta]' },
  // telefono, con le cifre raggruppate in qualunque modo. Con il prefisso internazionale (+39…, 0039…)
  {
    kind: 'telefono',
    re: /(?<!\w)\(?(?:\+|00)(?:39(?:[\s./()-]{0,3}\d){8,10}|\d{1,3}(?:[\s./()-]{0,3}\d){6,12})(?!\d)/g,
    to: '[telefono]',
  },
  // cellulare italiano (3xx…), anche con il 39 davanti come nei numeri di WhatsApp
  {
    kind: 'telefono',
    re: /(?<!\d)(?<!\d[/.,:-])(?:39[\s.-]?)?\(?3\d{2}\)?(?:[\s./-]{0,3}\d){6,7}(?!\d)/g,
    to: '[telefono]',
  },
  // fisso italiano (0xx…): non una data (03/12/2026) né un orario (09.00-13.00)
  {
    kind: 'telefono',
    re: /(?<!\d)(?<!\d[/.,:-])(?!\d{2}[/.-]\d{1,2}[/.-](?:(?:19|20)\d{2}(?!\d)|\d{2}(?![./-]?\d)))(?!\d{2}[.:][0-5]\d[\s/–-]{1,3}(?:[01]?\d|2[0-4])(?:[.:][0-5]\d)?(?!\d))(?:39[\s.-]?)?\(?0\d{1,3}\)?(?:[\s./-]{0,3}\d){5,8}(?!\d)/g,
    to: '[telefono]',
  },
  {
    kind: 'indirizzo',
    re: new RegExp(
      `\\b(${STREET})\\s{1,20}((?:(?!\\b(?:${STREET})\\s)[\\p{L}\\d'’. -]){2,50}?),?\\s{1,20}(?:n\\.?\\s?|civico\\s)?\\d{1,4}(?:\\s?/\\s?[\\p{L}\\d]{1,3}|[a-z])?(?![\\p{L}\\d])`,
      'giu',
    ),
    to: '[indirizzo]',
    is: isAddress,
  },
];

/** Sostituisce i dati personali con segnaposto e conta cosa ha tolto. */
export function minimizePersonalData(input: string): MinimizeResult {
  let text = input;
  const counts: MinimizeResult['counts'] = {};
  let total = 0;
  for (const rule of RULES) {
    text = text.replace(rule.re, (match: string, ...args) => {
      const [offset, whole] = args.slice(-2) as [number, string];
      const groups = args.slice(0, -2).map((g) => (typeof g === 'string' ? g : ''));
      const end = offset + match.length;
      if (rule.is && !rule.is(groups, whole.slice(end, end + 20))) return match;
      counts[rule.kind] = (counts[rule.kind] ?? 0) + 1;
      total++;
      // `$1` del segnaposto dei link: primo gruppo catturato
      return rule.to.replace('$1', () => (groups[0] ?? '').toLowerCase());
    });
  }
  return { text, counts, total };
}

/** `true` se nel testo ci sono ancora recapiti o identificativi (ciò che `minimizePersonalData` toglierebbe, link esclusi). */
export function containsContactData(text: string): boolean {
  const { counts } = minimizePersonalData(text);
  return Object.entries(counts).some(([k, n]) => k !== 'link' && (n ?? 0) > 0);
}

/** Unisce i contatori di più minimizzazioni (per il riepilogo "ho tolto N recapiti"). */
export function addCounts(
  a: MinimizeResult['counts'],
  b: MinimizeResult['counts'],
): MinimizeResult['counts'] {
  const out = { ...a };
  for (const [k, n] of Object.entries(b))
    out[k as PersonalDataKind] = (out[k as PersonalDataKind] ?? 0) + (n ?? 0);
  return out;
}
