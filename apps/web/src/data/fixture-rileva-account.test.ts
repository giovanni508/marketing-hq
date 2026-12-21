import { AccountDiscovery, PILOT_CLIENT_ID, WORKSPACE_IDS } from '@hq/core/browser';
import { describe, expect, it } from 'vitest';
import { FixtureDataSource } from './fixture-source';

const SP = WORKSPACE_IDS.salesProcess;
const HINTS = { name: 'Pizzeria Ancora', website: 'https://www.pizzeriaancora.example' };
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Rilevamento degli account GHL e Meta nelle fixture (decisioni 390-397): stesse regole della RPC, account di esempio. */
describe('fixture: rileva account', { timeout: 60_000 }, () => {
  async function as(email: string, stepMs = 30) {
    const ds = new FixtureDataSource();
    ds.discoveryStepMs = stepMs;
    await ds.signIn({ method: 'google', email });
    return ds;
  }
  async function untilDone(ds: FixtureDataSource, id: string) {
    for (let i = 0; i < 200; i++) {
      const d = await ds.getAccountDiscovery(SP, id);
      if (d.phase === 'fatto' || d.phase === 'errore' || d.phase === 'annullato') return d;
      await wait(20);
    }
    throw new Error('la ricerca non finisce');
  }

  it('fasi in ordine, poi candidati ordinati per somiglianza per GHL e per Meta', async () => {
    const ds = await as('giovanni@example.com', 400);
    const d = await ds.startAccountDiscovery(SP, { clientId: null, hints: HINTS });
    expect(AccountDiscovery.safeParse(d).success).toBe(true);
    expect(d.phase).toBe('in_coda');
    const seen = new Set<string>([d.phase]);
    let cur = d;
    while (cur.phase !== 'fatto') {
      cur = await ds.getAccountDiscovery(SP, d.id);
      seen.add(cur.phase);
      await wait(10);
    }
    expect([...seen]).toEqual(['in_coda', 'cerco_ghl', 'cerco_meta', 'fatto']);
    expect(AccountDiscovery.safeParse(cur).success).toBe(true);
    expect(cur.ghl?.candidates[0]).toMatchObject({
      name: 'Pizzeria Ancora - Roma',
      externalId: 'kQ3vN8xZp2LmR7tYb4Wc',
    });
    expect(cur.meta?.candidates[0]).toMatchObject({ externalId: 'act_410298374651029', score: 1 });
    expect(cur.ghl?.candidates).toHaveLength(5);
    for (const s of [cur.ghl, cur.meta])
      for (let i = 1; i < (s?.candidates.length ?? 0); i++)
        expect(s?.candidates[i - 1]?.score).toBeGreaterThanOrEqual(s?.candidates[i]?.score ?? 0);
  });

  it('Capo e Manager sì; Operatore e Viewer no; il Manager solo per i clienti che segue', async () => {
    for (const email of ['operatore.demo@example.com', 'ospite.demo@example.com']) {
      const ds = await as(email);
      await expect(ds.startAccountDiscovery(SP, { clientId: null, hints: HINTS })).rejects.toMatchObject({
        code: 'forbidden',
      });
    }
    const m = await as('socio.demo@example.com');
    expect((await m.startAccountDiscovery(SP, { clientId: PILOT_CLIENT_ID, hints: HINTS })).clientId).toBe(
      PILOT_CLIENT_ID,
    );
  });

  it('indizi non validi: nessuna ricerca', async () => {
    const ds = await as('giovanni@example.com');
    await expect(ds.startAccountDiscovery(SP, { clientId: null, hints: { name: '' } })).rejects.toMatchObject(
      {
        code: 'invalid',
      },
    );
    await expect(
      ds.startAccountDiscovery(SP, { clientId: null, hints: { name: 'X', website: 'javascript:alert(1)' } }),
    ).rejects.toMatchObject({ code: 'invalid' });
  });

  it("annullare ferma la ricerca; una nuova ritira la precedente; la legge solo chi l'ha chiesta o il Capo", async () => {
    const ds = await as('socio.demo@example.com', 600);
    const a = await ds.startAccountDiscovery(SP, { clientId: null, hints: HINTS });
    const c = await ds.cancelAccountDiscovery(SP, a.id);
    expect(c.phase).toBe('annullato');
    await wait(120);
    expect((await ds.getAccountDiscovery(SP, a.id)).phase).toBe('annullato');
    const b = await ds.startAccountDiscovery(SP, { clientId: null, hints: HINTS });
    const b2 = await ds.startAccountDiscovery(SP, { clientId: null, hints: { name: 'Altro' } });
    expect((await ds.getAccountDiscovery(SP, b.id)).phase).toBe('annullato');
    expect(['in_coda', 'cerco_ghl']).toContain((await ds.getAccountDiscovery(SP, b2.id)).phase);
    // un'altra persona (non Capo) non la vede
    await ds.signIn({ method: 'google', email: 'operatore.demo@example.com' });
    await expect(ds.getAccountDiscovery(SP, b2.id)).rejects.toMatchObject({ code: 'not_found' });
    await expect(ds.cancelAccountDiscovery(SP, b2.id)).rejects.toMatchObject({ code: 'forbidden' });
    // il Capo sì
    await ds.signIn({ method: 'google', email: 'giovanni@example.com' });
    expect((await ds.getAccountDiscovery(SP, b2.id)).id).toBe(b2.id);
  });

  it("connettore mancante o da ricollegare: l'altro servizio funziona e il messaggio dice cosa fare", async () => {
    const ds = await as('giovanni@example.com');
    ds.discoveryStatus = { meta: 'not_connected', ghl: 'needs_auth' };
    const d = await ds.startAccountDiscovery(SP, { clientId: null, hints: HINTS });
    const done = await untilDone(ds, d.id);
    expect(done.ghl).toMatchObject({ status: 'needs_auth', candidates: [] });
    expect(done.ghl?.message).toMatch(/ricollega GoHighLevel/);
    expect(done.meta).toMatchObject({ status: 'not_connected', candidates: [] });
    expect(done.meta?.message).toMatch(/collega Meta Ads/);
  });

  it('collegare un account a un cliente: Capo e Manager assegnato; una Location sola; risorsa già usata = errore leggibile', async () => {
    const ds = await as('giovanni@example.com');
    const created = await ds.createClient(SP, { name: 'Cliente Prova', accounts: [] });
    const cid = created.client.id;
    const loc = {
      service: 'ghl',
      kind: 'location',
      externalId: 'kQ3vN8xZp2LmR7tYb4Wc',
      label: 'Pizzeria Ancora - Roma',
    };
    const a = await ds.linkClientAccount(SP, cid, loc);
    expect(a).toMatchObject({ clientId: cid, service: 'ghl', externalId: loc.externalId });
    expect((await ds.getClientDetail(SP, created.client.slug)).accounts.map((x) => x.externalId)).toContain(
      loc.externalId,
    );
    // ripetere è innocuo; una seconda Location no
    expect((await ds.linkClientAccount(SP, cid, loc)).id).toBe(a.id);
    await expect(
      ds.linkClientAccount(SP, cid, { ...loc, externalId: 'hT6dJ1sKe9UoA5fGq0Zx' }),
    ).rejects.toMatchObject({ code: 'invalid', message: expect.stringMatching(/ha già una Location/) });
    // la stessa Location su un altro cliente: errore senza dire di chi è
    const other = await ds.createClient(SP, { name: 'Altro Cliente', accounts: [] });
    const err = await ds.linkClientAccount(SP, other.client.id, loc).catch((e: Error) => e);
    expect(err).toMatchObject({ code: 'conflict' });
    expect((err as Error).message).toMatch(
      /Questa Location è già collegata a un'altra agenzia o a un altro cliente/,
    );
    expect((err as Error).message).not.toMatch(/Cliente Prova/);
    // Operatore: no
    await ds.signIn({ method: 'google', email: 'operatore.demo@example.com' });
    await expect(
      ds.linkClientAccount(SP, PILOT_CLIENT_ID, {
        service: 'meta-ads',
        kind: 'ad_account',
        externalId: 'act_1',
      }),
    ).rejects.toMatchObject({ code: 'forbidden' });
    // servizio non ammesso
    await ds.signIn({ method: 'google', email: 'giovanni@example.com' });
    await expect(
      ds.linkClientAccount(SP, cid, { service: 'dropbox', kind: 'folder', externalId: '/x' }),
    ).rejects.toMatchObject({ code: 'invalid' });
  });

  it('nel nuovo cliente: la scelta entra nei campi e la creazione la aggancia', async () => {
    const ds = await as('giovanni@example.com');
    const d = await ds.startAccountDiscovery(SP, { clientId: null, hints: HINTS });
    const done = await untilDone(ds, d.id);
    const ghl = done.ghl?.candidates[0]?.externalId as string;
    const meta = done.meta?.candidates[0]?.externalId as string;
    const res = await ds.createClient(SP, {
      name: 'Pizzeria Ancora',
      accounts: [
        { service: 'ghl', kind: 'location', externalId: ghl },
        { service: 'meta-ads', kind: 'ad_account', externalId: meta },
      ],
    });
    const detail = await ds.getClientDetail(SP, res.client.slug);
    expect(detail.accounts.map((a) => a.externalId).sort()).toEqual([ghl, meta].sort());
  });
});
