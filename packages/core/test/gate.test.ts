import { describe, expect, it } from 'vitest';
import type { ClientAccount, Draft, HqStore, SpendPolicy, SpendPolicyInput } from '../src/index.ts';
import { ActionGate, evaluateAction, evaluateTarget, romeMonth } from '../src/index.ts';

const CLIENT = '00000000-0000-4000-8000-0000000000c1';
const OTHER = '00000000-0000-4000-8000-0000000000c2';
const USER = '00000000-0000-4000-8000-0000000000a1';

const accounts: ClientAccount[] = [
  {
    id: '00000000-0000-4000-8000-000000000011',
    workspaceId: '00000000-0000-4000-8000-000000000002',
    clientId: CLIENT,
    service: 'ghl',
    kind: 'location',
    externalId: 'loc_demo_001',
    label: null,
    createdAt: '2026-01-01T00:00:00.000Z',
  },
];

const draft = (over: Partial<Draft> = {}): Draft => ({
  id: '00000000-0000-4000-8000-0000000000d1',
  workspaceId: '00000000-0000-4000-8000-000000000002',
  runId: null,
  clientId: CLIENT,
  agentSlug: 'clark-kent',
  actionId: 'rispondi-recensione',
  level: 'action',
  isPublication: false,
  requiresCapo: false,
  title: 't',
  rationale: '',
  estimatedImpact: null,
  estimatedCostEur: null,
  payload: {},
  originalPayload: null,
  diff: null,
  status: 'approved',
  decisionReason: null,
  createdBy: USER,
  decidedBy: USER,
  decidedAt: '2026-01-01T00:00:00.000Z',
  executedAt: null,
  executionResult: null,
  driveLinks: [],
  lockedBy: null,
  lockedUntil: null,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  ...over,
});

const base = {
  action: { id: 'rispondi-recensione', level: 'action' as const, publishes: false },
  agentSlug: 'clark-kent',
  clientId: CLIENT,
  accounts,
};

describe('gate: azioni', () => {
  it('lettura e bozza non richiedono approvazione', () => {
    for (const level of ['read', 'draft'] as const) {
      expect(
        evaluateAction({ ...base, action: { id: 'x', level }, draft: null, approver: null }).allowed,
      ).toBe(true);
    }
  });

  it('azione reale senza bozza: bloccata', () => {
    const d = evaluateAction({ ...base, draft: null, approver: null });
    expect(d).toMatchObject({ allowed: false, code: 'draft_required' });
  });

  it('bozza non approvata (pending, rejected): bloccata', () => {
    for (const status of ['pending', 'rejected'] as const) {
      const d = evaluateAction({ ...base, draft: draft({ status, decidedBy: null }), approver: null });
      expect(d).toMatchObject({ allowed: false, code: 'draft_not_approved' });
    }
  });

  it('bozza approvata dal Manager assegnato: ok; da un Operatore o da un Viewer: bloccata', () => {
    expect(
      evaluateAction({ ...base, draft: draft(), approver: { role: 'manager', isAssigned: true } }).allowed,
    ).toBe(true);
    expect(
      evaluateAction({ ...base, draft: draft(), approver: { role: 'manager', isAssigned: false } }),
    ).toMatchObject({
      allowed: false,
      code: 'approver_not_allowed',
    });
    for (const role of ['operatore', 'viewer'] as const) {
      expect(evaluateAction({ ...base, draft: draft(), approver: { role, isAssigned: true } })).toMatchObject(
        {
          allowed: false,
          code: 'approver_not_allowed',
        },
      );
    }
  });

  it('pubblicazioni e spese: solo il Capo', () => {
    const pub = { ...base, action: { ...base.action, publishes: true } };
    const d = draft({ isPublication: true, requiresCapo: true });
    expect(
      evaluateAction({ ...pub, draft: d, approver: { role: 'manager', isAssigned: true } }),
    ).toMatchObject({ allowed: false, code: 'approver_not_allowed' });
    expect(evaluateAction({ ...pub, draft: d, approver: { role: 'capo', isAssigned: false } }).allowed).toBe(
      true,
    );

    const spend = { ...base, action: { id: 'rispondi-recensione', level: 'spend' as const } };
    const ds = draft({ level: 'spend', requiresCapo: true });
    expect(
      evaluateAction({ ...spend, draft: ds, approver: { role: 'manager', isAssigned: true } }).allowed,
    ).toBe(false);
    expect(
      evaluateAction({ ...spend, draft: ds, approver: { role: 'capo', isAssigned: true } }).allowed,
    ).toBe(true);
  });

  it("un'azione che pubblica con una bozza non marcata come pubblicazione è bloccata (il Manager non aggira il Capo)", () => {
    const d = evaluateAction({
      ...base,
      action: { ...base.action, publishes: true },
      draft: draft({ isPublication: false }),
      approver: { role: 'manager', isAssigned: true },
    });
    expect(d).toMatchObject({ allowed: false, code: 'draft_mismatch' });
  });

  it('bozza di un altro cliente, agente o azione: bloccata; bozza già eseguita: non si ripete', () => {
    const ok = { approver: { role: 'capo' as const, isAssigned: true } };
    expect(evaluateAction({ ...base, draft: draft({ clientId: OTHER }), ...ok })).toMatchObject({
      code: 'draft_mismatch',
    });
    expect(evaluateAction({ ...base, draft: draft({ agentSlug: 'tony-stark' }), ...ok })).toMatchObject({
      code: 'draft_mismatch',
    });
    expect(evaluateAction({ ...base, draft: draft({ actionId: 'altra' }), ...ok })).toMatchObject({
      code: 'draft_mismatch',
    });
    expect(evaluateAction({ ...base, draft: draft({ status: 'executed' }), ...ok })).toMatchObject({
      code: 'draft_already_executed',
    });
  });
});

