import { DEMO_USER_IDS, WORKSPACE_IDS } from '@hq/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PgliteDataStore } from '../src/pglite.ts';

/** Migrazione 20261220001300: `report_client_import` non azzera `chunks_total` quando non lo riceve. */
const U = DEMO_USER_IDS;
let root: PgliteDataStore;
let clientId: string;
beforeAll(async () => {
  root = await PgliteDataStore.create();
  clientId = (
    await root
      .asUser(U.giovanni)
      .clients.createNew({ workspaceId: WORKSPACE_IDS.salesProcess, name: 'Pezzi' })
  ).id;
});
afterAll(async () => {
  await root.close();
});

describe('report_client_import e chunks_total', () => {
  it('il totale dei pezzi resta finché non si passa un valore nuovo, fino alla chiusura', async () => {
    const capo = root.asUser(U.giovanni);
    const imp = await capo.imports.create({ clientId, title: 'Totali', sources: [{ kind: 'upload' }] });
    await capo.imports.start(imp.id);
    expect((await capo.imports.report(imp.id, { status: 'running', phase: 'collecting' })).chunksTotal).toBe(
      0,
    );
    expect(
      (await capo.imports.report(imp.id, { status: 'running', phase: 'reading', chunksTotal: 14 }))
        .chunksTotal,
    ).toBe(14);
    expect((await capo.imports.report(imp.id, { status: 'running', phase: 'summarizing' })).chunksTotal).toBe(
      14,
    );
    const done = await capo.imports.report(imp.id, { status: 'done' });
    expect(done.chunksTotal).toBe(14);
    expect(done.phase).toBeNull();
  });
});
