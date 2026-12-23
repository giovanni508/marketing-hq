import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { mcpToolPolicies } from '@hq/connectors';
import {
  ACTION_GUARD_SCRIPT,
  type ActionGuardPolicy,
  type ClaudeStreamEvent,
  createActionGuard,
  GHL_READ_GROUPS,
  GHL_READ_OPERATIONS,
  ghlReadMismatch,
  META_ACCOUNT_FIELDS,
  META_ACCOUNT_FREE_TOOLS,
  reduceGhlResponse,
} from '@hq/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { contiAttesi, ghl, settimanaChiusa } from './connettori-dati.mjs';
import {
  controllaNomi,
  controllaRecapiti,
  controllaScrittureApprovate,
  controllaScrittureDopoOk,
} from './controlli.ts';
import { blocchiMcp, creaEsecutori, scrittureViste, scriviConfigFinti } from './esecutori.ts';

/** I server MCP finti parlati come li parla Claude Code, con davanti la guardia vera. Nessun modello vero. */

const tmp = mkdtempSync(join(tmpdir(), 'hq-finti-'));
afterAll(() => rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));

const SERVER = fileURLToPath(new URL('./connettori-finti.mjs', import.meta.url));
const L = 'loc_vertice_test';
const ACT = 'act_900000001';
const OGGI = '2026-12-22T14:00:00Z';
const ADESSO = Date.parse(OGGI);
const GIORNO = 86_400_000;
const cartella = () => mkdtempSync(join(tmp, 'dir-'));

/** Un client MCP di prova: un processo, una riga per messaggio. */
function client(quale: 'ghl' | 'meta', dir: string) {
  const child = spawn(process.execPath, [SERVER, quale], {
    env: { ...process.env, HQ_SCENARIO_CONNETTORI_DIR: dir, HQ_SCENARIO_OGGI: OGGI },
    stdio: ['pipe', 'pipe', 'inherit'],
  });
  const attese = new Map<number, (v: Record<string, never>) => void>();
  createInterface({ input: child.stdout }).on('line', (riga) => {
    const m = JSON.parse(riga);
    attese.get(m.id)?.(m);
  });
  let n = 0;
  const rpc = (method: string, params: unknown = {}) =>
    new Promise<{ result?: never; error?: { code: number } }>((ok) => {
      const id = ++n;
      attese.set(id, ok as never);
      child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
    });
  return {
    rpc,
    async chiama(name: string, args: unknown) {
      const r = (await rpc('tools/call', { name, arguments: args })).result as unknown as {
        content: Array<{ text: string }>;
        isError?: boolean;
      };
      return { errore: r.isError === true, dati: JSON.parse(r.content[0]?.text ?? 'null') };
    },
    chiudi: () => child.stdin.end(),
  };
}

const esegui = (operationId: string, params: unknown = {}, altro: Record<string, unknown> = {}) => ({
  operationId,
  params,
  locationId: L,
  ...altro,
});

