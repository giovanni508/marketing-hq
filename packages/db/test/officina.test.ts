import {
  type AgentRunOutputInput,
  CLAUDE_REFUSAL_TEXT,
  FakeExecutor,
  type FakeReply,
  type RunLive,
  Runner,
  renderHqOutput,
} from '@hq/core';
import { driveOutputWriter } from '@hq/drive';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CLIENT, createWorld, DEVICE, U, type World, WS } from './world.ts';

let w: World;
beforeAll(async () => {
  w = await createWorld();
  await w.capo.clients.setAgentEnabled(CLIENT, 'clark-kent', true);
});
afterAll(async () => {
  await w.close();
});

const VERDICT = JSON.stringify({
  scores: { 'tono-brand': 5, empatia: 4.8, italiano: 4.9 },
  issues: [],
  summary: 'Tono giusto e risposta personale: può passare.',
});

const delivery = (over: Partial<AgentRunOutputInput> = {}): string =>
  renderHqOutput({
    schema: 'hq-output/1',
    agent: 'clark-kent',
    automationId: 'clark-kent.risposta-recensioni',
    status: 'ok',
    summary: '1 risposta pronta',
    drafts: [
      {
        actionId: 'rispondi-recensione',
        level: 'action',
        isPublication: true,
        title: 'Risposta a Chiara L.',
        rationale: 'Recensione da 4 stelle',
        payload: { reviewId: 'rev_002', testo: 'Grazie Chiara!' },
        files: [
          { folder: '06_Report', title: 'Risposte recensioni', format: 'md', content: '# Risposte\nGrazie!' },
        ],
      },
    ],
    selfAssessment: {
      attempt: 1,
      scores: { 'tono-brand': 4.8, empatia: 4.8, italiano: 4.9 },
      weakest: null,
      notes: '',
    },
    ...over,
  });

const responder =
  (text: string = delivery()) =>
  (req: { meta: { phase: string } }): FakeReply =>
    req.meta.phase === 'critique' ? { text: VERDICT } : { text };

function makeRunner(executor: FakeExecutor, extra: Partial<ConstructorParameters<typeof Runner>[0]> = {}) {
  return new Runner({
    store: w.operatore,
    executor,
    drive: w.drive,
    bus: w.bus,
    agents: w.registry,
    mcpReadTools: { ghl: ['list_reviews'] },
    outputWriter: driveOutputWriter({ drive: w.drive, store: w.operatore.clients }),
    ...extra,
  });
}

const launch = (runner: Runner) =>
  runner.launch({
    workspaceId: WS,
    agentSlug: 'clark-kent',
    clientId: CLIENT,
    automationId: 'clark-kent.risposta-recensioni',
    launchedBy: U.operatore,
    deviceId: DEVICE.operatore,
  });

const eventsOf = async (runId: string) =>
  (
    await w.root.db.pg.query<{ kind: string; message: string; data: unknown }>(
      'select kind, message, data from run_events where run_id = $1 order by seq',
      [runId],
    )
  ).rows;

describe('Officina: il Runner racconta di più', () => {
  it('voce del revisore, file salvati su Drive e bozza creata negli eventi della run', async () => {
    const executor = new FakeExecutor({ responder: responder() });
    const result = await launch(makeRunner(executor));
    expect(result.outcome).toBe('delivered');
    const events = await eventsOf(result.run.id);

    const score = events.find((e) => e.kind === 'score');
    expect(score?.data).toMatchObject({ summary: 'Tono giusto e risposta personale: può passare.' });

    const saved = events.filter((e) => (e.data as { driveFile?: unknown } | null)?.driveFile);
    expect(saved.length).toBe(result.files.length);
    expect((saved[0]!.data as { driveFile: { name: string; url: string } }).driveFile).toEqual({
      name: result.files[0]?.name,
      url: result.files[0]?.url,
    });

    const made = events.find((e) => (e.data as { draft?: unknown } | null)?.draft);
    expect(made?.message).toBe('Bozza creata: «Risposta a Chiara L.»');
    expect(made?.data).toEqual({
      draft: {
        id: result.draft?.id,
        title: 'Risposta a Chiara L.',
        actionId: 'rispondi-recensione',
        level: 'action',
      },
    });

    // la frase prima di ogni passo è chiesta nella bozza, non al revisore
    expect(executor.calls[0]?.prompt).toContain('## Racconta mentre lavori');
    expect(executor.calls[1]?.prompt).not.toContain('## Racconta mentre lavori');
  });

  it('il diario della guardia arriva appena la chiamata torna, prima del testo finale', async () => {
    const executor = new FakeExecutor({
      responder: (req) =>
        req.meta.phase === 'critique'
          ? { text: VERDICT }
          : {
              text: delivery(),
              events: [
                { type: 'tool_use', id: 't1', name: 'mcp__server__scrive', input: {} },
                { type: 'tool_result', toolUseId: 't1', isError: false, content: 'ok' },
              ],
            },
    });
    const result = await launch(makeRunner(executor));
    const events = await eventsOf(result.run.id);
    const guard = events.findIndex((e) => e.message.startsWith('Guardia: negato'));
    const firstText = events.findIndex((e) => e.kind === 'text');
    expect(guard).toBeGreaterThan(-1);
    expect(guard).toBeLessThan(firstText);
    expect(events.filter((e) => e.message.startsWith('Guardia: negato'))).toHaveLength(1);
  });
});

describe('Officina: dal vivo e rifiuti', () => {
  it('pubblica lo stato della run fino al file; un trasporto rotto non tocca la run', async () => {
    const sent: RunLive[] = [];
    const ok = await launch(
      makeRunner(new FakeExecutor({ responder: responder() }), {
        live: { publish: (l) => void sent.push(l) },
      }),
    );
    expect(sent[0]).toMatchObject({ runId: ok.run.id, clientId: CLIENT, phase: 'draft' });
    expect(sent.at(-1)).toMatchObject({
      phase: 'critique',
      artifact: { name: 'Risposte recensioni.md', content: '# Risposte\nGrazie!', complete: true },
    });

    const broken = await launch(
      makeRunner(new FakeExecutor({ responder: responder() }), {
        live: { publish: () => Promise.reject(new Error('rete giù')) },
      }),
    );
    expect(broken.outcome).toBe('delivered');
  });

  it('un rifiuto di Claude chiude la run con la fase, senza correzioni né altri tentativi', async () => {
    const executor = new FakeExecutor({ responder: responder() });
    const run = executor.run.bind(executor);
    executor.run = async function* (request, signal) {
      for await (const ev of run(request, signal))
        yield ev.type === 'result' ? { ...ev, isError: true, text: CLAUDE_REFUSAL_TEXT } : ev;
    };
    const result = await launch(makeRunner(executor));
    expect(result.outcome).toBe('failed');
    expect(result.run.error).toBe(
      `${CLAUDE_REFUSAL_TEXT} durante la fase «Bozza». La run si chiude qui: lo stesso testo non si ritenta.`,
    );
    expect(executor.calls).toHaveLength(1);
    expect(result.run.modelUsage.length).toBeGreaterThan(0);
  });
});
