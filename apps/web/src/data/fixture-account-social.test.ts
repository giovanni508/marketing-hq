import {
  AccountDiscovery,
  type ClientAccount,
  isSocialAccount,
  PILOT_CLIENT_ID,
  type RawSocialResult,
  sampleSocialResult,
  WORKSPACE_IDS,
} from '@hq/core/browser';
import { describe, expect, it } from 'vitest';
import { FixtureDataSource } from './fixture-source';

const SP = WORKSPACE_IDS.salesProcess;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const page = (id: string, name: string, expired = false) => ({
  id,
  name,
  platform: 'facebook',
  type: 'page',
  expired,
});

/** Ricerca degli account social nella demo (decisione 563): stesse regole delle RPC, id finti. */
describe('fixture: account social', { timeout: 60_000 }, () => {
  async function as(email: string) {
    const ds = new FixtureDataSource();
    ds.discoveryStepMs = 20;
    await ds.signIn({ method: 'google', email });
    return ds;
  }
  const capo = () => as('giovanni@example.com');
  async function search(ds: FixtureDataSource, clientId: string) {
    const d = await ds.startSocialAccountSearch(SP, clientId);
    for (let i = 0; i < 200; i++) {
      const cur = await ds.getAccountDiscovery(SP, d.id);
      if (cur.phase === 'fatto' || cur.phase === 'annullato') return cur;
      await wait(15);
    }
    throw new Error('la ricerca non finisce');
  }
  async function newClient(ds: FixtureDataSource, name: string, location: string | null) {
    const { client } = await ds.createClient(SP, { name, accounts: [] });
    if (location)
      await ds.linkClientAccount(SP, client.id, { service: 'ghl', kind: 'location', externalId: location });
    return client;
  }
  const socialOf = async (ds: FixtureDataSource, slug: string) =>
    (await ds.getClientDetail(SP, slug)).accounts
      .filter((a: ClientAccount) => isSocialAccount(a))
      .map((a) => `${a.kind}:${a.externalId}`)
      .sort();

  it('uno per tipo: si collegano da soli, e l’ultima ricerca si ritrova', async () => {
    const ds = await capo();
    const c = await newClient(ds, 'Cliente Finto', 'loc_finta_1');
    expect(await ds.getSocialAccountSearch(SP, c.id)).toBeNull();
    const d = await search(ds, c.id);
    expect(AccountDiscovery.safeParse(d).success).toBe(true);
    expect(d).toMatchObject({ kind: 'social', phase: 'fatto', locationId: 'loc_finta_1' });
    expect(await socialOf(ds, c.slug)).toEqual([
      'facebook:finto_fb_loc_finta_1',
      'instagram:finto_ig_loc_finta_1',
      'user:finto_utente_agenzia',
    ]);
    expect((await ds.getSocialAccountSearch(SP, c.id))?.id).toBe(d.id);
  });

  it('più pagine: non collega nulla, sceglie la persona; una nuova scelta prende il posto della prima', async () => {
    const ds = await capo();
    const c = await newClient(ds, 'Cliente Finto', 'loc_finta_2');
    ds.socialFound = (loc): RawSocialResult => ({
      ...sampleSocialResult(loc),
      accounts: [page('finto_fb_a', 'Pagina A'), page('finto_fb_b', 'Pagina B')],
    });
    const d = await search(ds, c.id);
    expect(d.social?.facebook).toMatchObject({ linkedId: null });
    expect(d.social?.facebook.candidates).toHaveLength(2);
    expect(d.social?.instagram.message).toMatch(/Marketing, Pianificatore social, poi riprova/);
    expect(await socialOf(ds, c.slug)).toEqual(['user:finto_utente_agenzia']);

    const pick = (externalId: string) =>
      ds.linkClientAccount(SP, c.id, { service: 'ghl', kind: 'facebook', externalId, label: 'Pagina' });
    const first = await pick('finto_fb_a');
    const second = await pick('finto_fb_b');
    expect(second.id).toBe(first.id);
    expect(await socialOf(ds, c.slug)).toEqual(['facebook:finto_fb_b', 'user:finto_utente_agenzia']);
    // una nuova ricerca non cambia la scelta
    expect((await search(ds, c.id)).social?.facebook.linkedId).toBe('finto_fb_b');
  });

  it('pagina scaduta: non si collega e si dice di ricollegarla', async () => {
    const ds = await capo();
    const c = await newClient(ds, 'Cliente Finto', 'loc_finta_3');
    ds.socialFound = (loc) => ({
      ...sampleSocialResult(loc),
      accounts: [page('finto_fb_a', 'Pagina A', true)],
    });
    const d = await search(ds, c.id);
    expect(d.social?.facebook.message).toMatch(/è scaduto\. Ricollegala in GoHighLevel/);
    expect(await socialOf(ds, c.slug)).toEqual(['user:finto_utente_agenzia']);
  });

  it('stesso utente per due clienti sì; stessa pagina no, senza dire di chi è', async () => {
    const ds = await capo();
    const a = await newClient(ds, 'Cliente Uno', 'loc_finta_4');
    const b = await newClient(ds, 'Cliente Due', 'loc_finta_5');
    ds.socialFound = () => sampleSocialResult('condivisa');
    await search(ds, a.id);
    const d = await search(ds, b.id);
    expect(d.social?.facebook).toMatchObject({ status: 'error', linkedId: null });
    expect(d.social?.facebook.message).toMatch(/^Questa pagina Facebook è già collegata/);
    expect(d.social?.facebook.message).not.toMatch(/Cliente Uno/);
    expect(d.social?.instagram.message).toMatch(/^Questo account Instagram è già collegato/);
    expect(await socialOf(ds, b.slug)).toEqual(['user:finto_utente_agenzia']);
  });

  it('senza Location: errore leggibile, sia a cercare sia a collegare', async () => {
    const ds = await capo();
    const c = await newClient(ds, 'Cliente Finto', null);
    await expect(ds.startSocialAccountSearch(SP, c.id)).rejects.toMatchObject({
      code: 'invalid',
      message: expect.stringMatching(/Prima collega la Location/),
    });
    await expect(
      ds.linkClientAccount(SP, c.id, { service: 'ghl', kind: 'facebook', externalId: 'finto_fb_a' }),
    ).rejects.toMatchObject({ code: 'invalid' });
  });

  it('Manager che segue il cliente sì; Operatore e Viewer no; annullare ferma tutto', async () => {
    for (const email of ['operatore.demo@example.com', 'ospite.demo@example.com'])
      await expect((await as(email)).startSocialAccountSearch(SP, PILOT_CLIENT_ID)).rejects.toMatchObject({
        code: 'forbidden',
      });
    const ds = await as('socio.demo@example.com');
    ds.discoveryStepMs = 400;
    const d = await ds.startSocialAccountSearch(SP, PILOT_CLIENT_ID);
    // già aperta: torna quella
    expect((await ds.startSocialAccountSearch(SP, PILOT_CLIENT_ID)).id).toBe(d.id);
    expect((await ds.cancelAccountDiscovery(SP, d.id)).phase).toBe('annullato');
    await wait(700);
    expect((await ds.getAccountDiscovery(SP, d.id)).social).toBeNull();
  });
});
