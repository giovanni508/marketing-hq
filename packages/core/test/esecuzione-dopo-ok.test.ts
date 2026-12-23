import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  type ActionGuardPolicy,
  type ActionSpec,
  buildExpectedWriteCall,
  createActionGuard,
  type Draft,
  decideToolUse,
  draftExecutionMode,
  type ExpectedWriteCall,
  executionCapabilities,
  fsSkillSource,
  handleGuardEvent,
  META_ACCOUNT_FIELDS,
  metaBrowserPlanIssues,
  metaScopeMismatch,
  renderSkillsSection,
} from '../src/index.ts';

/**
 * Esecuzione dopo l'ok (decisioni 477-486): più scritture in ordine, perimetro Meta ufficiale, forme `ads_*`, regole
 * GHL, piani del browser su Meta, modo di esecuzione delle bozze, skill nel prompt.
 */
const ANY = { type: 'object' as const, properties: {} };
const mbp = (id: string, p: unknown) => metaBrowserPlanIssues(id, p as never);
const TOOL = 'mcp__ghl__execute_operation';
const ACCOUNTS = [
  { service: 'ghl', kind: 'location', externalId: 'loc_demo_001' },
  { service: 'meta-ads', kind: 'ad_account', externalId: 'act_demo_001' },
];
const call = (operationId: string, body: Record<string, unknown>, i: number): ExpectedWriteCall =>
  ({
    tools: [TOOL],
    input: { operationId, params: { body }, locationId: 'loc_demo_001', idempotencyKey: `drf-${i}` },
    optional: { dryRun: false },
    freeText: ['reason'],
  }) as ExpectedWriteCall;
const W = [call('create-tag', { name: 'a' }, 1), call('create-tag', { name: 'b' }, 2)];
const policy = (over: Partial<ActionGuardPolicy> = {}): ActionGuardPolicy => ({
  version: 1,
  draftId: 'drf',
  mcpReadTools: [],
  write: W[0] ?? null,
  writes: W,
  ...over,
});
const pre = (input: unknown, id = 'tu_1', tool = TOOL) => ({
  hook_event_name: 'PreToolUse',
  tool_name: tool,
  tool_input: input,
  tool_use_id: id,
});

describe('più scritture per bozza (decisione 478)', () => {
  it('la guardia ammette solo la prossima chiamata della lista; fuori ordine o in più: negata', () => {
    const p = policy();
    expect(decideToolUse(p, pre(W[0]?.input), undefined, 0).decision).toBe('allow');
    expect(decideToolUse(p, pre(W[1]?.input), undefined, 0)).toMatchObject({ decision: 'deny' });
    expect(decideToolUse(p, pre(W[1]?.input), undefined, 1).decision).toBe('allow');
    expect(decideToolUse(p, pre(W[1]?.input), undefined, 2)).toMatchObject({ decision: 'deny' });
  });

  const dirs: string[] = [];
  afterEach(async () => {
    for (const d of dirs.splice(0)) await rm(d, { recursive: true, force: true });
  });

  it("l'hook prende un posto per chiamata, nell'ordine; la stessa chiamata due volte è negata", async () => {
    const g = await createActionGuard(policy());
    dirs.push(g.dir);
    const d = (input: unknown, id: string) =>
      handleGuardEvent('pre', g.policyFile, pre(input, id))?.hookSpecificOutput.permissionDecision;
    expect(d(W[0]?.input, 'tu_a')).toBe('allow');
    expect(d(W[0]?.input, 'tu_b')).toBe('deny');
    expect(d(W[1]?.input, 'tu_c')).toBe('allow');
    expect(d(W[1]?.input, 'tu_d')).toBe('deny');
  });
});

