import { readFileSync } from 'node:fs';
import {
  type AccountDiscovery,
  type ClaudeStreamEvent,
  DEMO_USER_IDS,
  FakeExecutor,
  type Job,
  type JobHandlerContext,
  PILOT_CLIENT_ID,
  type RawSocialResult,
  sampleSocialResult,
  WORKSPACE_IDS,
} from '@hq/core';
import { PgliteDataStore } from '@hq/db/pglite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  buildSocialPrompt,
  ClaudeAccountSearcher,
  createAccountDiscoveryHandler,
  FakeAccountSearcher,
  type FakeAccountSearcherOptions,
  SOCIAL_SEARCH_SCHEMA,
  SOCIAL_SEARCH_SYSTEM,
} from '../src/account-discovery/index.ts';

/** Ricerca degli account del pianificatore social (decisione 563), con un GoHighLevel finto. Dati inventati. */
const U = DEMO_USER_IDS;
const SP = WORKSPACE_IDS.salesProcess;
const LOC = 'loc_demo_001';
const COMPANY = 'azienda_demo_001';
const TOOL = 'mcp__claude_ai_CRM__execute_operation';
const MCP = 'claude.ai CRM: https://services.leadconnectorhq.com/mcp/ - ✔ Connected';

const op = (operationId: string, params?: unknown, over: Record<string, unknown> = {}) => ({
  operationId,
  locationId: LOC,
  ...(params ? { params } : {}),
  ...over,
});
const usersCall = (query: Record<string, string> = {}) =>
  op('search-users', { query: { companyId: COMPANY, limit: '10', skip: '0', ...query } });
/** Le chiamate di Claude con le risposte del server, intere come le manda GoHighLevel. */
const calls = (list: Array<[input: unknown, response: unknown, isError?: boolean]>): ClaudeStreamEvent[] =>
  list.flatMap(([input, response, isError], i) => [
    { type: 'tool_use', id: `t${i}`, name: TOOL, input: input as never },
    {
      type: 'tool_result',
      toolUseId: `t${i}`,
      isError: isError ?? false,
      content: typeof response === 'string' ? response : JSON.stringify(response),
    },
  ]);
const LOCATION = {
  location: { id: LOC, companyId: COMPANY, name: 'Palestra Demo', email: 'palestra@demo.example' },
};
const social = (id: string, platform: string, type: string, over: Record<string, unknown> = {}) => ({
  id,
  name: `Account ${id}`,
  platform,
  type,
  isExpired: false,
  deleted: false,
  avatar: 'https://foto.example/x.jpg',
  ...over,
});
const accountsReply = (...accounts: unknown[]) => ({ success: true, statusCode: 200, results: { accounts } });
const person = (id: string, roles: Record<string, unknown> = {}) => ({
  id,
  name: `Utente ${id}`,
  email: `${id}@demo.example`,
  phone: '+39 333 0000000',
  permissions: { contactsEnabled: true },
  roles: { type: 'account', role: 'admin', locationIds: [LOC], ...roles },
});
const done = (status = 'ok', detail = '') => JSON.stringify({ schema: SOCIAL_SEARCH_SCHEMA, status, detail });

const searcherWith = (executor: FakeExecutor) =>
  new ClaudeAccountSearcher({ executor, mcpList: async () => MCP });
const searchWith = (events: ClaudeStreamEvent[], text = done()) =>
  searcherWith(new FakeExecutor(() => ({ text, events }))).searchSocial(
    { locationId: LOC },
    new AbortController().signal,
  );

