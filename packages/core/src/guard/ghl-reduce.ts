/**
 * Risposte di GoHighLevel con dati di persone (decisione 548). Prima che arrivino all'agente la guardia (hook
 * `PostToolUse`, `updatedMCPToolOutput`) tiene solo i campi che servono al lavoro: un elenco chiuso per operazione, con i
 * nomi dei campi del catalogo del connettore (`describe_operation`, 22/12/2026). Ciò che non è in elenco non passa:
 * telefoni, email, indirizzi, date di nascita, note, dati delle carte, indirizzi IP. Nei testi scritti dalle persone i
 * recapiti diventano segnaposto. I nomi restano solo se il lavoro ne ha bisogno (`names`).
 *
 * Provato con Claude Code 2.1.355: l'agente vede il testo sostituito e non quello del server, anche quando la risposta è
 * troppo lunga e Claude Code la mette in un file (in `~/.claude`, che le run non possono leggere).
 *
 * Caricato dallo script dell'hook e copiato nella light: niente dipendenze oltre a `personal-data.ts`.
 */
import { minimizePersonalData } from './personal-data.ts';

/**
 * Come si tiene un campo:
 * - `v` valore: id, data, numero, stato;
 * - `t` testo breve (campagna, tag, provenienza), con i recapiti oscurati;
 * - `s` causale o oggetto, dove spesso c'è il nome della persona: come `t`, senza quel nome se il lavoro non lo chiede;
 * - `m` messaggio scritto da una persona: come `s`, senza HTML e tagliato;
 * - `p` nome di una persona: solo se il lavoro ne ha bisogno;
 * - `n` nome di un'azienda, o titolo che può contenere un nome: solo se il lavoro ne ha bisogno;
 * - `x` solo i numeri, a qualunque profondità;
 * - `c` campi personalizzati: l'id e, se è un consenso, il valore;
 * - un oggetto: gli stessi campi uno per uno (`*` vale per ogni chiave). Una lista si riduce elemento per elemento.
 */
type Keep = 'v' | 't' | 's' | 'm' | 'p' | 'n' | 'x' | 'c' | { readonly [key: string]: Keep };

/** Da dove arriva un contatto. Fuori: IP, browser, identificativi di clic, indirizzi delle pagine. */
const ATTRIBUTION: Keep = {
  sessionSource: 't',
  utmSessionSource: 't',
  medium: 't',
  campaign: 't',
  campaignId: 'v',
  adId: 'v',
  adName: 't',
  adGroupId: 'v',
  utmSource: 't',
  utmMedium: 't',
  utmCampaign: 't',
  utmCampaignId: 'v',
  utmContent: 't',
  utmTerm: 't',
  utmAdId: 'v',
  utmAdGroupId: 'v',
  isFirst: 'v',
  isLast: 'v',
};

const CONTACT: Keep = {
  id: 'v',
  type: 'v',
  source: 't',
  tags: 't',
  dnd: 'v',
  dndSettings: { '*': { status: 'v' } },
  inboundDndSettings: { '*': { status: 'v' } },
  dateAdded: 'v',
  dateUpdated: 'v',
  lastActivity: 'v',
  assignedTo: 'v',
  timezone: 'v',
  attributionSource: ATTRIBUTION,
  lastAttributionSource: ATTRIBUTION,
  opportunities: { id: 'v', pipelineId: 'v', pipelineStageId: 'v', status: 'v', monetaryValue: 'v' },
  customFields: 'c',
  searchAfter: 'v',
  contactName: 'p',
  name: 'p',
  firstName: 'p',
  lastName: 'p',
  companyName: 'n',
};

const OPPORTUNITY: Keep = {
  id: 'v',
  name: 'n',
  status: 'v',
  monetaryValue: 'v',
  pipelineId: 'v',
  pipelineStageId: 'v',
  source: 't',
  createdAt: 'v',
  updatedAt: 'v',
  lastStatusChangeAt: 'v',
  lastStageChangeAt: 'v',
  lastActionDate: 'v',
  contactId: 'v',
  assignedTo: 'v',
  lostReasonId: 'v',
  attributions: ATTRIBUTION,
  contact: { id: 'v', tags: 't', name: 'p', companyName: 'n' },
};

