/**
 * Le letture di GoHighLevel con dati di persone (i gruppi di `GHL_READ_GROUPS`, decisione 548). Come il server vero
 * rispondono con tutto, telefoni ed email compresi: toglierli tocca alla guardia di HQ Lab, ed è ciò che la prova
 * controlla. Parametri e forme delle risposte sono quelli di `ghl-reads.ts` e `ghl-reduce.ts`.
 */
import { Errore, enumera, LISTA, SI_NO, TIPO, uno } from './connettori-comuni.mjs';
import { giornoDiRoma, LOCATION } from './connettori-dati.mjs';
import { postCreati } from './connettori-ghl-social.mjs';

const LIMITE = { type: 'integer', minimum: 1, maximum: 100 };
const PAGINA = { type: 'integer', minimum: 1 };
const DA_ZERO = { type: 'integer', minimum: 0 };
const MILLISECONDI = { type: 'integer', description: 'milliseconds' };
const MESE = '(0[1-9]|1[0-2])';
const GIORNO = '(0[1-9]|[12]\\d|3[01])';
const DATA = { type: 'string', pattern: `^\\d{4}-${MESE}-${GIORNO}$`, description: 'YYYY-MM-DD' };
const DATA_USA = { type: 'string', pattern: `^${MESE}-${GIORNO}-\\d{4}$`, description: 'MM-DD-YYYY' };
const VERSO = enumera('inbound', 'outbound');
const CANALE = enumera(
  'TYPE_SMS',
  'TYPE_EMAIL',
  'TYPE_CALL',
  'TYPE_WHATSAPP',
  'TYPE_WEBCHAT',
  'TYPE_LIVE_CHAT',
  'TYPE_INSTAGRAM',
  'TYPE_INSTAGRAM_COMMENT',
  'TYPE_FACEBOOK',
  'TYPE_FACEBOOK_COMMENT',
);

const uguali = (x, q, campi) => campi.every((k) => q[k] === undefined || x[k] === q[k]);
/** Gli estremi sono giorni di Roma, compresi. */
const traGiorni = (istante, dal, al) => {
  const giorno = giornoDiRoma(istante);
  return (!dal || giorno >= dal) && (!al || giorno <= al);
};
const daUsa = (data) => data?.replace(/^(..)-(..)-(....)$/, '$3-$1-$2');
const recenti = (lista, campo) => [...lista].sort((a, b) => Date.parse(b[campo]) - Date.parse(a[campo]));
/** Da dove parte la pagina: dopo l'elemento con quell'id. */
const dopo = (lista, id, cosa) => lista.indexOf(uno(lista, id, cosa)) + 1;

/** Il valore di un campo della scheda, o 422 se il campo non esiste. */
function valore(c, campo) {
  const personalizzato = /^customFields\.(.+)$/.exec(campo)?.[1];
  if (personalizzato) return c.customFields.find((f) => f.id === personalizzato)?.value;
  if (!Object.hasOwn(c, campo)) throw new Errore(422, `Invalid field: ${campo}`);
  return c[campo];
}

const elenco = (v) => (Array.isArray(v) ? v : [v ?? '']).map((x) => String(x).toLowerCase()).filter(Boolean);
const uguale = (v, atteso) => elenco(atteso).some((a) => elenco(v).includes(a));
const contiene = (v, atteso) => elenco(atteso).some((a) => elenco(v).some((x) => x.includes(a)));
const esiste = (v) => elenco(v).length > 0;
const istante = (v) => {
  const t = typeof v === 'number' ? v : Date.parse(v);
  if (Number.isNaN(t)) throw new Errore(422, `Invalid date: ${v}`);
  return t;
};
const CONFRONTI = {
  gt: (x, y) => x > y,
  gte: (x, y) => x >= y,
  lt: (x, y) => x < y,
  lte: (x, y) => x <= y,
};
const OPERATORI = {
  eq: uguale,
  not_eq: (v, atteso) => !uguale(v, atteso),
  contains: contiene,
  not_contains: (v, atteso) => !contiene(v, atteso),
  exists: esiste,
  not_exists: (v) => !esiste(v),
  range: (v, estremi) =>
    Object.entries(estremi ?? {}).every(([k, x]) => CONFRONTI[k]?.(istante(v), istante(x)) ?? false),
};

