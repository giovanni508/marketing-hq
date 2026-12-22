import { readFileSync } from 'node:fs';
import { mcpToolPolicies } from '@hq/connectors';
import {
  FakeExecutor,
  type FakeReply,
  GHL_READ_GROUPS,
  GHL_READ_OPERATIONS,
  type GhlReadsSpec,
  type JsonObject,
  type LoadedAgent,
  Runner,
  renderHqOutput,
} from '@hq/core';
import { driveOutputWriter } from '@hq/drive';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CLIENT, createWorld, DEVICE, U, type World, WS } from './world.ts';

/**
 * Dati di persone di GoHighLevel nelle run (decisione 548): li legge solo l'automazione che li dichiara, sulla Location
 * del cliente, e l'agente vede solo la risposta ridotta. Persone, numeri e messaggi sono inventati.
 */
let w: World;
beforeAll(async () => {
  w = await createWorld();
  await w.capo.clients.setAgentEnabled(CLIENT, 'clark-kent', true);
});
afterAll(async () => {
  await w.close();
});

const REVIEWS = 'clark-kent.risposta-recensioni';
const LOC = 'loc_demo_001';
const TOOL = 'mcp__ghl__execute_operation';

/** L'agente di prova dichiara le letture su una sola automazione. */
const agentsWith = (ghlReads: GhlReadsSpec | null) => ({
  get(slug: string): LoadedAgent | undefined {
    const a = w.registry.get(slug);
    if (!a || slug !== 'clark-kent') return a;
    const automations = a.manifest.automations.map((x) =>
      x.id === REVIEWS && ghlReads ? { ...x, ghlReads } : x,
    );
    return { ...a, manifest: { ...a.manifest, automations } };
  },
  list: () => w.registry.list(),
});

const ask = (id: string, operationId: string, params: JsonObject = {}, locationId = LOC) => ({
  type: 'tool_use' as const,
  id,
  name: TOOL,
  input: { operationId, locationId, params } as JsonObject,
});
const CONTACT = {
  id: 'c_118',
  contactName: 'Giulia Prova',
  email: 'giulia.prova@example.com',
  phone: '+39 333 1234567',
  address1: 'Via Inventata 1',
  source: 'Modulo Meta',
  dnd: false,
  dateAdded: '2026-11-03T09:00:00.000Z',
};
const answer = (toolUseId: string, data: unknown) => ({
  type: 'tool_result' as const,
  toolUseId,
  isError: false,
  content: JSON.stringify({ success: true, status: 200, operationId: 'x', data }),
});
const DELIVERY = renderHqOutput({
  schema: 'hq-output/1',
  agent: 'clark-kent',
  automationId: REVIEWS,
  status: 'ok',
  summary: 'Letto il contatto',
  report: { title: 'Nota', folder: null, format: 'md', content: 'Contatto arrivato dal modulo Meta.' },
  selfAssessment: {
    attempt: 1,
    scores: { 'tono-brand': 4.8, empatia: 4.8, italiano: 4.9 },
    weakest: null,
    notes: '',
  },
});
const GOOD = JSON.stringify({
  scores: { 'tono-brand': 5, empatia: 4.8, italiano: 4.9 },
  issues: [],
  summary: 'ottima',
});

