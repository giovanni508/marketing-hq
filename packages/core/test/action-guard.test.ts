import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import {
  ACTION_GUARD_SCRIPT,
  type ActionGuardPolicy,
  buildExpectedWriteCall,
  createActionGuard,
  decideToolUse,
  readGuardLog,
  writeProof,
} from '../src/index.ts';

const DRAFT = '00000000-0000-4000-8000-00000000d001';
const GHL_WRITE = ['mcp__ghl__execute_operation', 'mcp__claude_ai_CRM__execute_operation'];
/** Schema minimo del payload: senza `inputSchema` la guardia non ricava nessuna chiamata (si fallisce chiusi). */
const ANY_PAYLOAD = { type: 'object' as const, properties: {} };

const expectedInput = {
  operationId: 'reviews.reply',
  params: { body: { reviewId: 'rev_002', text: 'Grazie Chiara!' } },
  locationId: 'loc_demo_001',
  idempotencyKey: DRAFT,
};

const policy = (over: Partial<ActionGuardPolicy> = {}): ActionGuardPolicy => ({
  version: 1,
  draftId: DRAFT,
  mcpReadTools: ['mcp__ghl__list_locations'],
  write: { tools: GHL_WRITE, input: expectedInput, optional: { dryRun: false }, freeText: ['reason'] },
  ...over,
});

const pre = (tool_name: string, tool_input: unknown, tool_use_id = 'toolu_1') => ({
  hook_event_name: 'PreToolUse',
  tool_name,
  tool_input,
  tool_use_id,
});

describe('guardia delle azioni: decisione', () => {
  it('nega ogni strumento MCP non concesso, qualunque sia il nome del server', () => {
    for (const tool of [
      'mcp__claude_ai_Higgsfield__generate_video',
      'mcp__plugin_marketing_gmail__send_email',
      'mcp__server_mai_visto__qualcosa',
      'mcp__ghl__execute_operation_bis',
    ]) {
      const d = decideToolUse(policy({ write: null }), pre(tool, {}));
      expect(d.decision, tool).toBe('deny');
    }
  });

  it('le letture concesse e gli strumenti non MCP passano al sistema dei permessi', () => {
    expect(decideToolUse(policy(), pre('mcp__ghl__list_locations', {})).decision).toBe('pass');
    expect(decideToolUse(policy(), pre('ToolSearch', { query: 'x' })).decision).toBe('pass');
  });

  it('la scrittura passa solo identica al payload approvato: metodo, destinatario e contenuto', () => {
    const w = (input: Record<string, unknown>, tool = GHL_WRITE[1] as string) =>
      decideToolUse(policy(), pre(tool, input));
    expect(w(expectedInput).decision).toBe('allow');
    // facoltativi ammessi: motivo testuale e dryRun false
    expect(w({ ...expectedInput, reason: 'Risposta approvata', dryRun: false }).decision).toBe('allow');
    const denied = [
      { ...expectedInput, operationId: 'contacts.delete' }, // metodo diverso
      { ...expectedInput, locationId: 'loc_altro_cliente' }, // destinatario diverso
      { ...expectedInput, params: { body: { reviewId: 'rev_005', text: 'Grazie Chiara!' } } }, // altra recensione
      { ...expectedInput, params: { body: { reviewId: 'rev_002', text: 'Visita il sito!' } } }, // altro testo
      { ...expectedInput, idempotencyKey: 'altra' },
      { ...expectedInput, dryRun: true },
      { ...expectedInput, extra: 1 },
      { operationId: 'reviews.reply', params: expectedInput.params, idempotencyKey: DRAFT }, // senza Location
    ];
    for (const input of denied) expect(w(input).decision, JSON.stringify(input)).toBe('deny');
    expect(w(expectedInput, 'mcp__ghl__execute_operation').decision).toBe('allow');
  });

  it("esecuzione: con l'elenco dei non MCP ogni altro strumento non MCP è negato (Read, Agent, WebFetch, Workflow)", () => {
    const p = policy({ mcpReadTools: [], nonMcpTools: ['ToolSearch'] });
    for (const t of [
      'Read',
      'Glob',
      'Agent',
      'Task',
      'WebFetch',
      'Workflow',
      'Monitor',
      'ReadMcpResourceTool',
    ])
      expect(decideToolUse(p, pre(t, {}))).toMatchObject({ decision: 'deny', kind: 'other' });
    expect(decideToolUse(p, pre('ToolSearch', { query: 'select:x' })).decision).toBe('pass');
    // la scrittura approvata passa comunque
    expect(decideToolUse(p, pre('mcp__ghl__execute_operation', expectedInput)).decision).toBe('allow');
    // senza elenco (run che producono bozze) i non MCP restano al sistema dei permessi
    expect(decideToolUse(policy({ nonMcpTools: null }), pre('Read', {})).decision).toBe('pass');
  });

  it('senza bozza approvata nessuna scrittura, nemmeno quella "giusta"', () => {
    expect(decideToolUse(policy({ write: null }), pre(GHL_WRITE[0] as string, expectedInput)).decision).toBe(
      'deny',
    );
  });
});

