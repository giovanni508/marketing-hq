import { DEMO_USER_IDS, PILOT_CLIENT_ID, type RunEvent, type RunLive, WORKSPACE_IDS } from '@hq/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { PlanRunView, RunView } from '../src/data/types.ts';
import { officinaView } from '../src/lib/officina.ts';
import { createRuntime, type Runtime } from './runtime.ts';
import { BackendService } from './service.ts';

/**
 * Officina a livello server (decisioni 506-508): la simulazione si muove davvero (fonti, testo che nasce, landing che
 * si compone, correzione del revisore), gli eventi di più run si leggono senza input grezzi e i piani si elencano.
 */
const WS = WORKSPACE_IDS.salesProcess;
const U = DEMO_USER_IDS;

describe('Officina nella simulazione', () => {
  let rt: Runtime;
  let capo: BackendService;
  const events: RunEvent[] = [];
  const lives: RunLive[] = [];
  const call = <T>(m: string, ...a: unknown[]) => capo.call(m, a) as Promise<T>;

  beforeAll(async () => {
    rt = await createRuntime({
      dataDir: null,
      driveDir: null,
      stateFile: null,
      llmDelayMs: 100,
      pollMs: 20,
      vivo: true,
    });
    rt.hub.subscribe((m) => {
      if (m.kind === 'run_event') events.push(m.event);
      if (m.kind === 'run_live') lives.push(m.live);
    });
    capo = new BackendService(rt, U.giovanni);
    await call('setClientAgent', WS, PILOT_CLIENT_ID, 'stephen-strange', true);
  }, 60_000);
  afterAll(async () => {
    await rt.close();
  });

  it('una landing di Stephen si vede nascere, viene corretta e finisce in approvazione', async () => {
    await call('launchAgent', WS, {
      agentSlug: 'stephen-strange',
      clientId: PILOT_CLIENT_ID,
      automationId: 'stephen-strange.landing-page',
    });
    let run: RunView | undefined;
    const until = Date.now() + 40_000;
    while (Date.now() < until) {
      run = (await call<RunView[]>('listRuns', WS)).find((r) => r.run.agentSlug === 'stephen-strange');
      if (run && !['queued', 'running'].includes(run.run.status)) break;
      await new Promise((r) => setTimeout(r, 100));
    }
    expect(run?.run.error).toBeNull();
    expect(run?.run.status).toBe('awaiting_approval');
    await rt.idle();

    expect(lives.some((l) => l.artifact?.kind === 'html' && l.artifact.content.includes('<h1>'))).toBe(true);
    expect(
      events.filter((e) => e.kind === 'score').map((e) => (e.data as { passed: boolean }).passed),
    ).toEqual([false, true]);

    const runId = run?.run.id as string;
    const read = await call<RunEvent[]>('listRunEventsOf', WS, [runId, `job_${runId}`]);
    expect(read.length).toBeGreaterThan(8);
    expect(read.map((e) => e.seq)).toEqual(read.map((e) => e.seq).sort((a, b) => a - b));
    // né input né risultati grezzi
    expect(
      read.filter((e) => e.kind === 'tool_use').every((e) => !JSON.stringify(e.data).includes('query')),
    ).toBe(true);
    expect(JSON.stringify(read.filter((e) => e.kind === 'tool_result'))).not.toContain('Pagina di esempio');

    const view = officinaView({
      runs: [run as RunView],
      events: read,
      live: [],
      messages: [],
      plans: [],
      now: new Date(),
    });
    expect(view.waiting[0]?.sources.map((s) => s.url)).toContain('https://palestra-vicina.example/prova');
    expect(view.talk.some((l) => l.who.kind === 'revisore' && l.tone === 'attenzione')).toBe(true);
    expect(view.talk.some((l) => l.to === 'Revisore')).toBe(true);
    const draftId = view.waiting[0]?.drafts[0]?.id as string;
    const files = await call<Array<{ mime: string; content: string }>>('getDraftFiles', WS, draftId);
    expect(files[0]).toMatchObject({ mime: 'text/html' });
    expect(files[0]?.content).toContain('Bastano 45 minuti');

    // decisa la bozza, la run resta «in attesa di approvazione»: chi guarda deve sapere che non aspetta più nessuno
    const mine = async () =>
      (await call<RunView[]>('listRuns', WS)).find((r) => r.run.id === runId) as RunView;
    const before = await mine();
    expect(before.pendingDrafts).toEqual([{ id: draftId, title: view.waiting[0]?.drafts[0]?.title }]);
    await call('decideDraft', WS, draftId, { action: 'reject', reason: 'Prova di revisione' });
    const after = await mine();
    expect(after.run.status).toBe('awaiting_approval');
    expect(after.pendingDrafts).toEqual([]);
    const decided = officinaView({
      runs: [after],
      events: read,
      live: [],
      messages: [],
      plans: [],
      now: new Date(),
    });
    expect(decided.waiting).toEqual([]);
    expect(decided.finished.map((f) => f.runId)).toEqual([runId]);
  }, 60_000);

  it('le righe scritte prima (input e risultati grezzi) si leggono già ripulite', async () => {
    const [run] = await call<RunView[]>('listRuns', WS);
    const runId = run?.run.id as string;
    const before = await call<RunEvent[]>('listRunEvents', WS, runId);
    const old = [
      { kind: 'tool_use', message: 'mcp__ghl__list_contacts', data: { query: 'mario@cliente.example' } },
      { kind: 'tool_result', message: 'Mario Rossi, 333 1234567', data: { toolUseId: 't9' } },
      { kind: 'tool_result', message: 'errore: C:\\Users\\mario\\segreto.txt non trovato', data: null },
    ] as const;
    let seq = before.at(-1)?.seq ?? 0;
    for (const e of old) await rt.service.runs.appendEvent({ workspaceId: WS, runId, seq: ++seq, ...e });
    const read = await call<RunEvent[]>('listRunEvents', WS, runId);
    expect(read).toHaveLength(before.length + old.length);
    expect(JSON.stringify(read)).not.toMatch(/mario|333 1234567|segreto/i);
    expect(read.slice(-3).map((e) => [e.message, e.data])).toEqual([
      ['mcp__ghl__list_contacts', null],
      ['risposta', { toolUseId: 't9' }],
      ['errore', {}],
    ]);
  });

  it('listPlanRuns: i piani in corso o appena finiti, con cliente, tempi e tentativi', async () => {
    expect(await call('listPlanRuns', WS)).toEqual([]);
    await call('setClientAgent', WS, PILOT_CLIENT_ID, 'bruce-wayne', true);
    const draft = await rt.userStore(U.operatore).drafts.create({
      workspaceId: WS,
      runId: null,
      clientId: PILOT_CLIENT_ID,
      agentSlug: 'nick-fury',
      actionId: 'catena',
      level: 'draft',
      isPublication: false,
      title: 'Piano breve',
      rationale: '',
      estimatedImpact: null,
      estimatedCostEur: null,
      payload: {
        passi: [
          { n: 1, agente: 'bruce-wayne', eroe: 'Teo', automationId: 'bruce-wayne.analisi-gap-opportunita' },
        ],
      },
      originalPayload: null,
      diff: null,
      status: 'pending',
      decisionReason: null,
      createdBy: U.operatore,
      executedAt: null,
      executionResult: null,
      driveLinks: [],
      lockedBy: null,
      lockedUntil: null,
    });
    await call('decideDraft', WS, draft.id, { action: 'approve' });
    await rt.idle(30_000);
    const plans = await call<PlanRunView[]>('listPlanRuns', WS);
    expect(plans).toHaveLength(1);
    expect(plans[0]).toMatchObject({ draftId: draft.id, clientId: PILOT_CLIENT_ID });
    expect(plans[0]?.steps[0]).toMatchObject({ attempt: expect.any(Number) });
    expect(plans[0]?.steps[0]?.startedAt).toBeTruthy();
    expect(plans[0]?.steps[0]?.finishedAt).toBeTruthy();
  }, 60_000);
});
