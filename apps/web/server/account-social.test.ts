import {
  type AccountDiscovery,
  type ClientAccount,
  DEMO_USER_IDS,
  PILOT_CLIENT_ID,
  WORKSPACE_IDS,
} from '@hq/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { DataError } from '../src/data/types.ts';
import { createRuntime, type Runtime } from './runtime.ts';
import { BackendService } from './service.ts';

const WS = WORKSPACE_IDS.salesProcess;
const U = DEMO_USER_IDS;

async function rejects(p: Promise<unknown>): Promise<DataError> {
  try {
    await p;
  } catch (e) {
    return e as DataError;
  }
  throw new Error('la chiamata doveva fallire');
}

/** «Trova gli account social» (decisione 563) a livello server: simulazione, PGlite, computer finto, id finti. */
describe('account social (livello server, simulazione)', () => {
  let rt: Runtime;
  const as = (id: string) => new BackendService(rt, id);
  const call = <T>(s: BackendService, m: string, ...a: unknown[]) => s.call(m, a) as Promise<T>;
  const start = (u: string, clientId: string) =>
    call<AccountDiscovery>(as(u), 'startSocialAccountSearch', WS, clientId);
  const untilDone = async (u: string, id: string): Promise<AccountDiscovery> => {
    for (let i = 0; i < 300; i++) {
      const d = await call<AccountDiscovery>(as(u), 'getAccountDiscovery', WS, id);
      if (d.phase === 'fatto' || d.phase === 'errore' || d.phase === 'annullato') return d;
      await new Promise((r) => setTimeout(r, 30));
    }
    throw new Error('la ricerca non finisce');
  };
  const accountsOf = async (slug: string) =>
    (await call<{ accounts: ClientAccount[] }>(as(U.giovanni), 'getClientDetail', WS, slug)).accounts;
  const social = (list: ClientAccount[]) =>
    list
      .filter((a) => ['facebook', 'instagram', 'user'].includes(a.kind))
      .map((a) => `${a.kind}:${a.externalId}`)
      .sort();
  const newClient = (name: string) =>
    call<{ client: { id: string; slug: string } }>(as(U.giovanni), 'createClient', WS, {
      name,
      accounts: [],
    }).then((r) => r.client);
  const locate = (clientId: string, externalId: string) =>
    call(as(U.giovanni), 'linkClientAccount', WS, clientId, { service: 'ghl', kind: 'location', externalId });

  beforeAll(async () => {
    rt = await createRuntime({ dataDir: null, driveDir: null, stateFile: null, llmDelayMs: 50, pollMs: 20 });
  }, 60_000);
  afterAll(async () => {
    await rt.close();
  });

  it('cliente pilota: trova una pagina, un Instagram e un utente finti e li collega da solo', async () => {
    expect(await call(as(U.socio), 'getSocialAccountSearch', WS, PILOT_CLIENT_ID)).toBeNull();
    const d = await start(U.socio, PILOT_CLIENT_ID);
    expect(d).toMatchObject({ kind: 'social', clientId: PILOT_CLIENT_ID, requestedBy: U.socio });
    const done = await untilDone(U.socio, d.id);
    expect(done.phase).toBe('fatto');
    expect(done.social?.facebook).toMatchObject({ status: 'ok', linkedId: 'finto_fb_loc_demo_001' });
    expect(done.social?.user.candidates).toHaveLength(2);

    const { accounts, client } = await call<{ accounts: ClientAccount[]; client: { slug: string } }>(
      as(U.giovanni),
      'getClientDetail',
      WS,
      (await call<Array<{ client: { id: string; slug: string } }>>(as(U.giovanni), 'listClients', WS)).find(
        (c) => c.client.id === PILOT_CLIENT_ID,
      )?.client.slug,
    );
    expect(social(accounts)).toEqual([
      'facebook:finto_fb_loc_demo_001',
      'instagram:finto_ig_loc_demo_001',
      'user:finto_utente_agenzia',
    ]);
    // l'ultima ricerca si ritrova riaprendo la pagina: chi l'ha chiesta e il Capo
    for (const u of [U.socio, U.giovanni])
      expect((await call<AccountDiscovery>(as(u), 'getSocialAccountSearch', WS, PILOT_CLIENT_ID)).id).toBe(
        d.id,
      );
    expect(await call(as(U.operatore), 'getSocialAccountSearch', WS, PILOT_CLIENT_ID)).toBeNull();
    // l'altro utente si può scegliere, e prende il posto del primo
    await call(as(U.socio), 'linkClientAccount', WS, PILOT_CLIENT_ID, {
      service: 'ghl',
      kind: 'user',
      externalId: 'finto_utente_due',
      label: 'Secondo utente di prova (finto)',
    });
    expect(social(await accountsOf(client.slug))).toContain('user:finto_utente_due');
    expect(social(await accountsOf(client.slug))).toHaveLength(3);
    // cercare di nuovo rispetta la scelta della persona
    const again = await untilDone(U.socio, (await start(U.socio, PILOT_CLIENT_ID)).id);
    expect(again.social?.user.linkedId).toBe('finto_utente_due');
    expect(social(await accountsOf(client.slug))).toContain('user:finto_utente_due');
  });

  it('gli account social non contano come GoHighLevel e Meta collegati', async () => {
    const c = await newClient('Cliente social finto');
    await locate(c.id, 'loc_finta_social');
    await untilDone(U.giovanni, (await start(U.giovanni, c.id)).id);
    expect(social(await accountsOf(c.slug))).toHaveLength(3);
    const card = (
      await call<Array<{ client: { id: string }; accountsOk: boolean }>>(as(U.giovanni), 'listClients', WS)
    ).find((x) => x.client.id === c.id);
    expect(card?.accountsOk).toBe(false);
  });

  it('due clienti: lo stesso utente sì, la stessa pagina no e non si dice di chi è', async () => {
    const c = await newClient('Secondo cliente finto');
    await locate(c.id, 'loc_finta_due');
    const link = (kind: string, externalId: string) =>
      call<ClientAccount>(as(U.giovanni), 'linkClientAccount', WS, c.id, {
        service: 'ghl',
        kind,
        externalId,
      });
    expect((await link('user', 'finto_utente_due')).externalId).toBe('finto_utente_due');
    const e = await rejects(link('facebook', 'finto_fb_loc_demo_001'));
    expect(e.code).toBe('conflict');
    expect(e.message).toMatch(/pagina Facebook è già collegata/);
    expect(e.message).not.toMatch(/Pilota/);
  });

  it('senza Location non si cerca e lo si dice; Operatore, Viewer e clienti sconosciuti no', async () => {
    const c = await newClient('Cliente senza Location');
    const e = await rejects(start(U.giovanni, c.id));
    expect(e.code).toBe('invalid');
    expect(e.message).toMatch(/prima collega la Location GoHighLevel/i);
    for (const u of [U.operatore, U.ospite])
      expect(['forbidden', 'not_found']).toContain((await rejects(start(u, PILOT_CLIENT_ID))).code);
    expect((await rejects(start(U.giovanni, '00000000-0000-4000-8000-00000000dead'))).code).toBe('not_found');
    // il cliente di un'altra agenzia, chiesto da qui, non esiste
    expect(
      (
        await rejects(
          call(as(U.giovanni), 'startSocialAccountSearch', WORKSPACE_IDS.giovanni, PILOT_CLIENT_ID),
        )
      ).code,
    ).toBe('not_found');
  });
});