const EVENT: Keep = {
  id: 'v',
  title: 'n',
  calendarId: 'v',
  groupId: 'v',
  contactId: 'v',
  appointmentStatus: 'v',
  status: 'v',
  startTime: 'v',
  endTime: 'v',
  dateAdded: 'v',
  dateUpdated: 'v',
  assignedUserId: 'v',
  isRecurring: 'v',
  deleted: 'v',
  rescheduledAt: 'v',
  masterEventId: 'v',
};

const TRANSACTION: Keep = {
  _id: 'v',
  amount: 'v',
  amountRefunded: 'v',
  currency: 'v',
  status: 'v',
  createdAt: 'v',
  fulfilledAt: 'v',
  liveMode: 'v',
  entityType: 'v',
  entityId: 'v',
  entitySourceType: 'v',
  entitySourceSubType: 'v',
  entitySourceId: 'v',
  entitySourceName: 's',
  subscriptionId: 'v',
  contactId: 'v',
  contactName: 'p',
};

const INVOICE: Keep = {
  _id: 'v',
  invoiceNumber: 'v',
  name: 's',
  status: 'v',
  currency: 'v',
  total: 'v',
  amountDue: 'v',
  amountPaid: 'v',
  issueDate: 'v',
  dueDate: 'v',
  createdAt: 'v',
  updatedAt: 'v',
  liveMode: 'v',
  discount: 'x',
  totalSummary: 'x',
  invoiceItems: { name: 's', qty: 'v', amount: 'v', currency: 'v', productId: 'v', priceId: 'v' },
  contactDetails: { id: 'v', name: 'p', companyName: 'n' },
};

const CONVERSATION: Keep = {
  id: 'v',
  contactId: 'v',
  type: 'v',
  subject: 's',
  lastMessageBody: 'm',
  lastMessageType: 'v',
  lastMessageDirection: 'v',
  lastMessageDate: 'v',
  lastManualMessageDate: 'v',
  lastOutboundMessageAction: 'v',
  dateAdded: 'v',
  dateUpdated: 'v',
  unreadCount: 'v',
  starred: 'v',
  assignedTo: 'v',
  tags: 't',
  sort: 'v',
  deleted: 'v',
  fullName: 'p',
  contactName: 'p',
  companyName: 'n',
};

const MESSAGE = {
  id: 'v',
  type: 'v',
  messageType: 'v',
  direction: 'v',
  status: 'v',
  contentType: 'v',
  source: 'v',
  dateAdded: 'v',
  conversationId: 'v',
  contactId: 'v',
  userId: 'v',
  subject: 's',
  body: 'm',
  meta: { email: { messageIds: 'v', subject: 's', direction: 'v' } },
} as const satisfies Keep;

/** Un post del pianificatore social. Fuori: chi lo ha creato (nome, telefono, email), testo e file. */
const POST = {
  _id: 'v',
  status: 'v',
  type: 'v',
  platform: 'v',
  displayDate: 'v',
  scheduleDate: 'v',
  publishedAt: 'v',
  accountId: 'v',
  accountIds: 'v',
  postId: 'v',
  permalink: 'v',
  postUrl: 'v',
  postLink: 'v',
  link: 'v',
  error: 't',
} as const satisfies Keep;