describe('gate: account non agganciati', () => {
  it('blocca le chiamate verso account che non appartengono al cliente attivo, anche in sola lettura', () => {
    expect(evaluateTarget({ service: 'ghl', externalId: 'loc_demo_001' }, CLIENT, accounts).allowed).toBe(
      true,
    );
    expect(evaluateTarget({ service: 'ghl', externalId: 'loc_di_un_altro' }, CLIENT, accounts)).toMatchObject(
      {
        allowed: false,
        code: 'account_not_linked',
      },
    );
    expect(evaluateTarget({ service: 'ghl', externalId: 'loc_demo_001' }, OTHER, accounts)).toMatchObject({
      code: 'account_not_linked',
    });
    expect(evaluateTarget({ service: 'ghl', externalId: 'loc_demo_001' }, null, accounts)).toMatchObject({
      code: 'client_required',
    });
    const r = evaluateAction({
      ...base,
      action: { id: 'lettura', level: 'read' },
      draft: null,
      approver: null,
      target: { service: 'meta-ads', externalId: 'act_x' },
    });
    expect(r).toMatchObject({ allowed: false, code: 'account_not_linked' });
  });
});

describe('gate: spese a consumo (regola unica iniettata)', () => {
  const settings = { monthlySpendCapEur: 50 };
  const calls: Array<{ month: string; options: unknown }> = [];
  const store = (clientCap: number | null) =>
    ({
      workspaces: { getSettings: async () => settings },
      clients: { get: async () => ({ id: CLIENT, monthlySpendCapEur: clientCap }) },
      costs: {
        monthTotalEur: async (_ws: string, month: string, options: unknown) => {
          calls.push({ month, options });
          return 1;
        },
      },
    }) as unknown as HqStore;
  const seen: SpendPolicyInput[] = [];
  const policy: SpendPolicy = {
    decide(input) {
      seen.push(input);
      return input.kind === 'video'
        ? {
            mode: 'confirm',
            reasons: ['i video chiedono sempre conferma'],
            exceedsCap: false,
            comparedEur: 1,
          }
        : { mode: 'autonomous', reasons: [], exceedsCap: false, comparedEur: input.estimatedEur };
    },
  };
  const base = {
    workspaceId: '00000000-0000-4000-8000-000000000002',
    clientId: CLIENT,
    kind: 'image' as const,
  };

  it('senza regola di spesa configurata ogni spesa chiede conferma (si fallisce chiusi)', async () => {
    const gate = new ActionGate(store(null));
    expect(await gate.authorizeSpend({ ...base, estimatedEur: 0.1 })).toMatchObject({
      allowed: false,
      needsConfirmation: true,
    });
  });

  it('decide la porta SpendPolicy: autonomia o conferma, con i motivi', async () => {
    const gate = new ActionGate(store(null), { spendPolicy: policy });
    expect((await gate.authorizeSpend({ ...base, estimatedEur: 0.1 })).allowed).toBe(true);
    const video = await gate.authorizeSpend({ ...base, kind: 'video', estimatedEur: 1 });
    expect(video).toMatchObject({ allowed: false, needsConfirmation: true });
    expect(video.allowed ? '' : video.reason).toContain('video');
    expect(
      (await gate.authorizeSpend({ ...base, kind: 'video', estimatedEur: 1, confirmedBy: USER })).allowed,
    ).toBe(true);
  });

  it('il tetto è quello del workspace; quello del cliente è un sotto-tetto facoltativo', async () => {
    seen.length = 0;
    calls.length = 0;
    const gate = new ActionGate(store(null), { spendPolicy: policy });
    await gate.authorizeSpend({ ...base, estimatedEur: 0.1, now: new Date('2026-12-31T23:30:00Z') });
    expect(seen[0]).toMatchObject({ workspaceCapEur: 50, clientCapEur: null, spentThisMonthEur: 1 });
    // mese nel fuso di Roma: le 23:30 UTC del 31 dicembre sono già gennaio
    expect(calls[0]?.month).toBe('2027-01');
    const withSub = new ActionGate(store(5), { spendPolicy: policy });
    await withSub.authorizeSpend({ ...base, estimatedEur: 0.1 });
    expect(seen[1]).toMatchObject({ clientCapEur: 5, spentThisMonthClientEur: 1 });
  });

  it('la somma del mese usa lo stesso fuso del gate (mese e confini coerenti)', async () => {
    calls.length = 0;
    const gate = new ActionGate(store(5), { spendPolicy: policy, timeZone: 'America/New_York' });
    await gate.authorizeSpend({ ...base, estimatedEur: 0.1, now: new Date('2027-01-01T03:00:00Z') });
    // a New York è ancora il 31 dicembre: mese e confini della somma nel fuso del gate
    expect(calls.map((c) => c.month)).toEqual(['2026-12', '2026-12']);
    for (const c of calls) expect(c.options).toMatchObject({ timeZone: 'America/New_York' });
  });
});

describe('mese nel fuso di Roma', () => {
  it('romeMonth usa Europe/Rome, non UTC', () => {
    expect(romeMonth(new Date('2026-12-31T23:30:00Z'))).toBe('2027-01');
    expect(romeMonth(new Date('2026-12-31T22:30:00Z'))).toBe('2026-12');
  });
});
