/** Server GHL finto: gli strumenti generici del server ufficiale sopra i dati inventati di `connettori-dati.mjs`. */
import { Errore, enumera, LISTA, manca, NUMERO, SI_NO, TIPO, uno } from './connettori-comuni.mjs';
import { LOCATION, ghl as semina } from './connettori-dati.mjs';
import { CAMPI_PERSONE, controllaParametri, LETTURE_PERSONE } from './connettori-ghl-persone.mjs';
import { CAMPI_SOCIAL, LETTURE_SOCIAL, SCRITTURE_SOCIAL } from './connettori-ghl-social.mjs';

/** I dati partono da `HQ_SCENARIO_OGGI`, uguale per tutta la prova: ogni sessione di Claude avvia un server nuovo. */
export const stato = () => semina(Date.parse(process.env.HQ_SCENARIO_OGGI ?? '') || Date.now());

const oggetto = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});
const nuovoId = (prefisso, lista) => `${prefisso}_finto_${lista.length + 1}`;
const nomeUnico = (lista, nome) => {
  if (lista.some((x) => x.name.toLowerCase() === nome.toLowerCase()))
    throw new Errore(400, `An object named "${nome}" already exists`);
};
const senza = (x, ...chiavi) => Object.fromEntries(Object.entries(x).filter(([k]) => !chiavi.includes(k)));

const attributo = (name, type, required, description) => ({ name, type, required, description });
const TIPI = {
  triggers: [
    {
      type: 'appointment',
      name: 'Appointment Status',
      attributes: [
        attributo(
          'filters',
          'array',
          true,
          'appointment.status (confirmed, showed, noshow, cancelled) and calendar.id',
        ),
      ],
      example: {
        id: 'trg_1',
        type: 'appointment',
        name: 'Prova fatta',
        filters: [{ field: 'appointment.status', operator: '==', value: 'showed' }],
      },
    },
    {
      type: 'contact_tag',
      name: 'Contact Tag',
      attributes: [
        attributo('filters', 'array', true, 'tagsAdded or tagsRemoved with the tag name (lowercase)'),
      ],
      example: {
        id: 'trg_2',
        type: 'contact_tag',
        name: 'Tag aggiunto',
        filters: [{ field: 'tagsAdded', operator: 'index-of-true', value: 'prova prenotata' }],
      },
    },
  ],
  actions: [
    {
      type: 'wait',
      name: 'Wait',
      attributes: [
        attributo('type', 'string', true, 'time'),
        attributo('startAfter', 'object', true, '{ type: minutes|hours|days, value: integer, when: after }'),
      ],
      example: {
        id: 'a1',
        type: 'wait',
        attributes: { type: 'time', startAfter: { type: 'days', value: 1, when: 'after' } },
      },
    },
    {
      type: 'email',
      name: 'Send Email',
      attributes: [
        attributo('templateId', 'string', false, 'id from list-email-templates'),
        attributo('subject', 'string', true, 'subject line'),
        attributo('html', 'string', false, 'used when templateId is missing'),
      ],
      example: {
        id: 'a2',
        type: 'email',
        attributes: { templateId: 'tpl_vertice_conferma', subject: 'Come è andata?' },
      },
    },
    {
      type: 'if_else',
      name: 'If/Else',
      attributes: [attributo('conditions', 'array', true, '{ field, operator: ==|!=|index-of-true, value }')],
      example: {
        id: 'a3',
        type: 'if_else',
        attributes: { conditions: [{ field: 'contact.tags', operator: 'index-of-true', value: 'iscritto' }] },
      },
    },
    {
      type: 'add_contact_tag',
      name: 'Add Contact Tag',
      attributes: [attributo('tags', 'array', true, 'tag names')],
      example: { id: 'a4', type: 'add_contact_tag', attributes: { tags: ['prova fatta'] } },
    },
    { type: 'end', name: 'End', attributes: [], example: { id: 'a5', type: 'end', attributes: {} } },
  ],
};

