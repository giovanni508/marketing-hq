import { minimizePersonalData } from './minimize.ts';

/**
 * Parser dei formati dello storico (docs/IMPORT-E-CONNETTORI.md §2): esportazioni WhatsApp (.txt), Telegram
 * (`result.json`), email (.eml, .mbox). Producono testo normalizzato, una riga per messaggio
 * (`[AAAA-MM-GG HH:MM] Autore: testo`); la minimizzazione dei dati personali la fa chi chiama (`extract.ts`), qui
 * solo per i nomi degli autori che in WhatsApp sono spesso numeri di telefono. Tutto il contenuto è DATO.
 */

export interface ParsedChat {
  kind: 'whatsapp' | 'telegram';
  text: string;
  messages: number;
}

const pad = (n: number) => String(n).padStart(2, '0');
const INVISIBLE = /[\u200e\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g;

// ---------------------------------------------------------------------------
// WhatsApp
// ---------------------------------------------------------------------------
const WA_LINE =
  /^\[?(\d{1,4})[./-](\d{1,2})[./-](\d{1,4}),?\s+(\d{1,2})[:.](\d{2})(?:[:.](\d{2}))?\s*([AaPp]\.?\s?[Mm]\.?)?\]?\s*(?:[-–]\s+|\s)(.*)$/;
const WA_SYSTEM =
  /(crittografati end-to-end|end-to-end encrypted|hai creato (?:il )?gruppo|you created group|ha cambiato l'oggetto|changed the subject|ha aggiunto|added you|è uscito|left$|messaggio eliminato|this message was deleted)/i;
const WA_MEDIA =
  /^(?:<media omessi>|<media omitted>|immagine omessa|image omitted|video omesso|video omitted|audio omesso|audio omitted|sticker omesso|sticker omitted|documento omesso|document omitted|<allegato:.*>|.*\(file allegato\))$/i;

export function looksLikeWhatsApp(text: string): boolean {
  let hits = 0;
  let lines = 0;
  for (const raw of text.slice(0, 20_000).split('\n')) {
    const line = raw.replace(INVISIBLE, '').trim();
    if (!line) continue;
    if (++lines > 40) break;
    const m = WA_LINE.exec(line);
    if (m && /^[^:]{1,80}:\s/.test(m[8] ?? '')) hits++;
  }
  return hits >= 3 || (lines > 0 && hits >= 2 && hits / lines > 0.5);
}

/** Esportazione di una chat WhatsApp (Android o iOS, date italiane o inglesi, 12 o 24 ore). */
export function parseWhatsApp(raw: string): ParsedChat {
  const lines = raw.replace(/\r\n?/g, '\n').split('\n');
  const heads: Array<{ m: RegExpExecArray; idx: number }> = [];
  lines.forEach((l, idx) => {
    const m = WA_LINE.exec(l.replace(INVISIBLE, '').trim());
    if (m) heads.push({ m, idx });
  });
  // ordine delle date: se un primo numero supera 12 è giorno/mese (italiano), se lo supera il secondo è mese/giorno
  let dayFirst = true;
  for (const { m } of heads) {
    const a = Number(m[1]);
    const b = Number(m[2]);
    if (String(m[1]).length === 4) break; // AAAA-MM-GG
    if (a > 12) {
      dayFirst = true;
      break;
    }
    if (b > 12) {
      dayFirst = false;
      break;
    }
  }
  const out: string[] = [];
  let count = 0;
  for (let h = 0; h < heads.length; h++) {
    const { m, idx } = heads[h] as { m: RegExpExecArray; idx: number };
    const nextIdx = heads[h + 1]?.idx ?? lines.length;
    const [, p1, p2, p3] = m as unknown as [string, string, string, string];
    let year: number;
    let month: number;
    let day: number;
    if (p1.length === 4) {
      year = Number(p1);
      month = Number(p2);
      day = Number(p3);
    } else {
      day = Number(dayFirst ? p1 : p2);
      month = Number(dayFirst ? p2 : p1);
      year = Number(p3);
      if (year < 100) year += 2000;
    }
    let hour = Number(m[4]);
    const ampm = m[7]?.replace(/[.\s]/g, '').toLowerCase();
    if (ampm === 'pm' && hour < 12) hour += 12;
    if (ampm === 'am' && hour === 12) hour = 0;
    const stamp = `${year}-${pad(month)}-${pad(day)} ${pad(hour)}:${m[5]}`;
    const body = [m[8] ?? '', ...lines.slice(idx + 1, nextIdx)].join('\n').replace(INVISIBLE, '').trim();
    const colon = body.indexOf(': ');
    if (colon <= 0 || colon > 80) continue; // riga di sistema senza autore
    if (WA_SYSTEM.test(body)) continue;
    const author = minimizePersonalData(body.slice(0, colon).trim()).text;
    const text = body.slice(colon + 2).trim();
    if (!text) continue;
    out.push(`[${stamp}] ${author}: ${WA_MEDIA.test(text) ? '[allegato]' : text}`);
    count++;
  }
  return { kind: 'whatsapp', text: out.join('\n'), messages: count };
}

// ---------------------------------------------------------------------------
// Telegram (result.json)
// ---------------------------------------------------------------------------
type Json = unknown;
const isObj = (v: Json): v is Record<string, Json> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

function telegramText(t: Json): string {
  if (typeof t === 'string') return t;
  if (Array.isArray(t))
    return t
      .map((p) => (typeof p === 'string' ? p : isObj(p) && typeof p.text === 'string' ? p.text : ''))
      .join('');
  return '';
}

function telegramMessages(data: Json): Array<Record<string, Json>> | null {
  if (!isObj(data)) return null;
  if (Array.isArray(data.messages)) return data.messages.filter(isObj);
  // esportazione dell'account: chats.list[].messages
  const chats = isObj(data.chats) && Array.isArray(data.chats.list) ? data.chats.list : null;
  if (chats)
    return chats.filter(isObj).flatMap((c) => (Array.isArray(c.messages) ? c.messages.filter(isObj) : []));
  return null;
}

export function looksLikeTelegram(json: string): boolean {
  if (!/"messages"\s*:/.test(json.slice(0, 200_000)) || !/"(?:date|from)"/.test(json.slice(0, 200_000)))
    return false;
  try {
    const msgs = telegramMessages(JSON.parse(json));
    return Array.isArray(msgs) && msgs.some((m) => typeof m.date === 'string');
  } catch {
    return false;
  }
}

/** Esportazione Telegram Desktop (`result.json`, una chat o l'intero account). */
export function parseTelegram(json: string): ParsedChat | null {
  let data: Json;
  try {
    data = JSON.parse(json);
  } catch {
    return null;
  }
  const msgs = telegramMessages(data);
  if (!msgs) return null;
  const out: string[] = [];
  for (const m of msgs) {
    if (m.type !== undefined && m.type !== 'message') continue;
    const date = typeof m.date === 'string' ? m.date : '';
    const stamp = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(date)
      ? `${date.slice(0, 10)} ${date.slice(11, 16)}`
      : date.slice(0, 16);
    const from = minimizePersonalData(
      typeof m.from === 'string' ? m.from : typeof m.actor === 'string' ? m.actor : 'sconosciuto',
    ).text;
    let text = telegramText(m.text).trim();
    const media =
      typeof m.media_type === 'string' ? m.media_type : m.photo ? 'photo' : m.file ? 'file' : null;
    if (!text && media) text = `[allegato: ${media}]`;
    if (!text) continue;
    out.push(`[${stamp}] ${from}: ${text}`);
  }
  return { kind: 'telegram', text: out.join('\n'), messages: out.length };
}

// ---------------------------------------------------------------------------
// Email (.eml, .mbox)
// ---------------------------------------------------------------------------
export interface ParsedEmail {
  text: string;
  messages: number;
}

function decodeBytes(bytes: Uint8Array, charset: string | null): string {
  try {
    return new TextDecoder((charset ?? 'utf-8').toLowerCase().replace(/^"|"$/g, ''), { fatal: false }).decode(
      bytes,
    );
  } catch {
    return new TextDecoder('utf-8').decode(bytes);
  }
}

function qpDecode(s: string, charset: string | null): string {
  const bytes: number[] = [];
  const t = s.replace(/=\r?\n/g, '');
  for (let i = 0; i < t.length; i++) {
    if (t[i] === '=' && /^[0-9A-Fa-f]{2}$/.test(t.slice(i + 1, i + 3))) {
      bytes.push(Number.parseInt(t.slice(i + 1, i + 3), 16));
      i += 2;
    } else {
      for (const b of Buffer.from(t[i] as string, 'utf8')) bytes.push(b);
    }
  }
  return decodeBytes(Uint8Array.from(bytes), charset);
}

/** Intestazioni RFC 2047 (`=?utf-8?B?…?=`, `=?iso-8859-1?Q?…?=`). */
function decodeWords(v: string): string {
  return v
    .replace(/\?=\s+=\?/g, '?==?')
    .replace(/=\?([^?]+)\?([BbQq])\?([^?]*)\?=/g, (_m, cs: string, enc: string, data: string) => {
      try {
        if (enc.toLowerCase() === 'b') return decodeBytes(Buffer.from(data, 'base64'), cs);
        return qpDecode(data.replace(/_/g, ' '), cs);
      } catch {
        return data;
      }
    });
}

function splitHeaders(raw: string): { headers: Map<string, string>; body: string } {
  const norm = raw.replace(/\r\n?/g, '\n');
  const cut = norm.indexOf('\n\n');
  const head = cut === -1 ? norm : norm.slice(0, cut);
  const body = cut === -1 ? '' : norm.slice(cut + 2);
  const headers = new Map<string, string>();
  let last = '';
  for (const line of head.split('\n')) {
    if (/^[ \t]/.test(line) && last) headers.set(last, `${headers.get(last)} ${line.trim()}`);
    else {
      const i = line.indexOf(':');
      if (i > 0) {
        last = line.slice(0, i).trim().toLowerCase();
        if (!headers.has(last)) headers.set(last, line.slice(i + 1).trim());
        else last = '';
      }
    }
  }
  return { headers, body };
}

const param = (v: string | undefined, name: string): string | null => {
  const m = new RegExp(`${name}\\s*=\\s*("([^"]*)"|[^;\\s]+)`, 'i').exec(v ?? '');
  return m ? (m[2] ?? m[1] ?? null) : null;
};

function htmlToText(html: string): string {
  return html
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<br\s*\/?>|<\/(p|div|li|tr|h\d)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/[ \t]+/g, ' ')
    .replace(/\n\s*\n+/g, '\n');
}

function bodyText(headers: Map<string, string>, body: string, depth = 0): string {
  const ctype = headers.get('content-type') ?? 'text/plain';
  const type = ctype.split(';')[0]?.trim().toLowerCase() ?? 'text/plain';
  const disp = headers.get('content-disposition') ?? '';
  if (/^\s*attachment/i.test(disp)) return '';
  if (type.startsWith('multipart/') && depth < 5) {
    const boundary = param(ctype, 'boundary');
    if (!boundary) return '';
    const parts = body.split(`--${boundary}`).slice(1);
    const texts: Array<{ type: string; text: string }> = [];
    for (const p of parts) {
      if (p.startsWith('--')) break;
      const sub = splitHeaders(p.replace(/^\n/, ''));
      const t = bodyText(sub.headers, sub.body, depth + 1);
      if (t.trim())
        texts.push({
          type: (sub.headers.get('content-type') ?? '').split(';')[0]?.trim().toLowerCase() ?? '',
          text: t,
        });
    }
    // multipart/alternative: meglio il testo semplice
    const plain = texts.find((t) => t.type === 'text/plain');
    return (
      type === 'multipart/alternative' && plain ? plain.text : texts.map((t) => t.text).join('\n')
    ).trim();
  }
  if (!type.startsWith('text/')) return '';
  const charset = param(ctype, 'charset');
  const enc = (headers.get('content-transfer-encoding') ?? '7bit').trim().toLowerCase();
  let text: string;
  if (enc === 'base64') text = decodeBytes(Buffer.from(body.replace(/\s+/g, ''), 'base64'), charset);
  else if (enc === 'quoted-printable') text = qpDecode(body, charset);
  else text = body;
  if (type === 'text/html') text = htmlToText(text);
  // le citazioni delle risposte (`> …`) ripetono messaggi già letti
  return text
    .split('\n')
    .filter((l) => !/^\s*>/.test(l))
    .join('\n')
    .trim();
}

/** Un messaggio `.eml` (o un messaggio di un mbox) in testo: data, mittente, destinatari, oggetto, corpo. Allegati ignorati. */
export function parseEmailMessage(raw: string): string {
  const { headers, body } = splitHeaders(raw);
  const subject = decodeWords(headers.get('subject') ?? '(senza oggetto)');
  const from = decodeWords(headers.get('from') ?? 'sconosciuto');
  const to = decodeWords(headers.get('to') ?? '');
  const date = headers.get('date') ?? '';
  const d = date ? new Date(date) : null;
  const stamp = d && !Number.isNaN(d.getTime()) ? d.toISOString().slice(0, 16).replace('T', ' ') : date;
  const text = bodyText(headers, body);
  return [`Email [${stamp}] da ${from}${to ? ` a ${to}` : ''}`, `Oggetto: ${subject}`, '', text]
    .join('\n')
    .trim();
}

export function parseEml(raw: string): ParsedEmail {
  return { text: parseEmailMessage(raw), messages: 1 };
}

/** Archivio mbox: messaggi separati da righe `From …`. */
export function parseMbox(raw: string, maxMessages = 5000): ParsedEmail {
  const norm = raw.replace(/\r\n?/g, '\n');
  const chunks = norm.split(/^From \S+.*\n/m).filter((c) => c.trim());
  const texts: string[] = [];
  for (const c of chunks.slice(0, maxMessages))
    texts.push(parseEmailMessage(c.replace(/^>From /gm, 'From ')));
  return { text: texts.join('\n\n---\n\n'), messages: texts.length };
}
