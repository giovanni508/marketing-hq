/**
 * Oscura i segreti nel testo di una sessione di Claude Code prima che lasci il computer (decisione 518): il database non
 * oscura niente. Meglio un testo innocuo nascosto che una chiave in chiaro; i messaggi normali restano leggibili.
 *
 * Ogni ricerca guarda una finestra limitata: un testo lungo e ripetitivo non deve fermare il computer (un test misura il
 * tempo). Non è una garanzia: una password scritta senza dirlo («mario / Estate2026!») non si riconosce, per questo la
 * finestra e l'app avvisano di non scriverne.
 */

export const HIDDEN = '[nascosto]';

/** Forme riconoscibili da sole (il prefisso dice cosa sono). */
const TOKENS: readonly RegExp[] = [
  // chiavi private in formato PEM, anche tronche
  /-----BEGIN[A-Z ]{0,30}PRIVATE KEY(?: BLOCK)?-----[\s\S]*?(?:-----END[A-Z ]{0,30}PRIVATE KEY(?: BLOCK)?-----|$)/g,
  // JWT, anche tronchi (e le chiavi di Supabase vecchie)
  /\beyJ[A-Za-z0-9_-]{8,4000}(?:\.[A-Za-z0-9_-]{2,4000}){0,4}/g,
  /\bsk-[A-Za-z0-9_-]{16,}/g,
  /\b(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{16,}/g,
  /\bsk_[A-Za-z0-9]{24,}/g,
  /\bgh[pousr]_[A-Za-z0-9]{20,}/g,
  /\bgithub_pat_[A-Za-z0-9_]{20,}/g,
  /\bgl(?:pat|ptt|dt|rt|soat)-[A-Za-z0-9_-]{16,}/g,
  /\bGOCSPX-[A-Za-z0-9_-]{10,}/g,
  /\bAIza[A-Za-z0-9_-]{30,}/g,
  /\bya29\.[A-Za-z0-9_-]{20,}/g,
  /(?<![A-Za-z0-9])1\/\/0[A-Za-z0-9_-]{20,}/g,
  /\bxox[a-z]-[A-Za-z0-9-]{10,}/g,
  /\bxapp-[A-Za-z0-9-]{10,}/g,
  /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g,
  // token di Meta e Instagram, integrazioni private di GoHighLevel, Supabase, webhook, SendGrid, bot di Telegram
  /\bEAA[A-Za-z0-9]{30,}/g,
  /\bIG(?:QV|AA)[A-Za-z0-9_-]{30,}/g,
  /\bpit-[0-9a-f]{8}-[0-9a-f-]{20,}/gi,
  /\b(?:sbp|sb_secret)_[A-Za-z0-9_]{20,}/g,
  /\bwhsec_[A-Za-z0-9+/=_-]{16,}/g,
  /\bSG\.[A-Za-z0-9_-]{16,}\.[A-Za-z0-9_-]{16,}/g,
  /\b\d{6,12}:[A-Za-z0-9_-]{30,}/g,
  // Shopify, npm, PyPI, Hugging Face, Notion, Linear, Figma, Brevo, Resend, Mailgun, Mailchimp, Twilio, Groq, Replicate
  /\bshp(?:at|ss|ca|pa|tka|ua)_[A-Za-z0-9]{16,}/g,
  /\bnpm_[A-Za-z0-9]{20,}/g,
  /\bpypi-[A-Za-z0-9_-]{20,}/g,
  /\bhf_[A-Za-z0-9]{20,}/g,
  /\b(?:ntn|secret)_[A-Za-z0-9]{20,}/g,
  /\blin_(?:api|oauth)_[A-Za-z0-9]{16,}/g,
  /\bfig[a-z]_[A-Za-z0-9_-]{20,}/g,
  /\bxkeysib-[A-Za-z0-9-]{20,}/g,
  /\bre_[A-Za-z0-9]{6,}_[A-Za-z0-9]{12,}/g,
  /\bkey-[0-9a-f]{24,}/g,
  /\b[0-9a-f]{32}-us\d{1,3}\b/g,
  /\b(?:AC|SK)[0-9a-f]{32}\b/g,
  /\b(?:gsk|r8)_[A-Za-z0-9]{20,}/g,
  /\bdo[oprt]_v1_[0-9a-f]{32,}/g,
  // indirizzi che bastano da soli per scrivere
  /\bhooks\.slack\.com\/services\/[A-Za-z0-9/]{20,}/g,
  /\bdiscord(?:app)?\.com\/api\/webhooks\/\d{5,30}\/[A-Za-z0-9_-]{20,}/g,
];

const UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

/**
 * Una stringa lunga scritta a caso (una chiave senza prefisso)? Si contano i passaggi tra maiuscole, minuscole e cifre
 * dentro i pezzi: i nomi di file e di campagne ne hanno pochi, una chiave ne ha uno ogni due caratteri.
 */
function looksRandom(value: string): boolean {
  const s = value.replace(/=+$/, '');
  if (UUID.test(s) || !/\d/.test(s) || !/[A-Za-z]/.test(s)) return false;
  if (/^(?:[0-9a-f]+|[0-9A-F]+)$/.test(s)) return true;
  const kind = (c: number) => (c >= 48 && c <= 57 ? 1 : c >= 65 && c <= 90 ? 2 : c >= 97 && c <= 122 ? 3 : 0);
  let changes = 0;
  for (let i = 1; i < s.length; i++) {
    const a = kind(s.charCodeAt(i - 1));
    const b = kind(s.charCodeAt(i));
    if (a !== 0 && b !== 0 && a !== b) changes++;
  }
  return changes / (s.length - 1) >= 0.3;
}

/** Una parola che ha l'aria di una password o di una chiave: lettere con cifre o simboli, non un'email né un indirizzo. */
function strong(word: string, min = 6): boolean {
  // senza la punteggiatura e il grassetto attorno («nel browser.**»)
  const w = word.replace(/^["'`(«[*_]+/, '').replace(/["'`)»\].,;:?*_]+$/, '');
  if (w.length < min || !/[A-Za-z]/.test(w)) return false;
  if (/^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(w) || /^(?:https?:\/\/|www\.)/i.test(w)) return false;
  return /\d/.test(w) || /[!@#$%^&*+=§£€]/.test(w);
}

/** «La password la scrivi tu», «la password è sbagliata»: dopo il nome comincia una frase, non il valore. */
const PROSE = new Set(
  (
    'il lo la i gli le un uno una io tu lui lei noi voi loro non si mi ti ci vi ne se che chi quando dove come poi mai ' +
    'sempre solo già ancora quella quello questa questo è e o ma per da di in con su a al alla del della nel nella ' +
    'nei nelle sul sulla false true null undefined none ' +
    'devi puoi può deve serve va scrivila mettila inseriscila cambiala chiedila sbagliata sbagliato errata errato ' +
    'corretta corretto giusta giusto scaduta scaduto cambiata cambiato salvata salvato valida valido obbligatoria ' +
    'richiesta richiesto mancante vuota vuoto necessaria necessario the your not you it an to will never always wrong ' +
    'correct expired invalid required'
  ).split(' '),
);
const isProse = (rest: string): boolean => {
  const words = rest.trim().split(/\s+/, 4);
  const first = (words[0] ?? '').toLowerCase().replace(/[.,;:!?]+$/, '');
  return PROSE.has(first) && !words.some((w) => /\d/.test(w));
};

/**
 * Nomi che annunciano un segreto. `pass`, `pin`… valgono solo come parole intere. I primi (password) nascondono ciò che
 * segue anche se è una parola normale; gli altri, quando il valore è lontano dal nome, solo se somiglia a una chiave.
 */
const NAMES =
  /(password|passwd|passphrase|passcode|parola d[’' ]ordine|credenziali|(?<![A-Za-z0-9])(?:pass|psw|pwd|pw)(?![A-Za-z]))|secret|token|credential|(?:api|private|access|auth|encryption|signing|master|license)[_ -]?key|chiave (?:api|segreta|privata|di accesso|di sicurezza)|(?<![A-Za-z0-9])(?:jwt|otp|chiave)(?![A-Za-z])/gi;
const NAME_TAIL = /^[A-Za-z0-9_-]{0,40}/;
const SEPARATOR = /^["'`\])*]{0,4}[ \t]{0,4}(?:=>|->|→|:=|[:=|\t])[ \t]{0,4}(?:\r?\n[ \t]{0,4})?/;
const VERB = /^[ \t]{1,4}(?:è|é|e['’]|is|sono)[ \t]{1,4}(?::[ \t]{0,4})?/i;
const WORD = /^[ \t]{1,4}([^\s:=|]{1,80})/;
const NEXT_LINE = /^[ \t]{0,4}\r?\n[ \t]{0,4}(\S{1,200})/;
/** Quanto si guarda dopo un nome. */
const WINDOW = 600;

/** Dove sta il valore in `rest`, che comincia dopo il separatore `sep`: [inizio, lunghezza]; null = non c'è. */
function valueSpan(rest: string, password: boolean, sep: string): [number, number] | null {
  const eol = rest.search(/\r?\n/);
  const line = (eol === -1 ? rest : rest.slice(0, eol)).trimEnd();
  if (!line || line.startsWith(HIDDEN)) return null;
  const first = /^\S+/.exec(line)?.[0] ?? '';
  // «Impostazioni → Password → Modifica» è un percorso di menu
  if (/->|→/.test(sep)) return strong(first) ? [0, first.length] : null;
  if (sep.includes('|')) {
    const end = line.indexOf('|');
    const cell = (end === -1 ? line : line.slice(0, end)).trimEnd();
    const words = cell.split(/\s+/, 4).length;
    return cell && (words === 1 || (words <= 3 && /\d/.test(cell))) ? [0, cell.length] : null;
  }
  const quoted = /^(["'`])[^"'`]{1,400}\1/.exec(line);
  if (quoted) return [0, quoted[0].length];
  if (isProse(line)) {
    // «la password è quella di sempre, Estate…»: il valore può arrivare più avanti nella frase
    for (const m of line.slice(0, 200).matchAll(/\S+/g))
      if (/\d/.test(m[0]) && strong(m[0], password ? 6 : 12)) return [m.index, m[0].length];
    return null;
  }
  // una frase breve può essere una password con gli spazi: si nasconde tutta
  if (password && line.split(/\s+/, 5).length <= 4) return [0, line.length];
  return [0, first.length];
}

/** Il valore annunciato da un nome: «password: x», «la password di Instagram è x», `TOKEN=x`, «pass x». */
function hideNamed(text: string): string {
  let out = '';
  let from = 0;
  NAMES.lastIndex = 0;
  for (let m = NAMES.exec(text); m; m = NAMES.exec(text)) {
    const password = m[1] !== undefined;
    // «Parola chiave: palestra roma»: da sola «chiave» è una parola normale
    const loose = m[0].toLowerCase() === 'chiave';
    let at = m.index + m[0].length;
    at += NAME_TAIL.exec(text.slice(at, at + 40))?.[0].length ?? 0;
    const window = text.slice(at, at + WINDOW);
    let pos = 0;
    let length = 0;
    // al massimo sei parole tra il nome e il valore: «la password del sito di prova è …»
    for (let words = 0; words <= 6; words++) {
      const rest = window.slice(pos);
      const sep = SEPARATOR.exec(rest) ?? VERB.exec(rest);
      if (sep) {
        const rest2 = rest.slice(sep[0].length);
        const span = valueSpan(rest2, password, sep[0]);
        // lontano dal nome «token» e «chiave» sono anche parole normali: conta solo qualcosa che somigli a una chiave
        if (
          span &&
          (password || (words === 0 && !loose) || strong(rest2.slice(span[0], span[0] + span[1]), 8))
        ) {
          pos += sep[0].length + span[0];
          length = span[1];
        }
        break;
      }
      const word = WORD.exec(rest);
      const bare = word?.[1] ?? (words === 0 ? NEXT_LINE.exec(rest)?.[1] : undefined);
      if (bare === undefined) break;
      if (!bare.startsWith(HIDDEN) && strong(bare, password ? 6 : 12)) {
        pos = window.indexOf(bare, pos);
        length = bare.length;
        break;
      }
      if (!word) break;
      pos += word[0].length;
    }
    NAMES.lastIndex = at;
    if (length === 0) continue;
    out += text.slice(from, at + pos) + HIDDEN;
    from = at + pos + length;
    NAMES.lastIndex = from;
  }
  return out + text.slice(from);
}

const SECRET_COLUMN =
  /^\W{0,4}(?:password|passwd|pass|psw|pwd|pw|pin|token|secret|credenziali|api[ _-]?key|chiave (?:api|segreta)|codici? (?:di )?(?:accesso|sicurezza|backup|recupero))\b.{0,24}$/i;

/** Una tabella incollata da un foglio: sotto la colonna «Password» si nasconde ogni riga. */
function hideColumns(text: string): string {
  if (!/[\t|]/.test(text)) return text;
  const lines = text.split('\n');
  let separator = '';
  let columns: number[] = [];
  for (const [i, line] of lines.entries()) {
    if (columns.length > 0 && line.includes(separator)) {
      const cells = line.split(separator);
      for (const c of columns) {
        const cell = cells[c]?.trim();
        if (cell && !/^:?-+:?$/.test(cell)) cells[c] = cells[c]?.replace(cell, () => HIDDEN) ?? '';
      }
      lines[i] = cells.join(separator);
      continue;
    }
    columns = [];
    separator = line.includes('\t') ? '\t' : '|';
    const cells = line.split(separator);
    if (cells.length < 2 || cells.length > 60) continue;
    columns = cells.flatMap((c, n) => (c.length < 60 && SECRET_COLUMN.test(c.trim()) ? [n] : []));
  }
  return lines.join('\n');
}

const ENV_LINE =
  /^([ \t>]{0,8}(?:export[ \t]+|set[ \t]+|\$env:)?["']?[A-Z][A-Z0-9_]{1,60}["']?[ \t]{0,4}=[ \t]{0,4})\S/;

/** Un file `.env` incollato (due o più righe `NOME=valore` di fila): si nascondono tutti i valori, non solo le chiavi. */
function hideEnvBlock(text: string): string {
  const lines = text.split('\n');
  const heads = lines.map((l) => ENV_LINE.exec(l.slice(0, 200))?.[1]);
  let run: number[] = [];
  const close = () => {
    if (run.length > 1) for (const i of run) lines[i] = `${heads[i]}${HIDDEN}`;
    run = [];
  };
  for (const [i, line] of lines.entries()) {
    if (heads[i] !== undefined) run.push(i);
    else if (!/^\s*(?:#|$)/.test(line)) close();
  }
  close();
  return lines.join('\n');
}

const CODE = String.raw`(?:G-)?(?:\d{3}[ -]?\d{3}|\d{4,8})(?![\d€%]|[.,]\d)`;
const CODE_KIND =
  'verifica|sicurezza|conferma|accesso|autenticazione|login|backup|recupero|sblocco|monouso|temporaneo|otp|2fa|sms|whatsapp|verification|security';
const IS = String.raw`[ \t]{0,3}(?:è|é|e['’]|is|:|=|-)?[ \t]{0,3}`;
const CODES: readonly RegExp[] = [
  new RegExp(
    String.raw`\b(codic[ei](?:[ \t]{1,3}(?:di[ \t]{1,3})?(?:${CODE_KIND})){1,2}(?:[ \t]{1,3}[^\s\d:=]{1,24}){0,4}${IS})${CODE}`,
    'gi',
  ),
  new RegExp(String.raw`\b((?:il|tuo|mio|the|your)[ \t]{1,3}cod(?:ice|e)${IS})${CODE}`, 'gi'),
  new RegExp(
    String.raw`(?<![A-Za-z0-9_-])((?:otp|pin|2fa|cvv2?|cvc2?)${IS})(?:\d{3}[ -]?\d{3}|\d{3,8})(?!\d)`,
    'gi',
  ),
];
/** «482913 è il tuo codice di verifica». */
const CODE_FIRST = new RegExp(
  String.raw`(?<![\w-])${CODE}(?=[ \t]{1,3}(?:è|é|is)[ \t]{1,3}(?:il|your|the)[ \t]{1,3}[^\n]{0,40}(?:codice|code|otp))`,
  'gi',
);

/** Numero di carta: comincia come una carta vera e la cifra di controllo torna. */
function isCard(raw: string): boolean {
  const d = raw.replace(/\D/g, '');
  if (!/^(?:4\d{15}|5[1-5]\d{14}|2[2-7]\d{14}|3[47]\d{13}|6(?:011|5\d\d)\d{12})$/.test(d)) return false;
  let sum = 0;
  for (let i = 0; i < d.length; i++) {
    const n = Number(d[d.length - 1 - i]) * (i % 2 ? 2 : 1);
    sum += n > 9 ? n - 9 : n;
  }
  return sum % 10 === 0;
}

export function obscureSecrets(text: string): string {
  let out = hideColumns(hideEnvBlock(text));
  for (const re of TOKENS) out = out.replace(re, HIDDEN);
  // `Authorization: Token xyz`, `Cookie: a=b; c=d`: tutto il resto dell'intestazione
  out = out.replace(/\b((?:proxy-)?authorization["']?[ \t]*[:=][ \t]*["']?)[^\n"']{3,2000}/gi, `$1${HIDDEN}`);
  out = out.replace(
    /\b(cookie["']?[ \t]*[:=][ \t]*["']?)(?=[^\n"'=]{1,200}=)[^\n"']{3,4000}/gi,
    `$1${HIDDEN}`,
  );
  out = out.replace(/\b(Bearer|Basic)\s{1,4}[A-Za-z0-9._~+/=-]{8,}/gi, `$1 ${HIDDEN}`);
  // utente e password dentro un indirizzo (non la porta: «https://sito.example:8080/»)
  out = out.replace(
    /\b([a-z][a-z0-9+.-]{0,20}:\/\/)[^\s/:@"'<>]{0,200}:(?!\d{1,5}(?:[/?#]|$))[^\s"'<>]{1,400}@/gi,
    `$1${HIDDEN}@`,
  );
  // e nei comandi: `curl -u utente:password`, `--password xyz`
  out = out.replace(
    /((?:^|\s)(?:-u|--user|--proxy-user)[ \t=]{1,3}["']?[^\s:"']{1,100}:)[^\s"']{1,200}/g,
    `$1${HIDDEN}`,
  );
  out = out.replace(
    /((?:^|\s)--?(?:password|passwd|pass|pwd|token|secret|api-?key|access-?key)[ \t]{1,3})(?!\[nascosto)("[^"\n]{1,200}"|'[^'\n]{1,200}'|[^\s"']{1,400})/gi,
    `$1${HIDDEN}`,
  );
  // chiavi nella query di un indirizzo
  out = out.replace(
    /([?&#](?:[A-Za-z0-9]{1,20}[_-]){0,3}(?:key|sig|signature|apikey|token|secret|pass|password|pwd|auth|jwt|session|sessionid|sid|hmac|credential|(?<=[?&#])code)=)[^&\s"'<>#]{6,}/gi,
    `$1${HIDDEN}`,
  );
  out = hideNamed(out);
  // variabili come `STRIPE_KEY=` o `AWS_CREDS:`, che nel nome non hanno «token» né «secret»
  out = out.replace(
    /((?<![A-Za-z0-9_])[A-Z][A-Z0-9_]{0,60}_(?:KEY|AUTH|CREDS?|SALT|DSN|PASS|PWD?|PSW|PIN|SEED)["']?[ \t]{0,3}[:=][ \t]{0,3}["']?)(?!\[nascosto)[^\s"']{3,}/g,
    `$1${HIDDEN}`,
  );
  for (const re of CODES) out = out.replace(re, `$1${HIDDEN}`);
  out = out.replace(CODE_FIRST, HIDDEN);
  // un messaggio fatto solo di sei o otto cifre è un codice arrivato per SMS
  if (/^\s*(?:\d{3}[ -]?\d{3}|\d{8})\s*$/.test(out)) return HIDDEN;
  out = out.replace(/(?<![\w.-])\d(?:[ -]?\d){12,18}(?![\w-])/g, (n) => (isCard(n) ? HIDDEN : n));
  // chiavi senza un nome vicino. Gli identificativi dentro il percorso di un indirizzo restano (cartelle di Drive)
  out = out.replace(/\bhttps?:\/\/[^\s"'<>]{1,4000}|(?<![\w+/=.%-])[A-Za-z0-9_+/-]{32,}={0,2}/g, (all) => {
    if (!/^https?:/.test(all)) return looksRandom(all) ? HIDDEN : all;
    return all.replace(/=([A-Za-z0-9_+/-]{32,})/g, (q, v: string) => (looksRandom(v) ? `=${HIDDEN}` : q));
  });
  // una chiave andata a capo: la prima parte è già nascosta, il resto è sulla riga dopo
  for (let i = 0; i < 20; i++) {
    const next = out.replace(
      /(\[nascosto\])[ \t]{0,4}\r?\n[ \t]{0,8}([A-Za-z0-9_+/=.-]{8,})(?=\s|["'`,;]|$)/g,
      (all, hidden: string, more: string) => (looksRandom(more) ? hidden : all),
    );
    if (next === out) break;
    out = next;
  }
  return hideHome(out);
}

/** Il nome dell'utente di Windows, dentro un percorso, non serve a nessuno. */
export const hideHome = (text: string): string =>
  text.replace(
    /(?<![\w.:/\\])(?:[A-Za-z]:|\/[a-z](?=\/))?(\\{1,2}|\/)(?:Users|Utenti|home)\1(?:[^\\/:*?"<>|\r\n]{1,64}(?=\1)|[^\s\\/:*?"'`<>|,;)\]]{1,64})/g,
    '~',
  );

/**
 * Il testo com'è scritto, senza ciò che il database rifiuta (il carattere zero, mezze emoji) o che nasconderebbe una
 * chiave all'oscuramento (codici colore del terminale, spazi invisibili).
 */
export function cleanText(text: string): string {
  return text
    .replace(/\r\n?/g, '\n')
    .replace(/(?![\n\t])\p{Cc}\[[0-9;?]{0,30}[ -/]{0,3}[@-~]/gu, '')
    .replace(/(?![\n\t])\p{Cc}|[\u200b\u2060\ufeff]/gu, '')
    .replace(/\p{Cs}/gu, '\ufffd');
}

/** Un testo troppo lungo si taglia dopo averlo oscurato (mai mezza chiave né mezza emoji) e lo dice. */
export function cutText(
  text: string,
  max: number,
  note = '\n[…] Il resto è nella finestra sul computer.',
): string {
  if (text.length <= max) return text;
  return text.slice(0, max - note.length).replace(/[\ud800-\udbff]$/, '') + note;
}