describe('guardia delle azioni: file e hook', () => {
  const dirs: string[] = [];
  afterEach(() => {
    for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
  });

  const hook = (mode: 'pre' | 'start', policyFile: string, event: unknown) =>
    spawnSync(process.execPath, [ACTION_GUARD_SCRIPT, mode, policyFile], {
      input: JSON.stringify(event),
      encoding: 'utf8',
    });

  it('la bozza approvata sta in un file con permessi ristretti; il log registra ogni decisione', async () => {
    const g = await createActionGuard(policy());
    dirs.push(g.dir);
    expect(JSON.parse(readFileSync(g.policyFile, 'utf8'))).toMatchObject({ draftId: DRAFT });
    if (process.platform !== 'win32') expect(statSync(g.policyFile).mode & 0o077).toBe(0);

    expect(hook('start', g.policyFile, { hook_event_name: 'SessionStart' }).status).toBe(0);
    const ok = hook('pre', g.policyFile, pre(GHL_WRITE[0] as string, expectedInput, 'toolu_a'));
    expect(ok.status).toBe(0);
    expect(JSON.parse(ok.stdout).hookSpecificOutput).toMatchObject({
      hookEventName: 'PreToolUse',
      permissionDecision: 'allow',
    });
    // una sola scrittura per bozza: la seconda chiamata identica è negata
    const again = hook('pre', g.policyFile, pre(GHL_WRITE[0] as string, expectedInput, 'toolu_b'));
    expect(JSON.parse(again.stdout).hookSpecificOutput).toMatchObject({ permissionDecision: 'deny' });
    expect(JSON.parse(again.stdout).hookSpecificOutput.permissionDecisionReason).toMatch(/una sola/);
    // lettura concessa: nessuna decisione (vale il sistema dei permessi), ma resta nel log
    const read = hook('pre', g.policyFile, pre('mcp__ghl__list_locations', {}, 'toolu_c'));
    expect(read.status).toBe(0);
    expect(read.stdout.trim()).toBe('');

    const log = readGuardLog(g.logFile);
    expect(log.map((e) => [e.event, e.toolUseId ?? null, e.decision ?? null])).toEqual([
      ['session_start', null, null],
      ['pre_tool_use', 'toolu_a', 'allow'],
      ['pre_tool_use', 'toolu_b', 'deny'],
      ['pre_tool_use', 'toolu_c', 'pass'],
    ]);
    await g.cleanup();
    expect(existsSync(g.dir)).toBe(false);
  });

  it('se la verifica non è possibile (bozza illeggibile) l\'hook fallisce: con onFailure "block" la chiamata è bloccata', async () => {
    const g = await createActionGuard(policy());
    dirs.push(g.dir);
    writeFileSync(g.policyFile, '{ non è json');
    const r = hook('pre', g.policyFile, pre(GHL_WRITE[0] as string, expectedInput));
    expect(r.status).not.toBe(0);
    expect(r.stdout).not.toMatch(/allow/);
  });

  it("prova dell'esecuzione: chiamata autorizzata dal log E risultato positivo nello stream", async () => {
    const g = await createActionGuard(policy());
    dirs.push(g.dir);
    hook('pre', g.policyFile, pre(GHL_WRITE[0] as string, expectedInput, 'toolu_a'));
    const log = readGuardLog(g.logFile);
    expect(writeProof(log, new Map([['toolu_a', false]]))).toMatchObject({
      proven: true,
      toolUseId: 'toolu_a',
    });
    expect(writeProof(log, new Map([['toolu_a', true]]))).toMatchObject({ proven: false, authorized: true });
    expect(writeProof(log, new Map())).toMatchObject({ proven: false, authorized: true });
    // un risultato positivo senza l'autorizzazione nel log non è una prova
    expect(writeProof(log, new Map([['toolu_x', false]]))).toMatchObject({ proven: false });
    expect(writeProof([], new Map([['toolu_a', false]]))).toMatchObject({ proven: false, authorized: false });
  });
});

