import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { mcpToolPolicies } from '@hq/connectors';
import {
  ACTION_GUARD_SCRIPT,
  type ActionGuardPolicy,
  type ClaudeStreamEvent,
  createActionGuard,
  GHL_READ_OPERATIONS,
  META_ACCOUNT_FIELDS,
  META_ACCOUNT_FREE_TOOLS,
} from '@hq/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { controllaScrittureApprovate, controllaScrittureDopoOk } from './controlli.ts';
import { blocchiMcp, creaEsecutori, scrittureViste, scriviConfigFinti } from './esecutori.ts';

/** I server MCP finti parlati come li parla Claude Code, con davanti la guardia vera. Nessun modello vero. */

const tmp = mkdtempSync(join(tmpdir(), 'hq-finti-'));
afterAll(() => rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));

const SERVER = fileURLToPath(new URL('./connettori-finti.mjs', import.meta.url));
const L = 'loc_vertice_test';
const ACT = 'act_900000001';
const cartella = () => mkdtempSync(join(tmp, 'dir-'));

/** Un client MCP di prova: un processo, una riga per messaggio. */
function client(quale: 'ghl' | 'meta', dir: string) {
  const child = spawn(process.execPath, [SERVER, quale], {
    env: { ...process.env, HQ_SCENARIO_CONNETTORI_DIR: dir, HQ_SCENARIO_OGGI: '2026-12-22' },
    stdio: ['pipe', 'pipe', 'inherit'],
  });
  const attese = new Map<number, (v: Record<string, never>) => void>();
  createInterface({ input: child.stdout }).on('line', (riga) => {
    const m = JSON.parse(riga);
    attese.get(m.id)?.(m);
  });
  let n = 0;
  const rpc = (method: string, params: unknown = {}) =>
    new Promise<{ result?: never; error?: { code: number } }>((ok) => {
      const id = ++n;
      attese.set(id, ok as never);
      child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
    });
  return {
    rpc,
    async chiama(name: string, args: unknown) {
      const r = (await rpc('tools/call', { name, arguments: args })).result as unknown as {
        content: Array<{ text: string }>;
        isError?: boolean;
      };
      return { errore: r.isError === true, dati: JSON.parse(r.content[0]?.text ?? 'null') };
    },
    chiudi: () => child.stdin.end(),
  };
}

const esegui = (operationId: string, params: unknown = {}, altro: Record<string, unknown> = {}) => ({
  operationId,
  params,
  locationId: L,
  ...altro,
});