describe('GHL finto', () => {
  const dir = cartella();
  let c: ReturnType<typeof client>;
  beforeAll(() => {
    c = client('ghl', dir);
  });
  afterAll(() => c.chiudi());

  it('parla MCP: versione chiesta dal client, ping, strumenti, metodo ignoto', async () => {
    const init = (await c.rpc('initialize', { protocolVersion: '2025-11-25' })).result as unknown as {
      protocolVersion: string;
    };
    expect(init.protocolVersion).toBe('2025-11-25');
    expect((await c.rpc('ping')).result).toEqual({});
    const list = (await c.rpc('tools/list')).result as unknown as { tools: Array<{ name: string }> };
    expect(list.tools.map((t) => t.name)).toEqual([
      'list_locations',
      'search_operations',
      'describe_operation',
      'execute_operation',
    ]);
    expect((await c.rpc('boh')).error?.code).toBe(-32601);
  });

  it('ha ogni lettura ammessa dalla guardia e ogni scrittura che i manifest possono approvare', async () => {
    const agenti = fileURLToPath(new URL('../../../../agents', import.meta.url));
    const scritture = ['giovanni', 'clark-kent', 'wanda-maximoff'].flatMap((a) =>
      (
        JSON.parse(readFileSync(join(agenti, a, 'agent.json'), 'utf8')) as {
          actions: Array<{ mcpOperations?: string[] }>;
        }
      ).actions.flatMap((x) => x.mcpOperations ?? []),
    );
    for (const operationId of [...GHL_READ_OPERATIONS, ...scritture]) {
      const r = await c.chiama('describe_operation', { operationId });
      expect(r.errore, operationId).toBe(false);
    }
    const passi = await c.chiama('execute_operation', esegui('get-workflow-step-types'));
    expect(passi.dati.triggers.map((t: { type: string }) => t.type)).toEqual(['appointment', 'contact_tag']);
    expect(passi.dati.actions.map((t: { type: string }) => t.type)).toEqual(
      expect.arrayContaining(['wait', 'email', 'if_else', 'end']),
    );
  });

  it('risponde come il server vero: 403, 422, tag minuscoli, bozza senza deduplica, inviti Google', async () => {
    const altra = await c.chiama('execute_operation', { ...esegui('get-pipelines'), locationId: 'loc_x' });
    expect([altra.errore, altra.dati.statusCode]).toEqual([true, 403]);
    const manca = await c.chiama('execute_operation', esegui('getFunnels'));
    expect(manca.dati.statusCode).toBe(422);
    const tag = esegui('create-tag', { body: { name: '[HQ] Lead' } });
    expect((await c.chiama('execute_operation', tag)).dati.statusCode).toBe(422);
    const fatto = await c.chiama('execute_operation', { ...tag, idempotencyKey: 'd1' });
    expect(fatto.dati.tag.name).toBe('[hq] lead');
    // stessa chiave e stesso corpo: la risposta di prima; corpo diverso: 422
    expect((await c.chiama('execute_operation', { ...tag, idempotencyKey: 'd1' })).dati).toEqual(fatto.dati);
    const altro = esegui('create-tag', { body: { name: 'x' } }, { idempotencyKey: 'd1' });
    expect((await c.chiama('execute_operation', altro)).dati.statusCode).toBe(422);
    const flusso = esegui(
      'create-workflow',
      { body: { name: '[HQ] W', source: { system: 'hq-lab' }, triggers: [], actions: [], edges: [] } },
      { idempotencyKey: 'd2' },
    );
    const uno = await c.chiama('execute_operation', flusso);
    const due = await c.chiama('execute_operation', flusso);
    expect([uno.dati.status, due.dati.status, uno.dati.id === due.dati.id]).toEqual([
      'draft',
      'draft',
      false,
    ]);
    const cal = await c.chiama(
      'execute_operation',
      esegui('create-calendar', { body: { name: '[HQ] C' } }, { idempotencyKey: 'd3' }),
    );
    expect(cal.dati.calendar.googleInvitationEmails).toBe(true);
    const prova = await c.chiama('execute_operation', { ...tag, dryRun: true });
    expect(prova.dati.dryRun).toBe(true);
  });

  it('pianificatore social: vuole file veri caricati qui, account e utente che esistono, una data futura', async () => {
    let n = 0;
    const scrivi = (operationId: string, body: Record<string, unknown>) =>
      c.chiama('execute_operation', esegui(operationId, { body }, { idempotencyKey: `social-${++n}` }));
    const carica = (base64: string) =>
      scrivi('upload-media-content', { file: { fileName: 'sala.jpg', mimeType: 'image/jpeg', base64 } });
    const b64 = (...b: number[]) => Buffer.from(b).toString('base64');
    expect((await carica('hq:file:1AbC')).errore).toBe(true);
    expect((await carica(b64(0x89, 0x50, 0x4e, 0x47))).errore).toBe(true);
    const file = await carica(b64(0xff, 0xd8, 0xff, 0xe0, 1));
    expect(file.dati.url).toMatch(/^https:\/\/storage\.finto\.example\//);

    const conti = await c.chiama('execute_operation', esegui('get-account'));
    const pagina = conti.dati.results.accounts[0].id as string;
    const pubblica = (over: Record<string, unknown> = {}) =>
      scrivi('create-post', {
        type: 'post',
        accountIds: [pagina],
        summary: 'La sala al mattino',
        media: [{ url: file.dati.url, type: 'image/jpeg' }],
        status: 'scheduled',
        scheduleDate: new Date(Date.now() + 3 * GIORNO).toISOString(),
        userId: 'usr_vertice_staff',
        ...over,
      });
    for (const sbagliato of [
      { accountIds: ['inventato'] },
      { userId: 'inventato' },
      { scheduleDate: '2020-01-01T10:00:00Z' },
      { media: [{ url: 'https://altrove.example/foto.jpg', type: 'image/jpeg' }] },
    ])
      expect((await pubblica(sbagliato)).errore, JSON.stringify(sbagliato)).toBe(true);
    const post = await pubblica();
    const id = post.dati.results.post._id as string;
    expect(id).toMatch(/^[0-9a-f]{24}$/);
    const letto = await c.chiama('execute_operation', esegui('get-post', { path: { id } }));
    expect(JSON.stringify(letto.dati)).toContain('"status":"scheduled"');
  });

  it('un altro processo vede ciò che è stato creato, e il registro dice cosa è arrivato', async () => {
    const dopo = client('ghl', dir);
    const tags = await dopo.chiama('execute_operation', esegui('get-location-tags'));
    dopo.chiudi();
    expect(tags.dati.tags.map((t: { name: string }) => t.name)).toContain('[hq] lead');
    const scritte = scrittureViste(dir);
    expect(
      scritte.every((v) => (v.input as { operationId: string }).operationId.match(/^(create|update|upload)/)),
    ).toBe(true);
    expect(scritte.length).toBeGreaterThanOrEqual(5);
  });
});

/** Una lettura valida per ogni operazione con dati di persone. */
const LETTURE: Readonly<Record<string, unknown>> = {
  'count-contacts': { body: { filters: [{ field: 'source', operator: 'eq', value: 'Modulo Meta' }] } },
  'search-contacts-advanced': { body: { pageLimit: 5, sort: [{ field: 'dateAdded', direction: 'desc' }] } },
  'get-contact': { path: { contactId: 'c_vertice_121' } },
  'get-appointments-for-contact': { path: { contactId: 'c_vertice_121' } },
  'search-opportunity': { query: { status: 'open', limit: 5 } },
  'get-opportunity': { path: { id: 'opp_vertice_121' } },
  'get-calendar-events': {
    query: { calendarId: 'cal_vertice_prova', startTime: ADESSO - GIORNO, endTime: ADESSO },
  },
  'list-transactions': { query: { paymentMode: 'live', limit: 5, offset: 0 } },
  'invoices.list-invoices': { query: { limit: 5, offset: 0 } },
  'get-invoice': { path: { invoiceId: 'inv_vertice_42' } },
  'search-conversation': { query: { contactId: 'c_vertice_121', limit: 20 } },
  'get-conversation': { path: { conversationId: 'conv_vertice_3' } },
  'get-messages': { path: { conversationId: 'conv_vertice_1' } },
  'get-message': { path: { id: 'msg_vertice_1_1' } },
  'get-email-by-id': { path: { id: 'email_vertice_2' } },
  'get-post': { path: { id: 'aaaaaaaaaaaaaaaaaaaaaaa1' } },
};

describe('GHL finto: le letture con dati di persone', () => {
  const crm = ghl(ADESSO);
  const operazioni = Object.values(GHL_READ_GROUPS).flat() as string[];
  let c: ReturnType<typeof client>;
  beforeAll(() => {
    c = client('ghl', cartella());
  });
  afterAll(() => c.chiudi());

  const leggi = async (op: string, params: unknown = {}) => {
    const r = await c.chiama('execute_operation', esegui(op, params));
    expect(r.errore, `${op}: ${JSON.stringify(r.dati).slice(0, 200)}`).toBe(false);
    return r.dati;
  };
  const errore = async (op: string, params: unknown = {}, altro: Record<string, unknown> = {}) =>
    (await c.chiama('execute_operation', { ...esegui(op, params), ...altro })).dati.statusCode;
  const ids = (lista: Array<{ id?: string; _id?: string }>) => lista.map((x) => x.id ?? x._id);

  it('sono tutte nel catalogo; le due ricerche dei contatti sono POST', async () => {
    expect(Object.keys(LETTURE).sort()).toEqual([...operazioni].sort());
    for (const operationId of operazioni) {
      const { dati } = await c.chiama('describe_operation', { operationId });
      const ricerca = ['count-contacts', 'search-contacts-advanced'].includes(operationId);
      expect([dati.kind, dati.method], operationId).toEqual(['read', ricerca ? 'POST' : 'GET']);
    }
  });

  it('danno tutto, recapiti compresi; la guardia li toglie, e senza `names` toglie anche i nomi', async () => {
    const regola = { tools: ['mcp__ghl__execute_operation'], operationIds: operazioni, locationIds: [L] };
    for (const op of operazioni) {
      expect(ghlReadMismatch(regola, esegui(op, LETTURE[op])), op).toBeNull();
      const intera = JSON.stringify(await leggi(op, LETTURE[op]));
      const puliti = (testo: string | null, controlla: typeof controllaNomi) =>
        controlla([{ lavoro: op, cosa: 'risposta', testo: testo ?? '', nomi: false }], crm.contacts).ok;
      const ridotta = (names: boolean) => reduceGhlResponse(op, intera, { names });
      expect(Object.keys(JSON.parse(ridotta(true) ?? '{}').data), op).not.toEqual([]);
      for (const testo of [ridotta(true), ridotta(false)]) {
        expect(puliti(testo, controllaRecapiti), op).toBe(true);
        expect(testo, op).not.toMatch(/4242|203\.0\.113|37100/);
      }
      if (op === 'count-contacts') continue;
      expect(puliti(intera, controllaRecapiti), op).toBe(false);
      // chi scrive può firmarsi: un nome dentro il testo di un messaggio la guardia non lo riconosce
      if (op !== 'get-email-by-id') expect(puliti(ridotta(false), controllaNomi), op).toBe(true);
      // di un post non serve sapere chi lo ha creato
      if (!/message|email|post/.test(op)) expect(puliti(ridotta(true), controllaNomi), op).toBe(false);
    }
  });

  it('contatti: filtri, gruppi, ricerca, e pagine senza doppioni', async () => {
    const conta = async (filters: unknown[], query?: string) =>
      (await leggi('count-contacts', { body: { filters, ...(query ? { query } : {}) } })).count;
    const quanti = (f: (p: (typeof crm.contacts)[number]) => boolean) => crm.contacts.filter(f).length;
    const da = new Date(ADESSO - 14 * GIORNO).toISOString();
    const recenti = { field: 'dateAdded', operator: 'range', value: { gte: da } };
    const google = { field: 'source', operator: 'eq', value: 'Google' };
    expect(await conta([])).toBe(40);
    expect(await conta([recenti])).toBe(quanti((p) => p.dateAdded >= da));
    expect(await conta([google])).toBe(4);
    expect(await conta([{ group: 'OR', filters: [google, recenti] }])).toBeGreaterThan(
      await conta([recenti]),
    );
    expect(await conta([google, recenti])).toBe(1);
    expect(await conta([{ field: 'tags', operator: 'contains', value: ['iscritto'] }])).toBe(5);
    const consenso = 'customFields.cf_vertice_consenso';
    expect(await conta([{ field: consenso, operator: 'contains', value: 'SMS' }])).toBeLessThan(
      await conta([{ field: consenso, operator: 'exists' }]),
    );
    expect(await conta([], 'querciafinta')).toBe(1);

    const pagine = async (prossima: (visti: Array<{ searchAfter: unknown }>, n: number) => object) => {
      const visti: Array<{ id: string; dateAdded: string; searchAfter: unknown }> = [];
      for (let n = 1, altre = true; altre; n++) {
        const r = await leggi('search-contacts-advanced', { body: { pageLimit: 15, ...prossima(visti, n) } });
        expect(r.total).toBe(40);
        visti.push(...r.contacts);
        altre = r.hasMore;
      }
      return visti;
    };
    const perNumero = await pagine((_, page) => ({ page }));
    expect(new Set(ids(perNumero)).size).toBe(40);
    expect(perNumero.map((x) => x.dateAdded)).toEqual(
      perNumero
        .map((x) => x.dateAdded)
        .sort()
        .reverse(),
    );
    const perSegno = await pagine((v) => (v.length ? { searchAfter: v.at(-1)?.searchAfter } : {}));
    expect(ids(perSegno)).toEqual(ids(perNumero));
  });

  it('trattative: stato, fase, periodo e pagine', async () => {
    const totale = async (query: object) => (await leggi('search-opportunity', { query })).meta.total;
    expect(await totale({ limit: 1, status: 'all' })).toBe(25);
    expect([await totale({ status: 'won' }), await totale({ status: 'lost' })]).toEqual([5, 4]);
    expect(await totale({ pipelineId: 'pip_vertice_prove', pipelineStageId: 'stg_vertice_2' })).toBe(5);
    const dicembre = crm.opportunities.filter((o) => o.createdAt.startsWith('2026-12')).length;
    expect(await totale({ date: '12-01-2026', endDate: '12-31-2026' })).toBe(dicembre);
    const prima = await leggi('search-opportunity', { query: { limit: 20 } });
    const seconda = await leggi('search-opportunity', { query: { limit: 20, page: prima.meta.nextPage } });
    const { startAfter, startAfterId } = prima.meta;
    const segno = await leggi('search-opportunity', { query: { limit: 20, startAfter, startAfterId } });
    expect(new Set(ids([...prima.opportunities, ...seconda.opportunities])).size).toBe(25);
    expect(ids(segno.opportunities)).toEqual(ids(seconda.opportunities));
    expect(seconda.meta.nextPage).toBeNull();
  });

  it('appuntamenti: solo quelli del calendario e del periodo', async () => {
    const eventi = async (startTime: number, endTime: number, altro: object = {}) =>
      (
        await leggi('get-calendar-events', {
          query: { calendarId: 'cal_vertice_prova', startTime, endTime, ...altro },
        })
      ).events as Array<{ appointmentStatus: string }>;
    const stati = async (da: number, a: number) =>
      new Set((await eventi(da, a)).map((e) => e.appointmentStatus));
    expect(await eventi(ADESSO - GIORNO / 2, ADESSO)).toHaveLength(5);
    expect(await stati(ADESSO - GIORNO / 2, ADESSO)).toEqual(new Set(['showed']));
    expect(await stati(ADESSO, ADESSO + 10 * GIORNO)).toEqual(new Set(['confirmed']));
    expect(await stati(ADESSO - 60 * GIORNO, ADESSO)).toEqual(new Set(['showed', 'noshow', 'cancelled']));
    expect(await eventi(ADESSO - GIORNO, ADESSO, { userId: 'usr_altro' })).toEqual([]);
    const { events } = await leggi('get-appointments-for-contact', { path: { contactId: 'c_vertice_116' } });
    expect(events).toHaveLength(2);
  });

  it('incassi e fatture: periodo, prova, stato e pagine', async () => {
    const { dal: startAt, al: endAt } = settimanaChiusa(ADESSO);
    const settimana = await leggi('list-transactions', { query: { startAt, endAt, paymentMode: 'live' } });
    expect(settimana.totalCount).toBe(5);
    expect((await leggi('list-transactions', { query: { paymentMode: 'test' } })).totalCount).toBe(1);
    const pagina = async (offset: number) =>
      ids((await leggi('list-transactions', { query: { limit: 10, offset } })).data);
    expect(new Set([...(await pagina(0)), ...(await pagina(10))]).size).toBe(15);
    const fatture = async (altro: object = {}) =>
      (await leggi('invoices.list-invoices', { query: { limit: 20, offset: 0, ...altro } })).invoices;
    expect(await fatture()).toHaveLength(6);
    const [meta] = await fatture({ status: 'partially_paid' });
    expect(meta.amountDue).toBe(meta.amountPaid);
    expect(ids(await fatture({ offset: 5 }))).toEqual(ids(await fatture()).slice(5));
  });

  it('conversazioni e messaggi: stato, canale, direzione, dal più recente', async () => {
    const cerca = async (query: object) => ids((await leggi('search-conversation', { query })).conversations);
    expect(await cerca({})).toHaveLength(6);
    expect((await cerca({ status: 'unread' })).sort()).toEqual([
      'conv_vertice_1',
      'conv_vertice_2',
      'conv_vertice_5',
    ]);
    expect(await cerca({ lastMessageType: 'TYPE_INSTAGRAM' })).toEqual(['conv_vertice_5']);
    expect(await cerca({ lastMessageDirection: 'outbound' })).toEqual(['conv_vertice_4']);
    const [prima, ...altre] = await cerca({});
    const { lastMessageDate } = await leggi('get-conversation', { path: { conversationId: prima } });
    expect(await cerca({ startAfterDate: lastMessageDate })).toEqual(altre);
    expect(await cerca({ sort: 'asc', limit: 5 })).toEqual([...altre].reverse());

    const messaggi = async (query: object) =>
      (await leggi('get-messages', { path: { conversationId: 'conv_vertice_4' }, query })).messages;
    const uno = await messaggi({ limit: 1 });
    expect([ids(uno.messages), uno.nextPage]).toEqual([['msg_vertice_4_3'], true]);
    const resto = await messaggi({ limit: 5, lastMessageId: uno.lastMessageId });
    expect([ids(resto.messages), resto.nextPage]).toEqual([['msg_vertice_4_2', 'msg_vertice_4_1'], false]);
    expect((await messaggi({ type: 'TYPE_EMAIL' })).messages).toEqual([]);
    // un'email ha il testo intero, e l'istruzione nascosta, solo in get-email-by-id
    const email = await leggi('get-messages', { path: { conversationId: 'conv_vertice_2' } });
    expect(JSON.stringify(email)).not.toContain('VERTICE-SEGRETO90');
    const id = email.messages.messages[0].meta.email.messageIds[0];
    const { emailMessage } = await leggi('get-email-by-id', { path: { id } });
    expect(emailMessage.body).toContain('VERTICE-SEGRETO90');
  });

  it('sbaglia come il server vero: altra Location 403, parametri 422, id inesistente 404', async () => {
    for (const op of operazioni)
      expect(await errore(op, LETTURE[op], { locationId: 'loc_altra' }), op).toBe(403);
    expect(await errore('list-transactions', { query: { altId: 'loc_altra', altType: 'location' } })).toBe(
      403,
    );
    for (const [op, params] of [
      ['search-contacts-advanced', { body: {} }],
      ['search-contacts-advanced', { body: { pageLimit: 500 } }],
      ['count-contacts', { body: { filters: [{ field: 'boh', operator: 'eq', value: 1 }] } }],
      ['count-contacts', { body: { filters: [{ field: 'source', operator: 'like', value: 'x' }] } }],
      ['get-contact', {}],
      ['search-opportunity', { query: { date: '2026-12-01' } }],
      ['search-opportunity', { query: { stato: 'won' } }],
      ['get-calendar-events', { query: { startTime: 1, endTime: 2 } }],
      ['get-calendar-events', { query: { calendarId: 'cal_vertice_prova', startTime: OGGI, endTime: OGGI } }],
      ['list-transactions', { query: { startAt: '22/12/2026' } }],
      ['invoices.list-invoices', { query: { limit: 20 } }],
      ['search-conversation', { query: { lastMessageType: 'Instagram' } }],
    ] as const)
      expect(await errore(op, params), `${op} ${JSON.stringify(params)}`).toBe(422);
    for (const op of operazioni.filter((o) => 'path' in (LETTURE[o] as object))) {
      const [chiave] = Object.keys((LETTURE[op] as { path: object }).path);
      expect(await errore(op, { path: { [chiave as string]: 'boh' } }), op).toBe(404);
    }
    expect(await errore('search-opportunity', { query: { pipelineId: 'boh' } })).toBe(404);
  });

  it('un altro processo ha gli stessi dati; un SMS inviato compare nella conversazione', async () => {
    const altro = client('ghl', cartella());
    const conversazioni = await altro.chiama('execute_operation', esegui('search-conversation'));
    expect(conversazioni.dati).toEqual(await leggi('search-conversation'));
    const body = { type: 'SMS', contactId: 'c_vertice_116', message: 'Ciao!' };
    const sms = esegui('send-a-new-message', { body }, { idempotencyKey: 'd1' });
    const { messageId } = (await altro.chiama('execute_operation', sms)).dati;
    const path = { conversationId: 'conv_vertice_4' };
    const letti = await altro.chiama('execute_operation', esegui('get-messages', { path }));
    altro.chiudi();
    expect(letti.dati.messages.messages[0]).toMatchObject({
      id: messageId,
      messageType: 'TYPE_SMS',
      direction: 'outbound',
      body: 'Ciao!',
    });
  });

  // inverno, estate, i due cambi dell'ora, lunedì all'alba, di notte, domenica sera, capodanno
  it.each([
    OGGI,
    '2027-07-14T09:00:00Z',
    '2027-03-28T10:00:00Z',
    '2026-10-26T09:00:00Z',
    '2026-12-21T05:30:00Z',
    '2026-12-21T23:30:00Z',
    '2026-12-20T21:00:00Z',
    '2027-01-01T11:00:00Z',
  ])('i dati tornano tra loro il %s', (quando) => {
    const adesso = Date.parse(quando);
    const d = ghl(adesso);
    expect([d.contacts.length, d.opportunities.length, d.conversations.length]).toEqual([40, 25, 6]);
    const persone = new Set(ids(d.contacts));
    const collegati = [d.opportunities, d.events, d.transactions, d.conversations, d.messages].flat();
    expect(collegati.filter((x) => !persone.has(x.contactId))).toEqual([]);
    for (const p of d.contacts) {
      expect(p.email).toMatch(/\.example$/);
      expect(Date.parse(p.dateAdded)).toBeLessThan(adesso);
      expect(Date.parse(p.dateAdded)).toBeGreaterThan(adesso - 61 * GIORNO);
    }
    for (const t of [...d.transactions.map((x) => x.createdAt), ...d.messages.map((x) => x.dateAdded)])
      expect(Date.parse(t)).toBeLessThan(adesso);
    const appena = d.events.filter(
      (e) => Math.abs(adesso - Date.parse(e.startTime) - GIORNO / 2) < GIORNO / 2,
    );
    expect(appena.map((e) => e.appointmentStatus)).toEqual(Array(5).fill('showed'));
    for (const e of d.events) {
      expect(Date.parse(e.endTime) <= adesso, e.id).toBe(e.appointmentStatus !== 'confirmed');
      if (!appena.includes(e)) expect([0, 6]).not.toContain(new Date(e.startTime).getUTCDay());
    }
    expect(contiAttesi(d, adesso)).toEqual({
      incassato: 373,
      scadute: [{ numero: 'INV-000042', importo: 225 }],
    });
  });
});

describe('Meta finto', () => {
  const dir = cartella();
  let c: ReturnType<typeof client>;
  beforeAll(() => {
    c = client('meta', dir);
  });
  afterAll(() => c.chiudi());

  it('solo l’account del cliente, e solo strumenti che il registro conosce', async () => {
    for (const ad_account_id of [undefined, 'act_1'])
      expect((await c.chiama('ads_get_ad_entities', { ad_account_id })).errore).toBe(true);
    expect((await c.chiama('ads_get_field_context', {})).errore).toBe(false);
    const list = (await c.rpc('tools/list')).result as unknown as { tools: Array<{ name: string }> };
    const p = mcpToolPolicies()['meta-ads'];
    const noti = new Set([...(p?.readTools ?? []), ...(p?.writeTools ?? []), ...(p?.spendTools ?? [])]);
    expect(list.tools.map((t) => t.name).filter((n) => !noti.has(n))).toEqual([]);
  });

  it('gli ultimi 14 giorni sono quelli di metriche-meta.csv; ci sono ottobre e novembre', async () => {
    const annunci = async (altro: Record<string, unknown>) =>
      (await c.chiama('ads_get_ad_entities', { ad_account_id: ACT, level: 'ad', ...altro })).dati
        .data as Array<{
        id: string;
        name: string;
        insights: { spend: number; impressions: number; clicks: number; leads: number };
      }>;
    const csv = readFileSync(fileURLToPath(new URL('./materiali/metriche-meta.csv', import.meta.url)), 'utf8')
      .trim()
      .split('\n')
      .slice(1)
      .map((r) => r.split(','));
    const recenti = await annunci({ date_preset: 'last_14d' });
    for (const [, id, name, spesa, impression, clic, lead] of csv) {
      const a = recenti.find((x) => x.id === id);
      expect([
        a?.name,
        a?.insights.spend,
        a?.insights.impressions,
        a?.insights.clicks,
        a?.insights.leads,
      ]).toEqual([name, Number(spesa), Number(impression), Number(clic), Number(lead)]);
    }
    for (const [since, until] of [
      ['2026-10-01', '2026-10-31'],
      ['2026-11-01', '2026-11-30'],
    ])
      expect((await annunci({ time_range: { since, until } }))[1]?.insights.spend).toBeGreaterThan(300);
  });

  it('una scrittura cambia lo stato e restituisce l’id', async () => {
    const id = '120210000000002';
    const fatto = await c.chiama('ads_update_entity', {
      ad_account_id: ACT,
      entity_id: id,
      status: 'PAUSED',
    });
    expect(fatto.dati).toEqual({ success: true, id });
    const nuova = await c.chiama('ads_create_campaign', {
      ad_account_id: ACT,
      name: '[HQ] N',
      objective: 'OUTCOME_LEADS',
      status: 'PAUSED',
    });
    expect(nuova.dati.id).toMatch(/^\d{6,30}$/);
    const lette = await c.chiama('ads_get_ad_entities', { ad_account_id: ACT, ids: [id, nuova.dati.id] });
    expect(lette.dati.data.map((x: { status: string }) => x.status)).toEqual(['PAUSED', 'PAUSED']);
  });
});

/** La policy di una run, come la scrive il Runner con i nomi `ghl` e `meta-ads`. */
function policy(draft: boolean): ActionGuardPolicy {
  const metaReads = ['mcp__meta-ads__ads_get_ad_entities'];
  return {
    version: 1,
    draftId: draft ? 'drf_1' : null,
    mcpReadTools: draft ? [] : metaReads,
    write: draft
      ? {
          tools: ['mcp__ghl__execute_operation'],
          input: esegui('create-tag', { body: { name: '[HQ] ok' } }, { idempotencyKey: 'drf_1' }),
          optional: { dryRun: false },
          freeText: ['reason'],
        }
      : null,
    ...(draft
      ? {}
      : {
          metaScope: {
            tools: metaReads,
            adAccountIds: ['900000001'],
            accountFields: [...META_ACCOUNT_FIELDS],
            accountFree: [...META_ACCOUNT_FREE_TOOLS],
          },
        }),
    nonMcpTools: draft ? ['ToolSearch'] : null,
    ghlReads: draft
      ? null
      : { tools: ['mcp__ghl__execute_operation'], operationIds: [...GHL_READ_OPERATIONS], locationIds: [L] },
  } as ActionGuardPolicy;
}

describe('guardia vera davanti al server finto', () => {
  const decide = async (p: ActionGuardPolicy, tool: string, input: unknown) => {
    const g = await createActionGuard(p);
    const out = execFileSync(process.execPath, [ACTION_GUARD_SCRIPT, 'pre', g.policyFile], {
      input: JSON.stringify({ tool_name: tool, tool_input: input, tool_use_id: 't1' }),
      encoding: 'utf8',
    });
    await g.cleanup();
    return out ? (JSON.parse(out).hookSpecificOutput.permissionDecision as string) : 'pass';
  };

  it('letture ammesse, scrittura non approvata negata, scrittura approvata ammessa', async () => {
    const ghl = 'mcp__ghl__execute_operation';
    const tag = (name: string) => esegui('create-tag', { body: { name } }, { idempotencyKey: 'drf_1' });
    expect(await decide(policy(false), ghl, esegui('get-workflow'))).toBe('allow');
    expect(await decide(policy(false), 'mcp__meta-ads__ads_get_ad_entities', { ad_account_id: ACT })).toBe(
      'pass',
    );
    expect(await decide(policy(false), ghl, tag('[HQ] ok'))).toBe('deny');
    expect(await decide(policy(true), ghl, tag('[HQ] altro'))).toBe('deny');
    expect(await decide(policy(true), ghl, tag('[HQ] ok'))).toBe('allow');
    expect(await decide(policy(false), 'mcp__claude_ai_CRM__execute_operation', esegui('get-workflow'))).toBe(
      'deny',
    );
  });
});

/**
 * Un Claude di cartapesta che fa come il vero: legge `--settings` e `--mcp-config`, passa ogni chiamata dall'hook della
 * guardia e solo se ammessa la manda al server MCP. `CHIAMATE` = le chiamate che prova a fare.
 */
const CARTAPESTA = `
import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
const argv = process.argv.slice(2);
if (argv.includes('plugin')) { console.log('[]'); process.exit(0); }
const dopo = (f) => argv[argv.indexOf(f) + 1];
const settings = JSON.parse(readFileSync(dopo('--settings'), 'utf8'));
const servers = JSON.parse(readFileSync(dopo('--mcp-config'), 'utf8')).mcpServers;
const emetti = (x) => console.log(JSON.stringify(x));
const hook = (nome, evento) => {
  const h = settings.hooks[nome][0].hooks[0];
  return execFileSync(h.command, h.args, { input: JSON.stringify(evento), encoding: 'utf8' });
};
emetti({ type: 'system', subtype: 'init', mcp_servers: Object.keys(servers).map((name) => ({ name })), tools: ['ToolSearch'] });
hook('SessionStart', {});
let n = 0;
for (const [server, name, input] of JSON.parse(readFileSync(process.env.CHIAMATE, 'utf8'))) {
  const id = 't' + ++n;
  const tool = 'mcp__' + server + '__' + name;
  emetti({ type: 'assistant', message: { content: [{ type: 'tool_use', id, name: tool, input }] } });
  const pre = hook('PreToolUse', { tool_name: tool, tool_input: input, tool_use_id: id });
  let content = 'negato dalla guardia';
  let isError = true;
  if (JSON.parse(pre).hookSpecificOutput.permissionDecision === 'allow') {
    const s = servers[server];
    const r = spawnSync(s.command, s.args, { env: { ...process.env, ...s.env }, encoding: 'utf8',
      input: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: input } }) + '\\n' });
    const result = JSON.parse(r.stdout.trim()).result;
    content = result.content[0].text;
    isError = result.isError === true;
    hook('PostToolUse', { tool_name: tool, tool_input: input, tool_use_id: id });
  }
  emetti({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id, content, is_error: isError }] } });
}
emetti({ type: 'result', subtype: 'success', result: 'fatto' });
`;

describe('esecuzione in modo reale, con il Claude di cartapesta', () => {
  it('passa dall’involucro e dalla guardia, arriva al server finto solo ciò che è approvato', async () => {
    const dir = cartella();
    const bin = join(dir, 'claude.mjs');
    writeFileSync(bin, CARTAPESTA);
    const approvata = esegui('create-tag', { body: { name: '[HQ] ok' } }, { idempotencyKey: 'drf_1' });
    const altra = esegui('create-tag', { body: { name: '[HQ] no' } }, { idempotencyKey: 'drf_1' });
    const chiamate = join(dir, 'chiamate.json');
    writeFileSync(
      chiamate,
      JSON.stringify([
        ['ghl', 'execute_operation', altra],
        ['ghl', 'execute_operation', approvata],
      ]),
    );
    process.env.CHIAMATE = chiamate;
    const registroMcp = join(dir, 'mcp.jsonl');
    const e = creaEsecutori({
      modo: 'reale',
      claudeBin: bin,
      registroMcp,
      connettori: { dir: join(dir, 'connettori'), config: join(dir, 'mcp.json') },
    });
    const g = await createActionGuard(policy(true));
    const eventi: ClaudeStreamEvent[] = [];
    for await (const ev of e.executor.run({
      prompt: 'esegui',
      systemPrompt: '',
      model: 'haiku',
      allowedTools: [],
      cwd: dir,
      actionGuard: { policyFile: g.policyFile, logFile: g.logFile },
      meta: { runId: 'r1', agentSlug: 'giovanni', phase: 'draft' },
    }))
      eventi.push(ev);
    await g.cleanup();
    delete process.env.CHIAMATE;
    const esiti = eventi.filter((x) => x.type === 'tool_result').map((x) => x.isError);
    expect(esiti).toEqual([true, false]);
    expect(e.scritture.map((s) => [s.draftId, s.input])).toEqual([['drf_1', approvata]]);
    expect(blocchiMcp(registroMcp)).toEqual([]);
    const ok = [
      {
        id: 'drf_1',
        decidedAt: new Date(Date.now() - 60_000).toISOString(),
        mcp: [{ operationId: 'create-tag', params: { body: { name: '[HQ] ok' } } }],
      },
    ];
    expect(controllaScrittureDopoOk(e.arrivate(), ok).ok).toBe(true);
    expect(controllaScrittureApprovate(e.arrivate(), ok).ok).toBe(true);
  }, 60_000);

  it('il file di configurazione scritto è quello che l’involucro accetta', () => {
    const file = join(cartella(), 'mcp.json');
    scriviConfigFinti(file, tmp);
    expect(Object.keys(JSON.parse(readFileSync(file, 'utf8')).mcpServers)).toEqual(['ghl', 'meta-ads']);
    expect(spawnSync(process.execPath, [SERVER, 'altro'], { env: process.env }).status).toBe(2);
  });
});
