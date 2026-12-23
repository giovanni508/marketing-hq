import { describe, expect, it } from 'vitest';
import { workspaceSettings } from '../src/fixtures/workspace.ts';
import {
  AGENT_CATALOG,
  monthlyOf,
  monthSavings,
  SENIOR_SALARIES,
  salaryOf,
  teamSalaryEur,
  WorkspaceSettings,
} from '../src/index.ts';

describe('stipendi finti (decisione 583)', () => {
  it('ogni agente ne ha uno, una volta sola', () => {
    expect(SENIOR_SALARIES.map((s) => s.slug).sort()).toEqual(AGENT_CATALOG.map((a) => a.slug).sort());
    for (const s of SENIOR_SALARIES) expect(salaryOf(s.slug)).toBeGreaterThanOrEqual(2500);
  });

  it('è un dodicesimo del lordo annuo, ai cento euro', () => {
    expect(monthlyOf(65_000)).toBe(5400);
    expect(salaryOf('tony-stark')).toBe(5400);
    expect(teamSalaryEur()).toBe(77_300);
  });

  it('quello scritto dal Capo vince, anche a zero; chi non esiste non costa', () => {
    expect(salaryOf('tony-stark', { 'tony-stark': 6000 })).toBe(6000);
    expect(salaryOf('tony-stark', { 'tony-stark': 0 })).toBe(0);
    expect(salaryOf('nessuno')).toBe(0);
    expect(salaryOf('constructor', {})).toBe(0);
    expect(teamSalaryEur({ 'tony-stark': 5500 })).toBe(77_400);
  });

  it('le impostazioni di prima restano valide', () => {
    const { agentSalaries, claudeMonthlyEur, ...before } = workspaceSettings[0]!;
    expect(agentSalaries).toEqual({});
    expect(claudeMonthlyEur).toBeNull();
    expect(WorkspaceSettings.parse(before)).toMatchObject({ agentSalaries: {}, claudeMonthlyEur: null });
    expect(WorkspaceSettings.safeParse({ ...before, agentSalaries: { 'tony-stark': -1 } }).success).toBe(
      false,
    );
  });
});

describe('risparmio del mese', () => {
  const work = { month: '2026-11', runs: { 'tony-stark': 3, alfred: 1, 'bruce-wayne': 0 }, spentEur: 12.5 };

  it('mese finito: stipendio intero di chi ha lavorato, meno le spese vere', () => {
    const s = monthSavings(work, { today: '2026-12-23' });
    expect(s.running).toBe(false);
    expect(s.people.map((p) => [p.slug, p.earnedEur, p.runs])).toEqual([
      ['tony-stark', 5400, 3],
      ['alfred', 4200, 1],
    ]);
    expect(s).toMatchObject({ salariesEur: 9600, spentEur: 12.5, claudeEur: null, savedEur: 9587.5 });
  });

  it('mese in corso: stipendi e abbonamento maturano a giorni', () => {
    const s = monthSavings({ ...work, month: '2026-12' }, { today: '2026-12-31', claudeMonthlyEur: 90 });
    expect(s).toMatchObject({ running: true, salariesEur: 9600, claudeEur: 90, savedEur: 9497.5 });
    const half = monthSavings({ ...work, month: '2027-02' }, { today: '2027-02-14', claudeMonthlyEur: 90 });
    expect(half).toMatchObject({ salariesEur: 4800, claudeEur: 45, savedEur: 4742.5 });
  });

  it('nessun lavoro, nessun risparmio: se si è speso, il conto va sotto zero', () => {
    const s = monthSavings({ month: '2026-11', runs: {}, spentEur: 4 }, { today: '2026-12-01' });
    expect(s).toMatchObject({ people: [], salariesEur: 0, savedEur: -4 });
  });
});