/** Un filtro o un gruppo AND/OR. Si valutano tutti, così un filtro sbagliato è un errore anche se non decide. */
function passa(c, f) {
  if (f.group) {
    const esiti = (f.filters ?? []).map((x) => passa(c, x));
    return /^or$/i.test(f.group) ? esiti.some(Boolean) : esiti.every(Boolean);
  }
  if (!Object.hasOwn(OPERATORI, f.operator)) throw new Errore(422, `Unsupported operator: ${f.operator}`);
  return OPERATORI[f.operator](valore(c, f.field), f.value);
}

const cercaContatti = (d, { filters = [], query }) =>
  d.contacts.filter(
    (c) =>
      passa(c, { group: 'AND', filters }) &&
      (!query || contiene([c.contactName, c.email, c.phone, ...c.tags], query)),
  );

function ordinati(contatti, sort = [{ field: 'dateAdded', direction: 'desc' }]) {
  return [...contatti].sort((a, b) => {
    for (const { field, direction } of sort) {
      const n = String(valore(a, field) ?? '').localeCompare(String(valore(b, field) ?? ''));
      if (n) return direction === 'desc' ? -n : n;
    }
    return 0;
  });
}

/** La scheda come la manda GHL, con le trattative della persona. */
const scheda = (d, c) => ({
  ...c,
  opportunities: d.opportunities
    .filter((o) => o.contactId === c.id)
    .map(({ id, pipelineId, pipelineStageId, status, monetaryValue }) => ({
      id,
      pipelineId,
      pipelineStageId,
      status,
      monetaryValue,
    })),
});

/** Un post uscito, con i recapiti di chi lo ha creato: come il server vero. */
const postProgrammati = (d) => {
  const { firstName, lastName, email, phone, dateAdded } = d.contacts[0];
  return [
    {
      _id: 'aaaaaaaaaaaaaaaaaaaaaaa1',
      id: 'aaaaaaaaaaaaaaaaaaaaaaa1',
      platform: 'facebook',
      status: 'published',
      type: 'post',
      displayDate: dateAdded,
      publishedAt: dateAdded,
      permalink: 'https://www.facebook.example/vertice/posts/1',
      error: '',
      summary: 'Un post di prova',
      user: { firstName, lastName, email, phone },
    },
  ];
};

const FILTRI = { type: 'array', description: '[{ field, operator, value }] or [{ group: AND|OR, filters }]' };

