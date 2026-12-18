import { type Feedback, DEMO_USER_IDS as U, WORKSPACE_IDS } from '@hq/core';
import { describe, expect, it } from 'vitest';
import { FeedbackError, FeedbackRecorder } from '../src/index.ts';

const WS = WORKSPACE_IDS.salesProcess;
const RUN = '00000000-0000-4000-8000-0000000000f1';
const DRAFT = '00000000-0000-4000-8000-0000000000f2';

function recorder() {
  const saved: Array<Omit<Feedback, 'id' | 'createdAt'>> = [];
  const rec = new FeedbackRecorder({
    addFeedback: async (input) => {
      saved.push(input);
      return { ...input, id: crypto.randomUUID(), createdAt: new Date().toISOString() };
    },
  });
  return { rec, saved };
}

describe('FeedbackRecorder', () => {
  it('approvata al primo colpo, con chi ha approvato', async () => {
    const { rec, saved } = recorder();
    await rec.approvedFirstTry({ workspaceId: WS, draftId: DRAFT, runId: RUN, givenBy: U.giovanni });
    expect(saved[0]).toMatchObject({
      type: 'approved_first_try',
      givenBy: U.giovanni,
      draftId: DRAFT,
      runId: RUN,
      diff: null,
      value: null,
    });
  });

  it('modificata: calcola il diff testuale e le statistiche', async () => {
    const { rec, saved } = recorder();
    const { feedback, stats } = await rec.edited(
      { workspaceId: WS, draftId: DRAFT, givenBy: U.socio },
      {
        original: 'Vieni a provare\nPrima lezione in omaggio',
        edited: 'Vieni a provare\nPrima lezione gratis',
        reason: 'tono',
      },
    );
    expect(feedback.diff).toContain('-Prima lezione in omaggio');
    expect(feedback.diff).toContain('+Prima lezione gratis');
    expect(saved[0]).toMatchObject({ type: 'edited', givenBy: U.socio, reason: 'tono' });
    expect(stats.addedLines).toBe(1);
  });

  it('modificata ma uguale: errore (è un primo colpo)', async () => {
    const { rec } = recorder();
    await expect(
      rec.edited({ workspaceId: WS, draftId: DRAFT }, { original: { a: 1 }, edited: { a: 1 } }),
    ).rejects.toBeInstanceOf(FeedbackError);
  });

  it('rifiutata: il motivo è obbligatorio', async () => {
    const { rec, saved } = recorder();
    await expect(rec.rejected({ workspaceId: WS, draftId: DRAFT, givenBy: U.giovanni }, '')).rejects.toThrow(
      /motivo/,
    );
    await rec.rejected(
      { workspaceId: WS, draftId: DRAFT, givenBy: U.giovanni },
      'Promette risultati garantiti',
    );
    expect(saved[0]).toMatchObject({ type: 'rejected', reason: 'Promette risultati garantiti' });
  });

  it('voto da 1 a 5, interi', async () => {
    const { rec, saved } = recorder();
    for (const bad of [0, 6, 3.5])
      await expect(rec.vote({ workspaceId: WS, runId: RUN, givenBy: U.operatore }, bad)).rejects.toThrow(
        /voto/,
      );
    await rec.vote({ workspaceId: WS, runId: RUN, givenBy: U.operatore }, 4, 'bene');
    expect(saved[0]).toMatchObject({ type: 'vote', value: 4, reason: 'bene', givenBy: U.operatore });
  });

  it('KPI e processo sono segnali di sistema (nessuna persona)', async () => {
    const { rec, saved } = recorder();
    await rec.kpi(
      { workspaceId: WS, runId: RUN, givenBy: U.giovanni },
      { name: 'ctr', value: 2.1, windowDays: 7, source: 'meta-ads' },
    );
    await rec.process({ workspaceId: WS, runId: RUN }, { what: 'errori dei tool', value: 2 });
    expect(saved[0]).toMatchObject({
      type: 'kpi',
      value: 2.1,
      givenBy: null,
      kpi: { name: 'ctr', windowDays: 7, source: 'meta-ads' },
    });
    expect(saved[1]).toMatchObject({ type: 'process', value: 2, givenBy: null });
    await expect(
      rec.kpi({ workspaceId: WS, runId: RUN }, { name: 'ctr', value: 1, windowDays: 0, source: 'x' }),
    ).rejects.toBeInstanceOf(FeedbackError);
  });

  it('serve una run o una bozza', async () => {
    const { rec } = recorder();
    await expect(rec.approvedFirstTry({ workspaceId: WS })).rejects.toThrow(/run o a una bozza/);
  });
});
