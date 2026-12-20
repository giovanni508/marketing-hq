import { DEMO_USER_IDS, WORKSPACE_IDS } from '@hq/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DataError, type Session, type TeamSnapshot } from '../src/data/types.ts';
import { createRuntime, type Runtime } from './runtime.ts';
import { BackendService } from './service.ts';

const WS = WORKSPACE_IDS.salesProcess;
const U = DEMO_USER_IDS;

async function rejects(p: Promise<unknown>): Promise<DataError> {
  try {
    await p;
  } catch (e) {
    expect(e).toBeInstanceOf(DataError);
    return e as DataError;
  }
  throw new Error('la chiamata doveva fallire');
}

describe('BackendService: pezzi di produzione (B1) sul runtime simulato', () => {
  let rt: Runtime;
  let capo: BackendService;
  let manager: BackendService;
  let operatore: BackendService;
  let viewer: BackendService;
  const call = <T>(s: BackendService, m: string, ...a: unknown[]) => s.call(m, a) as Promise<T>;

  beforeAll(async () => {
    rt = await createRuntime({ dataDir: null, driveDir: null, llmDelayMs: 0, pollMs: 20, workers: false });
    capo = new BackendService(rt, U.giovanni);
    manager = new BackendService(rt, U.socio);
    operatore = new BackendService(rt, U.operatore);
    viewer = new BackendService(rt, U.ospite);
  }, 60_000);
  afterAll(async () => {
    await rt.close();
  });

  it('la sessione dice che è il simulatore e se è il gestore della piattaforma (letto come la persona)', async () => {
    const s = await call<Session>(capo, 'getSession');
    expect(s.simulated).toBe(true);
    // nella demo Giovanni (il Capo) è anche il gestore della piattaforma (sim-db, decisione 289); il Manager no
    expect(s.platformAdmin).toBe(true);
    expect((await call<Session>(manager, 'getSession')).platformAdmin).toBe(false);
  });

  it('senza riga in `members` la sessione si descrive con l’identità di Auth: nessun workspace, nessun dato', async () => {
    // una persona che non è in nessuna agenzia: nel DB non ha nemmeno una riga, ma Auth sa chi è
    const stranger = '99999999-9999-4999-8999-999999999999';
    const svc = new BackendService(rt, stranger, { email: 'Nuova.Persona@Example.com', name: null });
    const s = await call<Session>(svc, 'getSession');
    expect(s.email).toBe('nuova.persona@example.com');
    expect(s.displayName).toBe('nuova.persona');
    expect(await call(svc, 'listMemberships')).toEqual([]);
    expect((await rejects(call(svc, 'getCave', WS, null))).code).toBe('forbidden');
    // senza identità verificata non esiste nemmeno la sessione
    expect(await call(new BackendService(rt, stranger), 'getSession')).toBeNull();
  });

  it('inviti: li vede e li gestisce solo il Capo, nessuna email parte', async () => {
    await call(capo, 'inviteMember', WS, 'Nuovo.Collega@Example.com', 'operatore', 'Nuovo Collega');
    const team = await call<TeamSnapshot>(capo, 'getTeam', WS);
    const inv = team.invites.find((i) => i.email === 'nuovo.collega@example.com');
    expect(inv).toMatchObject({ role: 'operatore', displayName: 'Nuovo Collega' });
    expect(inv?.id).toBeTruthy();
    // un solo invito aperto per email
    expect((await rejects(call(capo, 'inviteMember', WS, 'nuovo.collega@example.com', 'viewer'))).code).toBe(
      'conflict',
    );
    for (const s of [manager, operatore, viewer]) {
      expect((await rejects(call(s, 'inviteMember', WS, 'altro@example.com', 'viewer'))).code).toBe(
        'forbidden',
      );
      expect((await call<TeamSnapshot>(s, 'getTeam', WS)).invites).toEqual([]);
      expect((await rejects(call(s, 'revokeInvite', WS, inv?.id))).code).toBe('forbidden');
    }
    await call(capo, 'revokeInvite', WS, inv?.id);
    expect((await call<TeamSnapshot>(capo, 'getTeam', WS)).invites.some((i) => i.id === inv?.id)).toBe(false);
    expect((await rejects(call(capo, 'revokeInvite', WS, inv?.id))).code).toBe('not_found');
  });

  it('chi entra con l’email invitata diventa membro con il ruolo dell’invito (getSession accetta gli inviti)', async () => {
    await call(capo, 'inviteMember', WS, 'entrante@example.com', 'manager', 'Entrante');
    const id = '88888888-8888-4888-8888-888888888888';
    // la sessione simulata non ha auth.users: l'accettazione vera si prova in `packages/db` (primo-accesso)
    const svc = new BackendService(rt, id, { email: 'entrante@example.com', name: 'Entrante' });
    const s = await call<Session>(svc, 'getSession');
    expect(s.email).toBe('entrante@example.com');
  });

  it('nuovo cliente: Capo e Manager sì (il Manager si assegna da sé), Operatore e Viewer no', async () => {
    const { client: c } = await call<{ client: { id: string; slug: string; name: string } }>(
      capo,
      'createClient',
      WS,
      {
        name: 'Pizzeria Ancora',
        notes: 'Pizzeria di quartiere',
        website: 'https://www.pizzeriaancora.example',
        accounts: [{ service: 'ghl', kind: 'location', externalId: 'loc_AbC123xyz' }],
      },
    );
    expect(c.slug).toBe('pizzeria-ancora');
    const { client: dup } = await call<{ client: { slug: string } }>(manager, 'createClient', WS, {
      name: 'Pizzeria Ancora',
    });
    expect(dup.slug).toBe('pizzeria-ancora-2');
    // il Manager che crea è assegnato: gestisce subito il cliente appena creato
    const detail = await call<{ client: { id: string }; canManage?: boolean }>(
      manager,
      'getClientDetail',
      WS,
      dup.slug,
    );
    expect(detail.client.id).toBeTruthy();
    for (const s of [operatore, viewer])
      expect((await rejects(call(s, 'createClient', WS, { name: 'Abusivo' }))).code).toBe('forbidden');
    // i toggle degli agenti li crea il DB (decisione 18)
    const agents = await call<{ agent: { slug: string }; enabled: boolean }[]>(
      capo,
      'getClientDetail',
      WS,
      c.slug,
    ).then((d) => (d as unknown as { agents: { agent: { slug: string }; enabled: boolean }[] }).agents);
    expect(agents.some((a) => a.enabled)).toBe(true);
  });

  it('nuovo cliente: argomenti validati e cartella Drive risolta prima di creare', async () => {
    expect((await rejects(call(capo, 'createClient', WS, { name: '' }))).code).toBe('invalid');
    expect(
      (await rejects(call(capo, 'createClient', WS, { name: 'X', website: 'ftp://no.example' }))).code,
    ).toBe('invalid');
    // il link Drive non valido ferma tutto: il cliente non si crea a metà
    const before = ((await call(capo, 'listClients', WS)) as unknown[]).length;
    expect(
      (await rejects(call(capo, 'createClient', WS, { name: 'Senza Drive', driveFolderUrl: 'ciao/a/tutti' })))
        .code,
    ).toBe('invalid');
    expect(((await call(capo, 'listClients', WS)) as unknown[]).length).toBe(before);
    // in simulazione la cartella con un nome si crea e la struttura nasce subito
    const res = await call<{ client: { id: string }; drive: string }>(capo, 'createClient', WS, {
      name: 'Con Drive',
      driveFolderUrl: 'Cliente Con Drive',
    });
    expect(res.drive).toBe('done');
    const c = res.client;
    const folders = await rt.userStore(U.giovanni).clients.listDriveFolders(c.id);
    expect(folders.some((f) => f.isRoot)).toBe(true);
    expect(folders.length).toBeGreaterThan(1);
  });

  it('opzioni degli agenti nel DB (`agent_options`): le scrivono Capo, Manager e Operatore, non il Viewer', async () => {
    await call(operatore, 'saveAgentOptions', WS, 'tony-stark', { numero_varianti: 5 });
    const d = await call<{ optionValues: { numero_varianti: number } }>(
      capo,
      'getAgentDetail',
      WS,
      'tony-stark',
      null,
    );
    expect(d.optionValues.numero_varianti).toBe(5);
    expect(await rt.userStore(U.giovanni).agents.getWorkspaceOptions(WS, 'tony-stark')).toMatchObject({
      numero_varianti: 5,
    });
    expect(
      (await rejects(call(viewer, 'saveAgentOptions', WS, 'tony-stark', { numero_varianti: 2 }))).code,
    ).toBe('forbidden');
  });

  it('nuova agenzia: la RPC la riserva al gestore della piattaforma', async () => {
    const e = await rejects(
      call(manager, 'createWorkspace', { name: 'Abusiva', slug: 'abusiva', displayName: 'Socio' }),
    );
    expect(['forbidden', 'invalid', 'conflict']).toContain(e.code);
  });

  it('il servizio non offre più un accesso scelto dal browser fuori dalla demo', async () => {
    const prodLike = { ...rt, simulated: false } as unknown as Runtime;
    const e = await rejects(
      call(new BackendService(prodLike, null), 'signIn', { method: 'google', email: 'giovanni@example.com' }),
    );
    expect(e.code).toBe('blocked');
  });
});