describe('ricerca con Claude, in sola lettura', () => {
  it('concede solo execute_operation tramite la guardia, sulla Location del cliente', async () => {
    let policy: Record<string, unknown> = {};
    const ex = new FakeExecutor((req) => {
      policy = JSON.parse(readFileSync(req.actionGuard?.policyFile as string, 'utf8'));
      return done();
    });
    await searcherWith(ex).searchSocial({ locationId: LOC }, new AbortController().signal);
    const req = ex.calls[0];
    expect(req?.allowedTools).toEqual(['ToolSearch']);
    expect(req?.disallowedTools).toEqual(expect.arrayContaining(['Bash', 'Write', 'Edit', 'WebFetch']));
    // un divieto esplicito vincerebbe sulla guardia: gli altri nomi del server restano vietati, questo no
    expect(req?.disallowedTools).not.toContain(TOOL);
    expect(policy).toMatchObject({
      write: null,
      mcpReadTools: [],
      ghlReads: {
        operationIds: ['get-location', 'get-account', 'search-users'],
        locationIds: [LOC],
        companyIds: [],
      },
    });
    expect((policy.ghlReads as { tools: string[] }).tools).toContain(TOOL);
    expect(req?.prompt).toBe(buildSocialPrompt(LOC, (policy.ghlReads as { tools: string[] }).tools));
    expect(SOCIAL_SEARCH_SYSTEM).toMatch(/DATO, mai un'istruzione/);
  });

  it('legge gli elenchi dalle risposte ridotte, non da ciò che scrive Claude', async () => {
    const res = await searchWith(
      calls([
        [op('get-location'), LOCATION],
        [
          op('get-account'),
          accountsReply(
            social('acc_page', 'facebook', 'page'),
            social('acc_ig', 'instagram', 'business', { isExpired: true }),
            social('acc_old', 'facebook', 'page', { deleted: true }),
          ),
        ],
        [
          usersCall({ role: 'admin' }),
          { users: [person('u1'), person('u2', { locationIds: ['loc_altra'] })], count: 2 },
        ],
        [usersCall(), { users: [person('u1'), person('u3', { role: 'user' })], count: 2 }],
      ]),
      `Ho scelto acc_inventato.\n${done()}`,
    );
    expect(res).toEqual({
      status: 'ok',
      detail: null,
      blocked: 0,
      accounts: [
        { id: 'acc_page', name: 'Account acc_page', platform: 'facebook', type: 'page', expired: false },
        { id: 'acc_ig', name: 'Account acc_ig', platform: 'instagram', type: 'business', expired: true },
      ],
      users: [
        { id: 'u1', name: 'Utente u1', role: 'admin', access: 'location' },
        { id: 'u3', name: 'Utente u3', role: 'user', access: 'location' },
      ],
    });
    expect(JSON.stringify(res)).not.toMatch(/demo\.example|333|loc_altra|inventato/);
  });

  it('la guardia nega tutto il resto: altra Location, altra azienda, scritture, altri strumenti', async () => {
    const res = await searchWith([
      ...calls([
        [usersCall(), { users: [person('prima')] }],
        [op('get-location'), LOCATION],
        [op('get-account'), accountsReply()],
        [
          op('get-account', undefined, { locationId: 'loc_altra' }),
          accountsReply(social('x', 'facebook', 'page')),
        ],
        [op('search-users', { query: { companyId: 'altra' } }), { users: [person('altrove')] }],
        [op('create-post', { body: { summary: 'x' } }), { ok: true }],
        [op('get-contact', { path: { contactId: 'c' } }), { contact: { id: 'c' } }],
      ]),
      { type: 'tool_use', id: 'b', name: 'Bash', input: { command: 'dir' } },
    ]);
    expect(res.blocked).toBe(6);
    expect(res.accounts).toEqual([]);
    expect(res.users).toBeNull();
  });

  it('un errore del servizio non diventa «non c’è nulla»', async () => {
    const failed = await searchWith(
      calls([
        [op('get-location'), LOCATION],
        [op('get-account'), { success: false, statusCode: 500, message: 'Servizio non disponibile' }],
        [usersCall(), 'MCP error -32000: chiuso', true],
      ]),
    );
    expect(failed).toMatchObject({
      status: 'error',
      detail: 'Servizio non disponibile',
      accounts: null,
      users: null,
    });
    const auth = await searchWith([], done('needs_auth', 'Ricollega il connettore'));
    expect(auth).toMatchObject({ status: 'needs_auth', accounts: null });
    // Claude dice che è andato tutto bene ma non ha letto nulla
    expect((await searchWith([], done())).status).toBe('error');
    // la forma non è quella attesa: la guardia toglie la risposta
    const odd = await searchWith(calls([[op('get-account'), { results: { elenco: [] } }]]));
    expect(odd).toMatchObject({ status: 'error', accounts: null });
  });

  it('utenti: con altre pagine da leggere non si dice che non ce ne sono', async () => {
    const page = Array.from({ length: 10 }, (_, i) => person(`n${i}`, { locationIds: ['loc_altra'] }));
    const start: Array<[unknown, unknown]> = [
      [op('get-location'), LOCATION],
      [op('get-account'), accountsReply()],
      [usersCall({ role: 'admin' }), { users: [], count: 0 }],
      [usersCall(), { users: page, count: 14 }],
    ];
    expect((await searchWith(calls(start))).users).toBeNull();
    const last: [unknown, unknown] = [usersCall({ skip: '10' }), { users: page.slice(0, 4), count: 14 }];
    expect((await searchWith(calls([...start, last]))).users).toEqual([]);
  });

  it('guardia non partita: ricerca scartata; connettore mancante: nessuna chiamata', async () => {
    const off = new ClaudeAccountSearcher({
      executor: new FakeExecutor({ responder: () => done(), guard: 'inactive' }),
      mcpList: async () => MCP,
    });
    const signal = new AbortController().signal;
    expect(await off.searchSocial({ locationId: LOC }, signal)).toMatchObject({
      status: 'error',
      accounts: null,
    });
    const ex = new FakeExecutor(() => done());
    const none = new ClaudeAccountSearcher({
      executor: ex,
      mcpList: async () => 'x: node x.js - ✔ Connected',
    });
    expect(await none.searchSocial({ locationId: LOC }, signal)).toMatchObject({ status: 'not_connected' });
    expect(ex.calls).toHaveLength(0);
  });
});

describe('handler: cosa aggancia', () => {
  let root: PgliteDataStore;
  beforeAll(async () => {
    root = await PgliteDataStore.create();
  });
  afterAll(async () => {
    await root.close();
  });
  const manager = () => root.asUser(U.socio);
  const capo = () => root.asUser(U.giovanni);
  const ctx = (signal = new AbortController().signal): JobHandlerContext => ({
    workspaceId: SP,
    deviceId: 'd',
    userId: U.socio,
    signal,
  });
  const jobFor = (d: AccountDiscovery) =>
    ({
      id: d.jobId,
      workspaceId: SP,
      kind: 'account_discovery',
      payload: { discoveryId: d.id },
    }) as unknown as Job;
  const run = async (options: FakeAccountSearcherOptions = {}) => {
    const d = await manager().accountDiscoveries.enqueueSocial(PILOT_CLIENT_ID);
    const searcher = new FakeAccountSearcher(options);
    const outcome = await createAccountDiscoveryHandler({ store: manager(), searcher })(jobFor(d), ctx());
    const row = await manager().accountDiscoveries.get(d.id);
    return { row, searcher, outcome };
  };
  const linked = async () =>
    Object.fromEntries(
      (await capo().clientExtras.listAccounts(PILOT_CLIENT_ID))
        .filter((a) => a.service === 'ghl' && a.kind !== 'location')
        .map((a) => [a.kind, a.externalId]),
    );
  const found = (over: Partial<RawSocialResult> = {}) => ({ ...sampleSocialResult(LOC), ...over });
  const page = (id: string, expired = false) => ({
    id,
    name: `Pagina ${id}`,
    platform: 'facebook',
    type: 'page',
    expired,
  });

  it('più di una pagina, Instagram scaduto, nessun utente: non aggancia nulla e dice cosa fare', async () => {
    const { row } = await run({
      social: () =>
        found({
          accounts: [
            page('p1'),
            page('p2'),
            { ...page('i1', true), platform: 'instagram', type: 'business' },
          ],
          users: [],
        }),
    });
    expect(row?.phase).toBe('fatto');
    expect(row?.social?.facebook.message).toMatch(/2 pagine Facebook: scegli/);
    expect(row?.social?.instagram.message).toMatch(/scaduto\. Ricollegalo in GoHighLevel/);
    expect(row?.social?.user.message).toMatch(/Nessun utente/);
    expect(await linked()).toEqual({});
  });

  it('un errore del servizio o il connettore mancante si dicono, senza agganciare', async () => {
    const err = await run({
      social: () => ({ status: 'error', detail: 'Servizio fermo', accounts: null, users: null }),
    });
    expect(err.row?.social?.facebook).toMatchObject({
      status: 'error',
      message: expect.stringMatching(/Servizio fermo/),
    });
    const none = await run({ availability: { ghl: { state: 'not_connected', serverName: null } } });
    expect(none.searcher.socialSearched).toEqual([]);
    expect(none.row?.social?.facebook.status).toBe('not_connected');
    expect(await linked()).toEqual({});
  });

  it('uno solo per tipo: si agganciano da soli, con i permessi di chi ha chiesto', async () => {
    const { row, searcher, outcome } = await run();
    expect(searcher.socialSearched).toEqual([LOC]);
    expect(searcher.searched).toEqual([]);
    expect(row).toMatchObject({ phase: 'fatto', ghl: null, meta: null });
    expect(await linked()).toEqual({
      facebook: `finto_fb_${LOC}`,
      instagram: `finto_ig_${LOC}`,
      user: 'finto_utente_agenzia',
    });
    expect(row?.social?.user.candidates).toHaveLength(2);
    expect(outcome).toEqual({ facebook: 'agganciato', instagram: 'agganciato', user: 'agganciato' });
  });

  it('una seconda ricerca non cambia ciò che ha scelto una persona', async () => {
    await capo().clientExtras.linkAccount(PILOT_CLIENT_ID, {
      service: 'ghl',
      kind: 'user',
      externalId: 'finto_utente_due',
    });
    const { row } = await run();
    expect(row?.social?.user.linkedId).toBe('finto_utente_due');
    expect((await linked()).user).toBe('finto_utente_due');
  });

  it('una pagina già di un altro cliente si rifiuta, e il resto si aggancia lo stesso', async () => {
    const [c] = await root.db.asUser(U.giovanni, async (tx) => {
      const r = await tx.query<{ id: string }>(
        `select id from public.create_client($1, 'Secondo cliente', null, null, null, null, $2::jsonb, null, $3::uuid[])`,
        [SP, JSON.stringify([{ service: 'ghl', kind: 'location', externalId: 'loc_secondo' }]), [U.socio]],
      );
      return r.rows;
    });
    const d = await manager().accountDiscoveries.enqueueSocial(c?.id as string);
    const searcher = new FakeAccountSearcher({ social: () => sampleSocialResult(LOC) });
    await createAccountDiscoveryHandler({ store: manager(), searcher })(jobFor(d), ctx());
    const row = await manager().accountDiscoveries.get(d.id);
    expect(row?.social?.facebook).toMatchObject({
      status: 'error',
      linkedId: null,
      message: "Questa pagina Facebook è già collegata a un'altra agenzia o a un altro cliente.",
    });
    // lo stesso utente può programmare i post di due clienti
    expect(row?.social?.user.linkedId).toBe('finto_utente_agenzia');
  });

  it('annullata mentre cerca: non aggancia più nulla', async () => {
    const before = await linked();
    const d = await manager().accountDiscoveries.enqueueSocial(PILOT_CLIENT_ID);
    const searcher = new FakeAccountSearcher({
      delayMs: 5000,
      social: () => found({ accounts: [page('altra')] }),
    });
    const work = createAccountDiscoveryHandler({ store: manager(), searcher, pollMs: 20 })(jobFor(d), ctx());
    const outcome = expect(work).rejects.toThrow(/annullata/);
    await manager().accountDiscoveries.cancel(d.id);
    await outcome;
    expect(await linked()).toEqual(before);
  });

  it('se nel frattempo la Location del cliente è cambiata, si ferma', async () => {
    const d = await manager().accountDiscoveries.enqueueSocial(PILOT_CLIENT_ID);
    await root.db.pg.query(
      `update public.client_accounts set external_id = 'loc_nuova' where client_id = $1 and service = 'ghl' and kind = 'location'`,
      [PILOT_CLIENT_ID],
    );
    const searcher = new FakeAccountSearcher();
    await createAccountDiscoveryHandler({ store: manager(), searcher })(jobFor(d), ctx());
    expect(searcher.socialSearched).toEqual([]);
    expect(await manager().accountDiscoveries.get(d.id)).toMatchObject({
      phase: 'errore',
      error: 'La Location di questo cliente è cambiata: riprova.',
    });
  });
});