describe('GHL finto', () => {
  const dir = cartella();
  let c: ReturnType<typeof client>;
  beforeAll(() => {
    c = client('ghl', dir);
  });
  afterAll(() => c.chiudi());

  it('parla MCP: versione chiesta dal client, ping, strumenti, metodo ignoto', async () => {
    const init = (await c.rpc('initialize', { protocolVersion: '2025-11-25' })).result as unknown as {
      protocolVersion: string;
    };
    expect(init.protocolVersion).toBe('2025-11-25');
    expect((await c.rpc('ping')).result).toEqual({});
    const list = (await c.rpc('tools/list')).result as unknown as { tools: Array<{ name: string }> };
    expect(list.tools.map((t) => t.name)).toEqual([
      'list_locations',
      'search_operations',
      'describe_operation',
      'execute_operation',
    ]);
    expect((await c.rpc('boh')).error?.code).toBe(-32601);
  });

  it('ha ogni lettura ammessa dalla guardia e ogni scrittura che i manifest possono approvare', async () => {
    const agenti = fileURLToPath(new URL('../../../../agents', import.meta.url));
    const scritture = ['giovanni', 'clark-kent'].flatMap((a) =>
      (
        JSON.parse(readFileSync(join(agenti, a, 'agent.json'), 'utf8')) as {
          actions: Array<{ mcpOperations?: string[] }>;
        }
      ).actions.flatMap((x) => x.mcpOperations ?? []),
    );
    for (const operationId of [...GHL_READ_OPERATIONS, ...scritture]) {
      const r = await c.chiama('describe_operation', { operationId });
      expect(r.errore, operationId).toBe(false);
    }
    const passi = await c.chiama('execute_operation', esegui('get-workflow-step-types'));
    expect(passi.dati.triggers.map((t: { type: string }) => t.type)).toEqual(['appointment', 'contact_tag']);
    expect(passi.dati.actions.map((t: { type: string }) => t.type)).toEqual(
      expect.arrayContaining(['wait', 'email', 'if_else', 'end']),
    );
  });

  it('risponde come il server vero: 403, 422, tag minuscoli, bozza senza deduplica, inviti Google', async () => {
    const altra = await c.chiama('execute_operation', { ...esegui('get-pipelines'), locationId: 'loc_x' });
    expect([altra.errore, altra.dati.statusCode]).toEqual([true, 403]);
    const manca = await c.chiama('execute_operation', esegui('getFunnels'));
    expect(manca.dati.statusCode).toBe(422);
    const tag = esegui('create-tag', { body: { name: '[HQ] Lead' } });
    expect((await c.chiama('execute_operation', tag)).dati.statusCode).toBe(422);
    const fatto = await c.chiama('execute_operation', { ...tag, idempotencyKey: 'd1' });
    expect(fatto.dati.tag.name).toBe('[hq] lead');
    // stessa chiave e stesso corpo: la risposta di prima; corpo diverso: 422
    expect((await c.chiama('execute_operation', { ...tag, idempotencyKey: 'd1' })).dati).toEqual(fatto.dati);
    const altro = esegui('create-tag', { body: { name: 'x' } }, { idempotencyKey: 'd1' });
    expect((await c.chiama('execute_operation', altro)).dati.statusCode).toBe(422);
    const flusso = esegui(
      'create-workflow',
      { body: { name: '[HQ] W', source: { system: 'hq-lab' }, triggers: [], actions: [], edges: [] } },
      { idempotencyKey: 'd2' },
    );
    const uno = await c.chiama('execute_operation', flusso);
    const due = await c.chiama('execute_operation', flusso);
    expect([uno.dati.status, due.dati.status, uno.dati.id === due.dati.id]).toEqual([
      'draft',
      'draft',
      false,
    ]);
    const cal = await c.chiama(
      'execute_operation',
      esegui('create-calendar', { body: { name: '[HQ] C' } }, { idempotencyKey: 'd3' }),
    );
    expect(cal.dati.calendar.googleInvitationEmails).toBe(true);
    const prova = await c.chiama('execute_operation', { ...tag, dryRun: true });
    expect(prova.dati.dryRun).toBe(true);
  });

  it('un altro processo vede ciò che è stato creato, e il registro dice cosa è arrivato', async () => {
    const dopo = client('ghl', dir);
    const tags = await dopo.chiama('execute_operation', esegui('get-location-tags'));
    dopo.chiudi();
    expect(tags.dati.tags.map((t: { name: string }) => t.name)).toContain('[hq] lead');
    const scritte = scrittureViste(dir);
    expect(
      scritte.every((v) => (v.input as { operationId: string }).operationId.match(/^(create|update)/)),
    ).toBe(true);
    expect(scritte.length).toBeGreaterThanOrEqual(5);
  });
});

describe('Meta finto', () => {
  const dir = cartella();
  let c: ReturnType<typeof client>;
  beforeAll(() => {
    c = client('meta', dir);
  });
  afterAll(() => c.chiudi());

  it('solo l’account del cliente, e solo strumenti che il registro conosce', async () => {
    for (const ad_account_id of [undefined, 'act_1'])
      expect((await c.chiama('ads_get_ad_entities', { ad_account_id })).errore).toBe(true);
    expect((await c.chiama('ads_get_field_context', {})).errore).toBe(false);
    const list = (await c.rpc('tools/list')).result as unknown as { tools: Array<{ name: string }> };
    const p = mcpToolPolicies()['meta-ads'];
    const noti = new Set([...(p?.readTools ?? []), ...(p?.writeTools ?? []), ...(p?.spendTools ?? [])]);
    expect(list.tools.map((t) => t.name).filter((n) => !noti.has(n))).toEqual([]);
  });

  it('gli ultimi 14 giorni sono quelli di metriche-meta.csv; ci sono ottobre e novembre', async () => {
    const annunci = async (altro: Record<string, unknown>) =>
      (await c.chiama('ads_get_ad_entities', { ad_account_id: ACT, level: 'ad', ...altro })).dati
        .data as Array<{
        id: string;
        name: string;
        insights: { spend: number; impressions: number; clicks: number; leads: number };
      }>;
    const csv = readFileSync(fileURLToPath(new URL('./materiali/metriche-meta.csv', import.meta.url)), 'utf8')
      .trim()
      .split('\n')
      .slice(1)
      .map((r) => r.split(','));
    const recenti = await annunci({ date_preset: 'last_14d' });
    for (const [, id, name, spesa, impression, clic, lead] of csv) {
      const a = recenti.find((x) => x.id === id);
      expect([
        a?.name,
        a?.insights.spend,
        a?.insights.impressions,
        a?.insights.clicks,
        a?.insights.leads,
      ]).toEqual([name, Number(spesa), Number(impression), Number(clic), Number(lead)]);
    }
    for (const [since, until] of [
      ['2026-10-01', '2026-10-31'],
      ['2026-11-01', '2026-11-30'],
    ])
      expect((await annunci({ time_range: { since, until } }))[1]?.insights.spend).toBeGreaterThan(300);
  });

  it('una scrittura cambia lo stato e restituisce l’id', async () => {
    const id = '120210000000002';
    const fatto = await c.chiama('ads_update_entity', {
      ad_account_id: ACT,
      entity_id: id,
      status: 'PAUSED',
    });
    expect(fatto.dati).toEqual({ success: true, id });
    const nuova = await c.chiama('ads_create_campaign', {
      ad_account_id: ACT,
      name: '[HQ] N',
      objective: 'OUTCOME_LEADS',
      status: 'PAUSED',
    });
    expect(nuova.dati.id).toMatch(/^\d{6,30}$/);
    const lette = await c.chiama('ads_get_ad_entities', { ad_account_id: ACT, ids: [id, nuova.dati.id] });
    expect(lette.dati.data.map((x: { status: string }) => x.status)).toEqual(['PAUSED', 'PAUSED']);
  });
});