describe('canale della bozza e params.body.type della chiamata GHL', () => {
  const draft = (payload: unknown) => ({ id: DRAFT, payload }) as never;
  const accounts = [{ service: 'ghl', kind: 'location', externalId: 'loc_demo_001' }];
  const action = {
    id: 'richiesta-recensione',
    mcpOperations: ['send-a-new-message'],
    inputSchema: ANY_PAYLOAD,
  };
  const build = (payload: unknown) =>
    buildExpectedWriteCall({
      draft: draft(payload),
      action,
      writeTool: 'execute_operation',
      toolNames: ['mcp__ghl__execute_operation'],
      accounts,
    });
  const mcp = (type: string) => ({
    operationId: 'send-a-new-message',
    params: { body: { type, contactId: 'c_1', message: 'Ciao' } },
  });
  it('"canale" della bozza e body.type: stesso canale (senza badare alle maiuscole) o niente chiamata', () => {
    expect(build({ contactId: 'c_1', canale: 'sms', testo: 'Ciao', mcp: mcp('SMS') }).ok).toBe(true);
    const bad = build({ contactId: 'c_1', canale: 'email', testo: 'Ciao', mcp: mcp('SMS') });
    expect(bad.ok).toBe(false);
    expect(JSON.stringify(bad)).toMatch(/canale/);
    // senza "canale" in cima non c'è nulla da confrontare
    expect(build({ contactId: 'c_1', testo: 'Ciao', mcp: mcp('SMS') }).ok).toBe(true);
  });
});

describe('chiamata attesa dalla bozza approvata', () => {
  const accounts = [
    { service: 'ghl', kind: 'location', externalId: 'loc_demo_001' },
    { service: 'meta-ads', kind: 'ad_account', externalId: 'act_demo_001' },
  ];
  const draft = (payload: unknown) => ({ id: DRAFT, payload }) as never;
  const ghlPayload = {
    reviewId: 'rev_002',
    testo: 'Grazie Chiara!',
    mcp: { operationId: 'reviews.reply', params: { body: { reviewId: 'rev_002', text: 'Grazie Chiara!' } } },
  };
  const OPS = ['reviews.reply', 'meta_pages.publish', 'meta_campaigns.create'];
  const build = (payload: unknown, writeTool = 'execute_operation', accs = accounts, mcpOperations = OPS) =>
    buildExpectedWriteCall({
      draft: draft(payload),
      action: { id: 'rispondi-recensione', mcpOperations, inputSchema: ANY_PAYLOAD },
      writeTool,
      toolNames: GHL_WRITE,
      accounts: accs as never,
    });

  it('GHL: operazione e parametri approvati, Location agganciata, chiave di idempotenza = id della bozza', () => {
    const r = build(ghlPayload);
    expect(r).toMatchObject({ ok: true });
    if (r.ok) expect(r.call).toMatchObject({ tools: GHL_WRITE, input: expectedInput, freeText: ['reason'] });
  });

  it('non verificabile: niente chiamata MCP nella bozza, Location non agganciata o ambigua, strumento sconosciuto', () => {
    expect(build({ reviewId: 'rev_002', testo: 'x' })).toMatchObject({ ok: false });
    expect(build({ ...ghlPayload, mcp: { ...ghlPayload.mcp, locationId: 'loc_altro' } })).toMatchObject({
      ok: false,
    });
    const two = [...accounts, { service: 'ghl', kind: 'location', externalId: 'loc_demo_002' }];
    expect(build(ghlPayload, 'execute_operation', two)).toMatchObject({ ok: false });
    expect(build(ghlPayload, 'generate_video')).toMatchObject({ ok: false });
  });

  it('il testo e il destinatario mostrati a chi approva devono essere quelli della chiamata', () => {
    expect(build({ ...ghlPayload, testo: 'Altro testo' })).toMatchObject({ ok: false });
    expect(build({ ...ghlPayload, reviewId: 'rev_005' })).toMatchObject({ ok: false });
    // due nomi dello stesso campo con valori diversi: non si sa cosa è stato approvato
    expect(build({ ...ghlPayload, text: 'Visita il sito' })).toMatchObject({ ok: false });
  });

  it('un destinatario annidato nei parametri deve essere un account agganciato al cliente', () => {
    // Location in cima agganciata, ma un'altra Location (di un altro cliente) annidata nei parametri
    const nested = {
      ...ghlPayload.mcp,
      locationId: 'loc_demo_001',
      params: { path: { locationId: 'loc_altro' } },
    };
    expect(build({ ...ghlPayload, mcp: nested })).toMatchObject({ ok: false, reason: /Location diversa/ });
    const snake = { ...ghlPayload.mcp, params: { ...ghlPayload.mcp.params, location_id: 'loc_altro' } };
    expect(build({ ...ghlPayload, mcp: snake })).toMatchObject({ ok: false });
    const alt = {
      ...ghlPayload.mcp,
      params: { ...ghlPayload.mcp.params, altId: 'loc_altro', altType: 'location' },
    };
    expect(build({ ...ghlPayload, mcp: alt })).toMatchObject({ ok: false });
    // la stessa Location annidata va bene
    const same = { ...ghlPayload.mcp, params: { ...ghlPayload.mcp.params, locationId: 'loc_demo_001' } };
    expect(build({ ...ghlPayload, mcp: same })).toMatchObject({ ok: true });
    // Meta: ad account e pagina negli argomenti devono essere del cliente (act_ indifferente)
    const meta = (args: Record<string, unknown>) =>
      build({ mcp: { card: 'meta_campaigns', action: 'create', args } }, 'meta_ads_write', [
        ...accounts,
        { service: 'meta-ads', kind: 'page', externalId: 'page_demo_001' },
      ]);
    expect(meta({ ad_account_id: 'act_999' })).toMatchObject({ ok: false, reason: /non è agganciato/ });
    expect(meta({ campaign: { adAccountId: 999 } })).toMatchObject({ ok: false });
    expect(meta({ page_id: 'page_altro' })).toMatchObject({ ok: false, reason: /pagina/ });
    expect(meta({ ad_account_id: 'demo_001', page_id: 'page_demo_001' })).toMatchObject({ ok: true });
  });

  it("un'azione senza schema del payload (inputSchema) non genera nessuna chiamata attesa: si fallisce chiusi", () => {
    const r = buildExpectedWriteCall({
      draft: draft(ghlPayload),
      action: { id: 'rispondi-recensione', mcpOperations: OPS },
      writeTool: 'execute_operation',
      toolNames: GHL_WRITE,
      accounts: accounts as never,
    });
    expect(r.ok).toBe(false);
    expect(JSON.stringify(r)).toMatch(/inputSchema/);
    expect(build(ghlPayload).ok).toBe(true);
  });

  it("l'operazione deve essere una di quelle dichiarate dall'azione del manifest (mcpOperations)", () => {
    // stessa forma, operazione diversa da quella dell'azione (es. una pubblicazione dentro una moderazione)
    const del = { ...ghlPayload, mcp: { ...ghlPayload.mcp, operationId: 'contacts.delete' } };
    expect(build(del)).toMatchObject({ ok: false, reason: /contacts\.delete/ });
    // azione senza elenco: non si esegue da una run
    expect(build(ghlPayload, 'execute_operation', accounts, [])).toMatchObject({
      ok: false,
      reason: /mcpOperations/,
    });
    const meta = { mcp: { card: 'meta_posts', action: 'publish', args: { message: 'x' } } };
    expect(build(meta, 'meta_ads_write', accounts, ['meta_comments.hide'])).toMatchObject({ ok: false });
    expect(build(meta, 'meta_ads_write', accounts, ['meta_posts.publish'])).toMatchObject({ ok: true });
  });

  it('Meta (meta_ads_write): scheda, azione e argomenti approvati', () => {
    const r = build(
      {
        caption: 'Nuovo corso',
        mcp: { card: 'meta_pages', action: 'publish', args: { message: 'Nuovo corso' } },
      },
      'meta_ads_write',
    );
    expect(r).toMatchObject({
      ok: true,
      call: { input: { card: 'meta_pages', action: 'publish', args: { message: 'Nuovo corso' } } },
    });
  });
});

