import { WORKSPACE_IDS } from '@hq/core/browser';
import { describe, expect, it } from 'vitest';
import { FixtureDataSource } from './fixture-source';

const SP = WORKSPACE_IDS.salesProcess;
const GV = WORKSPACE_IDS.giovanni;
const ID = '123456789012-' + 'abcdefghijklmnopqrstuv.apps.googleusercontent.com';
const SECRET = 'GOCSPX-' + 'abcdefghijklmnopqrstuvwxyz12';

/** Google Drive dell'agenzia nelle fixture (decisioni 364-371): stesse regole del servizio vero. */
describe('fixture: Google Drive dell’agenzia', { timeout: 60_000 }, () => {
  async function as(email: string) {
    const ds = new FixtureDataSource();
    await ds.signIn({ method: 'google', email });
    return ds;
  }

  it('il Capo configura; gli altri vedono stato e ID mascherato; il secret non esce mai', async () => {
    const ds = await as('giovanni@example.com');
    expect((await ds.getDriveClient(SP)).configured).toBe(false);
    const st = await ds.setDriveClient(SP, { clientId: ID, clientSecret: SECRET });
    expect(st).toMatchObject({
      configured: true,
      clientId: ID,
      clientIdMasked: '123456…apps.googleusercontent.com',
    });
    expect(JSON.stringify(await ds.getDriveClient(SP))).not.toContain(SECRET);
    // cambia persona nella stessa fixture: Operatore Demo
    await ds.signIn({ method: 'google', email: 'operatore.demo@example.com' });
    const seen = await ds.getDriveClient(SP);
    expect(seen).toMatchObject({ configured: true, clientId: null });
    expect(JSON.stringify(seen)).not.toContain('abcdefghij');
    expect(JSON.stringify(seen)).not.toContain(SECRET);
  });

  it('solo il Capo scrive e toglie; valori storti rifiutati senza ripeterli', async () => {
    const ds = await as('socio.demo@example.com');
    for (const run of [
      () => ds.setDriveClient(SP, { clientId: ID, clientSecret: SECRET }),
      () => ds.clearDriveClient(SP),
    ])
      await expect(run()).rejects.toMatchObject({ code: 'forbidden' });
    const capo = await as('giovanni@example.com');
    await expect(
      capo.setDriveClient(SP, { clientId: 'x.example.com', clientSecret: SECRET }),
    ).rejects.toMatchObject({
      code: 'invalid',
    });
    const bad = await capo
      .setDriveClient(SP, { clientId: ID, clientSecret: 'segreto-qualsiasi' })
      .catch((e: Error) => e);
    expect(bad).toMatchObject({ code: 'invalid' });
    expect((bad as Error).message).not.toContain('segreto-qualsiasi');
  });

  it('ogni agenzia ha il suo client e il registro lo racconta senza i valori', async () => {
    const ds = await as('giovanni@example.com');
    await ds.setDriveClient(SP, { clientId: ID, clientSecret: SECRET });
    expect((await ds.getDriveClient(GV)).configured).toBe(false);
    const feed = (await ds.getCave(SP, null)).feed.map((e) => e.summary);
    expect(feed).toContain('Il Capo ha configurato Google Drive');
    expect(JSON.stringify((await ds.getCave(SP, null)).feed)).not.toContain(SECRET);
    await ds.clearDriveClient(SP);
    expect((await ds.getDriveClient(SP)).configured).toBe(false);
    expect((await ds.getCave(SP, null)).feed.map((e) => e.summary)).toContain(
      'Il Capo ha tolto la configurazione di Google Drive',
    );
  });
});