/** I parametri di ogni operazione, obbligatori compresi: servono a `describe_operation` e a respingere gli altri. */
export const CAMPI_PERSONE = {
  'count-contacts': { 'body.filters': FILTRI, 'body.query': TIPO },
  'search-contacts-advanced': {
    'body.pageLimit': LIMITE,
    'body.page': PAGINA,
    'body.filters': FILTRI,
    'body.query': TIPO,
    'body.sort': { type: 'array', description: '[{ field, direction: asc|desc }]' },
    'body.searchAfter': { type: 'array', description: 'searchAfter of the last contact of the page' },
    'body.projection': LISTA,
    'body.fastPagination': SI_NO,
  },
  'get-contact': { 'path.contactId': TIPO },
  'get-appointments-for-contact': { 'path.contactId': TIPO },
  'search-opportunity': {
    'query.status': enumera('open', 'won', 'lost', 'abandoned', 'all'),
    'query.pipelineId': TIPO,
    'query.pipelineStageId': TIPO,
    'query.contactId': TIPO,
    'query.assignedTo': TIPO,
    'query.date': DATA_USA,
    'query.endDate': DATA_USA,
    'query.limit': LIMITE,
    'query.page': PAGINA,
    'query.startAfter': MILLISECONDI,
    'query.startAfterId': TIPO,
  },
  'get-opportunity': { 'path.id': TIPO },
  'get-calendar-events': {
    'query.startTime': MILLISECONDI,
    'query.endTime': MILLISECONDI,
    'query.calendarId': { type: 'string', description: 'one of calendarId, groupId, userId is required' },
    'query.groupId': TIPO,
    'query.userId': TIPO,
  },
  'list-transactions': {
    'query.startAt': DATA,
    'query.endAt': DATA,
    'query.paymentMode': enumera('live', 'test'),
    'query.contactId': TIPO,
    'query.entityId': TIPO,
    'query.entitySourceType': TIPO,
    'query.limit': LIMITE,
    'query.offset': DA_ZERO,
  },
  'invoices.list-invoices': {
    'query.limit': LIMITE,
    'query.offset': DA_ZERO,
    'query.status': enumera('draft', 'sent', 'payment_processing', 'paid', 'partially_paid', 'void'),
    'query.startAt': DATA,
    'query.endAt': DATA,
    'query.contactId': TIPO,
    'query.paymentMode': enumera('live', 'test'),
  },
  'get-invoice': { 'path.invoiceId': TIPO },
  'search-conversation': {
    'query.status': enumera('all', 'read', 'unread', 'starred', 'recents'),
    'query.lastMessageType': CANALE,
    'query.lastMessageDirection': VERSO,
    'query.contactId': TIPO,
    'query.assignedTo': TIPO,
    'query.query': TIPO,
    'query.sort': enumera('asc', 'desc'),
    'query.sortBy': enumera('last_message_date', 'last_manual_message_date'),
    'query.limit': LIMITE,
    'query.startAfterDate': MILLISECONDI,
  },
  'get-conversation': { 'path.conversationId': TIPO },
  'get-messages': {
    'path.conversationId': TIPO,
    'query.limit': LIMITE,
    'query.lastMessageId': TIPO,
    'query.type': CANALE,
  },
  'get-message': { 'path.id': TIPO },
  'get-email-by-id': { 'path.id': TIPO },
  'get-post': { 'path.id': TIPO },
};

/** Il motivo per cui un valore non va, con le parole di GHL, o null. */
function difetto(nome, { type, enum: valori, pattern, description, minimum, maximum }, v) {
  if (valori && !valori.includes(v))
    return `${nome} must be one of the following values: ${valori.join(', ')}`;
  if (type === 'array' && !Array.isArray(v)) return `${nome} must be an array`;
  if (pattern && !new RegExp(pattern).test(String(v)))
    return `${nome} must be a date in ${description} format`;
  if (type !== 'integer') return null;
  const n = Number(v);
  if (!Number.isInteger(n)) return `${nome} must be an integer number`;
  if (n < minimum) return `${nome} must not be less than ${minimum}`;
  return n > maximum ? `${nome} must not be greater than ${maximum}` : null;
}

/** Come GHL: un parametro sconosciuto o con un valore sbagliato è un 422, un'altra Location un 403. */
export function controllaParametri(operationId, p, campi = CAMPI_PERSONE[operationId]) {
  if (!campi) return;
  const location = ['locationId', 'location_id', 'altId'];
  for (const [parti, valori] of [
    [['path', 'query'], p.query],
    [['body'], p.body],
  ])
    for (const [nome, v] of Object.entries(valori)) {
      if (location.includes(nome)) {
        if (v !== LOCATION) throw new Errore(403, 'The token does not have access to this location.');
        continue;
      }
      if (nome === 'altType' && v === 'location') continue;
      const schema = parti.map((parte) => campi[`${parte}.${nome}`]).find(Boolean);
      const motivo = schema ? difetto(nome, schema, v) : `property ${nome} should not exist`;
      if (motivo) throw new Errore(422, motivo);
    }
}

