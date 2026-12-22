// File generato da `pnpm hq-light` dalle fonti della versione web: non modificarlo a mano (vedi LEGGIMI.md).
// È packages/core/src/guard/ghl-reduce.ts della web, senza i tipi.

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
import { minimizePersonalData } from './personal-data.mjs';

/**
 * Come si tiene un campo:
 * - `v` valore: id, data, numero, stato;
 * - `t` testo breve (campagna, tag, provenienza), con i recapiti oscurati;
 * - `m` messaggio scritto da una persona: senza HTML, con i recapiti oscurati, tagliato;
 * - `n` nome di una persona o di un'azienda: solo se il lavoro ne ha bisogno;
 * - `x` solo i numeri, a qualunque profondità;
 * - `c` campi personalizzati: l'id e, se è un consenso, il valore;
 * - un oggetto: gli stessi campi uno per uno (`*` vale per ogni chiave). Una lista si riduce elemento per elemento.
 */

/** Da dove arriva un contatto. Fuori: IP, browser, identificativi di clic, indirizzi delle pagine. */
const ATTRIBUTION       = {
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

const CONTACT       = {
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
  contactName: 'n',
  name: 'n',
  firstName: 'n',
  lastName: 'n',
  companyName: 'n',
};

const OPPORTUNITY       = {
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
  contact: { id: 'v', tags: 't', name: 'n', companyName: 'n' },
};

const EVENT       = {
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

const TRANSACTION       = {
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
  entitySourceName: 't',
  subscriptionId: 'v',
  contactId: 'v',
  contactName: 'n',
};

const INVOICE       = {
  _id: 'v',
  invoiceNumber: 'v',
  name: 't',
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
  invoiceItems: { name: 't', qty: 'v', amount: 'v', currency: 'v', productId: 'v', priceId: 'v' },
  contactDetails: { id: 'v', name: 'n', companyName: 'n' },
};

const CONVERSATION       = {
  id: 'v',
  contactId: 'v',
  type: 'v',
  subject: 't',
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
  fullName: 'n',
  contactName: 'n',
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
  subject: 't',
  body: 'm',
  meta: { email: { messageIds: 'v', subject: 't', direction: 'v' } },
}                        ;

/** Campi tenuti nella risposta di ogni operazione con dati di persone. */
const RESPONSES                                                             = {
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
};

/** Operazioni la cui risposta contiene dati di persone: si leggono solo ridotte. */
export const GHL_REDUCED_OPERATIONS                    = Object.keys(RESPONSES);

const isObj = (v         )           => typeof v === 'object' && v !== null && !Array.isArray(v);

const VALUE_MAX = 200;
const TEXT_MAX = 300;
const NAME_MAX = 120;
/** Un messaggio più lungo si taglia: serve capire cosa chiede chi scrive, non tutta la storia citata sotto. */
const MESSAGE_MAX = 3000;

const cut = (s        , max        ) => (s.length > max ? `${s.slice(0, max)}… [tagliato]` : s);
const masked = (s        ) => minimizePersonalData(s).text;

/** Il testo di un messaggio, senza HTML. Un blocco di stile mai chiuso arriva in fondo al testo, come nei browser. */
function plainText(s        )         {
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

function consentValue(v         )          {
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
function numbersOnly(v         , depth = 0)          {
  if (typeof v === 'number' || typeof v === 'boolean') return v;
  if (depth > 4) return undefined;
  if (Array.isArray(v)) {
    const out = v.map((x) => numbersOnly(x, depth + 1)).filter((x) => x !== undefined);
    return out.length > 0 ? out : undefined;
  }
  if (!isObj(v)) return undefined;
  const out      = {};
  for (const [k, x] of Object.entries(v)) {
    const kept = numbersOnly(x, depth + 1);
    if (kept !== undefined) out[k] = kept;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

function leaf(v         , keep                       , names         )          {
  if (keep === 'n' && !names) return undefined;
  if (Array.isArray(v)) return v.map((x) => leaf(x, keep, names)).filter((x) => x !== undefined);
  if (v === null || typeof v === 'number' || typeof v === 'boolean') return v;
  if (typeof v !== 'string') return undefined;
  if (keep === 'v') return cut(v.includes('@') ? masked(v) : v, VALUE_MAX);
  if (keep === 'm') return cut(masked(plainText(v)), MESSAGE_MAX);
  return cut(masked(v), keep === 'n' ? NAME_MAX : TEXT_MAX);
}

function reduce(v         , keep      , names         )          {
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
  if (Array.isArray(v)) return v.map((x) => reduce(x, keep, names) ?? {});
  if (!isObj(v)) return undefined;
  const out      = {};
  for (const [k, x] of Object.entries(v)) {
    const rule = Object.hasOwn(keep, k) ? keep[k] : keep['*'];
    if (rule === undefined) continue;
    const kept = reduce(x, rule, names);
    if (kept !== undefined) out[k] = kept;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

/** L'oggetto che contiene i campi attesi: la risposta stessa, il suo `data` o un involucro poco più in basso. */
function payloadOf(value         , keep                                  )             {
  const queue            =
    isObj(value) && isObj(value.data) && ('operationId' in value || 'success' in value)
      ? [value.data, value]
      : [value];
  for (let seen = 0; queue.length > 0 && seen < 40; seen++) {
    const v = queue.shift();
    if (!isObj(v)) continue;
    if (Object.keys(v).some((k) => Object.hasOwn(keep, k) && k !== 'status' && k !== 'total')) return v;
    queue.push(...Object.values(v).filter(isObj));
  }
  return null;
}

/** Il testo di una risposta MCP come lo riceve l'hook: blocchi, stringa o oggetto con `content`. */
function responseText(response         )         {
  if (typeof response === 'string') return response;
  const blocks = isObj(response) ? response.content : response;
  if (typeof blocks === 'string') return blocks;
  if (!Array.isArray(blocks)) return '';
  return blocks
    .map((b) => (isObj(b) && b.type === 'text' && typeof b.text === 'string' ? b.text : ''))
    .join('');
}

const TOO_LONG = /exceeds maximum allowed tokens|output has been saved to/i;

const LONG_NOTICE =
  'HQ Lab: risposta troppo lunga, non è arrivata. Rifai la stessa lettura con meno elementi per pagina (es. limit 20) o un periodo più breve, e scorri le pagine.';
const UNREADABLE_NOTICE =
  'HQ Lab: risposta tolta. Non aveva la forma attesa e poteva contenere recapiti di persone. Riprova una volta con meno elementi; se succede ancora, segnala in warnings che GoHighLevel ha risposto in un formato nuovo.';

/** Errore dentro una risposta riuscita: resta il motivo, senza recapiti. */
function errorOf(v         )             {
  if (!isObj(v)) return null;
  const inner = isObj(v.data) ? v.data : v;
  const message = [inner.message, inner.error, v.message, v.error].find((x) => typeof x === 'string');
  if (typeof message !== 'string') return null;
  const status = [v.status, inner.statusCode, inner.status].find((x) => typeof x === 'number');
  return {
    success: false,
    ...(status !== undefined ? { status } : {}),
    error: cut(masked(message), TEXT_MAX),
  };
}

/**
 * Il testo da dare all'agente al posto della risposta del server, o null se l'operazione non ha dati di persone (resta
 * com'è). Non fallisce mai: se qualcosa non torna, la risposta si toglie e l'agente legge perché.
 */
export function reduceGhlResponse(
  operationId         ,
  response         ,
  options                    ,
)                {
  const keep =
    typeof operationId === 'string' && Object.hasOwn(RESPONSES, operationId) && RESPONSES[operationId];
  if (!keep) return null;
  try {
    const text = responseText(response);
    let value         ;
    try {
      value = JSON.parse(text);
    } catch {
      return TOO_LONG.test(text) ? LONG_NOTICE : UNREADABLE_NOTICE;
    }
    const payload = payloadOf(value, keep);
    if (!payload) {
      const error = errorOf(value);
      return error ? JSON.stringify(error) : UNREADABLE_NOTICE;
    }
    return JSON.stringify({ operationId, data: reduce(payload, keep, options.names) ?? {} });
  } catch {
    return UNREADABLE_NOTICE;
  }
}