describe('Location GHL: solo gli account di tipo "location"', () => {
  const action = {
    id: 'richiesta-recensione',
    mcpOperations: ['send-a-new-message'],
    inputSchema: ANY_PAYLOAD,
  };
  const payload = {
    contactId: 'c_1',
    testo: 'Ciao',
    mcp: {
      operationId: 'send-a-new-message',
      params: { body: { type: 'SMS', contactId: 'c_1', message: 'Ciao' } },
    },
  };
  const build = (accounts: Array<{ service: string; kind: string; externalId: string }>, mcp = payload.mcp) =>
    buildExpectedWriteCall({
      draft: { id: DRAFT, payload: { ...payload, mcp } } as never,
      action,
      writeTool: 'execute_operation',
      toolNames: ['mcp__ghl__execute_operation'],
      accounts,
    });

  it('un account GHL di altro tipo non vale come Location: con un solo "user" la chiamata non è verificabile', () => {
    const r = build([{ service: 'ghl', kind: 'user', externalId: 'usr_1' }]);
    expect(r.ok).toBe(false);
    expect(JSON.stringify(r)).toMatch(/Location/);
  });

  it('con una Location e un altro account GHL, la Location è quella unica e non c’è ambiguità', () => {
    const r = build([
      { service: 'ghl', kind: 'user', externalId: 'usr_1' },
      { service: 'ghl', kind: 'location', externalId: 'loc_demo_001' },
    ]);
    expect(r).toMatchObject({ ok: true });
    expect(r.ok && r.call.input.locationId).toBe('loc_demo_001');
    // l'id di un account non-Location non è una destinazione valida nemmeno se indicato
    const bad = build(
      [
        { service: 'ghl', kind: 'user', externalId: 'usr_1' },
        { service: 'ghl', kind: 'location', externalId: 'loc_demo_001' },
      ],
      { ...payload.mcp, locationId: 'usr_1' } as never,
    );
    expect(bad.ok).toBe(false);
  });
});
