import { type AccountDiscovery, DEMO_USER_IDS, PILOT_CLIENT_ID, WORKSPACE_IDS } from '@hq/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { DataError } from '../src/data/types.ts';
import { createRuntime, type Runtime } from './runtime.ts';
import { BackendService } from './service.ts';

const WS = WORKSPACE_IDS.salesProcess;
const U = DEMO_USER_IDS;
const HINTS = { name: 'Pizzeria Ancora', website: 'https://www.pizzeriaancora.example', keywords: [] };

async function rejects(p: Promise<unknown>): Promise<DataError> {
  try {
    await p;
  } catch (e) {
    return e as DataError;
  }
  throw new Error('la chiamata doveva fallire');
}

/** Rilevamento degli account GHL e Meta, livello server (simulazione: PGlite, worker con i finti, nessun Claude vero). */
describe('rileva account (livello server, simulazione)', () => {
  let rt: Runtime;
  const as = (id: string) => new BackendService(rt, id);
  const call = <T>(s: BackendService, m: string, ...a: unknown[]) => s.call(m, a) as Promise<T>;
  const untilDone = async (s: BackendService, id: string): Promise<AccountDiscovery> => {
    for (let i = 0; i < 300; i++) {
      const d = await call<AccountDiscovery>(s, 'getAccountDiscovery', WS, id);
      if (d.phase === 'fatto' || d.phase === 'errore' || d.phase === 'annullato') return d;
      await new Promise((r) => setTimeout(r, 30));
    }
    throw new Error('la ricerca non finisce');
  };

  beforeAll(async () => {
    rt = await createRuntime({ dataDir: null, driveDir: null, stateFile: null, llmDelayMs: 50, pollMs: 20 });
  }, 60_000);
  afterAll(async () => {
    await rt.close();
  });

  it('il Manager chiede: il suo computer cerca, le fasi avanzano e i candidati sono ordinati', async () => {
    const mgr = as(U.socio);
    const d = await call<AccountDiscovery>(mgr, 'startAccountDiscovery', WS, {
      clientId: null,
      hints: HINTS,
    });
    expect(d.phase).toBe('in_coda');
    expect(d.requestedBy).toBe(U.socio);
    const seen = new Set<string>();
    let cur = d;
    for (let i = 0; i < 300 && cur.phase !== 'fatto' && cur.phase !== 'errore'; i++) {
      cur = await call<AccountDiscovery>(mgr, 'getAccountDiscovery', WS, d.id);
      seen.add(cur.phase);
      await new Promise((r) => setTimeout(r, 15));
    }
    expect(cur.phase).toBe('fatto');
    expect(seen.has('cerco_ghl') || seen.has('cerco_meta')).toBe(true);
    expect(cur.ghl?.candidates[0]).toMatchObject({
      name: 'Pizzeria Ancora - Roma',
      externalId: 'kQ3vN8xZp2LmR7tYb4Wc',
    });
    expect(cur.meta?.candidates[0]).toMatchObject({ externalId: 'act_410298374651029', score: 1 });
    // lo legge anche il Capo; Operatore e Viewer no
    expect((await call<AccountDiscovery>(as(U.giovanni), 'getAccountDiscovery', WS, d.id)).phase).toBe(
      'fatto',
    );
    for (const u of [U.operatore, U.ospite])
      expect((await rejects(call(as(u), 'getAccountDiscovery', WS, d.id))).code).toBe('not_found');
  });

  it('Operatore e Viewer non possono chiedere; indizi sbagliati rifiutati dalla validazione', async () => {
    for (const u of [U.operatore, U.ospite])
      expect(
        (await rejects(call(as(u), 'startAccountDiscovery', WS, { clientId: null, hints: HINTS }))).code,
      ).toBe('forbidden');
    const bad = await rejects(
      call(as(U.giovanni), 'startAccountDiscovery', WS, { clientId: null, hints: { name: '' } }),
    );
    expect(bad.code).toBe('invalid');
    const evil = await rejects(
      call(as(U.giovanni), 'startAccountDiscovery', WS, {
        clientId: null,
        hints: { name: 'X', website: 'javascript:alert(1)' },
      }),
    );
    expect(evil.code).toBe('invalid');
  });

  it('annullare ferma la ricerca', async () => {
    const mgr = as(U.socio);
    const d = await call<AccountDiscovery>(mgr, 'startAccountDiscovery', WS, {
      clientId: null,
      hints: HINTS,
    });
    const c = await call<AccountDiscovery>(mgr, 'cancelAccountDiscovery', WS, d.id);
    expect(c.phase).toBe('annullato');
    await new Promise((r) => setTimeout(r, 400));
    const after = await call<AccountDiscovery>(mgr, 'getAccountDiscovery', WS, d.id);
    expect(after.phase).toBe('annullato');
    expect(after.ghl).toBeNull();
    expect((await rejects(call(as(U.giovanni), 'cancelAccountDiscovery', WS, d.id))).code).toBe('forbidden');
  });

  it("scheda cliente: il Capo collega l'account scelto; di nuovo lo stesso = innocuo; su un altro cliente = errore senza dire di chi è", async () => {
    const capo = as(U.giovanni);
    const created = await call<{ client: { id: string; slug: string } }>(capo, 'createClient', WS, {
      name: 'Pizzeria Ancora',
      accounts: [],
    });
    const d = await call<AccountDiscovery>(capo, 'startAccountDiscovery', WS, {
      clientId: created.client.id,
      hints: HINTS,
    });
    const done = await untilDone(capo, d.id);
    expect(done.clientId).toBe(created.client.id);
    const ghl = done.ghl?.candidates[0];
    const meta = done.meta?.candidates[0];
    expect(ghl && meta).toBeTruthy();
    const l1 = await call<{ externalId: string }>(capo, 'linkClientAccount', WS, created.client.id, {
      service: 'ghl',
      kind: 'location',
      externalId: ghl?.externalId,
      label: ghl?.name,
    });
    expect(l1.externalId).toBe(ghl?.externalId);
    await call(capo, 'linkClientAccount', WS, created.client.id, {
      service: 'meta-ads',
      kind: 'ad_account',
      externalId: meta?.externalId,
      label: meta?.name,
    });
    const detail = await call<{ accounts: Array<{ externalId: string }> }>(
      capo,
      'getClientDetail',
      WS,
      created.client.slug,
    );
    expect(detail.accounts.map((a) => a.externalId)).toEqual(
      expect.arrayContaining([ghl?.externalId, meta?.externalId]),
    );
    const other = await call<{ client: { id: string } }>(capo, 'createClient', WS, {
      name: 'Altro',
      accounts: [],
    });
    const err = await rejects(
      call(capo, 'linkClientAccount', WS, other.client.id, {
        service: 'ghl',
        kind: 'location',
        externalId: ghl?.externalId,
      }),
    );
    expect(err.code).toBe('conflict');
    expect(err.message).toMatch(/già collegata a un'altra agenzia o a un altro cliente/);
    expect(err.message).not.toMatch(/Pizzeria Ancora/);
    // l'Operatore non collega
    const op = await rejects(
      call(as(U.operatore), 'linkClientAccount', WS, PILOT_CLIENT_ID, {
        service: 'meta-ads',
        kind: 'ad_account',
        externalId: 'act_1',
      }),
    );
    expect(op.code).toBe('forbidden');
    // servizio non ammesso: la validazione dell'RPC lo rifiuta
    const bad = await rejects(
      call(capo, 'linkClientAccount', WS, created.client.id, {
        service: 'dropbox',
        kind: 'folder',
        externalId: '/x',
      }),
    );
    expect(['invalid', 'forbidden']).toContain(bad.code);
  });

  it('nuovo cliente: la scelta entra alla creazione (stessi codici, stessa unicità)', async () => {
    const capo = as(U.giovanni);
    const d = await call<AccountDiscovery>(capo, 'startAccountDiscovery', WS, {
      clientId: null,
      hints: { name: 'Palestra Demo' },
    });
    const done = await untilDone(capo, d.id);
    const ghl = done.ghl?.candidates[0]?.externalId as string;
    expect(done.ghl?.candidates[0]?.name).toBe('Palestra Demo');
    const res = await call<{ client: { slug: string } }>(capo, 'createClient', WS, {
      name: 'Palestra Demo 2',
      accounts: [{ service: 'ghl', kind: 'location', externalId: ghl }],
    });
    const detail = await call<{ accounts: Array<{ externalId: string }> }>(
      capo,
      'getClientDetail',
      WS,
      res.client.slug,
    );
    expect(detail.accounts.map((a) => a.externalId)).toContain(ghl);
    // la stessa Location su un secondo cliente: errore leggibile
    const err = await rejects(
      call(capo, 'createClient', WS, {
        name: 'Palestra Demo 3',
        accounts: [{ service: 'ghl', kind: 'location', externalId: ghl }],
      }),
    );
    expect(err.message).toMatch(/Location|risorsa è già collegata/);
  });
});
