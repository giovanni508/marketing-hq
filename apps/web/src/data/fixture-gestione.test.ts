import { DEMO_USER_IDS, WORKSPACE_IDS } from '@hq/core/browser';
import { beforeEach, describe, expect, it } from 'vitest';
import { FixtureDataSource } from './fixture-source';
import { DataError } from './types';

const SP = WORKSPACE_IDS.salesProcess;
const CAPO = 'giovanni@example.com';
const MANAGER = 'socio.demo@example.com';
const OPERATORE = 'operatore.demo@example.com';

async function as(email: string) {
  const ds = new FixtureDataSource();
  await ds.signIn({ method: 'google', email });
  return ds;
}

describe('Nuovo cliente nella demo', () => {
  let capo: FixtureDataSource;
  beforeEach(async () => {
    capo = await as(CAPO);
  });

  it('il Capo crea un cliente: slug dal nome, agenti di default, canale, cartelle', async () => {
    const sectors = await capo.listSectors(SP);
    const r = await capo.createClient(SP, {
      name: 'Pizzeria Ancora',
      sectorId: sectors[0]?.id ?? null,
      notes: 'Locale in centro',
      accounts: [{ service: 'ghl', kind: 'location', externalId: 'loc_123' }],
      driveFolderUrl: 'https://drive.google.com/drive/folders/1AbCdEfGhIjKlMnOp',
    });
    expect(r.client.slug).toBe('pizzeria-ancora');
    expect(r.client.status).toBe('onboarding');
    expect(r.enabledAgents.map((a) => a.slug).sort()).toEqual([
      'alfred',
      'charles-xavier',
      'victor-stone',
      'wanda-maximoff',
    ]);
    expect(r.chatChannel).toBe(`cliente:${r.client.id}`);
    expect(r.drive).toBe('done');
    const d = await capo.getClientDetail(SP, 'pizzeria-ancora');
    expect(d.accounts.map((a) => a.externalId)).toEqual(['loc_123']);
    expect(d.drive.root).not.toBeNull();
    expect(d.drive.missingFolders).toEqual([]);
    const channels = await capo.listChatChannels(SP);
    expect(channels.some((c) => c.channel.key === r.chatChannel)).toBe(true);
  }, 20_000);

  it('un secondo cliente con lo stesso nome prende -2; un indirizzo scelto e occupato è un errore', async () => {
    await capo.createClient(SP, { name: 'Bar Sole' });
    const second = await capo.createClient(SP, { name: 'Bar Sole' });
    expect(second.client.slug).toBe('bar-sole-2');
    await expect(capo.createClient(SP, { name: 'Altro', slug: 'bar-sole' })).rejects.toMatchObject({
      code: 'conflict',
    });
  });

  it('senza cartella Drive niente struttura; un nome nella demo crea la cartella', async () => {
    const none = await capo.createClient(SP, { name: 'Senza Drive' });
    expect(none.drive).toBe('none');
    const named = await capo.createClient(SP, { name: 'Con Nome', driveFolderUrl: 'Cartella Con Nome' });
    expect(named.drive).toBe('done');
  });

  it('rifiuta un id non valido (doppia difesa) e un link Drive sbagliato', async () => {
    await expect(
      capo.createClient(SP, {
        name: 'X',
        accounts: [{ service: 'ghl', kind: 'location', externalId: 'due parole' }],
      }),
    ).rejects.toBeInstanceOf(DataError);
    await expect(
      capo.createClient(SP, { name: 'Y', driveFolderUrl: 'https://drive.google.com/file/d/xyz' }),
    ).rejects.toMatchObject({ code: 'invalid' });
  });

  it('il Manager è assegnato da sé e non assegna altri', async () => {
    const mgr = await as(MANAGER);
    const me = (await mgr.getSession())?.userId as string;
    const r = await mgr.createClient(SP, { name: 'Cliente del Manager' });
    const detail = await mgr.getClientDetail(SP, r.client.slug);
    expect(detail.assignees.map((a) => a.userId)).toEqual([me]);
    expect(detail.canToggle).toBe(true);
    await expect(
      mgr.createClient(SP, { name: 'Altro', assigneeUserIds: [DEMO_USER_IDS.giovanni] }),
    ).rejects.toMatchObject({ code: 'forbidden' });
  });

  it('l\u2019Operatore non crea clienti', async () => {
    const op = await as(OPERATORE);
    await expect(op.createClient(SP, { name: 'Vietato' })).rejects.toMatchObject({ code: 'forbidden' });
  });
});

describe('Inviti nella demo', () => {
  it('il Capo invita, vede l\u2019invito con nome e scadenza, lo revoca; gli altri non vedono nulla', async () => {
    const capo = await as(CAPO);
    await capo.inviteMember(SP, ' Nuova.Persona@Example.com ', 'manager', 'Nuova Persona');
    const t = await capo.getTeam(SP);
    const inv = t.invites.find((i) => i.email === 'nuova.persona@example.com');
    expect(inv).toMatchObject({ role: 'manager', displayName: 'Nuova Persona', invitedByName: 'Giovanni' });
    expect(new Date(inv?.expiresAt as string).getTime() - new Date(inv?.createdAt as string).getTime()).toBe(
      14 * 86_400_000,
    );
    await expect(capo.inviteMember(SP, 'nuova.persona@example.com', 'operatore')).rejects.toMatchObject({
      code: 'conflict',
    });
    await expect(capo.inviteMember(SP, CAPO, 'operatore')).rejects.toMatchObject({ code: 'conflict' });
    await capo.revokeInvite(SP, inv?.id as string);
    expect((await capo.getTeam(SP)).invites.some((i) => i.id === inv?.id)).toBe(false);
    await expect(capo.revokeInvite(SP, inv?.id as string)).rejects.toMatchObject({ code: 'not_found' });

    const mgr = await as(MANAGER);
    expect((await mgr.getTeam(SP)).invites).toEqual([]);
    await expect(mgr.inviteMember(SP, 'x@example.com', 'operatore')).rejects.toMatchObject({
      code: 'forbidden',
    });
  }, 20_000);

  it('nessun invito verso un altro workspace: serve essere Capo di quello, e il Capo non sceglie l\u2019agenzia', async () => {
    const mgr = await as(MANAGER);
    // il Manager non è nemmeno membro di "Giovanni"
    await expect(
      mgr.inviteMember(WORKSPACE_IDS.giovanni, 'x@example.com', 'operatore'),
    ).rejects.toBeInstanceOf(DataError);
  });
});

describe('Connessioni nella demo', () => {
  it('per un cliente: chi può eseguire ciascun agente, con i motivi', async () => {
    const capo = await as(CAPO);
    const clients = await capo.listClients(SP);
    const first = clients[0];
    const m = await capo.getConnectionsMatrix(SP, first?.client.id ?? null);
    expect(m.client?.id).toBe(first?.client.id);
    expect(m.people.map((p) => p.name).length).toBeGreaterThanOrEqual(3);
    const tony = m.agents.find((a) => a.agentSlug === 'tony-stark');
    expect(tony).toBeDefined();
    expect(tony?.people.some((p) => p.state === 'ready')).toBe(true);
    expect(JSON.stringify(m)).not.toMatch(/token|secret/i);
  });

  it('cliente inesistente: non trovato; senza cliente solo la vista per persona', async () => {
    const capo = await as(CAPO);
    await expect(capo.getConnectionsMatrix(SP, 'non-esiste')).rejects.toMatchObject({ code: 'not_found' });
    const m = await capo.getConnectionsMatrix(SP, null);
    expect(m.client).toBeNull();
    expect(m.people.length).toBeGreaterThan(0);
  });
});
