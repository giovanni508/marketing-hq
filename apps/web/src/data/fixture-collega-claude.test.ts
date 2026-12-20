import { DEMO_USER_IDS, WORKSPACE_IDS } from '@hq/core/browser';
import { describe, expect, it } from 'vitest';
import { claudeLinkOf, claudeTeamSummary, myAgents, needsClaudeNotice } from '../lib/collega-claude';
import { FixtureDataSource } from './fixture-source';

const SP = WORKSPACE_IDS.salesProcess;
const U = DEMO_USER_IDS;

/** Dati dimostrativi di "Collega Claude" (decisione 357): una persona collegata e una no. */
describe('demo: Collega Claude', { timeout: 60_000 }, () => {
  it('Giovanni ha il computer acceso, Operatore Demo non ne ha ancora collegato uno', async () => {
    const ds = new FixtureDataSource();
    await ds.signIn({ method: 'google', email: 'giovanni@example.com' });
    const m = await ds.getConnectionsMatrix(SP, null);
    const now = ds.now().getTime();
    const by = (id: string) => {
      const p = m.people.find((x) => x.userId === id);
      if (!p) throw new Error(id);
      return p;
    };
    expect(claudeLinkOf(by(U.giovanni), now).kind).toBe('linked');
    expect(claudeLinkOf(by(U.operatore), now).kind).toBe('none');
    expect(claudeLinkOf(by(U.ospite), now).kind).toBe('not_needed');
    expect(needsClaudeNotice(m.people, U.operatore, 'operatore')).toBe(true);
    expect(needsClaudeNotice(m.people, U.giovanni, 'capo')).toBe(false);
    expect(claudeTeamSummary(m.people, now).toDo).toEqual(['Operatore Demo']);
    expect(myAgents(m, U.operatore).ready).toEqual([]);
    expect(myAgents(m, U.giovanni).ready.length).toBeGreaterThan(0);
  });

  it('l\u2019inventario di Giovanni dice versione e connettori; quello di un collega resta ridotto', async () => {
    const ds = new FixtureDataSource();
    await ds.signIn({ method: 'google', email: 'giovanni@example.com' });
    const mine = (await ds.listSkills(SP)).computers.find((c) => c.userId === U.giovanni);
    expect(mine?.inventory?.claudeVersion).toBeTruthy();
    expect(mine?.inventory?.mcpServers.length).toBeGreaterThan(0);
    await ds.signIn({ method: 'google', email: 'socio.demo@example.com' });
    const other = (await ds.listSkills(SP)).computers.find((c) => c.userId === U.giovanni);
    expect(other?.hidden).not.toBeNull();
  });
});
