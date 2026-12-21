import { spawnSync } from 'node:child_process';
import { readFileSync, rmSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import {
  ACTION_GUARD_SCRIPT,
  type ActionGuardPolicy,
  type AgentManifest,
  AgentManifest as AgentManifestSchema,
  createActionGuard,
  decideToolUse,
  GHL_READ_OPERATIONS,
  ghlReadMismatch,
  handleGuardEvent,
  parsePolicy,
  readGuardLog,
  toolsForRun,
} from '../src/index.ts';

/**
 * Letture GHL nelle run (decisione 129): `execute_operation` passa solo per le operazioni GET dell'elenco chiuso,
 * sulla Location agganciata al cliente, senza nulla che scriva. Tutto il resto resta negato.
 */
const TOOLS = ['mcp__ghl__execute_operation', 'mcp__claude_ai_CRM__execute_operation'];
const LOC = 'loc_demo_001';

const policy = (over: Partial<ActionGuardPolicy> = {}): ActionGuardPolicy => ({
  version: 1,
  draftId: null,
  mcpReadTools: ['mcp__ghl__list_locations'],
  write: null,
  nonMcpTools: null,
  ghlReads: { tools: TOOLS, operationIds: [...GHL_READ_OPERATIONS], locationIds: [LOC] },
  ...over,
});
const pre = (tool_name: string, tool_input: unknown) => ({ tool_name, tool_input, tool_use_id: 'toolu_r1' });
const read = (over: Record<string, unknown> = {}) => ({
  operationId: 'get-pipelines',
  locationId: LOC,
  ...over,
});

describe('letture GHL: elenco chiuso', () => {
  it('solo operazioni GET di configurazione, nessuna scrittura né dati personali dei contatti', () => {
    for (const op of GHL_READ_OPERATIONS) expect(op, op).toMatch(/^(get|list)/);
    for (const op of [
      'send-a-new-message',
      'create-workflow',
      'update-workflow-status',
      'update-opportunity',
      'delete-contact',
      'search-contacts-advanced',
      'search-workflows',
      'get-forms-submissions',
      'get-workflow-logs',
      'get-calendar-events',
    ])
      expect(GHL_READ_OPERATIONS, op).not.toContain(op);
  });
});

describe('letture GHL: decisione della guardia', () => {
  it('una lettura ammessa passa (decisione esplicita: lo strumento non è tra gli allowedTools)', () => {
    for (const tool of TOOLS) {
      const d = decideToolUse(policy(), pre(tool, read()));
      expect(d, tool).toMatchObject({ decision: 'allow', kind: 'read' });
    }
    const withParams = read({
      operationId: 'get-workflow-definition',
      params: { path: { workflowId: 'wf_1' }, query: { includeSteps: true } },
      reason: 'audit mensile',
    });
    expect(decideToolUse(policy(), pre(TOOLS[0] as string, withParams)).decision).toBe('allow');
  });

  it('scritture negate: operazioni fuori elenco, body, chiave di idempotenza, dryRun', () => {
    const denied = [
      read({ operationId: 'send-a-new-message', params: { body: { type: 'SMS', message: 'ciao' } } }),
      read({ operationId: 'create-workflow' }),
      read({ operationId: 'update-workflow-status', params: { path: { workflowId: 'w' } } }),
      read({ params: { body: { name: 'x' } } }),
      read({ idempotencyKey: 'k1' }),
      read({ dryRun: false }),
      read({ params: { path: { id: { nested: 'oggetto' } } } }),
      read({ operationId: '' }),
      'non un oggetto',
    ];
    for (const input of denied) {
      const d = decideToolUse(policy(), pre(TOOLS[0] as string, input));
      expect(d.decision, JSON.stringify(input)).toBe('deny');
    }
  });

  it('Location di un altro cliente negata, anche annidata nei parametri o mancante', () => {
    for (const input of [
      read({ locationId: 'loc_altro_cliente' }),
      read({ params: { query: { locationId: 'loc_altro_cliente' } } }),
      read({ params: { path: { altId: 'loc_altro', altType: 'location' } } }),
      { operationId: 'get-pipelines' },
    ]) {
      const d = decideToolUse(policy(), pre(TOOLS[1] as string, input));
      expect(d.decision, JSON.stringify(input)).toBe('deny');
      expect(d.reason).toMatch(/Location|locationId/);
    }
  });

  it('Location e account con altri nomi o divisi tra path e query: negati (revisione)', () => {
    for (const input of [
      read({ params: { query: { locationID: 'loc_altro' } } }),
      read({ params: { query: { LocationId: 'loc_altro' } } }),
      read({ params: { path: { location: 'loc_altro' } } }),
      read({ params: { path: { altId: 'loc_altro' }, query: { altType: 'location' } } }),
      read({ params: { query: { altId: LOC, altType: 'agency' } } }),
      read({ params: { query: { companyId: 'agenzia_1' } } }),
      read({ params: { query: { sub_account_id: 'loc_altro' } } }),
    ]) {
      const d = decideToolUse(policy(), pre(TOOLS[0] as string, input));
      expect(d.decision, JSON.stringify(input)).toBe('deny');
    }
    // la stessa Location del cliente, con un altro nome di chiave, resta ammessa
    expect(
      decideToolUse(policy(), pre(TOOLS[0] as string, read({ params: { query: { location_id: LOC } } })))
        .decision,
    ).toBe('allow');
  });

  it('valori o nomi di parametro che cambierebbero percorso o query: negati (niente contatti per vie traverse)', () => {
    for (const input of [
      read({
        operationId: 'get-workflow-definition',
        params: { path: { workflowId: '../../contacts/c_1' } },
      }),
      read({ operationId: 'get-workflow-definition', params: { path: { workflowId: 'wf_1/../contacts' } } }),
      read({ params: { query: { limit: '10&locationId=loc_altro' } } }),
      read({ params: { query: { q: 'a?b' } } }),
      read({ params: { query: { q: '%2e%2e%2fcontacts' } } }),
      read({ params: { query: { q: 'x#frammento' } } }),
      read({ params: { query: { q: ['ok', 'a/b'] } } }),
      read({ params: { query: { q: 'x'.repeat(201) } } }),
      read({ params: { query: { 'a&b': '1' } } }),
      read({ params: { path: { '../id': '1' } } }),
    ]) {
      const d = decideToolUse(policy(), pre(TOOLS[0] as string, input));
      expect(d.decision, JSON.stringify(input)).toBe('deny');
    }
    expect(
      decideToolUse(
        policy(),
        pre(
          TOOLS[0] as string,
          read({
            operationId: 'getFunnels',
            params: { query: { limit: 20, offset: 0, name: 'Promo estate' } },
          }),
        ),
      ).decision,
    ).toBe('allow');
  });

  it('una regola che elenca un’operazione di scrittura non la rende una lettura (l’elenco chiuso vale comunque)', () => {
    const wide = policy({
      ghlReads: { tools: TOOLS, operationIds: ['send-a-new-message', 'get-pipelines'], locationIds: [LOC] },
    });
    expect(
      decideToolUse(wide, pre(TOOLS[0] as string, read({ operationId: 'send-a-new-message' }))).decision,
    ).toBe('deny');
    expect(ghlReadMismatch(wide.ghlReads!, read())).toBeNull();
  });

  it('senza regola delle letture execute_operation resta negato', () => {
    expect(decideToolUse(policy({ ghlReads: null }), pre(TOOLS[0] as string, read())).decision).toBe('deny');
  });

  it('nell’esecuzione di una bozza approvata conta solo la chiamata approvata (la regola delle letture non si applica)', () => {
    const exec = policy({
      draftId: '00000000-0000-4000-8000-00000000d001',
      write: { tools: TOOLS, input: { operationId: 'send-a-new-message' }, optional: {}, freeText: [] },
    });
    const d = decideToolUse(exec, pre(TOOLS[0] as string, read()));
    expect(d).toMatchObject({ decision: 'deny', kind: 'write' });
  });

  it('il file delle regole con una regola malformata fa fallire l’hook (si blocca)', () => {
    const raw = JSON.stringify({ ...policy(), ghlReads: { tools: 'x' } });
    expect(() => parsePolicy(raw)).toThrow(/letture GHL/);
  });
});

describe('letture GHL: hook', () => {
  let dir: string | null = null;
  afterEach(() => {
    if (dir) rmSync(dir, { recursive: true, force: true });
    dir = null;
  });

  it('una lettura ammessa non prende il blocco della scrittura e resta nel log come lettura', async () => {
    const g = await createActionGuard(policy());
    dir = g.dir;
    const out = handleGuardEvent('pre', g.policyFile, pre(TOOLS[0] as string, read()));
    expect(out?.hookSpecificOutput.permissionDecision).toBe('allow');
    const denied = handleGuardEvent('pre', g.policyFile, {
      ...pre(TOOLS[0] as string, read({ operationId: 'create-workflow' })),
      tool_use_id: 'toolu_r2',
    });
    expect(denied?.hookSpecificOutput.permissionDecision).toBe('deny');
    const log = readGuardLog(g.logFile);
    expect(log.map((e) => [e.decision, e.kind])).toEqual([
      ['allow', 'read'],
      ['deny', 'mcp'],
    ]);
    expect(() => readFileSync(`${g.dir}/write.lock`)).toThrow();
  });

  it('lo script vero dell’hook (node hq-action-guard.ts) ammette la lettura e nega la scrittura', async () => {
    const g = await createActionGuard(policy());
    dir = g.dir;
    const hook = (event: unknown) =>
      spawnSync(process.execPath, [ACTION_GUARD_SCRIPT, 'pre', g.policyFile], {
        input: JSON.stringify(event),
        encoding: 'utf8',
      });
    const ok = hook(pre(TOOLS[1] as string, read()));
    expect(ok.status, ok.stderr).toBe(0);
    expect(JSON.parse(ok.stdout).hookSpecificOutput.permissionDecision).toBe('allow');
    const no = hook(pre(TOOLS[1] as string, read({ params: { body: { status: 'published' } } })));
    expect(no.status, no.stderr).toBe(0);
    expect(JSON.parse(no.stdout).hookSpecificOutput.permissionDecision).toBe('deny');
  });
});

describe('letture GHL: strumenti della run', () => {
  const manifest: AgentManifest = AgentManifestSchema.parse({
    contractsVersion: '1.3.0',
    id: 'giovanni',
    version: '1.0.0',
    name: 'Giovanni',
    role: 'Costruttore GHL',
    color: '#EAA586',
    station: 'cantiere-ghl',
    phase1: 'active',
    models: { default: 'sonnet', draft: 'sonnet', critique: 'opus', escalation: 'opus', light: 'haiku' },
    requires: { mcp: ['ghl'], optionalMcp: [] },
    memory: { scopes: ['client'] },
    output: { folder: null },
    eval: { rubric: [{ id: 'sicurezza', label: 'Sicurezza', description: 'Sola lettura', weight: 1 }] },
    cost: { maxPerRunEur: 0 },
  });
  const policies = {
    ghl: {
      serverNames: ['ghl', 'CRM'],
      readTools: ['list_locations', 'search_operations', 'describe_operation'],
      writeTools: ['execute_operation'],
    },
  };

  it('con le letture guardate execute_operation non è negato né concesso: lo decide la guardia', () => {
    const t = toolsForRun(manifest, policies, { guardedReads: { ghl: ['execute_operation'] } });
    expect(t.guardedReadNames).toEqual(
      expect.arrayContaining(['mcp__ghl__execute_operation', 'mcp__claude_ai_CRM__execute_operation']),
    );
    for (const n of t.guardedReadNames) {
      expect(t.allowed).not.toContain(n);
      expect(t.disallowed).not.toContain(n);
    }
  });

  it('senza letture guardate, con un connettore escluso o non dichiarato, execute_operation resta negato', () => {
    for (const t of [
      toolsForRun(manifest, policies),
      toolsForRun(manifest, policies, {
        guardedReads: { ghl: ['execute_operation'] },
        excludeConnectors: ['ghl'],
      }),
      toolsForRun({ ...manifest, requires: { mcp: [], optionalMcp: [] } }, policies, {
        guardedReads: { ghl: ['execute_operation'] },
      }),
    ]) {
      expect(t.guardedReadNames).toEqual([]);
      expect(t.disallowed).toContain('mcp__ghl__execute_operation');
    }
  });
});