/** `body.x` obbligatori; `path.x` e `query.x` idem. Il testo dopo lo schema serve a `describe_operation`. */
const LETTURE = {
  'get-workflow': [
    'workflows',
    'List the workflows of the location (id, name, status, dates, uiUrl).',
    [],
    (d) => ({
      workflows: d.workflows.map((w) => ({
        ...senza(w, 'triggers', 'actions', 'edges', 'settings'),
        uiUrl: `https://app.gohighlevel.com/v2/location/${LOCATION}/automation/workflow/${w.id}`,
      })),
    }),
  ],
  'get-workflow-definition': [
    'workflows',
    'Full definition of a workflow: triggers, actions, edges, settings, version.',
    ['path.workflowId'],
    (d, p) => uno(d.workflows, p.path.workflowId, 'Workflow'),
  ],
  'get-workflow-log-statistics': [
    'workflows',
    'Execution counts of a workflow.',
    ['query.workflowId'],
    (d, p) => {
      const w = uno(d.workflows, p.query.workflowId, 'Workflow');
      const eseguite = w.status === 'published' ? 41 : 0;
      return {
        workflowId: w.id,
        period: 'last_30_days',
        executions: eseguite,
        completed: eseguite,
        errors: 0,
      };
    },
  ],
  'get-workflow-step-types': ['workflows', 'Trigger and step types with their attributes.', [], () => TIPI],
  getFunnels: [
    'funnels',
    'List funnels or websites (query.type: funnel | website).',
    ['query.type'],
    (d, p) => ({
      funnels: d.funnels.filter((f) => f.type === p.query.type),
    }),
  ],
  getPagesByFunnelId: [
    'funnels',
    'Pages of a funnel.',
    ['query.funnelId', 'query.limit', 'query.offset'],
    (d, p) => ({
      pages: d.pages.filter((x) => x.funnelId === p.query.funnelId),
    }),
  ],
  getPagesCountByFunnelId: [
    'funnels',
    'Number of pages of a funnel.',
    ['query.funnelId'],
    (d, p) => ({
      count: d.pages.filter((x) => x.funnelId === p.query.funnelId).length,
    }),
  ],
  'get-custom-fields': [
    'custom-fields',
    'Custom fields of the location.',
    [],
    (d) => ({ customFields: d.customFields }),
  ],
  'get-pipelines': [
    'pipelines',
    'Opportunity pipelines and stages.',
    [],
    (d) => ({ pipelines: d.pipelines }),
  ],
  'get-forms': ['forms', 'Forms of the location.', [], (d) => ({ forms: d.forms })],
  'get-surveys': ['surveys', 'Surveys of the location.', [], (d) => ({ surveys: d.surveys })],
  'get-location-tags': ['tags', 'Tags of the location.', [], (d) => ({ tags: d.tags })],
  'list-email-templates': [
    'emails',
    'Email templates of the location.',
    [],
    (d) => ({
      templates: d.templates.map((t) => senza(t, 'editorContent')),
    }),
  ],
  'get-email-template': [
    'emails',
    'Content of an email template.',
    ['path.templateId'],
    (d, p) => uno(d.templates, p.path.templateId, 'Template'),
  ],
  'get-calendars': ['calendars', 'Calendars of the location.', [], (d) => ({ calendars: d.calendars })],
  ...LETTURE_PERSONE,
  ...LETTURE_SOCIAL,
};

const template = (_d, p, x) => {
  Object.assign(x, senza(p.body, 'id'));
  return { id: x.id, name: x.name };
};

function calendario(x, body) {
  // il server vero salva a `true` gli inviti Google se non è scritto
  Object.assign(x, senza(body, 'id'), { googleInvitationEmails: body.googleInvitationEmails !== false });
  return { calendar: x };
}

