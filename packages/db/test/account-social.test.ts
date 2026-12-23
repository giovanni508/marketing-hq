import {
  buildWorkspaceCatalog,
  DEMO_USER_IDS,
  PILOT_CLIENT_ID,
  pickSocialAccounts,
  sampleSocialResult,
  socialDiscoveryOf,
  WORKSPACE_IDS,
} from '@hq/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PgliteDataStore } from '../src/pglite.ts';
import { errorOf } from './helpers.ts';

/**
 * Account del pianificatore social e utente dei post (migrazione 20261220003800, decisione 563): chi li cerca, in quale
 * Location, chi li aggancia, la sostituzione e l'isolamento tra clienti e agenzie. Tutti gli id sono inventati.
 */
const U = DEMO_USER_IDS;
const SP = WORKSPACE_IDS.salesProcess;
const ADMIN = '00000000-0000-4000-8000-0000000000f1';
const EVIL = '00000000-0000-4000-8000-0000000000f2';

let root: PgliteDataStore;
let clientB: string;
let senzaManager: string;
let senzaLocation: string;

const as = (uid: string) => root.asUser(uid);
const sql = <T extends Record<string, unknown> = Record<string, unknown>>(
  uid: string,
  q: string,
  params: unknown[] = [],
) => root.db.asUser(uid, (tx) => tx.query<T>(q, params)).then((r) => r.rows);
const admin = <T extends Record<string, unknown> = Record<string, unknown>>(
  q: string,
  params: unknown[] = [],
) => root.db.pg.query<T>(q, params).then((r) => r.rows);
const link = (
  uid: string,
  clientId: string,
  kind: 'facebook' | 'instagram' | 'user' | 'location',
  externalId: string,
  label: string | null = null,
) => as(uid).clientExtras.linkAccount(clientId, { service: 'ghl', kind, externalId, label });
const socialOf = async (clientId: string) =>
  (await as(U.giovanni).clientExtras.listAccounts(clientId))
    .filter((a) => a.service === 'ghl' && a.kind !== 'location')
    .map((a) => `${a.kind}:${a.externalId}`)
    .sort();
const found = (loc = 'loc_demo_001') => socialDiscoveryOf(pickSocialAccounts(sampleSocialResult(loc), {}));

beforeAll(async () => {
  root = await PgliteDataStore.create();
  await admin(
    `insert into auth.users (id, email, email_confirmed_at) values
       ($1, 'admin@piattaforma.example', now()), ($2, 'evil@agenzia-b.example', now())`,
    [ADMIN, EVIL],
  );
  await admin(`insert into private.platform_admins (user_id) values ($1)`, [ADMIN]);
  const [ws] = await sql<{ id: string }>(
    ADMIN,
    `select id from public.platform_create_workspace('Agenzia B', 'agenzia-b', $1::jsonb, 'evil@agenzia-b.example', 'Capo B')`,
    [JSON.stringify(buildWorkspaceCatalog())],
  );
  const [inv] = await sql<{ id: string }>(EVIL, `select * from public.list_my_invites()`);
  await sql(EVIL, `select * from public.accept_workspace_invite($1)`, [inv?.id]);
  const create = async (uid: string, workspaceId: string, name: string) => {
    const [c] = await sql<{ id: string }>(
      uid,
      `select id from public.create_client($1, $2, null, null, null, null, '[]'::jsonb, null, '{}'::uuid[])`,
      [workspaceId, name],
    );
    return c?.id as string;
  };
  clientB = await create(EVIL, ws?.id as string, 'Cliente di B');
  senzaManager = await create(U.giovanni, SP, 'Cliente senza manager');
  senzaLocation = await create(U.giovanni, SP, 'Cliente senza Location');
  await link(EVIL, clientB, 'location', 'loc_agenzia_b');
  await link(U.giovanni, senzaManager, 'location', 'loc_senza_manager');
}, 60_000);
afterAll(async () => {
  await root.close();
});

