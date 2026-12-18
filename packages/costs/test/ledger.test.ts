import { PILOT_CLIENT_ID, DEMO_USER_IDS as U, WORKSPACE_IDS } from '@hq/core';
import { describe, expect, it } from 'vitest';
import {
  CostError,
  CostLedger,
  evaluateCap,
  monthAlerts,
  monthOf,
  publishAlerts,
  SpendGate,
} from '../src/index.ts';
import { MemoryCostRepo } from './helpers.ts';

const WS = WORKSPACE_IDS.salesProcess;
const NOW = new Date('2026-12-19T10:00:00Z');
const MONTH = '2026-12';

function setup() {
  const repo = new MemoryCostRepo();
  const ledger = new CostLedger(repo);
  return { repo, ledger, gate: new SpendGate(ledger) };
}

describe('registro costi', () => {
  it("somma le spese di tutte le persone sull'account dell'agenzia", async () => {
    const { ledger, repo } = setup();
    const base = {
      workspaceId: WS,
      service: 'higgsfield',
      model: null,
      units: 1,
      unit: 'generation',
      accountLabel: 'Sales Process',
      mode: 'confirm' as const,
    };
    await ledger.record({
      ...base,
      estimatedEur: 1.5,
      actualEur: 1.4,
      userId: U.giovanni,
      confirmedBy: U.giovanni,
    });
    await ledger.record({
      ...base,
      estimatedEur: 2,
      userId: U.socio,
      confirmedBy: U.giovanni,
      clientId: PILOT_CLIENT_ID,
    });
    await ledger.record({
      ...base,
      service: 'muapi',
      estimatedEur: 0.5,
      userId: U.operatore,
      mode: 'autonomous',
    });
    const month = new Date().toISOString().slice(0, 7);
    expect(repo.entries.map((e) => e.userId)).toEqual([U.giovanni, U.socio, U.operatore]);
    expect(await ledger.spent(WS, month)).toBeCloseTo(1.4 + 2 + 0.5, 6);
    expect(await ledger.spent(WS, month, { clientId: PILOT_CLIENT_ID })).toBe(2);
    expect(await ledger.spent(WS, month, { service: 'muapi' })).toBe(0.5);
    expect(repo.entries[2]?.confirmedBy).toBeNull();
  });

  it("una spesa che richiedeva conferma senza chi l'ha confermata è rifiutata", async () => {
    const { ledger } = setup();
    await expect(
      ledger.record({
        workspaceId: WS,
        service: 'muapi',
        model: 'x',
        units: 1,
        unit: 'generation',
        estimatedEur: 1,
        mode: 'confirm',
      }),
    ).rejects.toBeInstanceOf(CostError);
    await expect(
      ledger.record({
        workspaceId: WS,
        service: 'muapi',
        model: 'x',
        units: 1,
        unit: 'generation',
        estimatedEur: -1,
        mode: 'autonomous',
      }),
    ).rejects.toBeInstanceOf(CostError);
  });

  it('monthOf usa il fuso del workspace', () => {
    expect(monthOf(new Date('2026-12-31T23:30:00Z'))).toBe('2027-01');
    expect(monthOf(new Date('2026-12-31T23:30:00Z'), 'UTC')).toBe('2026-12');
  });
});

describe('SpendGate: stima, decisione, registrazione', () => {
  const request = { service: 'muapi', model: 'flux-kontext-pro-t2i', kind: 'image' as const, count: 2 };

  it('tetto 0: conferma con importo e motivo; poi registra con chi ha confermato', async () => {
    const { gate, repo } = setup();
    const check = await gate.check({ workspaceId: WS, request, workspaceCapEur: 0, now: NOW });
    expect(check.decision.mode).toBe('confirm');
    expect(check.estimate.costEur).toBeCloseTo(0.057, 4);
    expect(check.month).toBe(MONTH);
    const entry = await gate.record(check, {
      workspaceId: WS,
      request,
      userId: U.operatore,
      confirmedBy: U.giovanni,
      accountLabel: 'Sales Process',
      clientId: PILOT_CLIENT_ID,
    });
    expect(entry).toMatchObject({
      service: 'muapi',
      model: 'flux-kontext-pro-t2i',
      units: 2,
      unit: 'generation',
      confirmedBy: U.giovanni,
      userId: U.operatore,
    });
    expect(repo.entries).toHaveLength(1);
  });

  it('con tetto, le immagini partono da sole finché ci stanno; la spesa del mese conta', async () => {
    const empty = setup();
    const first = await empty.gate.check({ workspaceId: WS, request, workspaceCapEur: 0.1, now: NOW });
    expect(first.decision.mode).toBe('autonomous');

    const { repo } = setup();
    repo.entries.push({
      id: crypto.randomUUID(),
      workspaceId: WS,
      runId: null,
      draftId: null,
      clientId: null,
      service: 'muapi',
      model: null,
      units: 1,
      unit: 'g',
      costEstimatedEur: 0.09,
      costActualEur: null,
      userId: null,
      accountLabel: null,
      confirmedBy: null,
      createdAt: '2026-12-10T00:00:00.000Z',
    });
    const second = await new SpendGate(new CostLedger(repo)).check({
      workspaceId: WS,
      request,
      workspaceCapEur: 0.1,
      now: NOW,
    });
    expect(second.spentThisMonthEur).toBe(0.09);
    expect(second.decision).toMatchObject({ mode: 'confirm', exceedsCap: true });
  });

  it('video: sempre conferma', async () => {
    const { gate } = setup();
    const c = await gate.check({
      workspaceId: WS,
      request: { service: 'muapi', model: 'kling-v2.1-master-t2v', kind: 'video' },
      workspaceCapEur: 500,
      now: NOW,
    });
    expect(c.decision.mode).toBe('confirm');
    expect(c.estimate.costEur).toBeCloseTo(1.14, 4);
  });

  it('tetto del cliente: legge la spesa del cliente nel mese', async () => {
    const repo = new MemoryCostRepo();
    repo.entries.push({
      id: crypto.randomUUID(),
      workspaceId: WS,
      runId: null,
      draftId: null,
      clientId: PILOT_CLIENT_ID,
      service: 'muapi',
      model: null,
      units: 1,
      unit: 'g',
      costEstimatedEur: 0.99,
      costActualEur: null,
      userId: null,
      accountLabel: null,
      confirmedBy: null,
      createdAt: '2026-12-10T00:00:00.000Z',
    });
    const gate = new SpendGate(new CostLedger(repo));
    const c = await gate.check({
      workspaceId: WS,
      request,
      workspaceCapEur: 100,
      clientId: PILOT_CLIENT_ID,
      clientCapEur: 1,
      now: NOW,
    });
    expect(c.decision).toMatchObject({ mode: 'confirm', exceedsCap: true });
  });
});