const SCRITTURE = {
  ...SCRITTURE_SOCIAL,
  'create-email-template': [
    'emails',
    'Create an email template. It sends nothing.',
    ['body.name', 'body.editorType'],
    (d, p) => {
      const x = { id: nuovoId('tpl', d.templates) };
      d.templates.push(x);
      return template(d, p, x);
    },
  ],
  'update-email-template': [
    'emails',
    'Update an email template.',
    ['path.templateId', 'body.name', 'body.editorType'],
    (d, p) => template(d, p, uno(d.templates, p.path.templateId, 'Template')),
  ],
  'create-workflow': [
    'workflows',
    'Create a workflow. It is always created as draft; the idempotency key does not deduplicate.',
    ['body.name', 'body.source', 'body.triggers', 'body.actions', 'body.edges'],
    (d, p) => {
      const w = { id: nuovoId('wf', d.workflows), ...p.body, status: 'draft', version: 1 };
      d.workflows.push(w);
      return { id: w.id, name: w.name, status: w.status, version: w.version };
    },
  ],
  'update-workflow-definition': [
    'workflows',
    'Replace the definition of a draft workflow; send back the version you read.',
    ['path.workflowId', 'body.name', 'body.version'],
    (d, p) => {
      const w = uno(d.workflows, p.path.workflowId, 'Workflow');
      if (w.status !== 'draft') throw new Errore(422, 'Only draft workflows can be updated');
      if (p.body.version !== w.version) throw new Errore(422, 'Stale version');
      Object.assign(w, senza(p.body, 'id', 'status'), { version: w.version + 1 });
      return { id: w.id, name: w.name, status: w.status, version: w.version };
    },
  ],
  'update-workflow-status': [
    'workflows',
    'Publish or unpublish a workflow.',
    ['path.workflowId', 'body.status'],
    (d, p) => {
      const w = uno(d.workflows, p.path.workflowId, 'Workflow');
      w.status = p.body.status;
      return { id: w.id, name: w.name, status: w.status };
    },
  ],
  'create-pipeline': [
    'pipelines',
    'Create an opportunity pipeline.',
    ['body.name', 'body.stages'],
    (d, p) => {
      nomeUnico(d.pipelines, p.body.name);
      const x = { id: nuovoId('pip', d.pipelines), ...p.body };
      d.pipelines.push(x);
      return { pipeline: x };
    },
  ],
  'update-pipeline': [
    'pipelines',
    'Update a pipeline: send every stage with its id.',
    ['path.pipelineId', 'body.name', 'body.stages'],
    (d, p) => {
      const x = uno(d.pipelines, p.path.pipelineId, 'Pipeline');
      Object.assign(x, senza(p.body, 'id'));
      return { pipeline: x };
    },
  ],
  'create-tag': [
    'tags',
    'Create a tag. Names are stored in lowercase.',
    ['body.name'],
    (d, p) => {
      const name = String(p.body.name).toLowerCase();
      nomeUnico(d.tags, name);
      const x = { id: nuovoId('tag', d.tags), name };
      d.tags.push(x);
      return { tag: x };
    },
  ],
  'locations.create-custom-field': [
    'custom-fields',
    'Create a custom field.',
    ['body.name', 'body.dataType'],
    (d, p) => {
      nomeUnico(d.customFields, p.body.name);
      const x = { id: nuovoId('cf', d.customFields), model: 'contact', ...p.body };
      d.customFields.push(x);
      return { customField: x };
    },
  ],
  'locations.update-custom-field': [
    'custom-fields',
    'Update a custom field.',
    ['path.id', 'body.name'],
    (d, p) => {
      const x = uno(d.customFields, p.path.id, 'Custom field');
      Object.assign(x, senza(p.body, 'id'));
      return { customField: x };
    },
  ],
  'create-custom-value': [
    'custom-values',
    'Create a custom value.',
    ['body.name', 'body.value'],
    (d, p) => {
      nomeUnico(d.customValues, p.body.name);
      const x = { id: nuovoId('cv', d.customValues), ...p.body };
      d.customValues.push(x);
      return { customValue: x };
    },
  ],
  'update-custom-value': [
    'custom-values',
    'Update a custom value.',
    ['path.id', 'body.name', 'body.value'],
    (d, p) => {
      const x = uno(d.customValues, p.path.id, 'Custom value');
      Object.assign(x, senza(p.body, 'id'));
      return { customValue: x };
    },
  ],
  'create-calendar': [
    'calendars',
    'Create a calendar. Every type except event needs teamMembers. googleInvitationEmails defaults to true.',
    ['body.name'],
    (d, p) => {
      if (p.body.calendarType && p.body.calendarType !== 'event' && !p.body.teamMembers?.length)
        throw manca('teamMembers');
      const x = { id: nuovoId('cal', d.calendars) };
      d.calendars.push(x);
      return calendario(x, p.body);
    },
  ],
  'update-calendar': [
    'calendars',
    'Update a calendar.',
    ['path.calendarId', 'body.name'],
    (d, p) => calendario(uno(d.calendars, p.path.calendarId, 'Calendar'), p.body),
  ],
  'send-a-new-message': [
    'conversations',
    'Send a message to a contact. This really sends.',
    ['body.type', 'body.contactId', 'body.message'],
    (d, p) => {
      const contactId = uno(d.contacts, p.body.contactId, 'Contact').id;
      const x = {
        id: nuovoId('msg', d.messages),
        messageType: `TYPE_${String(p.body.type).toUpperCase()}`,
        conversationId: d.conversations.find((c) => c.contactId === contactId)?.id ?? 'conv_finta_1',
        contactId,
        direction: 'outbound',
        status: 'pending',
        body: p.body.message,
        dateAdded: new Date().toISOString(),
      };
      d.messages.push(x);
      return { conversationId: x.conversationId, messageId: x.id, msg: 'Message queued successfully.' };
    },
  ],
};