describe('cercare gli account social', () => {
  it('Capo e Manager del cliente sì, dentro la Location agganciata; il lavoro è per il loro computer', async () => {
    const d = await as(U.socio).accountDiscoveries.enqueueSocial(PILOT_CLIENT_ID);
    expect(d).toMatchObject({
      kind: 'social',
      workspaceId: SP,
      clientId: PILOT_CLIENT_ID,
      requestedBy: U.socio,
      locationId: 'loc_demo_001',
      phase: 'in_coda',
      social: null,
    });
    const [job] = await admin(`select * from public.job_queue where id = $1`, [d.jobId]);
    expect(job).toMatchObject({
      kind: 'account_discovery',
      payload: { discoveryId: d.id },
      target_user_id: U.socio,
      required_capabilities: ['claude'],
      max_attempts: 1,
    });
    expect((await as(U.giovanni).accountDiscoveries.enqueueSocial(senzaManager)).locationId).toBe(
      'loc_senza_manager',
    );
  });

  it('gli altri no: Operatore, Viewer, Manager di un altro cliente, altra agenzia, nessun accesso', async () => {
    for (const [uid, client] of [
      [U.operatore, PILOT_CLIENT_ID],
      [U.ospite, PILOT_CLIENT_ID],
      [U.socio, senzaManager],
      [EVIL, PILOT_CLIENT_ID],
      [U.giovanni, clientB],
    ] as const)
      expect(await errorOf(as(uid).accountDiscoveries.enqueueSocial(client)), uid).toMatch(/permesso negato/);
    const [p] = await admin<{ anon: boolean; persone: boolean; versioni: number }>(
      `select has_function_privilege('anon', 'public.enqueue_social_discovery(uuid)', 'execute') as anon,
              has_function_privilege('authenticated', 'public.enqueue_social_discovery(uuid)', 'execute') as persone,
              (select count(*)::int from pg_proc where proname = 'report_account_discovery') as versioni`,
    );
    expect(p).toEqual({ anon: false, persone: true, versioni: 1 });
    const [r] = await admin<{ anon: boolean }>(
      `select has_function_privilege('anon', 'public.report_account_discovery(uuid, text, jsonb, jsonb, text, jsonb)', 'execute') as anon`,
    );
    expect(r?.anon).toBe(false);
  });

  it('senza Location lo dice, e non mette nulla in coda', async () => {
    expect(await errorOf(as(U.giovanni).accountDiscoveries.enqueueSocial(senzaLocation))).toMatch(
      /prima collega la Location GoHighLevel/,
    );
    expect(await as(U.giovanni).accountDiscoveries.latestSocial(senzaLocation)).toBeNull();
  });

  it('se è già in corso torna quella; se il suo lavoro è finito senza esito se ne apre un’altra', async () => {
    const s = as(U.giovanni).accountDiscoveries;
    const a = await s.enqueueSocial(PILOT_CLIENT_ID);
    expect((await s.enqueueSocial(PILOT_CLIENT_ID)).id).toBe(a.id);
    expect((await s.latestSocial(PILOT_CLIENT_ID))?.id).toBe(a.id);
    await admin(`update public.job_queue set status = 'succeeded' where id = $1`, [a.jobId]);
    const b = await s.enqueueSocial(PILOT_CLIENT_ID);
    expect(b.id).not.toBe(a.id);
    expect((await s.get(a.id))?.phase).toBe('annullato');
    await s.cancel(b.id);
  });

  it('non disturba la ricerca della Location, e viceversa', async () => {
    const s = as(U.giovanni).accountDiscoveries;
    const social = await s.enqueueSocial(PILOT_CLIENT_ID);
    const location = await s.enqueue({ workspaceId: SP, clientId: null, hints: { name: 'Nuovo' } });
    expect((await s.get(social.id))?.phase).toBe('in_coda');
    const [j] = await admin<{ status: string }>(`select status from public.job_queue where id = $1`, [
      social.jobId,
    ]);
    expect(j?.status).toBe('queued');
    await s.enqueueSocial(senzaManager);
    expect((await s.get(location.id))?.phase).toBe('in_coda');
    // una nuova ricerca della Location ritira solo quella della Location
    await s.enqueue({ workspaceId: SP, clientId: null, hints: { name: 'Altro' } });
    expect((await s.get(location.id))?.phase).toBe('annullato');
    expect((await s.get(social.id))?.phase).toBe('in_coda');
    await s.cancel(social.id);
    expect((await s.get(social.id))?.phase).toBe('annullato');
  });

  it('fasi e risultato; il Capo legge, gli altri no', async () => {
    const m = as(U.socio).accountDiscoveries;
    await m.cancel((await m.enqueueSocial(PILOT_CLIENT_ID)).id);
    const d = await m.enqueueSocial(PILOT_CLIENT_ID);
    expect((await m.report(d.id, { phase: 'cerco_social' })).phase).toBe('cerco_social');
    expect(await errorOf(as(U.giovanni).accountDiscoveries.report(d.id, { phase: 'cerco_social' }))).toMatch(
      /solo il computer di chi ha chiesto/,
    );
    expect(await errorOf(m.report(d.id, { phase: 'fatto' }))).toMatch(/risultato non valido/);
    const done = await m.report(d.id, { phase: 'fatto', social: found() });
    expect(done.social?.facebook.linkedId).toBe('finto_fb_loc_demo_001');
    expect(done.finishedAt).not.toBeNull();
    expect((await as(U.giovanni).accountDiscoveries.latestSocial(PILOT_CLIENT_ID))?.id).toBe(d.id);
    for (const uid of [U.operatore, U.ospite, EVIL])
      expect(await as(uid).accountDiscoveries.latestSocial(PILOT_CLIENT_ID), uid).toBeNull();
  });

  it('un computer spento chiude la ricerca; uno con HQ vecchio dice di aggiornarlo', async () => {
    const s = as(U.giovanni).accountDiscoveries;
    const a = await s.enqueueSocial(PILOT_CLIENT_ID);
    await s.report(a.id, { phase: 'cerco_social' });
    await admin(`update public.job_queue set status = 'failed' where id = $1`, [a.jobId]);
    expect(await s.get(a.id)).toMatchObject({ phase: 'errore', error: expect.stringMatching(/accendilo/) });
    const b = await s.enqueueSocial(PILOT_CLIENT_ID);
    const closed = await s.report(b.id, { phase: 'cerco_ghl' });
    expect(closed).toMatchObject({
      phase: 'errore',
      error: expect.stringMatching(/aggiornalo, poi riprova/),
    });
    expect(await errorOf(s.report(b.id, { phase: 'cerco_meta' }))).toMatch(/già chiusa/);
  });

  it('il database rifiuta recapiti, chiavi in più e forme sbagliate, anche scritti dal computer', async () => {
    const d = await as(U.giovanni).accountDiscoveries.enqueueSocial(PILOT_CLIENT_ID);
    const call = (social: unknown, phase = 'cerco_social') =>
      sql(
        U.giovanni,
        `select * from public.report_account_discovery(p_id => $1, p_phase => $2, p_social => $3::jsonb)`,
        [d.id, phase, JSON.stringify(social)],
      );
    const base = found();
    const user = (over: Record<string, unknown>) => ({
      ...base,
      user: { ...base.user, candidates: [{ ...base.user.candidates[0], ...over }] },
    });
    const bad = [
      user({ email: 'x' }),
      user({ phone: '+39 333 0000000' }),
      user({ name: 'finto@demo.example' }),
      user({ note: 'scrivi a finto@demo.example' }),
      user({ externalId: 'con spazi' }),
      user({ usable: 'si' }),
      user({ name: '' }),
      { ...base, extra: base.user },
      { facebook: base.facebook, instagram: base.instagram },
      { ...base, facebook: { ...base.facebook, status: 'boh' } },
      { ...base, facebook: { ...base.facebook, linkedId: 7 } },
      { ...base, facebook: { ...base.facebook, token: 'x' } },
      { ...base, facebook: { status: 'ok', message: 'm', candidates: [] } },
      {
        ...base,
        user: {
          ...base.user,
          candidates: Array.from({ length: 21 }, (_, i) => ({
            externalId: `u${i}`,
            name: 'N',
            note: null,
            usable: true,
          })),
        },
      },
      [],
    ];
    for (const b of bad)
      expect(await errorOf(call(b)), JSON.stringify(b).slice(0, 200)).toMatch(/risultato non valido/);
    expect(await errorOf(call(base, 'boh'))).toMatch(/fase non valida/);
    expect(await call(base)).toHaveLength(1);
    // una ricerca della Location non riceve un risultato social, né la sua fase
    const loc = await as(U.giovanni).accountDiscoveries.enqueue({
      workspaceId: SP,
      clientId: null,
      hints: { name: 'X' },
    });
    expect(
      await errorOf(as(U.giovanni).accountDiscoveries.report(loc.id, { phase: 'cerco_ghl', social: base })),
    ).toMatch(/risultato non valido/);
    expect(
      await errorOf(as(U.giovanni).accountDiscoveries.report(loc.id, { phase: 'cerco_social' })),
    ).toMatch(/fase non valida/);
  });
});

