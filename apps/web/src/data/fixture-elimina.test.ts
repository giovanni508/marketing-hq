import { WORKSPACE_IDS } from '@hq/core/browser';
import { describe, expect, it } from 'vitest';
import { FixtureDataSource } from './fixture-source';

/** Eliminare approvazioni e processi nella demo (decisioni 470-476): stesse regole del DB. */
const SP = WORKSPACE_IDS.salesProcess;
const CAPO = 'giovanni@example.com';
const MANAGER = 'socio.demo@example.com';
const OPERATORE = 'operatore.demo@example.com';

async function as(email: string) {
  const ds = new FixtureDataSource();
  await ds.signIn({ method: 'google', email });
  return ds;
}

describe('bozze: Elimina', () => {
  it('il Capo elimina anche le decise; il feed lo racconta; chi non può non tocca nulla', async () => {
    const capo = await as(CAPO);
    const all = await capo.listDrafts(SP);
    expect(all.length).toBeGreaterThan(1);
    expect(all.every((v) => v.canDelete)).toBe(true);
    const ids = all.slice(0, 2).map((v) => v.draft.id);
    const res = await capo.deleteDrafts(SP, ids);
    expect(res).toEqual({ deleted: 2, skipped: [] });
    const after = await capo.listDrafts(SP);
    expect(after.map((v) => v.draft.id)).not.toContain(ids[0]);
    const cave = await capo.getCave(SP, null);
    expect(JSON.stringify(cave)).toContain('ha eliminato 2 bozze');
  }, 20_000);

  it('Manager: solo i suoi clienti e niente spese; Operatore mai', async () => {
    const manager = await as(MANAGER);
    const views = await manager.listDrafts(SP);
    const spesa = views.find((v) => v.draft.requiresCapo);
    if (spesa) {
      expect(spesa.canDelete).toBe(false);
      const r = await manager.deleteDrafts(SP, [spesa.draft.id]);
      expect(r.deleted).toBe(0);
      expect(r.skipped[0]?.reason).toMatch(/solo il Capo/);
    }
    const operatore = await as(OPERATORE);
    const first = (await operatore.listDrafts(SP))[0];
    expect(first?.canDelete).toBe(false);
    await expect(operatore.deleteDrafts(SP, [first?.draft.id as string])).rejects.toMatchObject({
      code: 'forbidden',
    });
  }, 20_000);

  it('una bozza in esecuzione resta, con il motivo', async () => {
    const capo = await as(CAPO);
    const [v] = await capo.listDrafts(SP);
    const d = v?.draft as { executionLeaseUntil?: string | null; id: string };
    d.executionLeaseUntil = new Date(capo.now().getTime() + 60_000).toISOString();
    // la vista è calcolata sul momento: la stessa bozza ora dice perché no
    const again = (await capo.listDrafts(SP)).find((x) => x.draft.id === d.id);
    expect(again?.canDelete).toBe(false);
    const r = await capo.deleteDrafts(SP, [d.id]);
    expect(r.skipped[0]?.reason).toMatch(/in esecuzione/);
  }, 20_000);
});

describe('run: Ferma tutto e Ferma ed elimina', () => {
  it('Ferma tutto ferma le run attive; poi si tolgono dalla lista', async () => {
    const capo = await as(CAPO);
    await capo.launchAgent(SP, { agentSlug: 'charles-xavier', clientId: null });
    const before = await capo.listRuns(SP);
    const active = before.filter((v) => v.run.status === 'running' || v.run.status === 'queued');
    expect(active.length).toBeGreaterThan(0);
    expect(active.every((v) => v.canStop)).toBe(true);
    const stop = await capo.stopAllRuns(SP);
    expect(stop.stopped).toBe(active.length);
    const mid = await capo.listRuns(SP);
    expect(mid.some((v) => v.run.status === 'running')).toBe(false);
    const ids = mid.slice(0, 3).map((v) => v.run.id);
    const rem = await capo.removeRuns(SP, ids);
    expect(rem).toEqual({ stopped: 0, removed: ids.length, skipped: [] });
    const after = await capo.listRuns(SP);
    for (const id of ids) expect(after.map((v) => v.run.id)).not.toContain(id);
    // i costi del mese non cambiano: le run restano nei dati
  }, 20_000);

  it('Ferma ed elimina una run in corso: si ferma e sparisce', async () => {
    const capo = await as(CAPO);
    const launch = await capo.launchAgent(SP, { agentSlug: 'charles-xavier', clientId: null });
    const runId = launch.run?.id as string;
    const costs0 = (await capo.getCosts(SP)).spentMonthEur;
    const rem = await capo.removeRuns(SP, [runId]);
    expect(rem).toEqual({ stopped: 1, removed: 1, skipped: [] });
    expect((await capo.listRuns(SP)).map((v) => v.run.id)).not.toContain(runId);
    expect((await capo.getCosts(SP)).spentMonthEur).toBe(costs0);
  }, 20_000);
});
