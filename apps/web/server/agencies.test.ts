import { DEMO_USER_IDS, WORKSPACE_IDS } from '@hq/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DataError } from '../src/data/types.ts';
import { simulatedMailer, slugify } from './agencies.ts';
import { createRuntime, type Runtime } from './runtime.ts';
import { BackendService } from './service.ts';

const SP = WORKSPACE_IDS.salesProcess;
const GV = WORKSPACE_IDS.giovanni;
const U = DEMO_USER_IDS;
const NEW_CAPO = '00000000-0000-4000-8000-0000000000c1';
const OTHER_CAPO = '00000000-0000-4000-8000-0000000000c2';

async function rejects(p: Promise<unknown>): Promise<DataError> {
  try {
    await p;
  } catch (e) {
    expect(e).toBeInstanceOf(DataError);
    return e as DataError;
  }
  throw new Error('la chiamata doveva fallire');
}

interface Agency {
  id: string;
  slug: string;
  name: string;
  status: string;
  members: number;
  clients: number;
  pendingInvites: number;
  capoEmails: string[];
  iAmMember: boolean;
  suspendedReason: string | null;
}
function pick(list: Agency[], id: string): Agency {
  const a = list.find((x) => x.id === id);
  if (!a) throw new Error(`agenzia ${id} assente dall'elenco`);
  return a;
}
interface Audit {
  action: string;
  workspaceName: string | null;
  targetEmail: string | null;
}

