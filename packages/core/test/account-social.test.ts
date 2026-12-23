import { existsSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  type ActionGuardPolicy,
  createActionGuard,
  GHL_READ_GROUPS,
  GHL_READ_OPERATIONS,
  GHL_SOCIAL_SEARCH_OPERATIONS,
  type GhlReadRule,
  ghlReadMismatch,
  ghlReadOperations,
  handleGuardEvent,
  isSocialAccount,
  type LocationUser,
  linkedSocial,
  locationUsers,
  type PlannerAccount,
  parsePolicy,
  pickSocialAccounts,
  plannerAccounts,
  type RawSocialResult,
  reduceGhlResponse,
  SocialDiscovery,
  sampleSocialResult,
  socialDiscoveryOf,
} from '../src/index.ts';

/** Account del pianificatore social e utente dei post (decisione 563). Tutti i dati di questo file sono inventati. */
const LOC = 'loc_demo_001';
const COMPANY = 'azienda_demo_001';
const TOOL = 'mcp__ghl__execute_operation';
const rule = (over: Partial<GhlReadRule> = {}): GhlReadRule => ({
  tools: [TOOL],
  operationIds: [...GHL_SOCIAL_SEARCH_OPERATIONS],
  locationIds: [LOC],
  names: true,
  companyIds: [],
  ...over,
});
const call = (operationId: string, params?: unknown, over: Record<string, unknown> = {}) => ({
  operationId,
  locationId: LOC,
  ...(params ? { params } : {}),
  ...over,
});
const users = (query: Record<string, unknown>) => call('search-users', { query });
const mcp = (value: unknown) => ({ content: [{ type: 'text', text: JSON.stringify(value) }] });
const reduced = (op: string, value: unknown, locationIds = [LOC]) =>
  JSON.parse(reduceGhlResponse(op, mcp(value), { names: true, locationIds }) ?? 'null');

const LOCATION = {
  location: { id: LOC, companyId: COMPANY, name: 'Palestra Demo', email: 'x@demo.example' },
};
const rawUser = (id: string, over: Record<string, unknown> = {}, roles: Record<string, unknown> = {}) => ({
  id,
  name: `Utente ${id}`,
  firstName: 'Utente',
  lastName: id,
  email: `${id}@demo.example`,
  phone: '+39 333 0000000',
  lcPhone: { [LOC]: '+393330000000' },
  permissions: { contactsEnabled: true },
  scopes: ['contacts.write'],
  deleted: false,
  roles: { type: 'account', role: 'admin', locationIds: [LOC], ...roles },
  ...over,
});

describe('guardia: cosa può leggere la ricerca', () => {
  it('le tre letture della ricerca non sono concesse a nessuna run', () => {
    const everyGroup = ghlReadOperations(Object.keys(GHL_READ_GROUPS) as Array<keyof typeof GHL_READ_GROUPS>);
    for (const op of GHL_SOCIAL_SEARCH_OPERATIONS) {
      expect(GHL_READ_OPERATIONS, op).not.toContain(op);
      expect(everyGroup, op).not.toContain(op);
      expect(
        ghlReadMismatch(rule({ operationIds: everyGroup, companyIds: undefined }), call(op)),
        op,
      ).toMatch(/non nell.elenco delle letture ammesse/);
    }
  });

  it('passano solo get-location, get-account e search-users, solo sulla Location del cliente', () => {
    expect(ghlReadMismatch(rule(), call('get-location'))).toBeNull();
    expect(ghlReadMismatch(rule(), call('get-account'))).toBeNull();
    const known = rule({ companyIds: [COMPANY] });
    expect(ghlReadMismatch(known, users({ companyId: COMPANY, limit: '10', role: 'admin' }))).toBeNull();
    for (const op of [
      'create-post',
      'get-post',
      'get-contact',
      'get-user',
      'delete-account',
      'get-pipelines',
    ])
      expect(ghlReadMismatch(known, call(op)), op).not.toBeNull();
    for (const op of GHL_SOCIAL_SEARCH_OPERATIONS)
      expect(ghlReadMismatch(known, { ...call(op), locationId: 'loc_altra' }), op).toMatch(/Location/);
  });

  it('companyId: solo in search-users, solo quello della Location, mai altrove né in una run', () => {
    const known = rule({ companyIds: [COMPANY] });
    expect(ghlReadMismatch(rule(), users({ companyId: COMPANY }))).toMatch(/prima serve get-location/);
    expect(ghlReadMismatch(known, users({ companyId: 'azienda_altra' }))).toMatch(/diverso/);
    expect(ghlReadMismatch(known, users({ limit: '10' }))).toMatch(/manca companyId/);
    expect(ghlReadMismatch(known, users({ companyId: [COMPANY] }))).toMatch(/manca companyId/);
    // un secondo companyId nascosto in un altro punto della chiamata
    expect(ghlReadMismatch(known, { ...users({ companyId: COMPANY }), companyId: COMPANY })).not.toBeNull();
    expect(
      ghlReadMismatch(known, users({ companyId: COMPANY, filters: { companyId: 'azienda_altra' } })),
    ).not.toBeNull();
    expect(ghlReadMismatch(known, users({ companyId: COMPANY, CompanyId: COMPANY }))).not.toBeNull();
    expect(ghlReadMismatch(known, call('get-account', { query: { companyId: COMPANY } }))).not.toBeNull();
    // una run normale: anche con l'operazione in elenco, senza `companyIds` resta negato
    expect(
      ghlReadMismatch(rule({ companyIds: undefined }), users({ companyId: COMPANY, limit: '10' })),
    ).not.toBeNull();
    // pagine piccole
    expect(ghlReadMismatch(known, users({ companyId: COMPANY, limit: '500' }))).not.toBeNull();
  });

  it('le regole con un elenco di aziende scritto male non si leggono', () => {
    const policy = (companyIds: unknown) =>
      JSON.stringify({
        version: 1,
        draftId: null,
        mcpReadTools: [],
        write: null,
        nonMcpTools: ['ToolSearch'],
        ghlReads: { ...rule(), companyIds },
      });
    expect(parsePolicy(policy([])).ghlReads?.companyIds).toEqual([]);
    expect(() => parsePolicy(policy('azienda'))).toThrow();
    expect(() => parsePolicy(policy([1]))).toThrow();
  });
});

