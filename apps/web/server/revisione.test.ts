import { type ClientImport, DEMO_USER_IDS, PILOT_CLIENT_ID, WORKSPACE_IDS } from '@hq/core';
import { devices } from '@hq/core/fixtures';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type {
  CreateClientResult,
  PendingInvite,
  SkillsSnapshot,
  WorkspaceMembership,
} from '../src/data/types.ts';
import { DataError } from '../src/data/types.ts';
import { createRuntime, type Runtime } from './runtime.ts';
import { BackendService } from './service.ts';

/**
 * Correzioni della revisione di produzione, lato servizio (decisioni 311-325): inviti accettati uno per uno, risorse
 * esterne di una sola agenzia, inventario dei computer ridotto per i colleghi, bucket dell'import ripulito in produzione.
 */
const SP = WORKSPACE_IDS.salesProcess;
const U = DEMO_USER_IDS;
const EVIL = '00000000-0000-4000-8000-0000000000e9';
const PC_SOCIO = devices.find((d) => d.userId === U.socio)?.id ?? '';

async function rejects(p: Promise<unknown>): Promise<DataError> {
  try {
    await p;
  } catch (e) {
    expect(e).toBeInstanceOf(DataError);
    return e as DataError;
  }
  throw new Error('la chiamata doveva fallire');
}

