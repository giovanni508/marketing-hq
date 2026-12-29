import { DEMO_USER_IDS, PILOT_CLIENT_ID, WORKSPACE_IDS } from '@hq/core';
import { f } from '@hq/db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ClientDetail, ConnectionsMatrix, CreateClientResult, TeamSnapshot } from '../src/data/types.ts';
import { DataError } from '../src/data/types.ts';
import { createRuntime, type Runtime } from './runtime.ts';
import { BackendService } from './service.ts';

const WS = WORKSPACE_IDS.salesProcess;
const GV = WORKSPACE_IDS.giovanni;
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

describe('Gestione: nuovo cliente, inviti, connessioni (livello server simulato)', () => {
  let rt: Runtime;
  let capo: BackendService;
  let manager: BackendService;
  let operatore: BackendService;
  let viewer: BackendService;
  const call = <T>(s: BackendService, m: string, ...a: unknown[]) => s.call(m, a) as Promise<T>;

  beforeAll(async () => {
    rt = await createRuntime({ dataDir: null, driveDir: null, stateFile: null, llmDelayMs: 0, pollMs: 20 });
    capo = new BackendService(rt, U.giovanni);
    manager = new BackendService(rt, U.socio);
    operatore = new BackendService(rt, U.operatore);
    viewer = new BackendService(rt, U.ospite);
  }, 60_000);
  afterAll(async () => {
    await rt.close();
  });

  describe('Nuovo cliente', () => {
    it('il Capo lo crea con tutto: settore, account, Dropbox, Drive, assegnazioni, agenti, struttura', async () => {
      const sectors = await call<{ id: string; parentId: string | null }[]>(capo, 'listSectors', WS);
      const sector = sectors.find((s) => s.parentId)?.id as string;
      const r = await call<CreateClientResult>(capo, 'createClient', WS, {
        name: 'Pizzeria Ancora',
        sectorId: sector,
        notes: 'Locale in centro, due sale.',
        website: 'https://pizzeriaancora.example',
        accounts: [
          { service: 'ghl', kind: 'location', externalId: 'loc_ancora_1' },
          { service: 'meta-ads', kind: 'ad_account', externalId: 'act_424242' },
          { service: 'dropbox', kind: 'folder', externalId: '/clienti/pizzeria ancora' },
        ],
        driveFolderUrl: 'Pizzeria Ancora (Drive)',
        assigneeUserIds: [U.socio, U.operatore],
      });
      expect(r.client.slug).toBe('pizzeria-ancora');
      expect(r.client.status).toBe('onboarding');
      expect(r.drive).toBe('done');
      expect(r.chatChannel).toBe(`cliente:${r.client.id}`);
      expect(r.enabledAgents.map((a) => a.slug).sort()).toEqual([
        'alfred',
        'charles-xavier',
        'victor-stone',
        'wanda-maximoff',
      ]);

      const d = await call<ClientDetail>(capo, 'getClientDetail', WS, 'pizzeria-ancora');
      expect(d.client.description).toBe('Locale in centro, due sale.');
      expect(d.sectors).toHaveLength(1);
      expect(d.sectors[0]).toMatchObject({ isPrimary: true, confirmed: true, confidence: 1 });
      expect(d.accounts.map((a) => `${a.service}/${a.kind}`).sort()).toEqual([
        'dropbox/folder',
        'ghl/location',
        'meta-ads/ad_account',
      ]);
      expect(d.assignees.map((a) => a.userId).sort()).toEqual([U.socio, U.operatore].sort());
      expect(d.drive.root).not.toBeNull();
      expect(d.drive.missingFolders).toEqual([]);
      expect(
        d.agents
          .filter((a) => a.enabled)
          .map((a) => a.entry.slug)
          .sort(),
      ).toEqual(['alfred', 'charles-xavier', 'victor-stone', 'wanda-maximoff']);
      const feed = await rt.gateway(null).select('activity_feed', {
        where: [f.eq('client_id', r.client.id), f.eq('type', 'client.created')],
      });
      expect(feed).toHaveLength(1);
    });

    it('slug: -2 se occupato, errore se lo scegli tu ed è occupato', async () => {
      await call(capo, 'createClient', WS, { name: 'Bar Sole' });
      const second = await call<CreateClientResult>(capo, 'createClient', WS, { name: 'Bar Sole' });
      expect(second.client.slug).toBe('bar-sole-2');
      const e = await rejects(call(capo, 'createClient', WS, { name: 'Altro', slug: 'bar-sole' }));
      expect(e.code).toBe('conflict');
      expect(e.message).toMatch(/esiste già un cliente/i);
    });

    it('il Manager è assegnato da sé e gestisce il cliente; non assegna altri', async () => {
      const r = await call<CreateClientResult>(manager, 'createClient', WS, { name: 'Cliente del Manager' });
      const d = await call<ClientDetail>(manager, 'getClientDetail', WS, r.client.slug);
      expect(d.assignees.map((a) => a.userId)).toEqual([U.socio]);
      expect(d.canToggle).toBe(true);
      const e = await rejects(
        call(manager, 'createClient', WS, { name: 'Altro Cliente', assigneeUserIds: [U.operatore] }),
      );
      expect(e.code).toBe('forbidden');
    });

    it('Operatore e Viewer no', async () => {
      for (const s of [operatore, viewer]) {
        const e = await rejects(call(s, 'createClient', WS, { name: 'Vietato' }));
        expect(e.code).toBe('forbidden');
      }
    });

    it('rifiuta dati non validi con messaggi leggibili', async () => {
      const bad = (input: Record<string, unknown>) => rejects(call(capo, 'createClient', WS, input));
      expect((await bad({ name: '' })).code).toBe('invalid');
      expect(
        (await bad({ name: 'X', accounts: [{ service: 'ghl', kind: 'location', externalId: 'a b' }] })).code,
      ).toBe('invalid');
      expect(
        (
          await bad({
            name: 'X',
            accounts: [{ service: 'dropbox', kind: 'folder', externalId: '/Clienti/Maiuscole' }],
          })
        ).code,
      ).toBe('invalid');
      expect(
        (await bad({ name: 'X', accounts: [{ service: 'gmail', kind: 'inbox', externalId: 'a' }] })).code,
      ).toBe('invalid');
      expect((await bad({ name: 'X', driveFolderUrl: 'https://drive.google.com/file/d/xyz' })).code).toBe(
        'invalid',
      );
      expect((await bad({ name: 'X', sectorId: U.socio })).message).toMatch(/settore non trovato/i);
      expect((await bad({ name: 'X', website: 'ftp://x.it' })).code).toBe('invalid');
      // le tabelle non si sono sporcate: nessun cliente "X"
      const names = (await call<{ client: { name: string } }[]>(capo, 'listClients', WS)).map(
        (c) => c.client.name,
      );
      expect(names).not.toContain('X');
    });

    it('non crea in un workspace di cui non sei membro', async () => {
      const e = await rejects(call(manager, 'createClient', GV, { name: 'Fuori' }));
      expect(e.code).toBe('forbidden');
    });
  });

  describe('Inviti', () => {
    it('il Capo invita con ruolo e nome; si vedono nel team con scadenza; si revocano', async () => {
      await call(capo, 'inviteMember', WS, ' Nuova.Persona@Example.com ', 'manager', 'Nuova Persona');
      const t = await call<TeamSnapshot>(capo, 'getTeam', WS);
      const inv = t.invites.find((i) => i.email === 'nuova.persona@example.com');
      expect(inv).toMatchObject({ role: 'manager', displayName: 'Nuova Persona', invitedByName: 'Giovanni' });
      const days =
        (new Date(inv?.expiresAt as string).getTime() - new Date(inv?.createdAt as string).getTime()) /
        86_400_000;
      expect(days).toBeCloseTo(14, 0);

      expect(
        (await rejects(call(capo, 'inviteMember', WS, 'nuova.persona@example.com', 'operatore'))).code,
      ).toBe('conflict');
      const members = (await call<TeamSnapshot>(capo, 'getTeam', WS)).members;
      const existing = members[0]?.member.email as string;
      expect((await rejects(call(capo, 'inviteMember', WS, existing, 'operatore'))).message).toMatch(
        /già nel team/,
      );
      expect((await rejects(call(capo, 'inviteMember', WS, 'non-una-email', 'operatore'))).code).toBe(
        'invalid',
      );

      await call(capo, 'revokeInvite', WS, inv?.id);
      expect((await call<TeamSnapshot>(capo, 'getTeam', WS)).invites.some((i) => i.id === inv?.id)).toBe(
        false,
      );
      expect((await rejects(call(capo, 'revokeInvite', WS, inv?.id))).code).toBe('not_found');
      // ora si può rifare
      await call(capo, 'inviteMember', WS, 'nuova.persona@example.com', 'viewer');
    });

    it('solo il Capo invita, vede e revoca gli inviti', async () => {
      for (const s of [manager, operatore, viewer]) {
        expect((await rejects(call(s, 'inviteMember', WS, 'x@example.com', 'operatore'))).code).toBe(
          'forbidden',
        );
        expect((await call<TeamSnapshot>(s, 'getTeam', WS)).invites).toEqual([]);
      }
      const t = await call<TeamSnapshot>(capo, 'getTeam', WS);
      const id = t.invites[0]?.id as string;
      expect((await rejects(call(manager, 'revokeInvite', WS, id))).code).toBe('forbidden');
    });

    it('nessun invito verso altre agenzie: un invito è del workspace in cui nasce', async () => {
      // chi non è Capo di quel workspace non scrive nulla lì
      expect((await rejects(call(manager, 'inviteMember', GV, 'x@example.com', 'operatore'))).code).toBe(
        'forbidden',
      );
      // un invito fatto in un'agenzia non compare nell'altra
      await call(capo, 'inviteMember', GV, 'solo.giovanni@example.com', 'operatore');
      const sp = await call<TeamSnapshot>(capo, 'getTeam', WS);
      const gv = await call<TeamSnapshot>(capo, 'getTeam', GV);
      expect(sp.invites.some((i) => i.email === 'solo.giovanni@example.com')).toBe(false);
      expect(gv.invites.some((i) => i.email === 'solo.giovanni@example.com')).toBe(true);
      // e non si revoca da un altro workspace
      const id = gv.invites.find((i) => i.email === 'solo.giovanni@example.com')?.id as string;
      expect((await rejects(call(capo, 'revokeInvite', WS, id))).code).toBe('not_found');
    });
  });

  describe('Connessioni: chi può eseguire cosa', () => {
    it('per il cliente pilota: persone, computer e connettori, mai token', async () => {
      const m = await call<ConnectionsMatrix>(capo, 'getConnectionsMatrix', WS, PILOT_CLIENT_ID);
      expect(m.client?.id).toBe(PILOT_CLIENT_ID);
      expect(m.people.map((p) => p.userId)).toEqual(
        expect.arrayContaining([U.giovanni, U.socio, U.operatore]),
      );
      expect(m.agents.length).toBeGreaterThan(3);
      for (const a of m.agents) {
        expect(a.people).toHaveLength(m.people.length);
        expect(a.summary.length).toBeGreaterThan(10);
      }
      const viewerRow = m.agents[0]?.people.find((p) => p.userId === U.ospite);
      expect(viewerRow?.state).toBe('cannot_operate');
      expect(JSON.stringify(m)).not.toMatch(/token|secret|password|refresh/i);
    });

    it('un cliente di un altro workspace non si legge; tutti i membri possono guardare', async () => {
      const e = await rejects(call(capo, 'getConnectionsMatrix', GV, PILOT_CLIENT_ID));
      expect(['not_found', 'forbidden']).toContain(e.code);
      const ok = await call<ConnectionsMatrix>(viewer, 'getConnectionsMatrix', WS, null);
      expect(ok.client).toBeNull();
      expect((await rejects(call(new BackendService(rt, null), 'getConnectionsMatrix', WS, null))).code).toBe(
        'forbidden',
      );
    });
  });
});