describe('guardia: l’azienda la impara da get-location', () => {
  const dirs: string[] = [];
  afterEach(() => {
    for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
  });
  const guard = async (over: Partial<GhlReadRule> = {}) => {
    const policy: ActionGuardPolicy = {
      version: 1,
      draftId: null,
      mcpReadTools: [],
      write: null,
      nonMcpTools: ['ToolSearch'],
      ghlReads: rule(over),
      dropboxReads: null,
      browser: null,
    };
    const g = await createActionGuard(policy);
    dirs.push(g.dir);
    const pre = (input: unknown) =>
      handleGuardEvent('pre', g.policyFile, { tool_name: TOOL, tool_input: input, tool_use_id: 't' })
        ?.hookSpecificOutput.permissionDecision;
    const post = (input: unknown, response: unknown) =>
      handleGuardEvent('post', g.policyFile, {
        tool_name: TOOL,
        tool_input: input,
        tool_use_id: 't',
        tool_response: mcp(response),
      })?.hookSpecificOutput.updatedMCPToolOutput[0]?.text;
    return { ...g, pre, post };
  };

  it('prima si legge la Location, poi si cercano gli utenti di quella azienda e di nessun’altra', async () => {
    const g = await guard();
    expect(g.pre(users({ companyId: COMPANY }))).toBe('deny');
    expect(g.pre(call('get-location'))).toBe('allow');
    expect(JSON.parse(g.post(call('get-location'), LOCATION) ?? '')).toEqual({
      operationId: 'get-location',
      data: { location: { id: LOC, companyId: COMPANY, name: 'Palestra Demo' } },
    });
    expect(g.pre(users({ companyId: COMPANY, limit: '10' }))).toBe('allow');
    expect(g.pre(users({ companyId: 'azienda_altra' }))).toBe('deny');
  });

  it('una risposta su un’altra Location o senza azienda non insegna nulla', async () => {
    const g = await guard();
    g.post(call('get-location'), { location: { id: 'loc_altra', companyId: COMPANY } });
    g.post(call('get-location'), { location: { id: LOC } });
    g.post(call('get-location'), { location: { id: LOC, companyId: '../fuori' } });
    g.post(call('get-location'), { success: false, message: 'errore' });
    g.post(call('get-account'), LOCATION);
    expect(existsSync(join(g.dir, 'ghl-company'))).toBe(false);
    expect(g.pre(users({ companyId: COMPANY }))).toBe('deny');
  });

  it('senza `companyIds` nelle regole l’azienda non si salva', async () => {
    const g = await guard({ companyIds: undefined });
    g.post(call('get-location'), LOCATION);
    expect(existsSync(join(g.dir, 'ghl-company'))).toBe(false);
    expect(g.pre(users({ companyId: COMPANY }))).toBe('deny');
  });

  it('nel registro e nella cartella della guardia non restano recapiti', async () => {
    const g = await guard();
    g.post(call('get-location'), LOCATION);
    g.post(users({ companyId: COMPANY }), { users: [rawUser('u1')], count: 1 });
    const written = readdirSync(g.dir)
      .map((f) => readFileSync(join(g.dir, f), 'utf8'))
      .join('\n');
    expect(written).not.toMatch(/demo\.example|333 ?0000000|contacts\.write/);
  });
});

