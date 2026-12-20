import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FixtureDataSource } from './fixture-source';
import { DataError } from './types';

/** La demo senza server: Giovanni è il super admin, gli altri no; stesse regole del servizio vero. */
describe('FixtureDataSource: agenzie (super admin)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    const store = new Map<string, string>();
    vi.stubGlobal('window', {
      localStorage: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => void store.set(k, v),
        removeItem: (k: string) => void store.delete(k),
      },
      location: { search: '' },
    });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });
  const signIn = async (email: string) => {
    const ds = new FixtureDataSource();
    const p = ds.signIn({ method: 'google', email });
    await vi.advanceTimersByTimeAsync(2000);
    const res = await p;
    if (res.kind !== 'session') throw new Error('accesso demo atteso');
    return { ds, session: res.session };
  };
  const wait = async <T>(p: Promise<T>): Promise<T> => {
    await vi.advanceTimersByTimeAsync(2000);
    return p;
  };

  it('solo Giovanni è super admin; per gli altri i metodi sono vietati', async () => {
    const g = await signIn('giovanni@example.com');
    expect(g.session.platformAdmin).toBe(true);
    const s = await signIn('socio.demo@example.com');
    expect(s.session.platformAdmin).toBe(false);
    await expect(s.ds.listAgencies()).rejects.toBeInstanceOf(DataError);
    await expect(s.ds.createAgency({ name: 'X' })).rejects.toMatchObject({ code: 'forbidden' });
    await expect(s.ds.setAgencyStatus('x', 'suspended', null)).rejects.toMatchObject({ code: 'forbidden' });
  });

  it('crea, sospende, entra, esce; ogni azione nel registro', async () => {
    const { ds } = await signIn('giovanni@example.com');
    expect((await wait(ds.listAgencies())).map((a) => a.name).sort()).toEqual(['Giovanni', 'Sales Process']);
    const r = await ds.createAgency({ name: 'Studio Verdi', capoEmail: 'Capo@Verdi.example' });
    expect(r.invite?.email).toBe('capo@verdi.example');
    expect(r.invite?.text).toContain('Studio Verdi');
    await expect(ds.createAgency({ name: 'Studio Verdi' })).rejects.toMatchObject({ code: 'conflict' });
    await ds.setAgencyStatus(r.agency.id, 'suspended', 'Prova');
    await ds.joinAgency(r.agency.id, 'viewer');
    await ds.leaveAgency(r.agency.id);
    const list = await wait(ds.listAgencies());
    const a = list.find((x) => x.id === r.agency.id);
    expect(a).toMatchObject({ status: 'suspended', suspendedReason: 'Prova', iAmMember: false, members: 0 });
    const log = await ds.listPlatformAudit();
    expect(log.map((e) => e.action)).toEqual([
      'workspace.left',
      'workspace.joined',
      'workspace.suspended',
      'capo.invited',
      'workspace.created',
    ]);
  });
});
