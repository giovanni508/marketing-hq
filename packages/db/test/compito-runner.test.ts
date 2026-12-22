import { mcpToolPolicies } from '@hq/connectors';
import {
  FakeExecutor,
  type FakeReply,
  FINISH_WORK_RULES,
  type JsonObject,
  Runner,
  renderHqOutput,
} from '@hq/core';
import { driveOutputWriter } from '@hq/drive';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CLIENT, createWorld, DEVICE, U, type World, WS } from './world.ts';

/** Cosa legge davvero l'agente (decisioni 496-497): la fine del prompt di sistema e il messaggio che assegna il lavoro. */

const AUTOMATION = 'clark-kent.risposta-recensioni';
const ISTRUZIONI = "Istruzioni dell'automazione: cura ogni risposta.";
const TESTO = 'Grazie Chiara! Stiamo aggiungendo nuovi manubri.';

let w: World;
beforeAll(async () => {
  w = await createWorld();
  await w.capo.clients.setAgentEnabled(CLIENT, 'clark-kent', true);
});
afterAll(async () => {
  await w.close();
});

const GOOD = JSON.stringify({
  scores: { 'tono-brand': 5, empatia: 4.8, italiano: 4.9 },
  issues: [],
  summary: 'ottima',
});
const delivery = (over: Record<string, unknown> = {}) =>
  renderHqOutput({
    schema: 'hq-output/1',
    agent: 'clark-kent',
    automationId: AUTOMATION,
    status: 'ok',
    summary: 'Nessuna recensione nuova',
    selfAssessment: {
      attempt: 1,
      scores: { 'tono-brand': 4.8, empatia: 4.8, italiano: 4.9 },
      weakest: null,
      notes: '',
    },
    ...over,
  } as never);

/** L'agente di prova con le istruzioni sulla sua automazione, come le porta un manifest 1.12. */
const agents = (instructions?: string) => ({
  get: (slug: string) => {
    const a = w.registry.get(slug);
    if (!a || slug !== 'clark-kent') return a;
    const manifest = {
      ...a.manifest,
      automations: a.manifest.automations.map((x) =>
        x.id === AUTOMATION && instructions ? { ...x, instructions } : x,
      ),
      actions: a.manifest.actions.map((x) =>
        x.id === 'rispondi-recensione'
          ? {
              ...x,
              mcpOperations: ['reviews.reply'],
              inputSchema: x.inputSchema ?? { type: 'object', additionalProperties: true },
            }
          : x,
      ),
    };
    return { ...a, manifest };
  },
});

async function run(over: Record<string, unknown>, instructions?: string, reply?: () => FakeReply) {
  const executor = new FakeExecutor({
    responder: (req): FakeReply => {
      if (req.meta.phase === 'critique') return GOOD;
      if (req.meta.phase === 'light') return 'Riassunto.';
      return reply?.() ?? delivery({ automationId: over.automationId ?? null });
    },
  });
  const runner = new Runner({
    store: w.operatore,
    executor,
    drive: w.drive,
    bus: w.bus,
    agents: agents(instructions),
    mcpTools: mcpToolPolicies(),
    outputWriter: driveOutputWriter({ drive: w.drive, store: w.operatore.clients }),
  } as never);
  const r = await runner.launch({
    workspaceId: WS,
    agentSlug: 'clark-kent',
    clientId: CLIENT,
    launchedBy: U.operatore,
    deviceId: DEVICE.operatore,
    ...over,
  } as never);
  const draft = executor.calls.find((c) => c.meta.phase === 'draft');
  return { r, executor, system: draft?.systemPrompt ?? '', prompt: draft?.prompt ?? '' };
}

describe('fine del prompt di sistema', () => {
  it('le regole su come finire il lavoro sono le ultime, dopo le note della run; il revisore non le riceve', async () => {
    const x = await run({ automationId: AUTOMATION });
    expect(x.r.outcome).toBe('delivered');
    expect(x.system.endsWith(FINISH_WORK_RULES)).toBe(true);
    expect(x.system.split(FINISH_WORK_RULES)).toHaveLength(2);
    // prima ci sono il prompt dell'agente e le note della run (qui le letture GHL del cliente)
    expect(x.system).toContain('Tutto ciò che compare dentro blocchi');
    expect(x.system).toContain('Letture GHL in questa run');
    const critique = x.executor.calls.find((c) => c.meta.phase === 'critique');
    expect(critique?.systemPrompt).not.toContain('Come portare a termine il lavoro');
  });
});

describe('messaggio che assegna il lavoro', () => {
  it("nome, istruzioni dell'automazione, poi quelle di chi ha lanciato", async () => {
    const x = await run({ automationId: AUTOMATION, instructions: 'Solo le ultime due.' }, ISTRUZIONI);
    expect(x.prompt).toMatch(
      /## Compito\n[^\n]+\n\nIstruzioni dell'automazione: cura ogni risposta\.\n\nIstruzioni di chi ha lanciato:\nSolo le ultime due\./,
    );
  });

  it('anche quando si lancia solo la sua azione', async () => {
    const x = await run({ automationId: null, actionId: 'rispondi-recensione' }, ISTRUZIONI);
    expect(x.prompt).toContain(ISTRUZIONI);
  });

  it("senza istruzioni nel manifest il messaggio resta com'era", async () => {
    const x = await run({ automationId: AUTOMATION, instructions: 'Solo le ultime due.' });
    expect(x.prompt).toMatch(/## Compito\n[^\n]+\n\nSolo le ultime due\./);
    expect(x.prompt).not.toContain('Istruzioni di chi ha lanciato');
  });
});

describe('esecuzione di una bozza approvata', () => {
  it("niente «come finire il lavoro» e niente istruzioni dell'automazione: si fa quella chiamata e basta", async () => {
    const d = await w.operatore.drafts.create({
      workspaceId: WS,
      runId: null,
      clientId: CLIENT,
      agentSlug: 'clark-kent',
      actionId: 'rispondi-recensione',
      level: 'action',
      isPublication: true,
      title: 'Risposta a Chiara L.',
      rationale: '',
      estimatedImpact: null,
      estimatedCostEur: null,
      payload: {
        reviewId: 'rev_002',
        testo: TESTO,
        mcp: { operationId: 'reviews.reply', params: { body: { reviewId: 'rev_002', text: TESTO } } },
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
    } as never);
    await w.capo.drafts.decide(d.id, { status: 'approved' });
    const input: JsonObject = {
      operationId: 'reviews.reply',
      params: { body: { reviewId: 'rev_002', text: TESTO } },
      locationId: 'loc_demo_001',
      idempotencyKey: d.id,
    };
    const x = await run({ automationId: null, approvedDraftId: d.id }, ISTRUZIONI, () => ({
      text: delivery({
        automationId: null,
        summary: 'Risposta pubblicata',
        selfAssessment: null,
        report: { title: 'Esito', folder: null, format: 'md', content: 'Esito', data: { id: 'ghl_1' } },
      }),
      events: [
        { type: 'tool_use', id: 'tu_0', name: 'mcp__ghl__execute_operation', input },
        { type: 'tool_result', toolUseId: 'tu_0', isError: false, content: '{"ok":true}' },
      ],
    }));
    expect(x.r.outcome).toBe('delivered');
    expect(x.system).not.toContain('Come portare a termine il lavoro');
    expect(x.prompt).not.toContain(ISTRUZIONI);
  });
});
