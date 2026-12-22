/**
 * Oscura i segreti nel testo di una sessione di Claude Code prima che lasci il computer (decisione 518): il database non
 * oscura niente. Meglio un testo innocuo nascosto che una chiave in chiaro; i messaggi normali restano leggibili.
 */

export const HIDDEN = '[nascosto]';

/** Forme riconoscibili da sole (il prefisso dice cosa sono). */
const TOKENS: readonly RegExp[] = [
  // chiavi private in formato PEM, anche tronche
  /-----BEGIN[A-Z ]*PRIVATE KEY-----[\s\S]*?(-----END[A-Z ]*PRIVATE KEY-----|$)/g,
  // JWT (anche le chiavi di Supabase)
  /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{4,}/g,
  /\bsk-[A-Za-z0-9_-]{16,}/g,
  /\b(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{16,}/g,
  /\bsk_[A-Za-z0-9]{24,}/g,
  /\bgh[pousr]_[A-Za-z0-9]{20,}/g,
  /\bgithub_pat_[A-Za-z0-9_]{20,}/g,
  /\bGOCSPX-[A-Za-z0-9_-]{10,}/g,
  /\bAIza[A-Za-z0-9_-]{30,}/g,
  /\bya29\.[A-Za-z0-9_-]{20,}/g,
  /(?<![A-Za-z0-9])1\/\/0[A-Za-z0-9_-]{20,}/g,
  /\bxox[abprs]-[A-Za-z0-9-]{10,}/g,
  /\bAKIA[0-9A-Z]{16}\b/g,
  // token di Meta, integrazioni private di GoHighLevel, Supabase, webhook, SendGrid, bot di Telegram
  /\bEAA[A-Za-z0-9]{30,}/g,
  /\bpit-[0-9a-f]{8}-[0-9a-f-]{20,}/gi,
  /\b(?:sbp|sb_secret)_[A-Za-z0-9_]{20,}/g,
  /\bwhsec_[A-Za-z0-9+/=_-]{16,}/g,
  /\bSG\.[A-Za-z0-9_-]{16,}\.[A-Za-z0-9_-]{16,}/g,
  /\b\d{6,}:[A-Za-z0-9_-]{30,}/g,
];

/** Nomi che annunciano un segreto, in `nome=valore`, `"nome": "valore"` o «la password è valore». */
const NAMES =
  "(?:[A-Za-z0-9_-]*(?:password|passwd|secret|token|api[_-]?key|private[_-]?key|access[_-]?key)[A-Za-z0-9_-]*|pwd|pass|authorization|cookie|parola d[’']ordine|chiave (?:api|segreta|privata))";
const ASSIGNED = new RegExp(
  `(?<![A-Za-z0-9])(${NAMES})(["']?\\s*(?:=|:|\\sè\\s|\\se'\\s)\\s*)("[^"\\n]{3,}"|'[^'\\n]{3,}'|[^\\s"',;&]{3,})`,
  'gi',
);

export function obscureSecrets(text: string): string {
  let out = text;
  for (const re of TOKENS) out = out.replace(re, HIDDEN);
  // `Bearer xyz`, `Basic xyz`
  out = out.replace(/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{8,}/gi, `$1 ${HIDDEN}`);
  // utente e password dentro un indirizzo
  out = out.replace(/\b([a-z][a-z0-9+.-]*:\/\/)[^\s/:@]+:[^\s/@]+@/gi, `$1${HIDDEN}@`);
  // chiavi nella query di un indirizzo
  out = out.replace(/([?&](?:key|sig|signature|code|apikey|access_token)=)[^&\s"']{8,}/gi, `$1${HIDDEN}`);
  return out.replace(ASSIGNED, (all, name: string, sep: string, value: string) =>
    value.startsWith(HIDDEN) || /^(Bearer|Basic)$/i.test(value) ? all : `${name}${sep}${HIDDEN}`,
  );
}
