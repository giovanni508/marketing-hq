import { CONNECTOR_REGISTRY, mcpToolPolicies } from '@hq/connectors';
import {
  FakeExecutor,
  type FakeReply,
  type JsonObject,
  type LoadedAgent,
  type McpToolPolicies,
  Runner,
  renderHqOutput,
} from '@hq/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CLIENT, createWorld, DEVICE, U, type World, WS } from './world.ts';

/**
 * Dropbox nelle run (decisione 243). I nomi degli strumenti sono verificati (decisione 341): il registro vero concede
 * quattro letture, ma solo se l'agente dichiara Dropbox e il cliente ha una cartella agganciata. Gli altri test provano
 * la guardia con un registro di prova sul server "claude.ai Dropbox".
 */
let w: World;
beforeAll(async () => {
  w = await createWorld();
  await w.capo.clients.setAgentEnabled(CLIENT, 'clark-kent', true);
});
afterAll(async () => {
  await w.close();
});

const SERVER = 'claude.ai Dropbox';
const T = (tool: string) => `mcp__claude_ai_Dropbox__${tool}`;
const ROOT = '/clienti/palestra demo';
const DELIVERY = renderHqOutput({
  schema: 'hq-output/1',
  agent: 'clark-kent',
  automationId: null,
  status: 'nothing_to_do',
  summary: 'Niente da fare',
});

/** L'agente di prova dichiara Dropbox come connettore facoltativo (oggi nessun manifest lo fa). */
const agents = {
  get(slug: string): LoadedAgent | undefined {
    const a = w.registry.get(slug);
    if (!a) return a;
    return {
      ...a,
      manifest: {
        ...a.manifest,
        requires: { ...a.manifest.requires, optionalMcp: [...a.manifest.requires.optionalMcp, 'dropbox'] },
      },
    };
  },
  list: () => w.registry.list(),
};

const verified = (): McpToolPolicies => ({
  ...mcpToolPolicies(),
  dropbox: {
    serverNames: [SERVER],
    readTools: ['list_folder', 'search', 'fetch'],
    writeTools: ['create_file', 'create_folder', 'move', 'copy', 'delete', 'create_shared_link'],
  },
});

const runner = (ex: FakeExecutor, mcpTools: McpToolPolicies) =>
  new Runner({
    store: w.operatore,
    executor: ex,
    drive: w.drive,
    bus: w.bus,
    agents,
    mcpTools,
  });

const launch = (r: Runner, clientId: string | null = CLIENT) =>
  r.launch({
    workspaceId: WS,
    agentSlug: 'clark-kent',
    clientId,
    launchedBy: U.operatore,
    deviceId: DEVICE.operatore,
  });

const guardEvents = async (runId: string) =>
  (
    await w.root.db.pg.query<{ message: string }>(
      `select message from run_events where run_id = $1 and message like 'Guardia:%' order by seq`,
      [runId],
    )
  ).rows.map((r) => r.message);

const calls: Array<{ id: string; name: string; input: JsonObject }> = [
  { id: 'tu_in', name: T('list_folder'), input: { path: `${ROOT}/foto` } },
  { id: 'tu_out', name: T('list_folder'), input: { path: '/clienti/altro cliente' } },
  { id: 'tu_dots', name: T('fetch'), input: { path: `${ROOT}/../altro/segreto.txt` } },
  { id: 'tu_id', name: T('fetch'), input: { path: 'id:AAAA' } },
  { id: 'tu_search', name: T('search'), input: { query: 'listino' } },
  { id: 'tu_write', name: T('create_file'), input: { path: `${ROOT}/nuovo.txt`, content: 'x' } },
  { id: 'tu_move', name: T('move'), input: { from_path: `${ROOT}/a`, to_path: '/pubblico/a' } },
  { id: 'tu_link', name: T('create_shared_link'), input: { path: `${ROOT}/foto` } },
];

