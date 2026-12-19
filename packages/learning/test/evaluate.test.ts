import { type Feedback, type Run, WORKSPACE_IDS } from '@hq/core';
import { runs as fixtureRuns } from '@hq/core/fixtures';
import { describe, expect, it } from 'vitest';
import { evaluateRun } from '../src/index.ts';

const baseRun = {
  ...(fixtureRuns[0] as Run),
  workspaceId: WORKSPACE_IDS.salesProcess,
  score: null,
  attempts: 1,
  costActualEur: null,
  costEstimatedEur: 0.5,
};

function deps(run: Run, feedback: Feedback[]) {
  const updates: Array<Partial<Run>> = [];
  return {
    updates,
    deps: {
      runs: {
        get: async (id: string) => (id === run.id ? run : null),
        update: async (_id: string, patch: Partial<Run>) => {
          updates.push(patch);
          return { ...run, ...patch };
        },
      },
      feedback: { listForRun: async () => feedback },
    },
  };
}

const feedback = (type: Feedback['type'], value: number | null = null): Feedback => ({
  id: crypto.randomUUID(),
  workspaceId: baseRun.workspaceId,
  runId: baseRun.id,
  draftId: null,
  type,
  value,
  diff: null,
  reason: type === 'rejected' ? 'no' : null,
  kpi: null,
  givenBy: null,
  createdAt: new Date().toISOString(),
});

describe('evaluateRun (automazione "valutazione di ogni run")', () => {
  it('combina autovalutazione, feedback e dati della run e salva il punteggio', async () => {
    const { deps: d, updates } = deps(baseRun, [feedback('approved_first_try')]);
    const out = await evaluateRun(d, baseRun.id, { selfEval: [4.5, 4.5], toolErrors: 1, maxCostEur: 1 });
    // (5*0.5 + 4.5*0.2)/0.7 = 4.857 - 0.1 di penalità
    expect(out.result.score).toBe(4.76);
    expect(updates).toEqual([{ score: 4.76 }]);
    expect(out.run.score).toBe(4.76);
  });

  it('usa tentativi e costo reale della run', async () => {
    const run = { ...baseRun, attempts: 3, costActualEur: 5 } as Run;
    const { deps: d } = deps(run, [feedback('vote', 5)]);
    const out = await evaluateRun(d, run.id, { maxCostEur: 2 });
    expect(out.result.penalty).toBe(0.6);
    expect(out.result.score).toBe(4.4);
  });

  it('senza segnali non scrive nulla; persist=false non scrive mai', async () => {
    const a = deps(baseRun, []);
    expect((await evaluateRun(a.deps, baseRun.id)).result.score).toBeNull();
    expect(a.updates).toEqual([]);
    const b = deps(baseRun, [feedback('vote', 4)]);
    await evaluateRun(b.deps, baseRun.id, { persist: false });
    expect(b.updates).toEqual([]);
  });

  it('run inesistente', async () => {
    await expect(evaluateRun(deps(baseRun, []).deps, '00000000-0000-4000-8000-0000000000aa')).rejects.toThrow(
      /non trovata/,
    );
  });
});

describe('lettura dei feedback dal DataStore', () => {
  it('feedbackReaderFrom usa LearningRepository.listFeedback del contratto', async () => {
    const { feedbackReaderFrom } = await import('../src/index.ts');
    const calls: string[] = [];
    const reader = feedbackReaderFrom({
      listFeedback: async (runId: string) => {
        calls.push(runId);
        return [];
      },
    });
    expect(await reader.listForRun('ws', 'run-1')).toEqual([]);
    expect(calls).toEqual(['run-1']);
  });
});
