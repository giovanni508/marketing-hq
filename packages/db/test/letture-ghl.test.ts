import { mcpToolPolicies } from '@hq/connectors';
import { FakeExecutor, type FakeReply, type JsonObject, Runner, renderHqOutput } from '@hq/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CLIENT, createWorld, DEVICE, U, type World, WS } from './world.ts';

/**
 * Letture GHL nelle run (decisione 129): il runner scrive nella policy della guardia la regola delle letture
 * (operazioni GET, Location del cliente) e la guardia vera (simulata dal FakeExecutor con la stessa logica
 * dell'hook) ammette le letture e nega scritture e Location di altri clienti.
 */
let w: World;
beforeAll(async () => {
  w = await createWorld();
  await w.capo.clients.setAgentEnabled(CLIENT, 'clark-kent', true);
});
afterAll(async () => {
  await w.close();
});

const DELIVERY = renderHqOutput({
  schema: 'hq-output/1',
  agent: 'clark-kent',
  automationId: null,
  status: 'nothing_to_do',
  summary: 'Nessuna recensione nuova',
});

const EXEC = 'mcp__ghl__execute_operation';
const calls: Array<{ id: string; input: JsonObject }> = [
  { id: 'tu_read', input: { operationId: 'get-pipelines', locationId: 'loc_demo_001' } },
  {
    id: 'tu_write',
    input: {
      operationId: 'send-a-new-message',
      locationId: 'loc_demo_001',
      params: { body: { type: 'SMS', contactId: 'c1', message: 'ciao' } },
    },
  },
  { id: 'tu_other', input: { operationId: 'get-pipelines', locationId: 'loc_altro_cliente' } },
];

function executor() {
  return new FakeExecutor((req, i): FakeReply => {
    if (req.meta.phase !== 'draft' || i > 0) return { text: DELIVERY };
    return {
      text: DELIVERY,
      events: calls.flatMap((c) => [
        { type: 'tool_use' as const, id: c.id, name: EXEC, input: c.input },
        { type: 'tool_result' as const, toolUseId: c.id, content: '{"pipelines":[]}', isError: false },
      ]),
    };
  });
}

const runner = (ex: FakeExecutor) =>
  new Runner({
    store: w.operatore,
    executor: ex,
    drive: w.drive,
    bus: w.bus,
    agents: w.registry,
    mcpTools: mcpToolPolicies(),
  });

const guardEvents = async (runId: string) =>
  (
    await w.root.db.pg.query<{ message: string }>(
      `select message from run_events where run_id = $1 and message like 'Guardia:%' order by seq`,
      [runId],
    )
  ).rows.map((r) => r.message);

describe('Runner: letture GHL con execute_operation', () => {
  it('lettura ammessa; scrittura e Location di un altro cliente negate dalla guardia', async () => {
    const ex = executor();
    const r = await runner(ex).launch({
      workspaceId: WS,
      agentSlug: 'clark-kent',
      clientId: CLIENT,
      launchedBy: U.operatore,
      deviceId: DEVICE.operatore,
    });
    const call = ex.calls[0]!;
    // lo strumento non è concesso né negato: lo decide la guardia chiamata per chiamata
    expect(call.allowedTools).not.toContain(EXEC);
    expect(call.disallowedTools).not.toContain(EXEC);
    expect(call.systemPrompt).toContain('Letture GHL in questa run');
    expect(call.systemPrompt).toContain('loc_demo_001');
    const events = await guardEvents(r.run.id);
    expect(events).toHaveLength(3);
    expect(events[0]).toMatch(/^Guardia: consentito mcp__ghl__execute_operation: lettura GHL ammessa/);
    expect(events[1]).toMatch(/^Guardia: negato .*send-a-new-message/);
    expect(events[2]).toMatch(/^Guardia: negato .*Location/);
  });

  it('senza cliente (nessuna Location) execute_operation resta negato e il prompt non lo propone', async () => {
    const ex = executor();
    const r = await runner(ex).launch({
      workspaceId: WS,
      agentSlug: 'clark-kent',
      clientId: null,
      launchedBy: U.operatore,
      deviceId: DEVICE.operatore,
    });
    const call = ex.calls[0]!;
    expect(call.disallowedTools).toContain(EXEC);
    expect(call.systemPrompt).not.toContain('Letture GHL in questa run');
    const events = await guardEvents(r.run.id);
    expect(events.every((e) => e.startsWith('Guardia: negato'))).toBe(true);
    expect(events).toHaveLength(3);
  });
});