/** Una run in cui l'agente chiama GoHighLevel; dice anche con quali regole lavorava la guardia. */
async function run(
  ghlReads: GhlReadsSpec | null,
  events: Extract<FakeReply, object>['events'],
  automationId: string | null = REVIEWS,
) {
  const rules: Array<Record<string, unknown>> = [];
  const executor = new FakeExecutor((req): FakeReply => {
    if (req.meta.phase === 'critique') return { text: GOOD };
    const file = (req as { actionGuard?: { policyFile: string } }).actionGuard?.policyFile;
    if (file) rules.push(JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>);
    return { text: DELIVERY, events };
  });
  const runner = new Runner({
    store: w.operatore,
    executor,
    drive: w.drive,
    bus: w.bus,
    agents: agentsWith(ghlReads),
    mcpTools: mcpToolPolicies(),
    outputWriter: driveOutputWriter({ drive: w.drive, store: w.operatore.clients }),
  });
  const result = await runner.launch({
    workspaceId: WS,
    agentSlug: 'clark-kent',
    clientId: CLIENT,
    automationId,
    launchedBy: U.operatore,
    deviceId: DEVICE.operatore,
  });
  const log = (
    await w.root.db.pg.query<{ kind: string; message: string; data: unknown }>(
      `select kind, message, data from run_events where run_id = $1 order by seq`,
      [result.run.id],
    )
  ).rows;
  return { result, executor, rule: rules[0]?.ghlReads as { operationIds: string[]; names?: boolean }, log };
}

describe('dati di persone di GoHighLevel in una run', () => {
  it('l’automazione legge solo i gruppi che dichiara; agente, revisore e registro non vedono mai i recapiti', async () => {
    const { result, executor, rule, log } = await run({ groups: ['contact'], names: true }, [
      ask('tu_1', 'get-contact', { path: { contactId: 'c_118' } }),
      answer('tu_1', { contact: CONTACT }),
      ask('tu_2', 'list-transactions', { query: { limit: 20 } }),
      answer('tu_2', { data: [{ contactEmail: 'giulia.prova@example.com', amount: 10 }] }),
      ask('tu_3', 'get-contact', { path: { contactId: 'c_9' } }, 'loc_altro_cliente'),
      answer('tu_3', { contact: CONTACT }),
    ]);
    expect(result.outcome).toBe('delivered');
    expect(rule.operationIds).toEqual([...GHL_READ_OPERATIONS, ...GHL_READ_GROUPS.contact]);
    expect(rule.names).toBe(true);
    const draft = executor.calls.find((c) => c.meta.phase === 'draft')!;
    expect(draft.systemPrompt).toContain('Letture GHL in questa run');
    expect(draft.systemPrompt).toContain('`get-contact`');
    expect(draft.systemPrompt).not.toContain('`list-transactions`');
    // la lettura fuori elenco e quella su un'altra Location sono negate, con il motivo
    const results = log.filter((e) => e.kind === 'tool_result').map((e) => e.message);
    expect(results).toEqual([
      'risposta',
      expect.stringMatching(/non nell'elenco/),
      expect.stringMatching(/Location/),
    ]);
    // chi guarda il lavoro vede che i dati sono arrivati senza recapiti
    expect(log.some((e) => /consentito .*senza telefoni, email e indirizzi/.test(e.message))).toBe(true);
    const everything = JSON.stringify([executor.calls, log, result]);
    for (const bad of ['giulia.prova@example.com', '1234567', 'Via Inventata'])
      expect(everything, bad).not.toContain(bad);
  });

  it('un’automazione che non dichiara nulla resta alla configurazione dell’account', async () => {
    const { rule, executor, log } = await run(null, [
      ask('tu_1', 'get-contact', { path: { contactId: 'c_118' } }),
      answer('tu_1', { contact: CONTACT }),
    ]);
    expect(rule.operationIds).toEqual([...GHL_READ_OPERATIONS]);
    expect(rule.names).toBe(false);
    const draft = executor.calls.find((c) => c.meta.phase === 'draft')!;
    expect(draft.systemPrompt).not.toContain('get-contact');
    expect(log.find((e) => e.kind === 'tool_result')?.message).toMatch(/non nell'elenco/);
  });

  it('un lancio libero legge ciò che leggono le automazioni attive dell’agente', async () => {
    const { rule } = await run({ groups: ['appointments', 'leads'], names: false }, [], null);
    expect(rule.operationIds).toEqual([
      ...GHL_READ_OPERATIONS,
      ...GHL_READ_GROUPS.leads,
      ...GHL_READ_GROUPS.appointments,
    ]);
    expect(rule.names).toBe(false);
  });
});
