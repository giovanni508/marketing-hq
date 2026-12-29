import {
  DEMO_USER_IDS,
  type Draft,
  isSocialAccount,
  PILOT_CLIENT_ID,
  type PlannerPost,
  type SocialMonth,
  type SocialMonthItem,
  WORKSPACE_IDS,
} from '@hq/core';
import { FakePostReader } from '@hq/runtime/social-check';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  type ClientSocialPlans,
  DataError,
  type SocialMonthsView,
  type SocialReply,
  type SocialStepResult,
} from '../src/data/types.ts';
import { createRuntime, type Runtime } from './runtime.ts';
import { BackendService } from './service.ts';

/**
 * Il social di un mese dalla scheda del cliente (decisioni 564 e 566), come lo vive chi usa HQ: piano, risposta del
 * cliente, immagini e reel, post programmati. Computer, generatore e pianificatore finti: niente esce, niente si paga.
 */
const WS = WORKSPACE_IDS.salesProcess;
const U = DEMO_USER_IDS;
const next = new Date();
next.setUTCDate(1);
next.setUTCMonth(next.getUTCMonth() + 2);
const MESE = next.toISOString().slice(0, 7);

/** Cosa risponde GoHighLevel su ogni post, per id; di quelli che mancano non dice niente. */
const outcomes = new Map<string, Partial<PlannerPost>>();
let rt: Runtime;
let location = '';
let capo: BackendService;
let manager: BackendService;
let operatore: BackendService;
let viewer: BackendService;
const call = <T>(s: BackendService, m: string, ...a: unknown[]) => s.call(m, a) as Promise<T>;
const code = (p: Promise<unknown>): Promise<string> =>
  p.then(
    () => 'ok',
    (e) => (e instanceof DataError ? e.code : String(e)),
  );
const look = (s = capo) => call<SocialMonthsView>(s, 'getSocialMonths', WS, PILOT_CLIENT_ID);
/** Pagina, Instagram e utente dei post: tra gli account c'è anche la Location. */
const linked = async () => (await look()).accounts.filter(isSocialAccount);
const month = async (s = capo) => (await look(s)).months.find((m) => m.period === MESE) as SocialMonth;
async function until(ok: (m: SocialMonth) => boolean, what: string): Promise<SocialMonth> {
  for (let i = 0; i < 400; i++) {
    const m = await month();
    if (m && ok(m)) return m;
    await new Promise((r) => setTimeout(r, 40));
  }
  throw new Error(`${what}: ${JSON.stringify(await month(), null, 1)}`);
}
const states = (m: SocialMonth) => Object.fromEntries(m.items.map((i) => [i.ref, i.state]));
const planOf = (m: SocialMonth) => m.planId as string;
const approve = (id: string) => call(capo, 'decideDraft', WS, id, { action: 'approve' });
const pendingOf = async (actionId: string) =>
  (await rt.service.drafts.list(WS, { clientId: PILOT_CLIENT_ID })).filter(
    (d) => d.actionId === actionId && d.status === 'pending',
  );
const feed = async (type: string) =>
  (
    await rt.root.db.pg.query<{ summary: string }>(
      'select summary from public.activity_feed where type = $1 order by created_at',
      [type],
    )
  ).rows.map((r) => r.summary);

beforeAll(async () => {
  rt = await createRuntime({
    dataDir: null,
    driveDir: null,
    stateFile: null,
    llmDelayMs: 0,
    pollMs: 20,
    postReader: new FakePostReader((id) => {
      const o = outcomes.get(id);
      return o
        ? { status: 'published', platform: null, publishedAt: null, url: null, error: null, ...o }
        : null;
    }),
  });
  capo = new BackendService(rt, U.giovanni);
  manager = new BackendService(rt, U.socio);
  operatore = new BackendService(rt, U.operatore);
  viewer = new BackendService(rt, U.ospite);
  for (const a of ['wanda-maximoff', 'kara-danvers'])
    await rt.userStore(U.giovanni).clients.setAgentEnabled(PILOT_CLIENT_ID, a, true);
}, 60_000);
afterAll(async () => {
  await rt.close();
});