describe('risposte ridotte', () => {
  it('utenti: restano id, nome e ruolo di chi lavora nella Location; mai recapiti, permessi o altre Location', () => {
    const out = reduced('search-users', {
      count: 5,
      users: [
        rawUser('u1'),
        rawUser('u2', {}, { role: 'user', locationIds: [LOC, 'loc_altra'] }),
        rawUser('u3', {}, { locationIds: ['loc_altra'] }),
        rawUser('u4', { deleted: true }),
        rawUser('u5', { name: undefined }, { type: 'agency', locationIds: [] }),
        rawUser('u6', {}, { type: 'agency', role: 'user', locationIds: [] }),
        rawUser('u7', {}, { type: 'agency', locationIds: [], restrictSubAccount: true }),
      ],
    });
    expect(out).toEqual({
      operationId: 'search-users',
      data: {
        users: [
          { id: 'u1', name: 'Utente u1', role: 'admin', access: 'location' },
          { id: 'u2', name: 'Utente u2', role: 'user', access: 'location' },
          { id: 'u5', name: 'Utente u5', role: 'admin', access: 'agency' },
        ],
        letti: 7,
        count: 5,
      },
    });
    expect(JSON.stringify(out)).not.toMatch(/@|333|loc_altra|scope|permission/i);
  });

  it('un’email scritta al posto del nome si oscura', () => {
    const out = reduced('search-users', { users: [rawUser('u1', { name: 'mario@demo.example' })] });
    expect(JSON.stringify(out)).not.toContain('mario@demo.example');
    expect(out.data.users).toHaveLength(1);
  });

  it('account social: `results.accounts` o `accounts`, senza foto, token e dati dell’accesso', () => {
    const account = {
      id: 'acc_demo_page',
      oauthId: 'oauth_segreto',
      name: 'Palestra Demo',
      avatar: 'https://foto.example/a.jpg',
      platform: 'facebook',
      type: 'page',
      isExpired: false,
      deleted: false,
      meta: { token: 'token_segreto' },
    };
    const kept = {
      id: 'acc_demo_page',
      name: 'Palestra Demo',
      platform: 'facebook',
      type: 'page',
      isExpired: false,
      deleted: false,
    };
    const forms = [
      { success: true, statusCode: 200, message: 'ok', results: { accounts: [account], groups: [] } },
      { accounts: [account] },
      { success: true, data: { success: true, results: { accounts: [account] } } },
    ];
    for (const f of forms) {
      const out = reduced('get-account', f);
      expect(out).toEqual({ operationId: 'get-account', data: { accounts: [kept] } });
      expect(plannerAccounts(out.data)).toEqual([
        { id: 'acc_demo_page', name: 'Palestra Demo', platform: 'facebook', type: 'page', expired: false },
      ]);
    }
    expect(reduced('get-account', { results: { accounts: [] } }).data).toEqual({ accounts: [] });
  });

  it('un errore resta un errore, mai un elenco vuoto', () => {
    for (const op of GHL_SOCIAL_SEARCH_OPERATIONS) {
      expect(reduced(op, { success: false, statusCode: 401, message: 'non autorizzato' }), op).toMatchObject({
        success: false,
      });
      const odd = reduceGhlResponse(op, mcp({ altro: [1, 2] }), { names: true, locationIds: [LOC] });
      expect(odd, op).toMatch(/risposta tolta/);
    }
  });

  it('get-post: stato, data, link ed errore; mai chi lo ha creato né i file', () => {
    const post = {
      _id: '0123456789abcdef01234567',
      status: 'failed',
      platform: 'facebook',
      displayDate: '2026-12-24T09:00:00.000Z',
      publishedAt: null,
      permalink: 'https://www.facebook.com/demo/posts/1',
      error: 'Pagina non raggiungibile, scrivi a aiuto@demo.example',
      summary: 'Testo del post',
      media: [{ url: 'https://file.example/1.png' }],
      createdBy: 'u1',
      user: { firstName: 'Utente', phone: '+39 333 0000000', email: 'u1@demo.example' },
    };
    for (const value of [
      { success: true, results: { post } },
      { success: true, results: post },
    ]) {
      const text = JSON.stringify(reduced('get-post', value));
      expect(text).toContain('https://www.facebook.com/demo/posts/1');
      expect(text).toContain('"status":"failed"');
      expect(text).toContain('Pagina non raggiungibile');
      expect(text).not.toMatch(/demo\.example|333|summary|media|createdBy|"user"/);
    }
    expect(ghlReadOperations(['posts'])).toContain('get-post');
    expect(ghlReadOperations()).not.toContain('get-post');
  });
});