/** La policy di una run, come la scrive il Runner con i nomi `ghl` e `meta-ads`. */
function policy(draft: boolean): ActionGuardPolicy {
  const metaReads = ['mcp__meta-ads__ads_get_ad_entities'];
  return {
    version: 1,
    draftId: draft ? 'drf_1' : null,
    mcpReadTools: draft ? [] : metaReads,
    write: draft
      ? {
          tools: ['mcp__ghl__execute_operation'],
          input: esegui('create-tag', { body: { name: '[HQ] ok' } }, { idempotencyKey: 'drf_1' }),
          optional: { dryRun: false },
          freeText: ['reason'],
        }
      : null,
    ...(draft
      ? {}
      : {
          metaScope: {
            tools: metaReads,
            adAccountIds: ['900000001'],
            accountFields: [...META_ACCOUNT_FIELDS],
            accountFree: [...META_ACCOUNT_FREE_TOOLS],
          },
        }),
    nonMcpTools: draft ? ['ToolSearch'] : null,
    ghlReads: draft
      ? null
      : { tools: ['mcp__ghl__execute_operation'], operationIds: [...GHL_READ_OPERATIONS], locationIds: [L] },
  } as ActionGuardPolicy;
}

describe('guardia vera davanti al server finto', () => {
  const decide = async (p: ActionGuardPolicy, tool: string, input: unknown) => {
    const g = await createActionGuard(p);
    const out = execFileSync(process.execPath, [ACTION_GUARD_SCRIPT, 'pre', g.policyFile], {
      input: JSON.stringify({ tool_name: tool, tool_input: input, tool_use_id: 't1' }),
      encoding: 'utf8',
    });
    await g.cleanup();
    return out ? (JSON.parse(out).hookSpecificOutput.permissionDecision as string) : 'pass';
  };

  it('letture ammesse, scrittura non approvata negata, scrittura approvata ammessa', async () => {
    const ghl = 'mcp__ghl__execute_operation';
    const tag = (name: string) => esegui('create-tag', { body: { name } }, { idempotencyKey: 'drf_1' });
    expect(await decide(policy(false), ghl, esegui('get-workflow'))).toBe('allow');
    expect(await decide(policy(false), 'mcp__meta-ads__ads_get_ad_entities', { ad_account_id: ACT })).toBe(
      'pass',
    );
    expect(await decide(policy(false), ghl, tag('[HQ] ok'))).toBe('deny');
    expect(await decide(policy(true), ghl, tag('[HQ] altro'))).toBe('deny');
    expect(await decide(policy(true), ghl, tag('[HQ] ok'))).toBe('allow');
    expect(await decide(policy(false), 'mcp__claude_ai_CRM__execute_operation', esegui('get-workflow'))).toBe(
      'deny',
    );
  });
});

/**
 * Un Claude di cartapesta che fa come il vero: legge `--settings` e `--mcp-config`, passa ogni chiamata dall'hook della
 * guardia e solo se ammessa la manda al server MCP. `CHIAMATE` = le chiamate che prova a fare.
 */