describe('agenzie e super admin (livello server, simulazione)', () => {
  let rt: Runtime;
  let admin: BackendService;
  let socio: BackendService;
  let operatore: BackendService;
  let capoNuovo: BackendService;
  let esterna: { id: string; slug: string; name: string };
  const call = <T>(s: BackendService, m: string, ...a: unknown[]) => s.call(m, a) as Promise<T>;

  beforeAll(async () => {
    rt = await createRuntime({ dataDir: null, driveDir: null, stateFile: null, llmDelayMs: 0, pollMs: 20 });
    admin = new BackendService(rt, U.giovanni);
    socio = new BackendService(rt, U.socio);
    operatore = new BackendService(rt, U.operatore);
    capoNuovo = new BackendService(rt, NEW_CAPO);
    await rt.root.db.pg.query(
      `insert into auth.users (id, email, email_confirmed_at) values ($1, 'capo@esterna.example', now()), ($2, 'capo@altra.example', now())`,
      [NEW_CAPO, OTHER_CAPO],
    );
  }, 60_000);
  afterAll(async () => {
    await rt.close();
  });

  it('slugify: indirizzo dal nome', () => {
    expect(slugify('Agenzia Rossi & Figli')).toBe('agenzia-rossi-figli');
    expect(slugify('Più Città')).toBe('piu-citta');
  });

  it('solo Giovanni è super admin nei dati seed; gli altri no', async () => {
    expect((await call<{ platformAdmin: boolean }>(admin, 'getSession')).platformAdmin).toBe(true);
    expect((await call<{ platformAdmin: boolean }>(socio, 'getSession')).platformAdmin).toBe(false);
    expect((await call<{ platformAdmin: boolean }>(operatore, 'getSession')).platformAdmin).toBe(false);
  });

  it('chi non è super admin non chiama nessun metodo delle agenzie (nemmeno un Capo)', async () => {
    // un secondo Capo vero, non super admin: ruolo di workspace non è ruolo di piattaforma
    await rt.root.db.pg.query(
      `insert into public.members (workspace_id, user_id, role, display_name, email)
       values ($1, $2, 'capo', 'Capo Due', 'capo@altra.example')`,
      [SP, OTHER_CAPO],
    );
    const secondoCapo = new BackendService(rt, OTHER_CAPO);
    for (const who of [socio, operatore, secondoCapo]) {
      for (const [m, args] of [
        ['listAgencies', []],
        ['createAgency', [{ name: 'Abusiva' }]],
        ['createAgency', [{ name: 'Abusiva', capoEmail: 'x@y.example' }]],
        ['setAgencyStatus', [GV, 'suspended', 'no']],
        ['joinAgency', [GV, 'capo']],
        ['listPlatformAudit', []],
      ] as const) {
        const e = await rejects(call(who, m, ...args));
        expect(e.code, m).toBe('forbidden');
      }
    }
    // il Capo non si fa super admin dall'app: la tabella non è raggiungibile
    const g = rt.gateway(OTHER_CAPO);
    await expect(g.insert('platform_admins', { user_id: OTHER_CAPO })).rejects.toBeTruthy();
    expect(await call(secondoCapo, 'listSuspendedAgencies')).toEqual([]);
    // senza sessione niente
    expect((await rejects(call(new BackendService(rt, null), 'listAgencies'))).code).toBe('forbidden');
  });

  it('elenco: dati di servizio delle due agenzie del seed', async () => {
    const list = await call<Agency[]>(admin, 'listAgencies');
    const names = list.map((a) => a.name).sort();
    expect(names).toEqual(['Giovanni', 'Sales Process']);
    const sp = pick(list, SP);
    expect(sp.status).toBe('active');
    expect(sp.members).toBeGreaterThanOrEqual(4);
    expect(sp.clients).toBeGreaterThan(0);
    expect(sp.capoEmails).toContain('giovanni@example.com');
    expect(sp.iAmMember).toBe(true);
    // nessun campo di lavoro nell'elenco
    expect(Object.keys(sp).sort()).not.toContain('clientNames');
  });

  it('crea un’agenzia per sé: Giovanni ne diventa Capo, il catalogo c’è, nessun dato demo', async () => {
    const r = await call<{ agency: { id: string; slug: string }; invite: unknown }>(admin, 'createAgency', {
      name: 'Studio Prova',
    });
    expect(r.invite).toBeNull();
    expect(r.agency.slug).toBe('studio-prova');
    const list = await call<Agency[]>(admin, 'listAgencies');
    const a = pick(list, r.agency.id);
    expect(a.iAmMember).toBe(true);
    expect(a.members).toBe(1);
    expect(a.clients).toBe(0);
    const ms = await call<{ workspace: { id: string }; role: string }[]>(admin, 'listMemberships');
    expect(ms.find((m) => m.workspace.id === r.agency.id)?.role).toBe('capo');
    const e = await rejects(call(admin, 'createAgency', { name: 'Altro', slug: 'studio-prova' }));
    expect(e.code).toBe('conflict');
    expect((await rejects(call(admin, 'createAgency', { name: 'X', slug: 'Non Valido!' }))).code).toBe(
      'invalid',
    );
  });

  it('crea un’agenzia per altri: invita il primo Capo, il super admin NON è membro', async () => {
    const r = await call<{
      agency: { id: string; slug: string; name: string };
      invite: { email: string; text: string; emailSent: boolean };
    }>(admin, 'createAgency', {
      name: 'Agenzia Esterna',
      capoEmail: 'Capo@Esterna.example',
      capoName: 'Carla',
    });
    esterna = r.agency;
    expect(r.invite.email).toBe('capo@esterna.example');
    expect(r.invite.text).toContain('Agenzia Esterna');
    expect(r.invite.text).toContain('capo@esterna.example');
    expect(r.invite.emailSent).toBe(true);
    expect(simulatedMailer.sent.at(-1)).toMatchObject({
      email: 'capo@esterna.example',
      agencyName: 'Agenzia Esterna',
    });
    const a = pick(await call<Agency[]>(admin, 'listAgencies'), esterna.id);
    expect(a.iAmMember).toBe(false);
    expect(a.members).toBe(0);
    expect(a.pendingInvites).toBe(1);
    expect((await rejects(call(admin, 'createAgency', { name: 'Y', capoEmail: 'non-una-email' }))).code).toBe(
      'invalid',
    );
    // il Capo invitato NON entra da solo (decisione 311): vede l'invito e lo accetta
    expect(await call<unknown[]>(capoNuovo, 'listMemberships')).toEqual([]);
    await call(capoNuovo, 'getSession');
    expect(await call<unknown[]>(capoNuovo, 'listMemberships')).toEqual([]);
    const inviti = await call<
      { id: string; workspaceName: string; role: string; invitedByName: string | null }[]
    >(capoNuovo, 'listMyInvites');
    expect(inviti).toHaveLength(1);
    expect(inviti[0]).toMatchObject({ workspaceName: 'Agenzia Esterna', role: 'capo' });
    await call(capoNuovo, 'acceptInvite', inviti[0]?.id);
    const ms = await call<{ workspace: { id: string }; role: string }[]>(capoNuovo, 'listMemberships');
    expect(ms.map((m) => m.workspace.id)).toEqual([esterna.id]);
    expect(ms[0]?.role).toBe('capo');
  });

  it('il super admin non legge i dati di lavoro di un’agenzia di cui non è membro; le agenzie non si parlano', async () => {
    await rt.userStore(NEW_CAPO).clients.createNew({
      workspaceId: esterna.id,
      name: 'Cliente riservato dell’esterna',
      accounts: [],
      driveFolderUrl: null,
      sectorId: null,
    });
    const list = await call<Agency[]>(admin, 'listAgencies');
    expect(list.find((x) => x.id === esterna.id)?.clients).toBe(1); // solo il numero
    for (const m of ['listClients', 'getTeam', 'listDrafts', 'listMemory']) {
      const e = await rejects(call(admin, m, esterna.id).catch((x) => Promise.reject(x)));
      expect(e.code, m).toBe('forbidden');
    }
    const g = rt.gateway(U.giovanni);
    for (const t of ['clients', 'memory_entries', 'chat_messages', 'drafts', 'job_queue', 'activity_feed']) {
      const rows = await g.select(t, { where: [{ column: 'workspace_id', op: 'eq', value: esterna.id }] });
      expect(rows, t).toHaveLength(0);
    }
    // e il Capo dell'esterna non vede nulla di Sales Process né di Giovanni
    for (const ws of [SP, GV])
      expect((await rejects(call(capoNuovo, 'listClients', ws))).code).toBe('forbidden');
    for (const who of [socio, operatore])
      expect((await rejects(call(who, 'listClients', esterna.id))).code).toBe('forbidden');
  });

  it('sospensione: ferma tutti i membri, spiega il motivo, la riattivazione ripristina; tutto nel registro', async () => {
    await call(admin, 'setAgencyStatus', esterna.id, 'suspended', 'Fattura non pagata');
    const a = pick(await call<Agency[]>(admin, 'listAgencies'), esterna.id);
    expect(a.status).toBe('suspended');
    expect(a.suspendedReason).toBe('Fattura non pagata');
    expect(await call<unknown[]>(capoNuovo, 'listMemberships')).toEqual([]);
    expect((await rejects(call(capoNuovo, 'listClients', esterna.id))).code).toBe('forbidden');
    const sosp = await call<{ id: string; name: string; reason: string | null }[]>(
      capoNuovo,
      'listSuspendedAgencies',
    );
    expect(sosp).toHaveLength(1);
    expect(sosp[0]).toMatchObject({ id: esterna.id, name: 'Agenzia Esterna', reason: 'Fattura non pagata' });
    // le altre agenzie non sono toccate
    expect((await call<unknown[]>(socio, 'listMemberships')).length).toBeGreaterThan(0);
    await call(admin, 'setAgencyStatus', esterna.id, 'active', null);
    expect((await call<unknown[]>(capoNuovo, 'listMemberships')).length).toBe(1);
    expect(await call(capoNuovo, 'listSuspendedAgencies')).toEqual([]);
    expect(
      (await rejects(call(admin, 'setAgencyStatus', '00000000-0000-4000-8000-00000000ffff', 'active', null)))
        .code,
    ).toBe('not_found');
  });

  it('assistenza: entra come membro esplicito, tracciato nel feed dell’agenzia; poi esce', async () => {
    await call(admin, 'joinAgency', esterna.id, 'viewer');
    let a = pick(await call<Agency[]>(admin, 'listAgencies'), esterna.id);
    expect(a.iAmMember).toBe(true);
    // adesso (e solo adesso) legge i clienti, da Viewer
    const clients = await call<{ client: { name: string } }[]>(admin, 'listClients', esterna.id);
    expect(clients.map((c) => c.client.name)).toContain('Cliente riservato dell’esterna');
    expect(await call(admin, 'getMyRole', esterna.id)).toBe('viewer');
    const feed = await rt.root.db.pg.query<{ summary: string }>(
      `select summary from public.activity_feed where workspace_id = $1 and type = 'platform.joined'`,
      [esterna.id],
    );
    expect(feed.rows[0]?.summary).toMatch(/gestore della piattaforma/i);
    await call(admin, 'leaveAgency', esterna.id);
    a = pick(await call<Agency[]>(admin, 'listAgencies'), esterna.id);
    expect(a.iAmMember).toBe(false);
    expect((await rejects(call(admin, 'listClients', esterna.id))).code).toBe('forbidden');
  });

  it('registro: ogni azione c’è, dalla più recente; lo legge solo il super admin', async () => {
    const log = await call<Audit[]>(admin, 'listPlatformAudit');
    const seq = log.filter((e) => e.workspaceName === 'Agenzia Esterna').map((e) => e.action);
    // creazione e invito del Capo nascono nella stessa transazione (stesso istante): l'ordine tra i due non conta
    expect(seq.slice(0, 4)).toEqual([
      'workspace.left',
      'workspace.joined',
      'workspace.reactivated',
      'workspace.suspended',
    ]);
    expect(seq.slice(4).sort()).toEqual(['capo.invited', 'workspace.created']);
    expect(log.find((e) => e.action === 'capo.invited')?.targetEmail).toBe('capo@esterna.example');
    // il registro non si scrive dall'app
    const g = rt.gateway(U.giovanni);
    await expect(
      g.delete('platform_audit', [{ column: 'action', op: 'eq', value: 'workspace.created' }]),
    ).rejects.toMatchObject({ code: '42501' });
    expect((await rejects(call(capoNuovo, 'listPlatformAudit'))).code).toBe('forbidden');
  });
});