describe('Meta ufficiale: perimetro dell’ad account (decisione 481)', () => {
  const rule = {
    tools: ['mcp__meta-ads__ads_get_ad_entities', 'mcp__meta-ads__ads_get_field_context'],
    adAccountIds: ['demo_001'],
    accountFields: [...META_ACCOUNT_FIELDS],
    accountFree: ['ads_get_field_context'],
  };
  it('ogni lettura porta l’account del cliente, anche annidato; senza o con un altro account: negata', () => {
    const t = 'mcp__meta-ads__ads_get_ad_entities';
    expect(metaScopeMismatch(rule as never, { ad_account_id: 'act_demo_001' }, t)).toBeNull();
    expect(metaScopeMismatch(rule as never, { filter: { ad_account_id: 'act_demo_001' } }, t)).toBeNull();
    expect(metaScopeMismatch(rule as never, {}, t)).toMatch(/manca l'ad account/);
    expect(metaScopeMismatch(rule as never, { ad_account_id: 'act_999' }, t)).not.toBeNull();
    expect(
      metaScopeMismatch(rule as never, { ad_account_id: 'act_demo_001', account_id: 'act_999' }, t),
    ).not.toBeNull();
    expect(metaScopeMismatch(rule as never, {}, 'mcp__meta-ads__ads_get_field_context')).toBeNull();
  });
});

const action = (over: Partial<ActionSpec>): ActionSpec =>
  ({ id: 'x', name: 'x', level: 'action', inputSchema: ANY, ...over }) as ActionSpec;
const build = (a: ActionSpec, payload: Record<string, unknown>, tool: string, verified = false) =>
  buildExpectedWriteCall({
    draft: { id: 'drf', payload } as unknown as Draft,
    action: a,
    writeTool: tool,
    toolNames: [`mcp__meta-ads__${tool}`],
    accounts: ACCOUNTS,
    metaBudgetUnitVerified: verified,
  });

describe('ads_update_entity: solo pausa sull’account del cliente; budget spento finché l’unità non è verificata', () => {
  const pausa = action({ mcpTool: 'ads_update_entity', mcpOperations: ['ads_update_entity.status'] });
  const args = { ad_account_id: 'act_demo_001', entity_id: '120210000000000001', status: 'PAUSED' };
  const shown = { annuncio: { id: '120210000000000001' } };
  it('pausa ammessa; ACTIVE, altro account, altro id, campi in più: negati', () => {
    expect(
      build(pausa, { ...shown, mcp: { tool: 'ads_update_entity', args } }, 'ads_update_entity'),
    ).toMatchObject({ ok: true });
    const bad = (a: Record<string, unknown>) =>
      build(pausa, { ...shown, mcp: { tool: 'ads_update_entity', args: a } }, 'ads_update_entity').ok;
    expect(bad({ ...args, status: 'ACTIVE' })).toBe(false);
    expect(bad({ ...args, ad_account_id: 'act_999' })).toBe(false);
    expect(bad({ ...args, entity_id: '120210000000009999' })).toBe(false);
    expect(bad({ ...args, name: 'altro' })).toBe(false);
    expect(
      build(pausa, { ...shown, mcp: { tool: 'ads_update_entity', args, context: 'x' } }, 'ads_update_entity')
        .ok,
    ).toBe(false);
  });
  it('daily_budget: negato senza unità verificata; con l’unità verificata = dopo_eur × 100 della modifica', () => {
    const budget = action({
      mcpTool: 'ads_update_entity',
      mcpOperations: ['ads_update_entity.daily_budget'],
    });
    const payload = (v: number) => ({
      valuta: 'EUR',
      modifiche: [{ id: '120200000001', dopo_eur: 24 }],
      mcp: {
        tool: 'ads_update_entity',
        args: { ad_account_id: 'act_demo_001', entity_id: '120200000001', daily_budget: v },
      },
    });
    expect(build(budget, payload(2400), 'ads_update_entity')).toMatchObject({
      ok: false,
      reason: expect.stringMatching(/unità/),
    });
    expect(build(budget, payload(2400), 'ads_update_entity', true)).toMatchObject({ ok: true });
    expect(build(budget, payload(24), 'ads_update_entity', true).ok).toBe(false);
  });
});

describe('ads_create_campaign: campagna in pausa, senza budget (decisione 484)', () => {
  const tony = action({ mcpTool: 'ads_create_campaign', mcpOperations: ['ads_create_campaign'] });
  const args = {
    ad_account_id: 'act_demo_001',
    name: '[HQ] Demo · 2027-01',
    objective: 'OUTCOME_LEADS',
    status: 'PAUSED',
    special_ad_categories: [],
  };
  const p = (a: Record<string, unknown>) => ({
    nome_campagna: '[HQ] Demo · 2027-01',
    mcp: { tool: 'ads_create_campaign', args: a },
  });
  it('ammessa in pausa; ACTIVE, budget, altro nome o altro account: negati', () => {
    expect(build(tony, p(args), 'ads_create_campaign')).toMatchObject({ ok: true });
    expect(build(tony, p({ ...args, status: 'ACTIVE' }), 'ads_create_campaign').ok).toBe(false);
    expect(build(tony, p({ ...args, daily_budget: 1000 }), 'ads_create_campaign').ok).toBe(false);
    expect(build(tony, p({ ...args, name: '[HQ] Altro' }), 'ads_create_campaign').ok).toBe(false);
    expect(build(tony, p({ ...args, ad_account_id: 'act_999' }), 'ads_create_campaign').ok).toBe(false);
  });
});

describe('GHL: sorprese verificate (decisione 485)', () => {
  const a = action({
    connector: 'ghl',
    mcpOperations: ['create-calendar', 'test-email-template'],
    maxMcpCalls: 3,
  });
  const ghl = (mcp: unknown) =>
    buildExpectedWriteCall({
      draft: { id: 'drf', payload: { mcp } } as unknown as Draft,
      action: a,
      writeTool: 'execute_operation',
      toolNames: [TOOL],
      accounts: ACCOUNTS,
    });
  it('calendari con googleInvitationEmails false esplicito; test-email-template mai', () => {
    const cal = (body: Record<string, unknown>) => ({ operationId: 'create-calendar', params: { body } });
    expect(ghl(cal({ name: '[HQ] A', googleInvitationEmails: false }))).toMatchObject({ ok: true });
    expect(ghl(cal({ name: '[HQ] A' })).ok).toBe(false);
    expect(ghl({ operationId: 'test-email-template', params: { body: {} } })).toMatchObject({
      ok: false,
      reason: expect.stringMatching(/invia davvero/),
    });
  });
  it('lista ordinata: chiavi di idempotenza per posizione, al massimo maxMcpCalls', () => {
    const one = { operationId: 'create-calendar', params: { body: { googleInvitationEmails: false } } };
    const r = ghl([one, one]);
    expect(r.ok && r.calls.map((c) => c.input.idempotencyKey)).toEqual(['drf-1', 'drf-2']);
    expect(ghl([one, one, one, one]).ok).toBe(false);
    const single = buildExpectedWriteCall({
      draft: { id: 'drf', payload: { mcp: [one] } } as unknown as Draft,
      action: { ...a, maxMcpCalls: undefined },
      writeTool: 'execute_operation',
      toolNames: [TOOL],
      accounts: ACCOUNTS,
    });
    expect(single.ok).toBe(false);
  });
});

describe('piani del browser su Meta (decisioni 484 e 486)', () => {
  const plan = (steps: Array<Record<string, unknown>>, effect = 'Carica tutto in pausa') => ({
    domain: 'adsmanager.facebook.com',
    steps,
    effect,
  });
  it('nessun passo attiva o promuove; la campagna di Tony nasce in pausa', () => {
    const ok = plan([
      { kind: 'open', url: 'https://adsmanager.facebook.com/adsmanager' },
      { kind: 'select', target: 'Stato', value: 'In pausa' },
    ]);
    expect(mbp('caricamento-campagna-pausa', { browser: ok })).toEqual([]);
    expect(
      mbp('caricamento-campagna-pausa', {
        browser: plan([{ kind: 'click', target: 'Attiva campagna' }]),
      }).join(' '),
    ).toMatch(/attiva o promuove/);
    expect(
      mbp('caricamento-campagna-pausa', {
        browser: plan([{ kind: 'click', target: 'Avanti' }], 'Crea la campagna'),
      }),
    ).toHaveLength(2);
  });
  it('Wanda solo Instagram con la caption identica; Kara risposta identica, "nascondi" non elimina', () => {
    const bs = (steps: Array<Record<string, unknown>>) => ({
      domain: 'business.facebook.com',
      steps,
      effect: 'x',
    });
    const fill = (v: string) => [{ kind: 'fill', target: 'Testo', value: v }];
    expect(
      mbp('pubblica-post', {
        channel: 'instagram',
        caption: 'Ciao',
        browser: bs(fill('Ciao')),
      }),
    ).toEqual([]);
    expect(
      mbp('pubblica-post', {
        channel: 'facebook',
        caption: 'Ciao',
        browser: bs(fill('Ciao')),
      }),
    ).toHaveLength(1);
    expect(
      mbp('pubblica-post', {
        channel: 'instagram',
        caption: 'Ciao',
        browser: bs(fill('Altro')),
      }),
    ).toHaveLength(1);
    expect(mbp('rispondi-commento', { risposta: 'Grazie', browser: bs(fill('Grazie!')) })).toHaveLength(1);
    expect(
      mbp('modera-commento', {
        azione: 'nascondi',
        browser: bs([{ kind: 'click', target: 'Elimina commento' }]),
      }),
    ).toHaveLength(1);
  });
});

describe('modo di esecuzione di una bozza (decisione 477)', () => {
  const a = { id: 'crea-tag', mcpOperations: ['create-tag'], browser: { domains: ['app.gohighlevel.com'] } };
  it('mcp, browser, manuale, simulata, nessuna', () => {
    expect(draftExecutionMode(a, { level: 'action', payload: { mcp: {} } })).toBe('mcp');
    expect(draftExecutionMode(a, { level: 'action', payload: { browser: {} } })).toBe('browser');
    expect(draftExecutionMode(a, { level: 'action', payload: { mcp: {}, browser: {} } })).toBe('manual');
    expect(draftExecutionMode(a, { level: 'spend', payload: {} })).toBe('manual');
    expect(
      draftExecutionMode({ id: 'crea-tag', mcpOperations: [] }, { level: 'action', payload: { mcp: {} } }),
    ).toBe('manual');
    expect(draftExecutionMode(undefined, { level: 'action', payload: {} })).toBe('simulated');
    expect(draftExecutionMode(a, { level: 'draft', payload: { mcp: {} } })).toBe('none');
    expect(executionCapabilities({ connector: 'ghl' }, 'mcp')).toEqual(['ghl']);
    expect(executionCapabilities({ connector: 'ghl' }, 'browser')).toEqual(['browser']);
  });

  it('immagini con i prompt nella bozza: le genera HQ, senza Claude (decisione 554)', () => {
    const statiche = { id: 'creativita-statiche', mcpOperations: [] };
    const payload = {
      idVarianti: ['V1'],
      formati: ['1080x1350'],
      immagini: 1,
      servizio: 'muapi',
      modello: 'nano-banana-2',
      generazioni: [{ variante: 'V1', formato: '1080x1350', prompt: 'Sala pesi al mattino, luce naturale' }],
    };
    expect(draftExecutionMode(statiche, { level: 'spend', payload })).toBe('generate');
    expect(executionCapabilities({ connector: 'muapi' }, 'generate')).toEqual(['media']);
    // una bozza di prima, senza i prompt, si fa a mano
    expect(draftExecutionMode(statiche, { level: 'spend', payload: { ...payload, generazioni: [] } })).toBe(
      'manual',
    );
    expect(
      draftExecutionMode(statiche, { level: 'spend', payload: { ...payload, servizio: 'higgsfield' } }),
    ).toBe('manual');
  });
});

describe('skill nel prompt delle run (decisione 479)', () => {
  it('testo senza frontmatter, nomi validi, tetto per skill; le mancanti si segnalano', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'hq-skills-'));
    try {
      await writeFile(join(dir, 'x.md'), '');
      const { mkdir } = await import('node:fs/promises');
      await mkdir(join(dir, 'meta-ads-operator'));
      await writeFile(
        join(dir, 'meta-ads-operator', 'SKILL.md'),
        '---\nname: meta-ads-operator\n---\n# Regole\nSolo pausa.\n',
      );
      await mkdir(join(dir, 'grande'));
      await writeFile(join(dir, 'grande', 'SKILL.md'), `# Grande\n${'a'.repeat(20000)}`);
      const r = await renderSkillsSection(
        ['meta-ads-operator', 'grande', 'manca', '../x'],
        fsSkillSource(dir),
      );
      expect(r.text).toContain('## Skill di questa run');
      expect(r.text).toContain('Solo pausa.');
      expect(r.text).not.toContain('name: meta-ads-operator');
      expect(r.missing).toEqual(expect.arrayContaining(['manca']));
      expect(r.clipped).toContain('grande');
      expect((r.text ?? '').length).toBeLessThan(25000);
      expect(await readFile(join(dir, 'x.md'), 'utf8')).toBe('');
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
