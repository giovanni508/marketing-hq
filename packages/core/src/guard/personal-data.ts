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

/**
 * Tempo proporzionale alla lunghezza del testo, anche se è scritto apposta per rallentare: l'hook che toglie i recapiti
 * ha un tempo massimo, e se scade passa la risposta intera. Quindi un'email si cerca solo dall'inizio della parola, e gli
 * spazi in mezzo a una regola hanno un massimo.
 */
const RULES: ReadonlyArray<{ kind: PersonalDataKind; re: RegExp; to: string }> = [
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
  // telefono: internazionale (+39…, 0039…), cellulare italiano (3xx…), fisso italiano (0xx…)
  { kind: 'telefono', re: /(?<![\w])(?:\+|00)\d{1,3}(?:[\s.-]?\d){6,12}(?!\d)/g, to: '[telefono]' },
  { kind: 'telefono', re: /(?<![\d/.-])3\d{2}[\s.-]?\d{3}[\s.-]?\d{3,4}(?![\d])/g, to: '[telefono]' },
  { kind: 'telefono', re: /(?<![\d/.-])0\d{1,3}[\s./-]?\d{4,8}(?![\d])/g, to: '[telefono]' },
  {
    kind: 'indirizzo',
    re: /\b(?:via|viale|v\.le|piazza|p\.zza|piazzale|corso|c\.so|largo|vicolo|strada|lungomare|lungotevere|contrada|localit[àa])\s{1,20}[\p{L}0-9'’. -]{2,50}?,?\s{1,20}(?:n\.?\s?|civico\s)?\d{1,4}\s?[A-Za-z]?(?![\p{L}\d])/giu,
    to: '[indirizzo]',
  },
];

/** Sostituisce i dati personali con segnaposto e conta cosa ha tolto. */
export function minimizePersonalData(input: string): MinimizeResult {
  let text = input;
  const counts: MinimizeResult['counts'] = {};
  let total = 0;
  for (const rule of RULES) {
    text = text.replace(rule.re, (...args) => {
      counts[rule.kind] = (counts[rule.kind] ?? 0) + 1;
      total++;
      // `$1` del segnaposto dei link: primo gruppo catturato
      const group = typeof args[1] === 'string' ? args[1] : '';
      return rule.to.replace('$1', group.toLowerCase());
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
