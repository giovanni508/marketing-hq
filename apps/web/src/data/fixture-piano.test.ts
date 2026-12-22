import { WORKSPACE_IDS } from '@hq/core/browser';
import * as F from '@hq/core/fixtures';
import { describe, expect, it } from 'vitest';
import { FixtureDataSource } from './fixture-source';
import { DataError } from './types';

/** Demo del piano di Zeno in sequenza (decisioni 463-469): approvato, parte da solo; Ferma e Riprendi. */
const SP = WORKSPACE_IDS.salesProcess;
const PLAN = F.fid('draft:zeno:catena');

async function as(email: string) {
  const ds = new FixtureDataSource();
  await ds.signIn({ method: 'google', email });
  return ds;
}

describe('piano di Zeno nella demo', () => {
  it('prima dell’approvazione non c’è; approvato, il primo passo lanciabile è al lavoro e gli altri aspettano', async () => {
    const capo = await as('giovanni@example.com');
    expect(await capo.getPlanRun(SP, PLAN)).toBeNull();
    await expect(capo.startPlan(SP, PLAN)).rejects.toBeInstanceOf(DataError);
    await capo.decideDraft(SP, PLAN, { action: 'approve' });
    const p = await capo.getPlanRun(SP, PLAN);
    expect(p?.status).toBe('running');
    const running = p?.steps.filter((s) => s.state === 'running') ?? [];
    expect(running).toHaveLength(1);
    expect(running[0]?.liveId).toBeTruthy();
    // il montaggio in GHL è «in arrivo»: si salta con il motivo
    const bruno = p?.steps.find((s) => s.agentSlug === 'giovanni');
    expect(bruno?.state).toBe('skipped');
    expect(bruno?.reason).toBeTruthy();
    expect(p?.canStop).toBe(true);
  }, 20_000);

  it('Ferma il piano e Riprendi dal passo N', async () => {
    const capo = await as('giovanni@example.com');
    await capo.decideDraft(SP, PLAN, { action: 'approve' });
    const stopped = await capo.stopPlan(SP, PLAN);
    expect(stopped.status).toBe('stopped');
    expect(stopped.canResume).toBe(true);
    const from = stopped.steps.find((s) => s.state === 'stopped');
    expect(from).toBeTruthy();
    const resumed = await capo.resumePlan(SP, PLAN, from?.n ?? 1);
    expect(resumed.status).toBe('running');
    expect(resumed.steps.find((s) => s.n === from?.n)?.state).toBe('running');
    await expect(capo.resumePlan(SP, PLAN, 1)).rejects.toBeInstanceOf(DataError);
  }, 20_000);

  it('come il servizio: non si riprende da un passo che non può partire', async () => {
    const capo = await as('giovanni@example.com');
    await capo.decideDraft(SP, PLAN, { action: 'approve' });
    const stopped = await capo.stopPlan(SP, PLAN);
    const bruno = stopped.steps.find((s) => s.agentSlug === 'giovanni');
    await expect(capo.resumePlan(SP, PLAN, bruno?.n ?? 0)).rejects.toMatchObject({
      code: 'blocked',
      message: expect.stringMatching(/^Il passo \d+ non può partire: /),
    });
    expect((await capo.getPlanRun(SP, PLAN))?.status).toBe('stopped');
  }, 20_000);
});
