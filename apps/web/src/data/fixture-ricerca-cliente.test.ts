import { ClientResearch, isResearchActive, PILOT_CLIENT_ID, WORKSPACE_IDS } from '@hq/core/browser';
import { describe, expect, it } from 'vitest';
import { FixtureDataSource } from './fixture-source';

const SP = WORKSPACE_IDS.salesProcess;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Ricerca attiva del cliente nei dati di esempio (decisione 582): stesse regole del server. */
describe('fixture: ricerca del cliente', { timeout: 60_000 }, () => {
  async function as(email: string) {
    const ds = new FixtureDataSource();
    ds.discoveryStepMs = 30;
    await ds.signIn({ method: 'google', email });
    return ds;
  }
  async function untilDone(ds: FixtureDataSource, id: string) {
    for (let i = 0; i < 200; i++) {
      const r = await ds.getClientResearch(SP, id);
      if (r && !isResearchActive(r.phase)) return r;
      await wait(20);
    }
    throw new Error('la ricerca non finisce');
  }

  it('trova, chiede conferma e salva in scheda e memoria', async () => {
    const ds = await as('giovanni@example.com');
    const { client } = await ds.createClient(SP, { name: 'Bar Prova', accounts: [] });
    await ds.startClientResearch(SP, client.id);
    const r = await untilDone(ds, client.id);
    expect(ClientResearch.safeParse(r).success).toBe(true);
    const seen = async () => (await ds.listClients(SP)).find((c) => c.client.id === client.id);
    expect((await seen())?.research).toBe('da_confermare');
    const accepted = (r.web?.findings ?? []).map((f) => ({ id: f.id }));
    const out = await ds.confirmClientResearch(SP, client.id, { requestId: r.requestId, accepted });
    expect(out.saved).toBe(accepted.length);
    expect((await seen())?.client.website).toBe('https://www.barprova.example');
    expect((await seen())?.research).toBeNull();
    const memory = (await ds.listMemory(SP)).filter((m) => m.clientId === client.id);
    expect(memory.some((m) => m.title.startsWith('Dati pubblici'))).toBe(true);
    await expect(
      ds.confirmClientResearch(SP, client.id, { requestId: r.requestId, accepted: [] }),
    ).rejects.toMatchObject({ code: 'conflict' });
  });

  it('il cliente pilota ha già la Location: si vede il lavoro fatto; chi non lo gestisce non chiede', async () => {
    const ds = await as('socio.demo@example.com');
    await ds.startClientResearch(SP, PILOT_CLIENT_ID, { scope: 'ghl' });
    const r = await untilDone(ds, PILOT_CLIENT_ID);
    expect(r.web).toBeNull();
    expect(r.ghl?.work?.sections.length).toBeGreaterThan(3);
    const op = await as('operatore.demo@example.com');
    await expect(op.startClientResearch(SP, PILOT_CLIENT_ID)).rejects.toMatchObject({ code: 'forbidden' });
    expect(await op.getClientResearch(SP, PILOT_CLIENT_ID)).toBeNull();
  });
});