const executor = () =>
  new FakeExecutor((req, i): FakeReply => {
    if (req.meta.phase !== 'draft' || i > 0) return { text: DELIVERY };
    return {
      text: DELIVERY,
      events: calls.flatMap((c) => [
        { type: 'tool_use' as const, id: c.id, name: c.name, input: c.input },
        { type: 'tool_result' as const, toolUseId: c.id, content: '{"entries":[]}', isError: false },
      ]),
    };
  });

describe('registro vero: letture verificate, ma niente senza cartella del cliente', () => {
  it('quattro letture verificate, scritture elencate (negate), spia nella barra di stato', () => {
    const d = CONNECTOR_REGISTRY.find((c) => c.id === 'dropbox');
    expect([...(d?.mcp?.readTools ?? [])].sort()).toEqual([
      'fetch',
      'get_file_metadata',
      'list_folder',
      'search',
    ]);
    expect(d?.mcp?.writeTools?.length).toBeGreaterThan(0);
    expect(d?.statusBar).toBe(true);
    expect(d?.ownership).toBe('personal');
  });

  it('con il registro vero e nessuna cartella agganciata una run non riceve nessuno strumento Dropbox', async () => {
    const ex = executor();
    const r = await launch(runner(ex, mcpToolPolicies()));
    const call = ex.calls[0]!;
    expect(call.allowedTools.filter((t) => /dropbox/i.test(t))).toEqual([]);
    expect(call.systemPrompt).not.toContain('Letture Dropbox in questa run');
    const events = await guardEvents(r.run.id);
    expect(events.length).toBe(calls.length);
    expect(events.every((e) => e.startsWith('Guardia: negato'))).toBe(true);
  });
});

describe('con i nomi verificati: perimetro della cartella del cliente', () => {
  it('senza cartella Dropbox agganciata nessuno strumento Dropbox (né concesso né nel prompt)', async () => {
    const ex = executor();
    const r = await launch(runner(ex, verified()));
    const call = ex.calls[0]!;
    expect(call.allowedTools.filter((t) => /dropbox/i.test(t))).toEqual([]);
    expect(call.systemPrompt).not.toContain('Letture Dropbox in questa run');
    expect((await guardEvents(r.run.id)).every((e) => e.startsWith('Guardia: negato'))).toBe(true);
  });

  it('con la cartella agganciata: letture dentro ammesse, fuori/..//id/ricerca senza percorso e scritture negate', async () => {
    await w.root.db.pg.query(
      `insert into public.client_accounts (workspace_id, client_id, service, kind, external_id)
       values ($1, $2, 'dropbox', 'folder', $3)`,
      [WS, CLIENT, ROOT],
    );
    const ex = executor();
    const r = await launch(runner(ex, verified()));
    const call = ex.calls[0]!;
    expect(call.allowedTools).toContain(T('list_folder'));
    expect(call.allowedTools).toContain(T('fetch'));
    // le scritture non sono mai tra gli strumenti concessi e il registro le nega
    for (const t of ['create_file', 'move', 'create_shared_link']) {
      expect(call.allowedTools).not.toContain(T(t));
      expect(call.disallowedTools).toContain(T(t));
    }
    expect(call.systemPrompt).toContain('Letture Dropbox in questa run');
    expect(call.systemPrompt).toContain(ROOT);
    const events = await guardEvents(r.run.id);
    // la lettura dentro la cartella passa senza una riga (lettura concessa); le altre sette sono negate, in ordine
    expect(events).toHaveLength(calls.length - 1);
    for (const [i, e] of events.entries()) expect(e, calls[i + 1]!.id).toMatch(/^Guardia: negato/);
    expect(events[0]).toMatch(/fuori dalla cartella/);
    expect(events[3]).toMatch(/senza percorso/);
  });

  it('un run senza cliente non riceve Dropbox, anche se un altro cliente ha la cartella', async () => {
    const ex = executor();
    await launch(runner(ex, verified()), null);
    expect(ex.calls[0]!.allowedTools.filter((t) => /dropbox/i.test(t))).toEqual([]);
  });
});
