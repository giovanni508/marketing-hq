import { type RunEvent, type RunLive, WORKSPACE_IDS } from '@hq/core/browser';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { officinaView } from '../lib/officina';
import { FixtureDataSource } from './fixture-source';

/** La demo dell'Officina (decisione 508): piano di due passi che si muove davvero. */
const SP = WORKSPACE_IDS.salesProcess;

afterEach(() => vi.useRealTimers());

describe('Officina nei dati dimostrativi', () => {
  it('ricerca, landing che si compone, correzione del revisore e passaggio al passo dopo', async () => {
    vi.useFakeTimers();
    const ds = new FixtureDataSource();
    const ask = async <T>(p: Promise<T>): Promise<T> => {
      await vi.advanceTimersByTimeAsync(1000);
      return p;
    };
    await ask(ds.signIn({ method: 'google', email: 'giovanni@example.com' }));
    const events: RunEvent[] = [];
    const lives: RunLive[] = [];
    const off = ds.subscribeOfficina(SP, {
      event: (e) => events.push(e),
      live: (l) => lives.push(l),
      resync: () => {},
    });
    ds.playOfficinaDemo(SP);
    const internal = ds as unknown as { tick(): void };
    for (let i = 0; i < 40; i++) {
      await vi.advanceTimersByTimeAsync(1500);
      internal.tick();
    }
    const [plan] = (await ask(ds.listPlanRuns(SP))).filter((p) => p.steps.length === 2);
    expect(plan?.steps[0]).toMatchObject({ agentSlug: 'stephen-strange', state: 'awaiting_approval' });
    expect(plan?.steps[0]?.finishedAt).toBeTruthy();
    expect(plan?.steps[1]?.startedAt).toBeTruthy();
    expect(lives.filter((l) => l.artifact?.kind === 'html').length).toBeGreaterThan(2);
    const first = plan?.steps[0]?.liveId as string;
    const runs = await ask(ds.listRuns(SP));
    const view = officinaView({
      runs,
      events: await ask(ds.listRunEventsOf(SP, [first])),
      live: [],
      messages: [],
      plans: [],
      now: ds.now(),
    });
    const mine = view.talk.filter((l) => l.runId === first);
    expect(mine.some((l) => l.who.kind === 'revisore' && l.tone === 'attenzione')).toBe(true);
    expect(view.waiting.find((w) => w.runId === first)?.sources.length).toBeGreaterThan(0);
    const draftId = plan?.steps[0]?.drafts[0]?.id as string;
    expect((await ask(ds.getDraftFiles(SP, draftId)))[0]?.mime).toBe('text/html');
    const pending = async () => (await ask(ds.listRuns(SP))).find((r) => r.run.id === first)?.pendingDrafts;
    expect((await pending())?.map((d) => d.id)).toEqual([draftId]);
    await ask(ds.decideDraft(SP, draftId, { action: 'reject', reason: 'Prova' }));
    expect(await pending()).toEqual([]);
    off();
  }, 30_000);
});