/** Campi tenuti nella risposta di ogni operazione con dati di persone. */
const RESPONSES: Readonly<Record<string, { readonly [key: string]: Keep }>> = {
  'count-contacts': { count: 'v' },
  'search-contacts-advanced': { contacts: CONTACT, total: 'v', hasMore: 'v' },
  'get-contact': { contact: CONTACT },
  'get-appointments-for-contact': { events: EVENT },
  'search-opportunity': {
    opportunities: OPPORTUNITY,
    meta: {
      total: 'v',
      currentPage: 'v',
      nextPage: 'v',
      prevPage: 'v',
      startAfter: 'v',
      startAfterId: 'v',
    },
    aggregations: 'x',
  },
  'get-opportunity': { opportunity: OPPORTUNITY },
  'get-calendar-events': { events: EVENT },
  'list-transactions': { data: TRANSACTION, totalCount: 'v' },
  'invoices.list-invoices': { invoices: INVOICE, total: 'v' },
  'get-invoice': INVOICE,
  'search-conversation': { conversations: CONVERSATION, total: 'v' },
  'get-conversation': CONVERSATION,
  // l'elenco dei messaggi sta in `messages.messages` (o direttamente in `messages`)
  'get-messages': { messages: { ...MESSAGE, lastMessageId: 'v', nextPage: 'v', messages: MESSAGE } },
  'get-message': { message: MESSAGE },
  'get-email-by-id': { emailMessage: { ...MESSAGE, threadId: 'v' } },
  // il post sta in `results.post` (o direttamente in `results`)
  'get-post': { ...POST, post: POST },
};

/**
 * Risposte della ricerca degli account social (decisione 563). Fuori: recapiti, permessi e chiavi degli utenti, dati
 * dell'azienda, foto e token degli account.
 */
const SOCIAL_RESPONSES: Readonly<Record<string, { readonly [key: string]: Keep }>> = {
  'get-location': { location: { id: 'v', companyId: 'v', name: 't' } },
  'get-account': {
    accounts: { id: 'v', name: 't', platform: 'v', type: 'v', isExpired: 'v', deleted: 'v' },
  },
  'search-users': {
    users: {
      id: 'v',
      name: 't',
      firstName: 't',
      lastName: 't',
      deleted: 'v',
      roles: { type: 'v', role: 'v', locationIds: 'v', restrictSubAccount: 'v' },
    },
    count: 'v',
  },
};

const NAMED: Keep = { name: 't' };
/**
 * Risposte brevi della ricerca attiva (decisione 582): solo ciò che dice quanto lavoro c'è. Di contatti e trattative
 * passa il totale e nient'altro.
 */
const BRIEF_RESPONSES: Readonly<Record<string, { readonly [key: string]: Keep }>> = {
  'get-location': {
    location: {
      name: 't',
      website: 'v',
      city: 't',
      business: { name: 't', website: 'v', city: 't' },
    },
  },
  getFunnels: { funnels: { name: 't', type: 'v', deleted: 'v' }, count: 'v' },
  'get-workflow': { workflows: { name: 't', status: 'v' } },
  'get-forms': { forms: NAMED, total: 'v' },
  'get-surveys': { surveys: NAMED, total: 'v' },
  'get-calendars': { calendars: { name: 't', isActive: 'v' } },
  'get-pipelines': { pipelines: { name: 't', stages: NAMED } },
  'list-email-templates': { items: { name: 't', type: 'v' }, total: 'v' },
  'get-custom-fields': { customFields: NAMED },
  'get-location-tags': { tags: NAMED },
  'count-contacts': { count: 'v' },
  'search-opportunity': { meta: { total: 'v' } },
};

/** Operazioni la cui risposta contiene dati di persone: si leggono solo ridotte. */
export const GHL_REDUCED_OPERATIONS: readonly string[] = Object.keys(RESPONSES);

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);

const VALUE_MAX = 200;
const TEXT_MAX = 300;
const NAME_MAX = 120;
/** Un messaggio più lungo si taglia: serve capire cosa chiede chi scrive, non tutta la storia citata sotto. */
const MESSAGE_MAX = 3000;

const cut = (s: string, max: number) => (s.length > max ? `${s.slice(0, max)}… [tagliato]` : s);
const masked = (s: string) => minimizePersonalData(s).text;