describe('avvisi per la parete schermi', () => {
  it('soglie: sotto 80% niente, 80% warning, 100% critical; tetto 0 con spese = info', () => {
    const a = (spent: number, cap: number) =>
      evaluateCap({ scope: 'workspace', label: 'Spesa', spentEur: spent, capEur: cap });
    expect(a(7.9, 10)).toBeNull();
    expect(a(8, 10)).toMatchObject({ level: 'warning' });
    expect(a(10, 10)).toMatchObject({ level: 'critical' });
    expect(a(12, 10)?.message).toContain('tetto raggiunto');
    expect(a(0, 0)).toBeNull();
    expect(a(3, 0)).toMatchObject({ level: 'info' });
    expect(a(8, 10)?.message).toBe('Spesa: 80% del tetto (8,00 € su 10,00 €)');
  });

  it('monthAlerts: workspace e clienti con tetto; publishAlerts scrive nel feed', async () => {
    const repo = new MemoryCostRepo();
    const push = (clientId: string | null, eur: number) =>
      repo.entries.push({
        id: crypto.randomUUID(),
        workspaceId: WS,
        runId: null,
        draftId: null,
        clientId,
        service: 'muapi',
        model: null,
        units: 1,
        unit: 'g',
        costEstimatedEur: eur,
        costActualEur: null,
        userId: null,
        accountLabel: null,
        confirmedBy: null,
        createdAt: '2026-12-10T00:00:00.000Z',
      });
    push(PILOT_CLIENT_ID, 9);
    push(null, 1);
    const alerts = await monthAlerts(new CostLedger(repo), {
      workspaceId: WS,
      month: MONTH,
      workspaceCapEur: 10,
      clients: [
        { id: PILOT_CLIENT_ID, name: 'Palestra Demo', capEur: 10 },
        { id: 'altro', name: 'Altro', capEur: 0 },
      ],
    });
    expect(alerts.map((x) => [x.scope, x.level])).toEqual([
      ['workspace', 'critical'],
      ['client', 'warning'],
    ]);
    const logged: Array<{ type: string; clientId: string | null; summary: string }> = [];
    await publishAlerts(
      {
        logActivity: async (e) => {
          logged.push(e);
          return e as never;
        },
      },
      WS,
      alerts,
    );
    expect(logged.map((l) => l.type)).toEqual(['costs.alert_critical', 'costs.alert_warning']);
    expect(logged[1]?.clientId).toBe(PILOT_CLIENT_ID);
  });
});

describe('registro: spesa confermata a costo ignoto', () => {
  it('non entra a 0 € in silenzio: la voce è marcata costUnknown', async () => {
    const { gate, repo } = setup();
    const request = { service: 'muapi', model: 'modello-non-a-listino', kind: 'image' as const };
    const check = await gate.check({ workspaceId: WS, request, workspaceCapEur: 0, now: NOW });
    expect(check.estimate.costEur).toBeNull();
    const entry = await gate.record(check, { workspaceId: WS, request, confirmedBy: U.giovanni });
    expect(entry.costUnknown).toBe(true);
    expect(repo.entries[0]?.costUnknown).toBe(true);
  });

  it('con il costo reale noto la voce non è marcata', async () => {
    const { gate } = setup();
    const request = { service: 'muapi', model: 'modello-non-a-listino', kind: 'image' as const };
    const check = await gate.check({ workspaceId: WS, request, workspaceCapEur: 0, now: NOW });
    const entry = await gate.record(check, {
      workspaceId: WS,
      request,
      confirmedBy: U.giovanni,
      actualEur: 0.2,
    });
    expect(entry.costUnknown).toBeFalsy();
  });
});