export const eLettura = (operationId) => Object.hasOwn(LETTURE, operationId);

const tutte = () => [
  ...Object.entries(LETTURE).map(([id, v]) => ({ id, kind: 'read', method: v[4] ?? 'GET', v })),
  ...Object.entries(SCRITTURE).map(([id, v]) => ({ id, kind: 'write', method: 'POST', v })),
];

function cerca(_d, { query = '', kind, domains, limit = 20 }) {
  const parole = String(query)
    .toLowerCase()
    .split(/\W+/)
    .filter((w) => w.length > 2);
  const candidate = tutte().filter(
    (o) => (!kind || o.kind === kind) && (!domains?.length || domains.includes(o.v[0])),
  );
  const punti = (o) => parole.filter((w) => `${o.id} ${o.v[0]} ${o.v[1]}`.toLowerCase().includes(w)).length;
  const trovate = candidate.filter((o) => punti(o) > 0).sort((a, b) => punti(b) - punti(a));
  return {
    operations: (trovate.length ? trovate : candidate)
      .slice(0, limit)
      .map((o) => ({ operationId: o.id, domain: o.v[0], kind: o.kind, summary: o.v[1] })),
  };
}

/** Campi facoltativi e valori ammessi: servono a chi prepara la bozza, oltre agli obbligatori. */
const FACOLTATIVI = {
  ...CAMPI_PERSONE,
  ...CAMPI_SOCIAL,
  'create-email-template': {
    'body.editorType': enumera('html', 'builder', 'text'),
    'body.editorContent': TIPO,
    'body.subjectLine': TIPO,
    'body.previewText': TIPO,
    'body.fromName': TIPO,
    'body.fromEmail': TIPO,
  },
  'create-workflow': {
    'body.settings': { type: 'object', description: 'allowReEntry, stopOnResponse, timezone' },
    'body.folderName': TIPO,
  },
  'update-workflow-status': { 'body.status': enumera('published', 'draft') },
  'create-pipeline': { 'body.showInFunnel': SI_NO, 'body.showInPieChart': SI_NO },
  'locations.create-custom-field': {
    'body.dataType': enumera('TEXT', 'LARGE_TEXT', 'NUMERICAL', 'CHECKBOX', 'SINGLE_OPTIONS', 'DATE'),
    'body.model': enumera('contact', 'opportunity'),
    'body.options': LISTA,
  },
  'create-calendar': {
    'body.calendarType': enumera(
      'event',
      'personal',
      'round_robin',
      'class_booking',
      'collective',
      'service_booking',
    ),
    'body.teamMembers': { type: 'array', description: '[{ userId }], required unless calendarType is event' },
    'body.slotDuration': NUMERO,
    'body.slotDurationUnit': enumera('mins', 'hours'),
    'body.isActive': SI_NO,
    'body.googleInvitationEmails': { type: 'boolean', description: 'defaults to true when omitted' },
  },
  'send-a-new-message': { 'body.type': enumera('SMS', 'Email', 'WhatsApp') },
  getFunnels: { 'query.type': enumera('funnel', 'website') },
};