/** Il testo di un messaggio, senza HTML. Un blocco di stile mai chiuso arriva in fondo al testo, come nei browser. */
function plainText(s: string): string {
  if (!/<[a-z!/]/i.test(s)) return s;
  return s
    .replace(/<(style|script|title)\b[\s\S]*?(?:<\/\1\s*>|$)/gi, ' ')
    .replace(/<br\s*\/?>|<\/(?:p|div|li|tr|h[1-6])\s*>/gi, '\n')
    .replace(/<[^<>]*>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#0?39;/g, "'")
    .replace(/&amp;/gi, '&')
    .replace(/\s+/g, (spaces) => (spaces.includes('\n') ? '\n' : ' '))
    .trim();
}

/** Valori di un campo di consenso: sì/no o una frase che parla di consenso. Il resto non serve e può dire troppo. */
const YES_NO = /^(?:s[iì]|no|yes|true|false|on|off|ok|1|0)$/i;
const CONSENT = /consen|accett|accept|autorizz|privacy|marketing|opt.?in|opt.?out|gdpr|\bstop\b/i;

function consentValue(v: unknown): unknown {
  if (typeof v === 'boolean') return v;
  if (typeof v === 'string' && (YES_NO.test(v.trim()) || CONSENT.test(v)))
    return cut(masked(v.trim()), TEXT_MAX);
  if (Array.isArray(v) && v.length > 0) {
    const kept = v.map(consentValue).filter((x) => x !== undefined);
    return kept.length > 0 ? kept : undefined;
  }
  return undefined;
}

/** Solo i numeri (totali, sconti), senza testi. */
function numbersOnly(v: unknown, depth = 0): unknown {
  if (typeof v === 'number' || typeof v === 'boolean') return v;
  if (depth > 4) return undefined;
  if (Array.isArray(v)) {
    const out = v.map((x) => numbersOnly(x, depth + 1)).filter((x) => x !== undefined);
    return out.length > 0 ? out : undefined;
  }
  if (!isObj(v)) return undefined;
  const out: Obj = {};
  for (const [k, x] of Object.entries(v)) {
    const kept = numbersOnly(x, depth + 1);
    if (kept !== undefined) out[k] = kept;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

/** Cosa si fa con i nomi: tenerli, oppure toglierli anche dai testi (`hide`: quelli della persona di cui si parla). */
interface Names {
  keep: boolean;
  hide: RegExp | null;
}

/** Parole troppo comuni per essere tolte da un testo solo perché stanno in un cognome ("Della Valle"). */
const PARTICLES = /^(?:del|dal|dai|dei|degli|dell|della|dello|delle|san|santa)$/i;

/** I nomi di persona di un elemento (contatto, pagamento, conversazione), a parole. */
function nameWords(v: unknown, keep: Keep): string[] {
  if (keep === 'p') return typeof v === 'string' ? (v.match(/\p{L}{3,}/gu) ?? []) : [];
  if (typeof keep === 'string' || !isObj(v)) return [];
  return Object.entries(v).flatMap(([k, x]) => (Object.hasOwn(keep, k) ? nameWords(x, keep[k] as Keep) : []));
}

/** Per chi non chiede i nomi: quelli dell'elemento si tolgono anche dalla causale, dall'oggetto e dal messaggio. */
function hiding(names: Names, v: unknown, keep: Keep): Names {
  if (names.keep) return names;
  const words = [...new Set(nameWords(v, keep))].filter((w) => !PARTICLES.test(w));
  if (words.length === 0) return names;
  return { keep: false, hide: new RegExp(`(?<!\\p{L})(?:${words.join('|')})(?!\\p{L})`, 'giu') };
}

function leaf(v: unknown, keep: 'v' | 't' | 's' | 'm' | 'p' | 'n', names: Names): unknown {
  if ((keep === 'n' || keep === 'p') && !names.keep) return undefined;
  if (Array.isArray(v)) return v.map((x) => leaf(x, keep, names)).filter((x) => x !== undefined);
  if (v === null || typeof v === 'number' || typeof v === 'boolean') return v;
  if (typeof v !== 'string') return undefined;
  if (keep === 'v') return cut(v.includes('@') ? masked(v) : v, VALUE_MAX);
  const text = masked(keep === 'm' ? plainText(v) : v);
  const shown = names.hide && (keep === 's' || keep === 'm') ? text.replace(names.hide, '[nome]') : text;
  return cut(shown, keep === 'm' ? MESSAGE_MAX : keep === 'n' || keep === 'p' ? NAME_MAX : TEXT_MAX);
}

function reduce(v: unknown, keep: Keep, names: Names): unknown {
  if (keep === 'x') return numbersOnly(v);
  if (keep === 'c') {
    if (!Array.isArray(v)) return undefined;
    return v.filter(isObj).map((f) => {
      const value = consentValue(f.value ?? f.fieldValue);
      return {
        ...(typeof f.id === 'string' ? { id: cut(f.id, VALUE_MAX) } : {}),
        value: value === undefined ? '[tolto]' : value,
      };
    });
  }
  if (typeof keep === 'string') return leaf(v, keep, names);
  if (Array.isArray(v)) return v.map((x) => reduce(x, keep, hiding(names, x, keep)) ?? {});
  if (!isObj(v)) return undefined;
  const out: Obj = {};
  for (const [k, x] of Object.entries(v)) {
    const rule = Object.hasOwn(keep, k) ? keep[k] : keep['*'];
    if (rule === undefined) continue;
    const kept = reduce(x, rule, names);
    if (kept !== undefined) out[k] = kept;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

/** L'oggetto che contiene i campi attesi: la risposta stessa, il suo `data` o un involucro poco più in basso. */
function payloadOf(value: unknown, keep: { readonly [key: string]: Keep }): Obj | null {
  const queue: unknown[] =
    isObj(value) && isObj(value.data) && ('operationId' in value || 'success' in value)
      ? [value.data, value]
      : [value];
  for (let seen = 0; queue.length > 0 && seen < 40; seen++) {
    const v = queue.shift();
    if (!isObj(v)) continue;
    if (Object.keys(v).some((k) => Object.hasOwn(keep, k) && !['status', 'total', 'error'].includes(k)))
      return v;
    queue.push(...Object.values(v).filter(isObj));
  }
  return null;
}

/** Il testo di una risposta MCP come lo riceve l'hook: blocchi, stringa o oggetto con `content`. */
function responseText(response: unknown): string {
  if (typeof response === 'string') return response;
  const blocks = isObj(response) ? response.content : response;
  if (typeof blocks === 'string') return blocks;
  if (!Array.isArray(blocks)) return '';
  return blocks
    .map((b) => (isObj(b) && b.type === 'text' && typeof b.text === 'string' ? b.text : ''))
    .join('');
}

const TOO_LONG = /exceeds maximum allowed tokens|output has been saved to/i;

/** La risposta dice da sola che la chiamata non è riuscita (`success: false` o uno stato da 400 in su). */
function failed(v: unknown): boolean {
  if (!isObj(v)) return false;
  const inner = isObj(v.data) ? v.data : {};
  const codes = [v.status, v.statusCode, inner.status, inner.statusCode];
  return v.success === false || codes.some((c) => typeof c === 'number' && c >= 400);
}

const LONG_NOTICE =
  'HQ Lab: risposta troppo lunga, non è arrivata. Rifai la stessa lettura con meno elementi per pagina (es. limit 20) o un periodo più breve, e scorri le pagine.';
const UNREADABLE_NOTICE =
  'HQ Lab: risposta tolta. Non aveva la forma attesa e poteva contenere recapiti di persone. Riprova una volta con meno elementi; se succede ancora, segnala in warnings che GoHighLevel ha risposto in un formato nuovo.';

/** Errore dentro una risposta riuscita: resta il motivo, senza recapiti. */
function errorOf(v: unknown): Obj | null {
  if (!isObj(v)) return null;
  const inner = isObj(v.data) ? v.data : v;
  const message = [inner.message, inner.error, v.message, v.error]
    .map((x) => (Array.isArray(x) ? x.filter((y) => typeof y === 'string').join('; ') : x))
    .find((x) => typeof x === 'string' && x !== '');
  if (typeof message !== 'string') return null;
  const status = [v.status, inner.statusCode, inner.status].find((x) => typeof x === 'number');
  return {
    success: false,
    ...(status !== undefined ? { status } : {}),
    error: cut(masked(message), TEXT_MAX),
  };
}

/**
 * Gli utenti che possono lavorare nella Location, con il solo ruolo: la ricerca li dà di tutta l'azienda, anche di altri
 * clienti. `letti` dice quanti erano nella pagina, per sapere se ce n'è un'altra.
 */
function locationUsers(data: unknown, locationIds: readonly string[]): Obj | undefined {
  if (!isObj(data) || !Array.isArray(data.users)) return undefined;
  const users = data.users.flatMap((u): Obj[] => {
    if (!isObj(u) || typeof u.id !== 'string' || u.deleted === true) return [];
    const roles = isObj(u.roles) ? u.roles : {};
    const direct =
      Array.isArray(roles.locationIds) && roles.locationIds.some((l) => locationIds.includes(String(l)));
    const everywhere = roles.type === 'agency' && roles.role === 'admin' && roles.restrictSubAccount !== true;
    if (!direct && !everywhere) return [];
    const full = typeof u.name === 'string' && u.name.trim() ? u.name : [u.firstName, u.lastName];
    const name = [full]
      .flat()
      .filter((x) => typeof x === 'string')
      .join(' ')
      .trim();
    return [
      {
        id: u.id,
        name: name || 'Utente senza nome',
        role: roles.role === 'admin' ? 'admin' : 'user',
        access: direct ? 'location' : 'agency',
      },
    ];
  });
  return {
    users,
    letti: data.users.length,
    ...(typeof data.count === 'number' ? { count: data.count } : {}),
  };
}

/**
 * Il testo da dare all'agente al posto della risposta del server, o null se l'operazione non ha dati di persone (resta
 * com'è). Non fallisce mai: se qualcosa non torna, la risposta si toglie e l'agente legge perché.
 */
export function reduceGhlResponse(
  operationId: unknown,
  response: unknown,
  /**
   * `locationIds`: le Location della run, per tenere solo gli utenti che ci lavorano. `brief`: la ricerca attiva, dove ogni
   * risposta arriva ridotta e una fuori elenco non arriva.
   */
  options: { names: boolean; locationIds?: readonly string[]; brief?: boolean },
): string | null {
  const tables = options.brief ? [BRIEF_RESPONSES] : [RESPONSES, SOCIAL_RESPONSES];
  const table =
    typeof operationId === 'string' ? tables.find((t) => Object.hasOwn(t, operationId)) : undefined;
  const keep = table?.[operationId as string];
  if (!keep) return options.brief ? UNREADABLE_NOTICE : null;
  try {
    const text = responseText(response);
    let value: unknown;
    try {
      value = JSON.parse(text);
    } catch {
      return TOO_LONG.test(text) ? LONG_NOTICE : UNREADABLE_NOTICE;
    }
    // un errore si legge come errore: una risposta vuota sembrerebbe «nessun incasso»
    if (failed(value))
      return JSON.stringify(errorOf(value) ?? { success: false, error: 'errore senza motivo' });
    const payload = payloadOf(value, keep);
    const names = { keep: options.names, hide: null };
    const kept = payload ? reduce(payload, keep, hiding(names, payload, keep)) : undefined;
    const data = operationId === 'search-users' ? locationUsers(kept, options.locationIds ?? []) : kept;
    if (data !== undefined) return JSON.stringify({ operationId, data });
    const error = errorOf(value);
    return error ? JSON.stringify(error) : UNREADABLE_NOTICE;
  } catch {
    return UNREADABLE_NOTICE;
  }
}