describe('il mese di social dalla scheda del cliente', () => {
  it('il piano di un mese lo fa scrivere chi segue il cliente, e si vede che Sole ci lavora', async () => {
    const start = (s: BackendService, month = MESE) =>
      call<SocialStepResult>(s, 'startSocialPlan', WS, PILOT_CLIENT_ID, month);
    expect(await code(start(viewer))).toBe('forbidden');
    expect(await code(start(manager, '2020-01'))).toBe('invalid');
    await rt.userStore(U.giovanni).clients.setAgentEnabled(PILOT_CLIENT_ID, 'wanda-maximoff', false);
    expect(await start(manager)).toMatchObject({ ok: false, message: expect.stringContaining('spento') });
    await rt.userStore(U.giovanni).clients.setAgentEnabled(PILOT_CLIENT_ID, 'wanda-maximoff', true);
    expect(await start(manager)).toMatchObject({ ok: true });
    // il mese c'è da subito, anche prima che il piano esista: niente secondo lancio per sbaglio
    const m = await month();
    expect(m).toMatchObject({ period: MESE });
    if (m.step === 'write') {
      expect(m.writing).toBe(true);
      expect((await start(manager)).message).toContain('sta già scrivendo');
    }
  }, 60_000);

  it('il piano da approvare si vede prima ancora di essere salvato', async () => {
    const m = await until((x) => x.step === 'approve_plan', 'piano da approvare');
    expect(m.items.map((i) => i.format)).toEqual(['post', 'reel', 'carousel', 'story']);
    expect(Object.values(states(m))).toEqual(['planned', 'planned', 'planned', 'planned']);
    expect(await look(viewer)).toMatchObject({ canLead: false, canPublish: false, canPrepare: false });
    expect(await look(manager)).toMatchObject({ canLead: true, canPublish: false, canPrepare: true });
    expect(await code(call(capo, 'startSocialPlan', WS, PILOT_CLIENT_ID, MESE))).toBe('conflict');
  }, 60_000);

  it('un piano che non regge non si approva, e si legge perché', async () => {
    const id = (await month()).planDraftId as string;
    const d = (await rt.service.drafts.get(id)) as Draft;
    const bad = { ...(d.payload as Record<string, unknown>), uscite: [] };
    const e = await call(capo, 'decideDraft', WS, id, { action: 'edit', payload: bad }).catch((x) => x);
    expect(e).toBeInstanceOf(DataError);
    expect((await rt.service.drafts.get(id))?.status).toBe('pending');
  }, 30_000);

  it('dopo l’ok tocca al cliente: la sua risposta la segna chi lo segue', async () => {
    await call(manager, 'decideDraft', WS, (await month()).planDraftId, { action: 'approve' });
    const m = await until((x) => x.step === 'client', 'risposta del cliente');
    expect(await feed('social.plan_to_client')).toHaveLength(1);
    // aspetta una persona: chi segue il cliente lo trova in «Da fare»
    const replies = (s: BackendService) => call<SocialReply[]>(s, 'listSocialReplies', WS);
    for (const s of [capo, manager])
      expect(await replies(s)).toMatchObject([
        { planId: m.planId, period: MESE, client: { id: PILOT_CLIENT_ID } },
      ]);
    for (const s of [operatore, viewer]) expect(await replies(s)).toEqual([]);
    for (const s of [operatore, viewer])
      expect(await code(call(s, 'recordClientDecision', WS, planOf(m), { answer: 'yes' }))).toBe('forbidden');
    expect(
      await code(call(capo, 'recordClientDecision', WS, planOf(m), { answer: 'changes', notes: '   ' })),
    ).toBe('invalid');
    expect(
      await code(call(capo, 'recordClientDecision', WORKSPACE_IDS.giovanni, planOf(m), { answer: 'yes' })),
    ).toBe('not_found');
  }, 60_000);

  it('le modifiche del cliente arrivano a Sole, e il piano torna da approvare', async () => {
    const r = await call<SocialStepResult>(manager, 'recordClientDecision', WS, planOf(await month()), {
      answer: 'changes',
      notes: 'Nel primo post parlate della sauna',
    });
    expect(r).toMatchObject({ ok: true, message: expect.stringContaining('Sole riscrive') });
    const m = await until((x) => x.step === 'approve_plan', 'piano rivisto');
    expect(m.clientNotes).toBe('Nel primo post parlate della sauna');
    expect(m.items[0]?.caption).toContain('Nel primo post parlate della sauna');
    await approve(m.planDraftId as string);
    await until((x) => x.step === 'client', 'di nuovo al cliente');
  }, 60_000);

  it('con il sì partono immagini e reel, e dopo l’ok i post si preparano da soli', async () => {
    const id = planOf(await month());
    const r = await call<SocialStepResult>(manager, 'recordClientDecision', WS, id, { answer: 'yes' });
    expect(r).toMatchObject({ ok: true });
    // chi è al lavoro si vede: «Riprendi» non lo fa partire due volte
    const now = states(await month());
    expect(Object.values(now)).not.toContain('missing');
    const asked = await until(
      (x) => x.items.every((i) => i.state === 'media_ok'),
      'immagini e reel da approvare',
    );
    expect(asked.step).toBe('produce');
    // gli account con cui programmare si cercano da soli, insieme al sì
    for (let i = 0; i < 200 && (await linked()).length < 3; i++) await new Promise((r) => setTimeout(r, 40));
    expect(await linked()).toHaveLength(3);
    // senza la Location non c'è dove cercarli: i post nascono lo stesso, da pubblicare a mano
    location = (
      await rt.root.db.pg.query<{ kind: string; external_id: string }>(
        `delete from public.client_accounts where client_id = $1 and service = 'ghl' returning kind, external_id`,
        [PILOT_CLIENT_ID],
      )
    ).rows.find((x) => x.kind === 'location')?.external_id as string;
    for (const a of ['visual-e-caption', 'produzione-reel'])
      for (const d of await pendingOf(a)) await approve(d.id);
    const m = await until((x) => x.items.every((i) => i.state === 'post_ok'), 'post da approvare');
    expect(m.step).toBe('publish');
    expect(m.items.map((i) => i.files.length)).toEqual([1, 1, 3, 1]);
    expect(m.items.flatMap((i) => i.posts).some((p) => p.automatic)).toBe(false);
  }, 90_000);

  it('gli account collegati dopo si usano da soli; se resta un post a mano c’è «Riprendi»', async () => {
    const automatic = (m: SocialMonth) => m.items.flatMap((i) => i.posts).filter((p) => p.automatic).length;
    for (const [kind, externalId] of [
      ['location', location],
      ['facebook', 'finto_fb'],
      ['instagram', 'finto_ig'],
      ['user', 'finto_utente'],
    ])
      await call(capo, 'linkClientAccount', WS, PILOT_CLIENT_ID, { service: 'ghl', kind, externalId });
    const linked = await month();
    expect(linked).toMatchObject({ canRelink: 0, step: 'publish' });
    expect(automatic(linked)).toBe(4);
    expect(await pendingOf('pubblica-post')).toHaveLength(4);

    // come se li avesse agganciati un Manager, che le pubblicazioni non le può toccare
    await rt.root.db.pg.exec(
      `set session_replication_role = replica;
       update public.drafts set payload = payload - 'account' - 'utente' - 'mcp'
       where action_id = 'pubblica-post' and status = 'pending';
       set session_replication_role = default;`,
    );
    expect((await month()).canRelink).toBe(4);
    const r = await call<SocialStepResult>(capo, 'prepareSocialMonth', WS, planOf(linked));
    expect(r).toMatchObject({ ok: true, message: '4 post sono pronti da approvare.' });
    const m = await month();
    expect(m.canRelink).toBe(0);
    expect(automatic(m)).toBe(4);
    expect(await pendingOf('pubblica-post')).toHaveLength(4);
  }, 60_000);

  it('una data nuova rifà il post e toglie quello di prima; solo il Capo', async () => {
    const m = await month();
    const at = `${MESE}-05T10:30:00.000Z`;
    const change = (s: BackendService, over: object) =>
      call<SocialStepResult>(s, 'changeSocialPost', WS, planOf(m), 'item_01', over);
    expect(await code(change(manager, { at }))).toBe('forbidden');
    expect(await code(change(capo, { at: '2020-01-01T10:00:00Z' }))).toBe('invalid');
    expect(await code(change(capo, { fileIds: ['non_esiste'] }))).toBe('invalid');
    expect(await change(capo, { at })).toMatchObject({ ok: true });
    const now = (await month()).items.find((i) => i.ref === 'item_01');
    expect(now).toMatchObject({ at, state: 'post_ok' });
    expect(now?.posts).toHaveLength(1);
    expect(now?.files).toHaveLength(1);
    expect(await pendingOf('pubblica-post')).toHaveLength(4);
  }, 60_000);

  it('approvati i post, il mese è programmato e non si ripete niente', async () => {
    for (const d of await pendingOf('pubblica-post')) await approve(d.id);
    const m = await until((x) => x.items.every((i) => i.state === 'scheduled'), 'post programmati');
    expect(m.step).toBe('done');
    const rows = await rt.service.social.listPosts(planOf(m));
    // tre uscite su due canali e una storia solo su Instagram
    expect(rows).toHaveLength(7);
    expect(rows.every((p) => p.status === 'scheduled' && p.externalId)).toBe(true);
    const r = await call<SocialStepResult>(capo, 'prepareSocialMonth', WS, planOf(m));
    expect(r.message).toMatch(/niente da riprendere/);
    expect(await pendingOf('pubblica-post')).toHaveLength(0);
    expect(
      await code(
        call(capo, 'changeSocialPost', WS, planOf(m), 'item_01', { at: `${MESE}-06T10:00:00.000Z` }),
      ),
    ).toBe('conflict');
  }, 60_000);
});

