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
    await repo(U.giovanni).setOffers(PILOT_CLIENT_ID, [OFFER]);
    expect(await repo(U.operatore).offers(PILOT_CLIENT_ID)).toEqual([OFFER]);
    for (const uid of [U.operatore, U.ospite])
      expect(await errorOf(repo(uid).setOffers(PILOT_CLIENT_ID, []))).toBeTruthy();
    expect(await repo(U.giovanni).offers(PILOT_CLIENT_ID)).toHaveLength(1);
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
