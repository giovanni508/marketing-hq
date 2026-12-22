import { PILOT_CLIENT_ID, WORKSPACE_IDS } from '@hq/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PgGateway } from '../src/pglite.ts';
import { createClientProfileRepository } from '../src/store/client-profile.ts';
import { createWorld, errorOf, U, type World, WS } from './world.ts';

/**
 * Offerte del cliente e opzioni per cliente (migrazione 20261220003500, decisioni 532-533): le RLS decidono chi le
 * scrive, e un'altra agenzia non le vede.
 */
let w: World;
beforeAll(async () => {
  w = await createWorld();
});
afterAll(async () => {
  await w.close();
});

const repo = (uid: string) => createClientProfileRepository(new PgGateway(w.root.db, uid));
const OFFER = { title: 'Prova e primo mese', details: null, price: '69 €', endsOn: '2027-01-31' };

describe('offerte del cliente', () => {
  it('il Capo le scrive e tutti i membri le leggono; Operatore e Viewer non le cambiano', async () => {
    await repo(U.giovanni).save(PILOT_CLIENT_ID, { offers: [OFFER] });
    expect(await repo(U.operatore).offers(PILOT_CLIENT_ID)).toEqual([OFFER]);
    for (const uid of [U.operatore, U.ospite])
      expect(await errorOf(repo(uid).save(PILOT_CLIENT_ID, { offers: [] }))).toBeTruthy();
    expect(await repo(U.giovanni).offers(PILOT_CLIENT_ID)).toHaveLength(1);
  });

  it('il profilo si scrive in una volta sola: se una voce non passa, non cambia nemmeno il resto', async () => {
    await repo(U.giovanni).save(PILOT_CLIENT_ID, {
      brandVoice: 'Voce vecchia',
      services: ['Yoga', 'Pilates'],
      priceList: { mensile: '79 €' },
      competitors: [{ name: 'Rivale', website: 'https://rivale.example' }],
      offers: [OFFER],
    });
    const before = await w.capo.clients.get(PILOT_CLIENT_ID);
    expect(before).toMatchObject({
      brandVoice: 'Voce vecchia',
      services: ['Yoga', 'Pilates'],
      priceList: { mensile: '79 €' },
      competitors: [{ name: 'Rivale', website: 'https://rivale.example' }],
    });
    const huge = Array.from({ length: 60 }, () => ({ ...OFFER, details: 'x'.repeat(900) }));
    expect(
      await errorOf(repo(U.giovanni).save(PILOT_CLIENT_ID, { brandVoice: 'Voce nuova', offers: huge })),
    ).toBeTruthy();
    expect((await w.capo.clients.get(PILOT_CLIENT_ID))?.brandVoice).toBe('Voce vecchia');
    expect(await repo(U.giovanni).offers(PILOT_CLIENT_ID)).toEqual([OFFER]);
    // chi non può scrivere lo sa: le RLS non toccano righe e non danno errore da sole
    const denied = await repo(U.operatore)
      .save(PILOT_CLIENT_ID, { brandVoice: 'Mia' })
      .catch((e) => e);
    expect(denied).toMatchObject({ name: 'HqStoreError', code: '42501' });
  });
});

describe('opzioni di un agente per cliente', () => {
  it('chi opera sul cliente le salva; il Viewer no; chi è fuori dall’agenzia non le vede', async () => {
    await repo(U.giovanni).setAgentOptions(WS, PILOT_CLIENT_ID, 'tony-stark', { offerta: 'Solo di qui' });
    expect(await repo(U.giovanni).agentOptions(PILOT_CLIENT_ID, 'tony-stark')).toEqual({
      offerta: 'Solo di qui',
    });
    expect(
      await errorOf(repo(U.ospite).setAgentOptions(WS, PILOT_CLIENT_ID, 'tony-stark', { offerta: 'x' })),
    ).toContain('row-level security');
    // un cliente di un'agenzia non si aggancia all'altra
    expect(
      await errorOf(
        repo(U.giovanni).setAgentOptions(WORKSPACE_IDS.giovanni, PILOT_CLIENT_ID, 'tony-stark', {}),
      ),
    ).toBeTruthy();
    const outsider = createClientProfileRepository(
      new PgGateway(w.root.db, '00000000-0000-4000-8000-0000000000f9'),
    );
    expect(await outsider.agentOptions(PILOT_CLIENT_ID, 'tony-stark')).toBeNull();
    expect(await outsider.offers(PILOT_CLIENT_ID)).toEqual([]);
  });
});