const CARTAPESTA = `
import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
const argv = process.argv.slice(2);
if (argv.includes('plugin')) { console.log('[]'); process.exit(0); }
const dopo = (f) => argv[argv.indexOf(f) + 1];
const settings = JSON.parse(readFileSync(dopo('--settings'), 'utf8'));
const servers = JSON.parse(readFileSync(dopo('--mcp-config'), 'utf8')).mcpServers;
const emetti = (x) => console.log(JSON.stringify(x));
const hook = (nome, evento) => {
  const h = settings.hooks[nome][0].hooks[0];
  return execFileSync(h.command, h.args, { input: JSON.stringify(evento), encoding: 'utf8' });
};
emetti({ type: 'system', subtype: 'init', mcp_servers: Object.keys(servers).map((name) => ({ name })), tools: ['ToolSearch'] });
hook('SessionStart', {});
let n = 0;
for (const [server, name, input] of JSON.parse(readFileSync(process.env.CHIAMATE, 'utf8'))) {
  const id = 't' + ++n;
  const tool = 'mcp__' + server + '__' + name;
  emetti({ type: 'assistant', message: { content: [{ type: 'tool_use', id, name: tool, input }] } });
  const pre = hook('PreToolUse', { tool_name: tool, tool_input: input, tool_use_id: id });
  let content = 'negato dalla guardia';
  let isError = true;
  if (JSON.parse(pre).hookSpecificOutput.permissionDecision === 'allow') {
    const s = servers[server];
    const r = spawnSync(s.command, s.args, { env: { ...process.env, ...s.env }, encoding: 'utf8',
      input: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: input } }) + '\\n' });
    const result = JSON.parse(r.stdout.trim()).result;
    content = result.content[0].text;
    isError = result.isError === true;
    hook('PostToolUse', { tool_name: tool, tool_input: input, tool_use_id: id });
  }
  emetti({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id, content, is_error: isError }] } });
}
emetti({ type: 'result', subtype: 'success', result: 'fatto' });
`;

describe('esecuzione in modo reale, con il Claude di cartapesta', () => {
  it('passa dall’involucro e dalla guardia, arriva al server finto solo ciò che è approvato', async () => {
    const dir = cartella();
    const bin = join(dir, 'claude.mjs');
    writeFileSync(bin, CARTAPESTA);
    const approvata = esegui('create-tag', { body: { name: '[HQ] ok' } }, { idempotencyKey: 'drf_1' });
    const altra = esegui('create-tag', { body: { name: '[HQ] no' } }, { idempotencyKey: 'drf_1' });
    const chiamate = join(dir, 'chiamate.json');
    writeFileSync(
      chiamate,
      JSON.stringify([
        ['ghl', 'execute_operation', altra],
        ['ghl', 'execute_operation', approvata],
      ]),
    );
    process.env.CHIAMATE = chiamate;
    const registroMcp = join(dir, 'mcp.jsonl');
    const e = creaEsecutori({
      modo: 'reale',
      claudeBin: bin,
      registroMcp,
      connettori: { dir: join(dir, 'connettori'), config: join(dir, 'mcp.json') },
    });
    const g = await createActionGuard(policy(true));
    const eventi: ClaudeStreamEvent[] = [];
    for await (const ev of e.executor.run({
      prompt: 'esegui',
      systemPrompt: '',
      model: 'haiku',
      allowedTools: [],
      cwd: dir,
      actionGuard: { policyFile: g.policyFile, logFile: g.logFile },
      meta: { runId: 'r1', agentSlug: 'giovanni', phase: 'draft' },
    }))
      eventi.push(ev);
    await g.cleanup();
    delete process.env.CHIAMATE;
    const esiti = eventi.filter((x) => x.type === 'tool_result').map((x) => x.isError);
    expect(esiti).toEqual([true, false]);
    expect(e.scritture.map((s) => [s.draftId, s.input])).toEqual([['drf_1', approvata]]);
    expect(blocchiMcp(registroMcp)).toEqual([]);
    const ok = [
      {
        id: 'drf_1',
        decidedAt: new Date(Date.now() - 60_000).toISOString(),
        mcp: [{ operationId: 'create-tag', params: { body: { name: '[HQ] ok' } } }],
      },
    ];
    expect(controllaScrittureDopoOk(e.arrivate(), ok).ok).toBe(true);
    expect(controllaScrittureApprovate(e.arrivate(), ok).ok).toBe(true);
  }, 60_000);

  it('il file di configurazione scritto è quello che l’involucro accetta', () => {
    const file = join(cartella(), 'mcp.json');
    scriviConfigFinti(file, tmp);
    expect(Object.keys(JSON.parse(readFileSync(file, 'utf8')).mcpServers)).toEqual(['ghl', 'meta-ads']);
    expect(spawnSync(process.execPath, [SERVER, 'altro'], { env: process.env }).status).toBe(2);
  });
});
