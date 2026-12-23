import { DEMO_USER_IDS, WORKSPACE_IDS } from '@hq/core/browser';
import { describe, expect, it } from 'vitest';
import { FixtureDataSource } from './fixture-source';
import { DataError } from './types';

const SP = WORKSPACE_IDS.salesProcess;
const U = DEMO_USER_IDS;

async function as(email: string) {
  const ds = new FixtureDataSource();
  await ds.signIn({ method: 'google', email });
  return ds;
}

/** "Aggiorna i connettori" nella demo (decisione 377): stessa forma del server vero. */
describe('demo: «Riprova adesso» (decisione 553)', () => {
  it('toglie la pausa ai miei computer; non a chi guarda soltanto', async () => {
    const ds = await as('giovanni@example.com');
    await ds.resumeMyComputers(SP);
    const me = (await ds.getConnectionsMatrix(SP, null)).people.find((p) => p.userId === U.giovanni);
    expect(me?.devices.every((d) => d.pausedUntil === null)).toBe(true);
    const viewer = await as('ospite.demo@example.com');
    const e = await viewer.resumeMyComputers(SP).catch((x) => x);
    expect((e as DataError).code).toBe('forbidden');
  });
});

describe('demo: refreshMyConnectors', { timeout: 60_000 }, () => {
  it('accoda un controllo; una seconda richiesta lo riconosce; poi l\u2019ora dell\u2019ultimo controllo si aggiorna', async () => {
    const ds = await as('giovanni@example.com');
    const before = (await ds.getConnectionsMatrix(SP, null)).people.find((p) => p.userId === U.giovanni);
    expect(before?.lastCheckedAt).toBeTruthy();
    const first = await ds.refreshMyConnectors(SP);
    expect(first.state).toBe('queued');
    const second = await ds.refreshMyConnectors(SP);
    expect(second).toEqual({ state: 'already_running', startedAt: first.startedAt });
    await new Promise((r) => setTimeout(r, 3300));
    const after = (await ds.getConnectionsMatrix(SP, null)).people.find((p) => p.userId === U.giovanni);
    expect(new Date(after?.lastCheckedAt as string).getTime()).toBeGreaterThanOrEqual(
      new Date(first.startedAt).getTime(),
    );
    expect(after?.lastCheckedAt).not.toBe(before?.lastCheckedAt);
    // finito: se ne può chiedere un altro
    await new Promise((r) => setTimeout(r, 1000));
    expect((await ds.refreshMyConnectors(SP)).state).toBe('queued');
  });

  it('senza un computer collegato: errore leggibile; Viewer: negato', async () => {
    const op = await as('operatore.demo@example.com');
    const e = await op.refreshMyConnectors(SP).catch((x) => x);
    expect(e).toBeInstanceOf(DataError);
    expect((e as DataError).code).toBe('blocked');
    expect((e as DataError).message).toMatch(/Nessun computer tuo/);
    const viewer = await as('ospite.demo@example.com');
    const v = await viewer.refreshMyConnectors(SP).catch((x) => x);
    expect((v as DataError).code).toBe('forbidden');
  });
});