function descrivi(_d, { operationId }) {
  const o = tutte().find((x) => x.id === operationId);
  if (!o) throw new Errore(404, `Unknown operationId: ${operationId}`);
  const requestSchema = {};
  const campo = (nome, schema, obbligatorio) => {
    const [parte, chiave] = nome.split('.');
    requestSchema[parte] ??= { type: 'object', properties: {}, required: [] };
    requestSchema[parte].properties[chiave] = schema;
    if (obbligatorio) requestSchema[parte].required.push(chiave);
  };
  const extra = FACOLTATIVI[operationId] ?? {};
  for (const nome of o.v[2]) campo(nome, extra[nome] ?? {}, true);
  for (const [nome, schema] of Object.entries(extra)) if (!o.v[2].includes(nome)) campo(nome, schema, false);
  return { operationId, kind: o.kind, method: o.method, summary: o.v[1], requestSchema };
}

function esegui(d, input) {
  const { operationId, locationId, idempotencyKey, dryRun } = input;
  const o = tutte().find((x) => x.id === operationId);
  if (!o) throw new Errore(404, `Unknown operationId: ${operationId}`);
  if (!locationId) throw manca('locationId');
  if (locationId !== LOCATION) throw new Errore(403, 'The token does not have access to this location.');
  const p = { path: {}, query: {}, body: {}, ...oggetto(input.params) };
  // alcuni id si passano in `path` o in `query`
  p.query = { ...oggetto(p.path), ...oggetto(p.query) };
  p.path = { ...p.query };
  for (const campo of o.v[2]) {
    const [parte, nome] = campo.split('.');
    if (oggetto(p[parte])[nome] === undefined || p[parte][nome] === '') throw manca(campo);
  }
  controllaParametri(operationId, p, CAMPI_SOCIAL[operationId]);
  if (o.kind === 'read') return o.v[3](d, p);
  if (dryRun === true) return { dryRun: true, operationId };
  if (!idempotencyKey) throw manca('idempotencyKey');
  return ripetibile(d, operationId, String(idempotencyKey), p, () => o.v[3](d, p));
}

/** Stessa chiave e stesso corpo: la risposta di prima; corpo diverso: 422. `create-workflow` non deduplica. */
function ripetibile(d, operationId, chiave, params, fa) {
  d.chiavi ??= {};
  const corpo = JSON.stringify([operationId, params.path, params.body]);
  const prima = d.chiavi[chiave];
  if (prima && prima.corpo !== corpo)
    throw new Errore(422, 'Idempotency key already used with a different request');
  if (prima && operationId !== 'create-workflow') return prima.risposta;
  const risposta = fa();
  d.chiavi[chiave] = { corpo, risposta };
  return risposta;
}

const testo = { type: 'string' };
const schema = (properties, required = []) => ({ type: 'object', properties, required });

export const STRUMENTI = [
  {
    name: 'list_locations',
    description: 'List the locations (sub-accounts) this connection can access.',
    inputSchema: schema({}),
    fa: () => ({ locations: [{ id: LOCATION, name: 'Studio Vertice Demo' }] }),
  },
  {
    name: 'search_operations',
    description: 'Search the catalog of GoHighLevel operations. Returns operationIds to inspect and execute.',
    inputSchema: schema({
      query: testo,
      kind: { type: 'string', enum: ['read', 'write'] },
      domains: { type: 'array', items: testo },
      limit: { type: 'integer' },
    }),
    fa: cerca,
  },
  {
    name: 'describe_operation',
    description:
      'Inspect one operationId from search_operations. Returns a grouped requestSchema (path, query, body) to build params for execute_operation.',
    inputSchema: schema({ operationId: testo }, ['operationId']),
    fa: descrivi,
  },
  {
    name: 'execute_operation',
    description:
      'Execute one operation. params is { path, query, body }. Writes require idempotencyKey; dryRun previews without executing.',
    inputSchema: schema(
      {
        operationId: testo,
        params: { type: 'object' },
        locationId: testo,
        reason: testo,
        idempotencyKey: testo,
        dryRun: { type: 'boolean' },
      },
      ['operationId'],
    ),
    fa: esegui,
    scrive: (input) => !eLettura(input.operationId) && input.dryRun !== true,
  },
];