describe('passata la data: sono usciti davvero?', () => {
  const itemOf = async (ref: string) => (await month()).items.find((i) => i.ref === ref) as SocialMonthItem;
  const draftOf = async (ref: string) => (await itemOf(ref)).posts[0]?.draftId as string;
  /** Il tempo passa: la data di quell'uscita diventa `hours` ore fa. */
  const pass = async (ref: string, hours: number, answer?: Partial<PlannerPost>) => {
    const id = await draftOf(ref);
    const at = new Date(Date.now() - hours * 3_600_000).toISOString();
    const [row] = (await rt.service.social.listPosts(planOf(await month()))).filter((p) => p.itemRef === ref);
    if (answer) outcomes.set(row?.externalId as string, answer);
    // il contenuto di una bozza decisa non si cambia: qui si finge soltanto che sia passato del tempo
    await rt.root.db.pg.exec(`
      set session_replication_role = replica;
      update public.drafts set payload = jsonb_set(payload, '{scheduledAt}', to_jsonb('${at}'::text)) where id = '${id}';
      set session_replication_role = default;
      update public.social_posts set scheduled_at = '${at}' where item_ref = '${ref}' and status = 'scheduled';`);
    return id;
  };
  const confirm = (s: BackendService, ids: string[], out: boolean) =>
    call<SocialStepResult>(s, 'confirmSocialPosts', WS, planId, ids, out);
  let planId = '';

  it('HQ lo legge da solo: uscito con il collegamento, non uscito con il motivo e un avviso in chat', async () => {
    planId = planOf(await month());
    await pass('item_01', 1, { url: 'https://www.facebook.com/esempio/posts/1', platform: 'facebook' });
    await pass('item_02', 1, { status: 'failed', error: 'Token scaduto' });
    const m = await until(
      (x) => ['item_01', 'item_02'].every((r) => !['due', 'scheduled'].includes(states(x)[r] as string)),
      'esito dei post',
    );
    expect(states(m)).toMatchObject({ item_01: 'published', item_02: 'not_published' });
    expect(m.step).toBe('publish');
    expect(m.items.find((i) => i.ref === 'item_01')?.posts[0]?.url).toContain('facebook.com');
    expect(m.items.find((i) => i.ref === 'item_02')?.posts[0]).toMatchObject({
      note: expect.stringContaining('Token scaduto'),
      missed: ['facebook', 'instagram'],
    });
    for (let i = 0; i < 100 && (await feed('agent.alert')).length === 0; i++)
      await new Promise((r) => setTimeout(r, 20));
    expect((await feed('agent.alert')).filter((s) => s.includes('non è uscito'))).toHaveLength(1);
    const { rows } = await rt.root.db.pg.query<{ body: string }>(
      `select * from public.chat_messages where dedupe_key like 'social:%:non-uscito'`,
    );
    expect(rows).toHaveLength(1);
  }, 60_000);

  it('quello non uscito si riprogramma con una data nuova, e quello di prima resta nella storia', async () => {
    const before = await draftOf('item_02');
    const change = (s: BackendService, over: object) =>
      call<SocialStepResult>(s, 'changeSocialPost', WS, planId, 'item_02', over);
    expect(await code(change(manager, { at: `${MESE}-20T10:00:00.000Z` }))).toBe('forbidden');
    expect(await change(capo, { at: `${MESE}-20T10:00:00.000Z` })).toMatchObject({ ok: true });
    const again = await itemOf('item_02');
    expect(again).toMatchObject({ state: 'post_ok', at: `${MESE}-20T10:00:00.000Z` });
    expect(again.posts).toHaveLength(1);
    expect(again.posts[0]?.draftId).not.toBe(before);
    expect((await rt.service.drafts.get(before))?.status).toBe('executed');
    // torna da approvare: è una pubblicazione
    await approve(again.posts[0]?.draftId as string);
    await until((x) => states(x).item_02 === 'scheduled', 'post riprogrammato');
    const rows = (await rt.service.social.listPosts(planId)).filter((p) => p.itemRef === 'item_02');
    expect(rows.map((p) => p.status)).toEqual(['scheduled', 'scheduled']);
    expect(rows.every((p) => p.lastError === null)).toBe(true);
    // uscito il primo, non si tocca più
    expect(
      await code(call(capo, 'changeSocialPost', WS, planId, 'item_01', { at: `${MESE}-21T10:00:00.000Z` })),
    ).toBe('conflict');
  }, 60_000);

  it('dove HQ non può guardare lo dice chi segue il cliente, e può correggersi', async () => {
    const reel = await draftOf('item_03');
    // la data non è ancora arrivata: non c'è niente da segnare
    expect(await code(confirm(capo, [reel], true))).toBe('conflict');
    await pass('item_03', 40);
    expect((await itemOf('item_03')).state).toBe('unchecked');
    for (const s of [operatore, viewer]) expect(await code(confirm(s, [reel], true))).toBe('forbidden');
    expect(await code(confirm(capo, ['00000000-0000-4000-8000-00000000dead'], true))).toBe('not_found');
    expect((await confirm(manager, [reel], false)).message).toContain('data nuova');
    expect(await itemOf('item_03')).toMatchObject({
      state: 'not_published',
      posts: [{ note: expect.stringMatching(/^Lo ha segnato /) }],
    });
    // lo ha pubblicato a mano in GoHighLevel: adesso c'è
    expect((await confirm(manager, [reel], true)).message).toBe('Segnato: è uscito.');
    expect((await itemOf('item_03')).state).toBe('published');
    expect(await code(confirm(manager, [reel], true))).toBe('conflict');
  }, 60_000);

  it('usciti tutti, il mese è pubblicato', async () => {
    const ids = [await pass('item_02', 40), await pass('item_04', 40)];
    expect((await month()).step).toBe('publish');
    expect((await confirm(manager, ids, true)).message).toBe('Segnati: sono usciti 2 post.');
    expect(await month()).toMatchObject({ step: 'done', status: 'published' });
  }, 60_000);

  it('la pagina «Piani» mostra gli stessi mesi, con l’ultima versione del piano e tutti i post', async () => {
    const m = await month();
    // il piano è stato riscritto: conta la versione nuova
    const version = await rt.service.socialReader.latestVersion(planOf(m));
    expect(version?.version).toBeGreaterThan(1);
    expect(m.items.map((i) => i.theme).sort()).toEqual(version?.items.map((i) => i.theme).sort());
    for (const s of [capo, manager, viewer]) {
      const rows = await call<ClientSocialPlans[]>(s, 'listSocialPlans', WS);
      expect(rows.find((r) => r.client.id === PILOT_CLIENT_ID)?.social).toEqual(await look(s));
    }
  }, 60_000);
});