const account = (id: string, over: Partial<PlannerAccount> = {}): PlannerAccount => ({
  id,
  name: `Pagina ${id}`,
  platform: 'facebook',
  type: 'page',
  expired: false,
  ...over,
});
const user = (id: string, over: Partial<LocationUser> = {}): LocationUser => ({
  id,
  name: `Utente ${id}`,
  role: 'admin',
  access: 'location',
  ...over,
});
const raw = (over: Partial<RawSocialResult> = {}): RawSocialResult => ({
  status: 'ok',
  accounts: [account('fb1'), account('ig1', { platform: 'instagram', type: 'business' })],
  users: [user('u1')],
  ...over,
});

describe('cosa si aggancia da solo', () => {
  it('una pagina, un Instagram e un utente: tutti e tre', () => {
    const p = pickSocialAccounts(raw(), {});
    expect(p.facebook.link).toEqual({ externalId: 'fb1', name: 'Pagina fb1' });
    expect(p.instagram.link?.externalId).toBe('ig1');
    expect(p.user.link?.externalId).toBe('u1');
    expect(p.facebook.result).toMatchObject({ status: 'ok', linkedId: 'fb1' });
    expect(() => SocialDiscovery.parse(socialDiscoveryOf(p))).not.toThrow();
  });

  it('gruppi e profili di Facebook non contano', () => {
    const p = pickSocialAccounts(
      raw({ accounts: [account('g', { type: 'group' }), account('p', { type: 'profile' })] }),
      {},
    );
    expect(p.facebook.link).toBeNull();
    expect(p.facebook.result.candidates).toEqual([]);
    expect(p.facebook.result.message).toBe(
      'In questa Location non c’è una pagina Facebook. Collega la pagina in GoHighLevel, Marketing, Pianificatore social, poi riprova.',
    );
  });

  it('più di una: sceglie la persona', () => {
    const p = pickSocialAccounts(raw({ accounts: [account('fb1'), account('fb2')] }), {});
    expect(p.facebook.link).toBeNull();
    expect(p.facebook.result.linkedId).toBeNull();
    expect(p.facebook.result.candidates.map((c) => c.externalId)).toEqual(['fb1', 'fb2']);
    expect(p.facebook.result.message).toBe('Ho trovato 2 pagine Facebook: scegli quella del cliente.');
  });

  it('accesso scaduto: non si aggancia e si dice di ricollegarlo', () => {
    const p = pickSocialAccounts(raw({ accounts: [account('fb1', { expired: true })] }), {});
    expect(p.facebook.link).toBeNull();
    expect(p.facebook.result.candidates[0]).toMatchObject({ usable: false, note: 'Accesso scaduto' });
    expect(p.facebook.result.message).toMatch(/scaduto\. Ricollegala in GoHighLevel/);
    // una scaduta e una attiva, senza scelte fatte prima: vale quella attiva
    const two = pickSocialAccounts(
      raw({ accounts: [account('fb1', { expired: true }), account('fb2')] }),
      {},
    );
    expect(two.facebook.link?.externalId).toBe('fb2');
  });

  it('la scelta fatta da una persona non si cambia', () => {
    const accounts = [account('fb1'), account('fb2')];
    const kept = pickSocialAccounts(raw({ accounts }), { facebook: { externalId: 'fb2', name: null } });
    expect(kept.facebook.link).toBeNull();
    expect(kept.facebook.result.linkedId).toBe('fb2');
    // la sua è scaduta e ce n'è un'altra: decide lei
    const expired = pickSocialAccounts(
      raw({ accounts: [account('fb1'), account('fb2', { expired: true })] }),
      { facebook: { externalId: 'fb2', name: null } },
    );
    expect(expired.facebook.link).toBeNull();
    expect(expired.facebook.result.linkedId).toBeNull();
    expect(expired.facebook.result.message).toMatch(/oppure scegli un’altra pagina/);
    // la sua non esiste più e ne resta una sola: vale quella
    const gone = pickSocialAccounts(raw(), { facebook: { externalId: 'fb9', name: null } });
    expect(gone.facebook.link?.externalId).toBe('fb1');
  });

  it('utente: prima chi amministra la Location, poi l’agenzia, poi gli altri; quello scelto resta', () => {
    const list = [
      user('u3', { role: 'user' }),
      user('u2', { access: 'agency' }),
      user('u1'),
      user('u0', { name: 'Zeta' }),
    ];
    const p = pickSocialAccounts(raw({ users: list }), {});
    expect(p.user.link?.externalId).toBe('u1');
    expect(p.user.result.candidates.map((c) => c.externalId)).toEqual(['u1', 'u0', 'u2', 'u3']);
    const kept = pickSocialAccounts(raw({ users: list }), { user: { externalId: 'u3', name: null } });
    expect(kept.user.link).toBeNull();
    expect(kept.user.result.linkedId).toBe('u3');
    const many = Array.from({ length: 30 }, (_, i) => user(`m${String(i).padStart(2, '0')}`));
    const far = pickSocialAccounts(raw({ users: many }), { user: { externalId: 'm29', name: null } });
    expect(far.user.result.candidates).toHaveLength(20);
    expect(far.user.result.candidates.some((c) => c.externalId === 'm29')).toBe(true);
    const nobody = pickSocialAccounts(raw({ users: [] }), {});
    expect(nobody.user.link).toBeNull();
    expect(nobody.user.result.message).toMatch(/Nessun utente/);
  });

  it('una lettura fallita è un errore, mai «non c’è»', () => {
    const p = pickSocialAccounts(
      raw({ status: 'error', detail: 'troppo tempo.', accounts: null, users: null }),
      {
        facebook: { externalId: 'fb1', name: null },
      },
    );
    for (const k of ['facebook', 'instagram', 'user'] as const) {
      expect(p[k].result.status, k).toBe('error');
      expect(p[k].link, k).toBeNull();
      expect(p[k].result.message, k).toMatch(/Non sono riuscito a leggere/);
    }
    expect(p.facebook.result.message).toContain('troppo tempo. Riprova');
    // gli utenti non si leggono ma gli account sì: gli account valgono
    const half = pickSocialAccounts(raw({ users: null }), {});
    expect(half.facebook.link?.externalId).toBe('fb1');
    expect(half.user.result.status).toBe('error');
    const auth = pickSocialAccounts(raw({ status: 'needs_auth', accounts: null, users: null }), {});
    expect(auth.facebook.result).toMatchObject({ status: 'needs_auth' });
    expect(auth.facebook.result.message).toMatch(/ricollegalo/);
  });

  it('un aggancio rifiutato dal database si dice, e non risulta collegato', () => {
    const d = socialDiscoveryOf(pickSocialAccounts(raw(), {}), {
      facebook: 'Già collegata a un altro cliente.',
    });
    expect(d.facebook).toMatchObject({
      status: 'error',
      linkedId: null,
      message: 'Già collegata a un altro cliente.',
    });
    expect(d.instagram.linkedId).toBe('ig1');
  });

  it('elenchi in una forma nuova: lettura fallita; elementi cancellati: elenco vuoto', () => {
    expect(plannerAccounts({ accounts: [{ nome: 'x' }] })).toBeNull();
    expect(plannerAccounts({})).toBeNull();
    expect(plannerAccounts({ accounts: [{ id: 'a', platform: 'facebook', deleted: true }] })).toEqual([]);
    expect(locationUsers({ users: [] })).toEqual([]);
    expect(locationUsers({ users: 'no' })).toBeNull();
  });

  it('gli account social del cliente si riconoscono dagli altri', () => {
    const mine = [
      { service: 'ghl', kind: 'location', externalId: LOC, label: null },
      { service: 'ghl', kind: 'facebook', externalId: 'fb1', label: 'Pagina' },
      { service: 'meta-ads', kind: 'user', externalId: 'x', label: null },
    ];
    expect(linkedSocial(mine)).toEqual({ facebook: { externalId: 'fb1', name: 'Pagina' } });
    expect(mine.map(isSocialAccount)).toEqual([false, true, false]);
  });

  it('gli esempi della simulazione sono dichiarati finti, con pagine diverse per ogni Location', () => {
    const a = sampleSocialResult('loc_a');
    const b = sampleSocialResult('loc_b');
    for (const x of [...(a.accounts ?? []), ...(a.users ?? [])]) {
      expect(x.id).toMatch(/^finto_/);
      expect(x.name).toMatch(/\(fint[ao]\)$/);
    }
    expect(a.accounts?.[0]?.id).not.toBe(b.accounts?.[0]?.id);
    expect(a.users?.[0]?.id).toBe(b.users?.[0]?.id);
    const p = pickSocialAccounts(a, {});
    expect([p.facebook.link, p.instagram.link, p.user.link].every(Boolean)).toBe(true);
  });
});
