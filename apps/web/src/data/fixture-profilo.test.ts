import { PILOT_CLIENT_ID, WORKSPACE_IDS } from '@hq/core/browser';
import { describe, expect, it } from 'vitest';
import { FixtureDataSource } from './fixture-source';
import { DataError } from './types';

/** Demo: profilo del cliente e opzioni per cliente, con le stesse regole del servizio (decisioni 532-533). */
const SP = WORKSPACE_IDS.salesProcess;

async function as(email: string) {
  const ds = new FixtureDataSource();
  await ds.signIn({ method: 'google', email });
  return ds;
}

describe('profilo e opzioni per cliente nella demo', () => {
  it('il Capo salva il profilo e le opzioni proprie del cliente; quelle dell’agenzia restano', async () => {
    const capo = await as('giovanni@example.com');
    const saved = await capo.updateClientProfile(SP, PILOT_CLIENT_ID, {
      offers: [{ title: 'Prova a 15 €', endsOn: '2027-01-31' }],
      brandVoice: 'Diretto',
    });
    expect(saved).toMatchObject({ brandVoice: 'Diretto', canEdit: true });
    expect(saved.offers).toHaveLength(1);
    await expect(
      capo.updateClientProfile(SP, PILOT_CLIENT_ID, { offers: [{ title: '' }] }),
    ).rejects.toBeInstanceOf(DataError);

    await capo.saveAgentOptions(SP, 'clark-kent', { firma: 'Del cliente' }, PILOT_CLIENT_ID);
    expect((await capo.getAgentDetail(SP, 'clark-kent', PILOT_CLIENT_ID)).optionValues.firma).toBe(
      'Del cliente',
    );
    expect((await capo.getAgentDetail(SP, 'clark-kent', null)).optionValues.firma).not.toBe('Del cliente');
  }, 20_000);

  it('nome, settore, sito e stato si correggono dopo la creazione', async () => {
    const capo = await as('giovanni@example.com');
    const { client } = await capo.createClient(SP, { name: 'Errore Demo' });
    const [sector] = await capo.listSectors(SP);
    await capo.updateClient(SP, client.id, {
      name: 'Giusto Demo',
      website: 'https://giusto.example',
      sectorId: sector?.id,
      status: 'paused',
    });
    const d = await capo.getClientDetail(SP, client.slug);
    expect(d.client).toMatchObject({ name: 'Giusto Demo', slug: 'errore-demo', status: 'paused' });
    expect(d.sectors.map((s) => s.sector.id)).toEqual([sector?.id]);
    await expect(capo.updateClient(SP, client.id, { name: '' })).rejects.toBeInstanceOf(DataError);
  }, 20_000);

  it('un profilo sbagliato si dice prima di creare il cliente, in italiano', async () => {
    const capo = await as('giovanni@example.com');
    const before = (await capo.listClients(SP)).length;
    await expect(
      capo.createClient(SP, { name: 'Nuovo Demo', profile: { offers: [{ title: ' ' }] } }),
    ).rejects.toMatchObject({ code: 'invalid', message: 'ogni offerta ha bisogno di un titolo' });
    expect(await capo.listClients(SP)).toHaveLength(before);
    const r = await capo.createClient(SP, { name: 'Nuovo Demo', profile: { brandVoice: '' } });
    expect(r.profile).toBe('saved');
    expect((await capo.getClientProfile(SP, r.client.id)).brandVoice).toBeNull();
  }, 20_000);
});
