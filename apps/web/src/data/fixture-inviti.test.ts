import { DEMO_USER_IDS, WORKSPACE_IDS } from '@hq/core/browser';
import { describe, expect, it } from 'vitest';
import { FixtureDataSource } from './fixture-source';

const SP = WORKSPACE_IDS.salesProcess;
const GV = WORKSPACE_IDS.giovanni;

/** Inviti nella demo senza server (decisione 311): si accettano uno per uno, come in produzione. */
describe('inviti nella demo', { timeout: 60_000 }, () => {
  it('chi è invitato non entra finché non accetta; accettare lo rende membro; rifiutare lo toglie', async () => {
    const ds = new FixtureDataSource();
    await ds.signIn({ method: 'google', email: 'giovanni@example.com' });
    await ds.inviteMember(GV, 'socio.demo@example.com', 'viewer', null);
    // il Socio (solo Sales Process) entra: l'invito è lì, ma l'agenzia no
    await ds.signIn({ method: 'google', email: 'socio.demo@example.com' });
    expect((await ds.listMemberships()).map((m) => m.workspace.id)).toEqual([SP]);
    const invites = await ds.listMyInvites();
    expect(invites).toHaveLength(1);
    expect(invites[0]).toMatchObject({ workspaceId: GV, role: 'viewer', invitedByName: 'Giovanni' });
    await ds.acceptInvite(invites[0]?.id as string);
    expect((await ds.listMemberships()).map((m) => m.workspace.id).sort()).toEqual([GV, SP].sort());
    expect(await ds.listMyInvites()).toEqual([]);
    // un invito già accettato non si riusa
    await expect(ds.acceptInvite(invites[0]?.id as string)).rejects.toMatchObject({ code: 'not_found' });
  });

  it('un altro non vede né accetta l’invito di una persona; rifiutare lo fa sparire', async () => {
    const ds = new FixtureDataSource();
    await ds.signIn({ method: 'google', email: 'giovanni@example.com' });
    await ds.inviteMember(GV, 'operatore.demo@example.com', 'operatore', null);
    await ds.signIn({ method: 'google', email: 'socio.demo@example.com' });
    expect(await ds.listMyInvites()).toEqual([]);
    await ds.signIn({ method: 'google', email: 'operatore.demo@example.com' });
    const [inv] = await ds.listMyInvites();
    await ds.signIn({ method: 'google', email: 'socio.demo@example.com' });
    await expect(ds.acceptInvite(inv?.id as string)).rejects.toMatchObject({ code: 'not_found' });
    await ds.signIn({ method: 'google', email: 'operatore.demo@example.com' });
    await ds.declineInvite(inv?.id as string);
    expect(await ds.listMyInvites()).toEqual([]);
    expect((await ds.listMemberships()).map((m) => m.workspace.id)).toEqual([SP]);
  });

  it('Skill: il computer di un collega lo vede per intero solo il Capo; le skill le vedono tutti (decisione 430)', async () => {
    const ds = new FixtureDataSource();
    await ds.signIn({ method: 'google', email: 'giovanni@example.com' });
    const capoView = await ds.listSkills(SP);
    expect(capoView.computers.every((c) => !c.hidden)).toBe(true);
    await ds.signIn({ method: 'google', email: 'operatore.demo@example.com' });
    const view = await ds.listSkills(SP);
    const others = view.computers.filter((c) => c.userId !== DEMO_USER_IDS.operatore);
    expect(others.length).toBeGreaterThan(0);
    for (const c of others) {
      expect(c.hidden).not.toBeNull();
      expect(c.inventory?.plugins).toEqual([]);
      expect(c.inventory?.claudeVersion).toBeNull();
      expect(c.hidden?.skills).toBe(0);
      expect(c.inventory?.skills.map((s) => s.name)).toEqual(['ghl-builder', 'frontend-design', 'pdf']);
    }
  });
});