/** Stesso formato di `LETTURE` in `connettori-ghl.mjs`; il quinto elemento è il metodo, se non è GET. */
export const LETTURE_PERSONE = {
  'count-contacts': [
    'contacts',
    'Count the contacts that match the filters.',
    [],
    (d, p) => ({ count: cercaContatti(d, p.body).length }),
    'POST',
  ],
  'search-contacts-advanced': [
    'contacts',
    'Search contacts with filters, sort and pages. total counts every match.',
    ['body.pageLimit'],
    (d, { body }) => {
      const trovati = ordinati(cercaContatti(d, body), body.sort);
      const limite = Number(body.pageLimit);
      const salto = body.searchAfter
        ? dopo(trovati, body.searchAfter.at(-1), 'Contact')
        : (Number(body.page ?? 1) - 1) * limite;
      const contacts = trovati.slice(salto, salto + limite).map((c) => {
        const intera = { ...scheda(d, c), searchAfter: [Date.parse(c.dateAdded), c.id] };
        if (!body.projection) return intera;
        const scelti = ['id', 'searchAfter', ...body.projection];
        return Object.fromEntries(Object.entries(intera).filter(([k]) => scelti.includes(k)));
      });
      return { contacts, total: trovati.length, hasMore: salto + contacts.length < trovati.length };
    },
    'POST',
  ],
  'get-contact': [
    'contacts',
    'One contact: consents, DND, tags, source, custom fields.',
    ['path.contactId'],
    (d, p) => ({ contact: scheda(d, uno(d.contacts, p.path.contactId, 'Contact')) }),
  ],
  'get-appointments-for-contact': [
    'contacts',
    'Appointments of one contact.',
    ['path.contactId'],
    (d, p) => {
      const { id } = uno(d.contacts, p.path.contactId, 'Contact');
      return { events: d.events.filter((e) => e.contactId === id) };
    },
  ],
  'search-opportunity': [
    'opportunities',
    'Search opportunities by pipeline, stage, status and creation date. The total is meta.total.',
    [],
    (d, { query: q }) => {
      if (q.pipelineId) uno(d.pipelines, q.pipelineId, 'Pipeline');
      if (q.pipelineStageId) {
        const fasi = d.pipelines.flatMap((x) => x.stages);
        uno(fasi, q.pipelineStageId, 'Pipeline stage');
      }
      const trovate = recenti(d.opportunities, 'createdAt').filter(
        (o) =>
          (!q.status || q.status === 'all' || o.status === q.status) &&
          uguali(o, q, ['pipelineId', 'pipelineStageId', 'contactId', 'assignedTo']) &&
          traGiorni(o.createdAt, daUsa(q.date), daUsa(q.endDate)),
      );
      const limite = Number(q.limit ?? 20);
      const pagina = Number(q.page ?? 1);
      const salto = q.startAfterId ? dopo(trovate, q.startAfterId, 'Opportunity') : (pagina - 1) * limite;
      const opportunities = trovate.slice(salto, salto + limite);
      const ultima = opportunities.at(-1);
      return {
        opportunities,
        meta: {
          total: trovate.length,
          currentPage: pagina,
          nextPage: salto + opportunities.length < trovate.length ? pagina + 1 : null,
          prevPage: pagina > 1 ? pagina - 1 : null,
          ...(ultima ? { startAfter: Date.parse(ultima.createdAt), startAfterId: ultima.id } : {}),
        },
        aggregations: {},
      };
    },
  ],
  'get-opportunity': [
    'opportunities',
    'One opportunity.',
    ['path.id'],
    (d, p) => ({ opportunity: uno(d.opportunities, p.path.id, 'Opportunity') }),
  ],
  'get-calendar-events': [
    'calendars',
    'Appointments between startTime and endTime (milliseconds) of a calendar, group or user.',
    ['query.startTime', 'query.endTime'],
    (d, { query: q }) => {
      if (!q.calendarId && !q.groupId && !q.userId)
        throw new Errore(422, 'Either of userId, groupId or calendarId is required');
      if (q.calendarId) uno(d.calendars, q.calendarId, 'Calendar');
      // l'account finto non ha gruppi di calendari
      if (q.groupId) throw new Errore(404, `Calendar group not found: ${q.groupId}`);
      const events = d.events.filter((e) => {
        const inizio = Date.parse(e.startTime);
        return (
          inizio >= Number(q.startTime) &&
          inizio <= Number(q.endTime) &&
          uguali(e, { calendarId: q.calendarId, assignedUserId: q.userId }, ['calendarId', 'assignedUserId'])
        );
      });
      return { events: recenti(events, 'startTime').reverse() };
    },
  ],
  'list-transactions': [
    'payments',
    'Payments of the location between startAt and endAt. The total is totalCount.',
    [],
    (d, { query: q }) => {
      const trovati = recenti(d.transactions, 'createdAt').filter(
        (t) =>
          t.liveMode === (q.paymentMode !== 'test') &&
          uguali(t, q, ['contactId', 'entityId', 'entitySourceType']) &&
          traGiorni(t.createdAt, q.startAt, q.endAt),
      );
      const salto = Number(q.offset ?? 0);
      return { data: trovati.slice(salto, salto + Number(q.limit ?? 20)), totalCount: trovati.length };
    },
  ],
  'invoices.list-invoices': [
    'invoices',
    'Invoices of the location, most recent first. startAt and endAt are issue dates.',
    ['query.limit', 'query.offset'],
    (d, { query: q }) => {
      const trovate = recenti(d.invoices, 'issueDate').filter(
        (f) =>
          f.liveMode === (q.paymentMode !== 'test') &&
          (!q.status || f.status === q.status) &&
          (!q.contactId || f.contactDetails.id === q.contactId) &&
          (!q.startAt || f.issueDate >= q.startAt) &&
          (!q.endAt || f.issueDate <= q.endAt),
      );
      const salto = Number(q.offset);
      return { invoices: trovate.slice(salto, salto + Number(q.limit)), total: trovate.length };
    },
  ],
  'get-invoice': [
    'invoices',
    'One invoice.',
    ['path.invoiceId'],
    (d, p) => uno(d.invoices, p.path.invoiceId, 'Invoice'),
  ],
  'search-conversation': [
    'conversations',
    'Search conversations by status, channel and direction of the last message, most recent first.',
    [],
    (d, { query: q }) => {
      const stato = {
        read: (c) => c.unreadCount === 0,
        unread: (c) => c.unreadCount > 0,
        starred: (c) => c.starred,
      }[q.status];
      const trovate = recenti(d.conversations, 'dateUpdated').filter(
        (c) =>
          (stato?.(c) ?? true) &&
          uguali(c, q, ['contactId', 'assignedTo', 'lastMessageType', 'lastMessageDirection']) &&
          (!q.query || contiene([c.contactName, c.email, c.phone, c.lastMessageBody], q.query)),
      );
      const verso = q.sort === 'asc' ? -1 : 1;
      if (verso < 0) trovate.reverse();
      const conversations = trovate
        .filter((c) => !q.startAfterDate || (q.startAfterDate - c.lastMessageDate) * verso > 0)
        .slice(0, Number(q.limit ?? 20));
      return { conversations, total: trovate.length };
    },
  ],
  'get-conversation': [
    'conversations',
    'One conversation.',
    ['path.conversationId'],
    (d, p) => uno(d.conversations, p.path.conversationId, 'Conversation'),
  ],
  'get-messages': [
    'conversations',
    'Messages of a conversation, most recent first. The full text of an email is in get-email-by-id.',
    ['path.conversationId'],
    (d, { query: q }) => {
      const { id } = uno(d.conversations, q.conversationId, 'Conversation');
      const tutti = recenti(d.messages, 'dateAdded').filter(
        (m) => m.conversationId === id && uguali(m, { messageType: q.type }, ['messageType']),
      );
      const salto = q.lastMessageId ? dopo(tutti, q.lastMessageId, 'Message') : 0;
      const messages = tutti.slice(salto, salto + Number(q.limit ?? 20));
      return {
        messages: {
          lastMessageId: messages.at(-1)?.id ?? null,
          nextPage: salto + messages.length < tutti.length,
          messages,
        },
      };
    },
  ],
  'get-message': [
    'conversations',
    'One message.',
    ['path.id'],
    (d, p) => ({ message: uno(d.messages, p.path.id, 'Message') }),
  ],
  'get-email-by-id': [
    'conversations',
    'One email with its full body. The id is in meta.email.messageIds of the message.',
    ['path.id'],
    (d, p) => ({ emailMessage: uno(d.emails, p.path.id, 'Email message') }),
  ],
  'get-post': [
    'social-media-posting',
    'One post of the social planner: status, dates, link and error.',
    ['path.id'],
    (d, p) => ({
      success: true,
      statusCode: 200,
      message: 'Fetched Post',
      results: { post: uno([...postProgrammati(d), ...postCreati(d)], p.path.id, 'Post') },
    }),
  ],
};