describe('revisione di produzione (livello server, simulazione)', () => {
  let rt: Runtime;
  let capo: BackendService;
  let evil: BackendService;
  let X: string;
  const as = (id: string) => new BackendService(rt, id);
  const call = <T>(s: BackendService, m: string, ...a: unknown[]) => s.call(m, a) as Promise<T>;

  beforeAll(async () => {
    rt = await createRuntime({ dataDir: null, driveDir: null, stateFile: null, llmDelayMs: 0, pollMs: 20 });
    capo = as(U.giovanni);
    evil = as(EVIL);
    await rt.root.db.pg.query(
      `insert into auth.users (id, email, email_confirmed_at) values ($1, 'evil@agenzia-x.example', now())`,
      [EVIL],
    );
  }, 60_000);
  afterAll(async () => {
    await rt.close();
  });

  it('caso d’abuso: il super admin crea X con Capo "evil", evil invita Giovanni: Giovanni non entra finché non accetta', async () => {
    const created = await call<{ agency: { id: string } }>(capo, 'createAgency', {
      name: 'Agenzia X',
      capoEmail: 'evil@agenzia-x.example',
      capoName: 'Evil',
    });
    X = created.agency.id;
    const [mine] = await call<PendingInvite[]>(evil, 'listMyInvites');
    await call(evil, 'acceptInvite', mine?.id);
    expect((await call<WorkspaceMembership[]>(evil, 'listMemberships')).map((m) => m.workspace.id)).toEqual([
      X,
    ]);

    const before = (await call<WorkspaceMembership[]>(capo, 'listMemberships')).map((m) => m.workspace.id);
    await call(evil, 'inviteMember', X, 'giovanni@example.com', 'capo', 'Giovanni');
    // `getSession` (che prima faceva entrare da solo) e l'elenco dei workspace non cambiano nulla
    await call(capo, 'getSession');
    await call(capo, 'getSession');
    expect((await call<WorkspaceMembership[]>(capo, 'listMemberships')).map((m) => m.workspace.id)).toEqual(
      before,
    );
    expect((await rejects(call(capo, 'listClients', X))).code).toBe('forbidden');
    // vede solo agenzia, ruolo, chi invita; nessun dato di lavoro
    const invites = await call<PendingInvite[]>(capo, 'listMyInvites');
    expect(invites).toHaveLength(1);
    expect(invites[0]).toMatchObject({ workspaceId: X, workspaceName: 'Agenzia X', role: 'capo' });
    // un altro non può accettare l'invito di Giovanni
    expect((await rejects(call(as(U.socio), 'acceptInvite', invites[0]?.id))).code).toBe('not_found');
    // rifiutare lo fa sparire; un nuovo invito si accetta e Giovanni entra
    await call(capo, 'declineInvite', invites[0]?.id);
    expect(await call<PendingInvite[]>(capo, 'listMyInvites')).toEqual([]);
    await call(evil, 'inviteMember', X, 'giovanni@example.com', 'capo', 'Giovanni');
    const [again] = await call<PendingInvite[]>(capo, 'listMyInvites');
    await call(capo, 'acceptInvite', again?.id);
    expect((await call<WorkspaceMembership[]>(capo, 'listMemberships')).map((m) => m.workspace.id)).toContain(
      X,
    );
  });

  it('evil crea un cliente con la Location o la cartella Dropbox di un cliente di un’altra agenzia: rifiutato senza dire di chi è', async () => {
    const own = await call<CreateClientResult>(capo, 'createClient', SP, {
      name: 'Cliente con Location',
      accounts: [
        { service: 'ghl', kind: 'location', externalId: 'loc_riservata_77' },
        { service: 'dropbox', kind: 'folder', externalId: '/clienti/riservato' },
      ],
      assigneeUserIds: [],
    });
    expect(own.client.name).toBe('Cliente con Location');
    for (const account of [
      { service: 'ghl', kind: 'location', externalId: 'LOC_RISERVATA_77' },
      { service: 'dropbox', kind: 'folder', externalId: '/clienti/riservato/sotto' },
    ]) {
      const e = await rejects(
        call(evil, 'createClient', X, { name: 'Furto', accounts: [account], assigneeUserIds: [] }),
      );
      expect(e.code).toBe('conflict');
      expect(e.message).toMatch(/già collegat[ao] a un.altra agenzia o a un altro cliente/);
      expect(e.message).not.toMatch(/Sales Process|Cliente con Location/);
    }
    // nessun cliente a metà in X
    const list = await call<{ name: string }[]>(evil, 'listClients', X);
    expect(list.map((c) => c.name)).not.toContain('Furto');
  });

  it('Skill: il computer di un collega lo vede per intero solo il Capo; gli altri tutte le skill (decisione 430) e "altri N" per plugin e connettori', async () => {
    await rt.userStore(U.socio).inventory.report({
      deviceId: PC_SOCIO,
      claudeVersion: '2.1.332',
      skills: [
        { name: 'ghl-builder', description: 'GHL', origin: 'project', enabled: true, inRuns: null },
        { name: 'skill-privata', description: 'Roba sua', origin: 'user', enabled: true, inRuns: null },
      ],
      plugins: [{ name: 'plugin-privato', marketplace: null, version: '1.0.0', enabled: true }],
      mcpServers: [
        { name: 'ghl', connectorId: 'ghl', status: 'connected' },
        { name: 'mcp-personale', connectorId: null, status: 'connected' },
      ],
    });
    const viewOf = async (s: BackendService) =>
      (await call<SkillsSnapshot>(s, 'listSkills', SP)).computers.find((c) => c.deviceId === PC_SOCIO);
    // il Capo e il proprietario: tutto
    for (const s of [capo, as(U.socio)]) {
      const v = await viewOf(s);
      expect(v?.hidden ?? null).toBeNull();
      expect(v?.inventory?.skills.map((x) => x.name).sort()).toEqual(['ghl-builder', 'skill-privata']);
      expect(v?.inventory?.plugins).toHaveLength(1);
    }
    // Operatore e Viewer: tutte le skill; dei connettori solo quelli dei manifest; plugin e versione nascosti
    for (const id of [U.operatore, U.ospite]) {
      const v = await viewOf(as(id));
      const names = v?.inventory?.skills.map((x) => x.name) ?? [];
      expect(names.sort()).toEqual(['ghl-builder', 'skill-privata']);
      expect(v?.inventory?.plugins).toEqual([]);
      expect(v?.inventory?.claudeVersion).toBeNull();
      expect(v?.inventory?.mcpServers.map((m) => m.name)).not.toContain('mcp-personale');
      expect(v?.hidden?.plugins).toBe(1);
      expect(v?.hidden?.skills).toBe(0);
      expect(v?.hidden?.mcpServers).toBeGreaterThanOrEqual(1);
      expect(JSON.stringify(v)).not.toMatch(/plugin-privato|mcp-personale|2\.1\.332/);
    }
    // un estraneo all'agenzia: nulla
    expect((await rejects(call(evil, 'listSkills', SP))).code).toBe('forbidden');
  });

  it('produzione: annullare o cancellare un import pulisce anche il bucket hq-import', async () => {
    const clear = vi.fn(async () => 2);
    // come SupabaseServiceRuntime: niente `importUploads` (Drive simulato), ma `importBucket`
    const prodLike = Object.create(rt, {
      importUploads: { value: undefined },
      importBucket: { value: { clear } },
    }) as Runtime;
    const svc = new BackendService(prodLike, U.giovanni);
    const imp = await call<ClientImport>(svc, 'createImport', SP, PILOT_CLIENT_ID, {
      title: 'Con file',
      sources: [{ kind: 'upload' }],
    });
    const cancelled = await call<ClientImport>(svc, 'cancelImport', SP, imp.id);
    expect(cancelled.status).toBe('cancelled');
    expect(clear).toHaveBeenCalledWith(SP, imp.id);
    await call(svc, 'purgeImport', SP, imp.id);
    expect(clear).toHaveBeenCalledTimes(2);
    // se il bucket non risponde, l'annullamento riesce lo stesso (si avvisa nel log, non si blocca la persona)
    clear.mockRejectedValueOnce(new Error('storage giù'));
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const imp2 = await call<ClientImport>(svc, 'createImport', SP, PILOT_CLIENT_ID, {
      title: 'Ancora',
      sources: [{ kind: 'upload' }],
    });
    expect((await call<ClientImport>(svc, 'cancelImport', SP, imp2.id)).status).toBe('cancelled');
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  it('simulazione: tetto di file per import anche lato server', async () => {
    const imp = await call<ClientImport>(capo, 'createImport', SP, PILOT_CLIENT_ID, {
      title: 'Tanti',
      sources: [{ kind: 'upload' }],
    });
    const put = (n: number) =>
      call(capo, 'uploadImportFile', SP, imp.id, {
        name: `f${n}.txt`,
        mimeType: 'text/plain',
        base64: 'YQ==',
      });
    await put(1);
    // si riempie il finto bucket fino al tetto senza 2000 chiamate
    for (let n = 2; n <= 2000; n++) rt.importUploads.put(SP, imp.id, `f${n}.txt`, new Uint8Array([97]), null);
    expect((await rejects(put(2001))).message).toMatch(/Al massimo 2000 file per import/);
    await call(capo, 'cancelImport', SP, imp.id);
  });
});