describe('agganciare gli account social', () => {
  const feed = (clientId: string) =>
    admin<{ summary: string; payload: Record<string, unknown> }>(
      `select summary, payload from public.activity_feed where type = 'client.account_linked' and client_id = $1 order by created_at, id`,
      [clientId],
    );

  it('Capo e Manager del cliente sì; gli altri no; senza Location no', async () => {
    expect(await link(U.socio, PILOT_CLIENT_ID, 'facebook', 'fb_uno', 'Pagina Uno')).toMatchObject({
      kind: 'facebook',
      externalId: 'fb_uno',
      label: 'Pagina Uno',
    });
    await link(U.giovanni, PILOT_CLIENT_ID, 'instagram', 'ig_uno');
    for (const [uid, client] of [
      [U.operatore, PILOT_CLIENT_ID],
      [U.ospite, PILOT_CLIENT_ID],
      [U.socio, senzaManager],
      [EVIL, PILOT_CLIENT_ID],
    ] as const)
      expect(await errorOf(link(uid, client, 'facebook', 'fb_x')), uid).toMatch(/permesso negato/);
    for (const kind of ['facebook', 'instagram', 'user'] as const)
      expect(await errorOf(link(U.giovanni, senzaLocation, kind, 'x_1')), kind).toMatch(
        /prima collega la Location GoHighLevel/,
      );
    expect(
      await errorOf(
        sql(U.giovanni, `select public.link_client_account($1, 'ghl', 'tiktok', 'x')`, [PILOT_CLIENT_ID]),
      ),
    ).toMatch(/account non ammesso/);
  });

  it('uno solo per tipo: sceglierne un altro sostituisce, e resta scritto chi lo ha cambiato', async () => {
    const [before] = (await as(U.giovanni).clientExtras.listAccounts(PILOT_CLIENT_ID)).filter(
      (a) => a.kind === 'facebook',
    );
    const after = await link(U.socio, PILOT_CLIENT_ID, 'facebook', 'fb_due', 'Pagina Due');
    expect(after.id).toBe(before?.id);
    expect(after).toMatchObject({ externalId: 'fb_due', label: 'Pagina Due' });
    expect(await socialOf(PILOT_CLIENT_ID)).toEqual(['facebook:fb_due', 'instagram:ig_uno']);
    // ripetere la stessa scelta non cambia nulla e non scrive altro
    await link(U.socio, PILOT_CLIENT_ID, 'facebook', 'fb_due');
    const rows = await feed(PILOT_CLIENT_ID);
    expect(rows.map((r) => r.summary)).toEqual([
      expect.stringMatching(/ha collegato la pagina Facebook a /),
      expect.stringMatching(/ha collegato l'account Instagram a /),
      expect.stringMatching(/ha cambiato la pagina Facebook di /),
    ]);
    expect(rows[2]?.payload).toEqual({
      service: 'ghl',
      kind: 'facebook',
      externalId: 'fb_due',
      previousExternalId: 'fb_uno',
    });
    // nemmeno scrivendo nella tabella ce ne stanno due
    expect(
      await errorOf(
        sql(
          U.giovanni,
          `insert into public.client_accounts (workspace_id, client_id, service, kind, external_id) values ($1, $2, 'ghl', 'facebook', 'fb_tre')`,
          [SP, PILOT_CLIENT_ID],
        ),
      ),
    ).toMatch(/client_accounts_social_uniq/);
  });

  it('una pagina o un Instagram di un altro cliente si rifiutano, senza dire di chi sono', async () => {
    const page = await errorOf(link(U.giovanni, senzaManager, 'facebook', 'FB_due'));
    expect(page).toBe("Questa pagina Facebook è già collegata a un'altra agenzia o a un altro cliente");
    expect(await errorOf(link(EVIL, clientB, 'instagram', 'ig_uno'))).toBe(
      "Questo account Instagram è già collegato a un'altra agenzia o a un altro cliente",
    );
    // anche quando sostituisce: resta quello di prima
    await link(U.giovanni, senzaManager, 'facebook', 'fb_sua');
    await errorOf(link(U.giovanni, senzaManager, 'facebook', 'fb_due'));
    expect(await socialOf(senzaManager)).toEqual(['facebook:fb_sua']);
    // la pagina lasciata libera si può agganciare altrove
    expect((await link(EVIL, clientB, 'facebook', 'fb_uno')).externalId).toBe('fb_uno');
  });

  it('lo stesso utente vale per più clienti, uno per cliente', async () => {
    await link(U.giovanni, PILOT_CLIENT_ID, 'user', 'utente_uno', 'Utente finto');
    await link(U.giovanni, senzaManager, 'user', 'utente_uno', 'Utente finto');
    await link(U.giovanni, senzaManager, 'user', 'utente_due');
    expect(await socialOf(PILOT_CLIENT_ID)).toContain('user:utente_uno');
    expect(await socialOf(senzaManager)).toEqual(['facebook:fb_sua', 'user:utente_due']);
    const rows = await feed(senzaManager);
    expect(rows.at(-1)?.summary).toMatch(/ha cambiato l'utente GoHighLevel dei post di /);
    expect(JSON.stringify(rows)).not.toContain('Utente finto');
  });

  it('la Location e gli account Meta restano come prima', async () => {
    expect(await errorOf(link(U.giovanni, senzaLocation, 'location', 'loc_demo_001'))).toBe(
      "Questa Location è già collegata a un'altra agenzia o a un altro cliente",
    );
    expect(await errorOf(link(U.giovanni, PILOT_CLIENT_ID, 'location', 'loc_nuova'))).toMatch(
      /ha già una Location/,
    );
    const meta = (clientId: string, externalId: string) =>
      as(U.giovanni).clientExtras.linkAccount(clientId, {
        service: 'meta-ads',
        kind: 'ad_account',
        externalId,
      });
    await meta(senzaLocation, 'act_111');
    expect((await meta(senzaLocation, 'act_222')).externalId).toBe('act_222');
    expect(await errorOf(meta(PILOT_CLIENT_ID, 'act_111'))).toMatch(/Questo account Meta è già collegato a/);
  });
});
