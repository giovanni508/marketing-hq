import { buildWorkspaceCatalog, DEMO_USER_IDS, PILOT_CLIENT_ID, WORKSPACE_IDS } from '@hq/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PgliteDataStore } from '../src/pglite.ts';
import { errorOf } from './helpers.ts';

/**
 * Rilevamento degli account GHL e Meta (migrazioni 20261220002300 e 20261220002400, decisioni 390-397): chi può
 * chiederlo, chi legge il risultato, il job per il solo computer di chi chiede, la forma del risultato, il collegamento
 * di un account a un cliente e l'isolamento tra agenzie.
 */
const U = DEMO_USER_IDS;
const SP = WORKSPACE_IDS.salesProcess;
const ADMIN = '00000000-0000-4000-8000-0000000000f1';
const EVIL = '00000000-0000-4000-8000-0000000000f2';

let root: PgliteDataStore;
let B: string;
let clientB: string;
let clientSenzaManager: string;
let clienteVuoto: string;

const capoA = () => root.asUser(U.giovanni);
const managerA = () => root.asUser(U.socio);
const operatoreA = () => root.asUser(U.operatore);
const viewerA = () => root.asUser(U.ospite);
const capoB = () => root.asUser(EVIL);
const sql = <T extends Record<string, unknown> = Record<string, unknown>>(
  uid: string,
  q: string,
  params: unknown[] = [],
) => root.db.asUser(uid, (tx) => tx.query<T>(q, params)).then((r) => r.rows);
const admin = <T extends Record<string, unknown> = Record<string, unknown>>(
  q: string,
  params: unknown[] = [],
) => root.db.pg.query<T>(q, params).then((r) => r.rows);

const HINTS = {
  name: 'Pizzeria Ancora',
  website: 'https://www.pizzeriaancora.example',
  keywords: ['pizza', 'roma'],
};

const ok = (id: string, name = 'Pizzeria Ancora') => ({
  status: 'ok' as const,
  message: 'Ho trovato 1 candidato.',
  candidates: [{ externalId: id, name, url: null, score: 0.9, reason: 'Il nome è identico' }],
});

beforeAll(async () => {
  root = await PgliteDataStore.create();
  await root.db.pg.query(
    `insert into auth.users (id, email, email_confirmed_at) values
       ($1, 'admin@piattaforma.example', now()), ($2, 'evil@agenzia-b.example', now())`,
    [ADMIN, EVIL],
  );
  await root.db.pg.query(`insert into private.platform_admins (user_id) values ($1)`, [ADMIN]);
  const created = await root.db.asUser(ADMIN, (tx) =>
    tx.query(
      `select id from public.platform_create_workspace('Agenzia B', 'agenzia-b', $1::jsonb, 'evil@agenzia-b.example', 'Capo B')`,
      [JSON.stringify(buildWorkspaceCatalog())],
    ),
  );
  B = (created.rows[0] as { id: string }).id;
  const [inv] = await sql<{ id: string }>(EVIL, `select * from public.list_my_invites()`);
  await sql(EVIL, `select * from public.accept_workspace_invite($1)`, [inv?.id]);
  const cb = await sql<{ id: string }>(EVIL, `select id from public.create_client($1, 'Cliente di B')`, [B]);
  clientB = cb[0]?.id as string;
  // un cliente di A che il Manager non segue (il Capo lo crea senza assegnarlo a nessuno)
  const cs = await sql<{ id: string }>(
    U.giovanni,
    `select id from public.create_client($1, 'Cliente senza manager', null, null, null, null, '[]'::jsonb, null, '{}'::uuid[])`,
    [SP],
  );
  clientSenzaManager = cs[0]?.id as string;
  const cv = await sql<{ id: string }>(
    U.giovanni,
    `select id from public.create_client($1, 'Cliente vuoto', null, null, null, null, '[]'::jsonb, null, '{}'::uuid[])`,
    [SP],
  );
  clienteVuoto = cv[0]?.id as string;
}, 60_000);
afterAll(async () => {
  await root.close();
});

describe('rilevamento account: chi può chiederlo', () => {
  it('il Capo e il Manager sì (anche senza cliente, per il modulo "Nuovo cliente")', async () => {
    const a = await capoA().accountDiscoveries.enqueue({ workspaceId: SP, clientId: null, hints: HINTS });
    expect(a).toMatchObject({
      workspaceId: SP,
      clientId: null,
      requestedBy: U.giovanni,
      phase: 'in_coda',
      ghl: null,
      meta: null,
    });
    expect(a.hints).toEqual({ name: 'Pizzeria Ancora', website: HINTS.website, keywords: ['pizza', 'roma'] });
    const b = await managerA().accountDiscoveries.enqueue({
      workspaceId: SP,
      clientId: PILOT_CLIENT_ID,
      hints: { name: '  Palestra Demo  ' },
    });
    expect(b).toMatchObject({ requestedBy: U.socio, clientId: PILOT_CLIENT_ID, phase: 'in_coda' });
    expect(b.hints).toEqual({ name: 'Palestra Demo', website: null, keywords: [] });
  });

  it('Operatore e Viewer no', async () => {
    for (const s of [operatoreA(), viewerA()])
      expect(
        await errorOf(s.accountDiscoveries.enqueue({ workspaceId: SP, clientId: null, hints: HINTS })),
      ).toMatch(/solo il Capo o un Manager/);
  });

  it('il Manager non rileva per un cliente che non segue; il Capo sì', async () => {
    expect(
      await errorOf(
        managerA().accountDiscoveries.enqueue({
          workspaceId: SP,
          clientId: clientSenzaManager,
          hints: HINTS,
        }),
      ),
    ).toMatch(/cliente che segui/);
    expect(
      (
        await capoA().accountDiscoveries.enqueue({
          workspaceId: SP,
          clientId: clientSenzaManager,
          hints: HINTS,
        })
      ).clientId,
    ).toBe(clientSenzaManager);
  });

  it("tra agenzie: né un cliente di un'altra agenzia né un'agenzia in cui non si è membri", async () => {
    expect(
      await errorOf(capoA().accountDiscoveries.enqueue({ workspaceId: SP, clientId: clientB, hints: HINTS })),
    ).toMatch(/permesso negato/);
    expect(
      await errorOf(capoA().accountDiscoveries.enqueue({ workspaceId: B, clientId: null, hints: HINTS })),
    ).toMatch(/solo il Capo o un Manager/);
    expect(
      await errorOf(capoB().accountDiscoveries.enqueue({ workspaceId: SP, clientId: null, hints: HINTS })),
    ).toMatch(/solo il Capo o un Manager/);
    expect(
      await errorOf(
        capoB().accountDiscoveries.enqueue({ workspaceId: B, clientId: PILOT_CLIENT_ID, hints: HINTS }),
      ),
    ).toMatch(/permesso negato/);
  });

  it('indizi: nome obbligatorio e testi brevi senza caratteri di controllo', async () => {
    const call = (hints: unknown) =>
      sql(U.giovanni, `select * from public.enqueue_account_discovery($1, null, $2::jsonb)`, [
        SP,
        JSON.stringify(hints),
      ]);
    expect(await errorOf(call({}))).toMatch(/almeno il nome/);
    expect(await errorOf(call({ name: 42 }))).toMatch(/almeno il nome/);
    expect(await errorOf(call({ name: '   ' }))).toMatch(/nome del cliente non valido/);
    expect(await errorOf(call({ name: 'a'.repeat(121) }))).toMatch(/nome del cliente non valido/);
    expect(await errorOf(call({ name: 'Riga\nDue' }))).toMatch(/nome del cliente non valido/);
    expect(await errorOf(call({ name: 'Ok', website: 'javascript:alert(1)' }))).toMatch(/sito non valido/);
    expect(await errorOf(call({ name: 'Ok', website: 7 }))).toMatch(/sito non valido/);
    expect(await errorOf(call({ name: 'Ok', keywords: ['a', 'b', 'c', 'd', 'e', 'f'] }))).toMatch(
      /parole chiave/,
    );
    expect(await errorOf(call({ name: 'Ok', keywords: ['x'.repeat(41)] }))).toMatch(/parole chiave/);
    expect(await errorOf(call({ name: 'Ok', keywords: [1] }))).toMatch(/parole chiave/);
    expect(await errorOf(call({ name: 'Ok', keywords: 'pizza' }))).toMatch(/parole chiave/);
    expect(await errorOf(call(null))).toMatch(/almeno il nome/);
  });
});

describe('rilevamento account: il job', () => {
  it('nasce dal DB, solo per il computer di chi chiede, con Claude e nessun tentativo in più', async () => {
    const d = await managerA().accountDiscoveries.enqueue({ workspaceId: SP, clientId: null, hints: HINTS });
    const [job] = await admin<{
      kind: string;
      payload: unknown;
      target_user_id: string;
      created_by: string;
      required_capabilities: string[];
      max_attempts: number;
      source: string;
      client_id: string | null;
    }>(`select * from public.job_queue where id = $1`, [d.jobId]);
    expect(job).toMatchObject({
      kind: 'account_discovery',
      payload: { discoveryId: d.id },
      target_user_id: U.socio,
      created_by: U.socio,
      required_capabilities: ['claude'],
      max_attempts: 1,
      source: 'manual',
      client_id: null,
    });
  });

  it("lo prende solo il computer della persona che l'ha chiesto", async () => {
    await admin(`update public.job_queue set status = 'cancelled' where status = 'queued'`);
    const d = await managerA().accountDiscoveries.enqueue({ workspaceId: SP, clientId: null, hints: HINTS });
    const devices = await admin<{ id: string; user_id: string }>(
      `select id, user_id from public.devices where workspace_id = $1`,
      [SP],
    );
    const claim = async (userId: string) => {
      const dev = devices.find((x) => x.user_id === userId);
      if (!dev) throw new Error('computer di prova mancante');
      return sql<{ id: string }>(userId, `select * from public.claim_job($1, array['claude'], 60)`, [dev.id]);
    };
    expect(await claim(U.giovanni)).toEqual([]);
    expect(await claim(U.operatore)).toEqual([]);
    expect((await claim(U.socio)).map((j) => j.id)).toEqual([d.jobId]);
  });

  it('non si inserisce a mano nella coda (nemmeno il Capo): nasce solo dalla RPC', async () => {
    const err = await errorOf(
      sql(
        U.giovanni,
        `insert into public.job_queue (workspace_id, kind, source, payload, target_user_id, created_by)
         values ($1, 'account_discovery', 'manual', '{}'::jsonb, $2, $2)`,
        [SP, U.giovanni],
      ),
    );
    expect(err).toMatch(/row-level security/);
  });

  it('una nuova richiesta ritira la precedente della stessa persona (anche il suo job)', async () => {
    const first = await capoA().accountDiscoveries.enqueue({ workspaceId: SP, clientId: null, hints: HINTS });
    const second = await capoA().accountDiscoveries.enqueue({
      workspaceId: SP,
      clientId: null,
      hints: { name: 'Altro Cliente' },
    });
    expect((await capoA().accountDiscoveries.get(first.id))?.phase).toBe('annullato');
    expect((await capoA().accountDiscoveries.get(second.id))?.phase).toBe('in_coda');
    const [j] = await admin<{ status: string }>(`select status from public.job_queue where id = $1`, [
      first.jobId,
    ]);
    expect(j?.status).toBe('cancelled');
    // la ricerca ritirata non diventa "errore" per colpa del trigger del job
    expect((await capoA().accountDiscoveries.get(first.id))?.error).toBeNull();
  });

  it('se il job muore la ricerca passa a errore con un messaggio chiaro (computer spento)', async () => {
    const d = await managerA().accountDiscoveries.enqueue({ workspaceId: SP, clientId: null, hints: HINTS });
    await admin(
      `update public.job_queue set status = 'failed', last_error = 'nessun computer acceso' where id = $1`,
      [d.jobId],
    );
    const after = await managerA().accountDiscoveries.get(d.id);
    expect(after?.phase).toBe('errore');
    expect(after?.error).toMatch(/computer HQ non ha risposto: accendilo/);
    expect(after?.finishedAt).not.toBeNull();
  });
});

describe('rilevamento account: chi legge e chi scrive il risultato', () => {
  let d: Awaited<ReturnType<PgliteDataStore['accountDiscoveries']['enqueue']>>;
  beforeAll(async () => {
    d = await managerA().accountDiscoveries.enqueue({ workspaceId: SP, clientId: null, hints: HINTS });
  });

  it("lo leggono solo chi l'ha chiesto e il Capo; nessun altro, nessun'altra agenzia", async () => {
    expect((await managerA().accountDiscoveries.get(d.id))?.id).toBe(d.id);
    expect((await capoA().accountDiscoveries.get(d.id))?.id).toBe(d.id);
    for (const s of [operatoreA(), viewerA(), capoB()])
      expect(await s.accountDiscoveries.get(d.id)).toBeNull();
    // un altro Manager della stessa agenzia non lo vede (qui: il Manager non è il Capo e non l'ha chiesto)
    const rows = await sql(U.operatore, `select * from public.account_discoveries`);
    expect(rows).toEqual([]);
    const ownB = await sql(EVIL, `select * from public.account_discoveries where workspace_id = $1`, [SP]);
    expect(ownB).toEqual([]);
  });

  it('nessuna scrittura diretta alla tabella, per nessun ruolo', async () => {
    for (const uid of [U.giovanni, U.socio, U.operatore]) {
      expect(
        await errorOf(
          sql(uid, `update public.account_discoveries set phase = 'fatto' where id = $1`, [d.id]),
        ),
      ).toMatch(/permission denied/);
      expect(await errorOf(sql(uid, `delete from public.account_discoveries where id = $1`, [d.id]))).toMatch(
        /permission denied/,
      );
      expect(
        await errorOf(
          sql(
            uid,
            `insert into public.account_discoveries (workspace_id, requested_by, hints) values ($1, $2, '{}')`,
            [SP, uid],
          ),
        ),
      ).toMatch(/permission denied/);
    }
  });

  it('riporta solo il computer di chi ha chiesto: nemmeno il Capo scrive il risultato di un altro', async () => {
    expect(await errorOf(capoA().accountDiscoveries.report(d.id, { phase: 'cerco_ghl' }))).toMatch(
      /solo il computer di chi ha chiesto/,
    );
    expect(await errorOf(operatoreA().accountDiscoveries.report(d.id, { phase: 'cerco_ghl' }))).toMatch(
      /solo il computer di chi ha chiesto/,
    );
    expect(await errorOf(capoB().accountDiscoveries.cancel(d.id))).toMatch(/solo chi l'ha chiesta/);
    expect(await errorOf(capoA().accountDiscoveries.cancel(d.id))).toMatch(/solo chi l'ha chiesta/);
  });

  it('fasi e risultati: cerco GHL, cerco Meta, fatto; poi è chiusa', async () => {
    const m = managerA().accountDiscoveries;
    expect((await m.report(d.id, { phase: 'cerco_ghl' })).phase).toBe('cerco_ghl');
    const mid = await m.report(d.id, { phase: 'cerco_meta', ghl: ok('kQ3vN8xZp2LmR7tYb4Wc') });
    expect(mid.phase).toBe('cerco_meta');
    expect(mid.ghl?.candidates[0]?.externalId).toBe('kQ3vN8xZp2LmR7tYb4Wc');
    const done = await m.report(d.id, {
      phase: 'fatto',
      ghl: ok('kQ3vN8xZp2LmR7tYb4Wc'),
      meta: { status: 'not_connected', message: 'Meta Ads non è collegato.', candidates: [] },
    });
    expect(done.phase).toBe('fatto');
    expect(done.finishedAt).not.toBeNull();
    expect(done.meta?.status).toBe('not_connected');
    expect(await errorOf(m.report(d.id, { phase: 'cerco_ghl' }))).toMatch(/già chiusa/);
    // il Capo legge il risultato completo
    expect((await capoA().accountDiscoveries.get(d.id))?.meta?.status).toBe('not_connected');
  });

  it('il DB rifiuta un risultato dalla forma sbagliata (ID con caratteri strani, troppi candidati, punteggio fuori scala)', async () => {
    const x = await managerA().accountDiscoveries.enqueue({ workspaceId: SP, clientId: null, hints: HINTS });
    const call = (ghl: unknown) =>
      sql(U.socio, `select * from public.report_account_discovery($1, 'cerco_meta', $2::jsonb)`, [
        x.id,
        JSON.stringify(ghl),
      ]);
    const cand = (over: Record<string, unknown>) => ({
      status: 'ok',
      message: 'm',
      candidates: [{ externalId: 'abc123', name: 'Nome', url: null, score: 0.5, reason: 'r', ...over }],
    });
    expect(await errorOf(call(cand({ externalId: "x'; drop table users;--" })))).toMatch(
      /risultato non valido/,
    );
    expect(await errorOf(call(cand({ externalId: 'a b' })))).toMatch(/risultato non valido/);
    expect(await errorOf(call(cand({ score: 2 })))).toMatch(/risultato non valido/);
    expect(await errorOf(call(cand({ name: '' })))).toMatch(/risultato non valido/);
    expect(await errorOf(call(cand({ url: 'javascript:alert(1)' })))).toMatch(/risultato non valido/);
    expect(await errorOf(call(cand({ url: 'https://utente:segreto@sito.example/' })))).toMatch(
      /risultato non valido/,
    );
    expect(await errorOf(call({ status: 'boh', message: 'm', candidates: [] }))).toMatch(
      /risultato non valido/,
    );
    const six = {
      status: 'ok',
      message: 'm',
      candidates: Array.from({ length: 6 }, (_, i) => ({
        externalId: `id${i}`,
        name: `N${i}`,
        url: null,
        score: 0.1,
        reason: 'r',
      })),
    };
    expect(await errorOf(call(six))).toMatch(/risultato non valido/);
    // il vincolo sta anche sulla tabella
    expect(
      await errorOf(
        admin(`update public.account_discoveries set ghl = $2::jsonb where id = $1`, [
          x.id,
          JSON.stringify(six),
        ]),
      ),
    ).toMatch(/check constraint/);
    // un risultato valido passa, con url
    const good = await call(cand({ url: 'https://www.pizzeriaancora.example/roma' }));
    expect(good).toHaveLength(1);
  });

  it('annullare: chi ha chiesto ritira la ricerca e il job', async () => {
    const x = await managerA().accountDiscoveries.enqueue({ workspaceId: SP, clientId: null, hints: HINTS });
    const c = await managerA().accountDiscoveries.cancel(x.id);
    expect(c).toMatchObject({ phase: 'annullato' });
    expect(c.cancelRequestedAt).not.toBeNull();
    const [j] = await admin<{ status: string }>(`select status from public.job_queue where id = $1`, [
      x.jobId,
    ]);
    expect(j?.status).toBe('cancelled');
    expect(await errorOf(managerA().accountDiscoveries.report(x.id, { phase: 'fatto' }))).toMatch(
      /già chiusa/,
    );
    // annullare di nuovo non cambia nulla
    expect((await managerA().accountDiscoveries.cancel(x.id)).phase).toBe('annullato');
  });
});

describe('collegare un account a un cliente già creato', () => {
  const LOC = 'kQ3vN8xZp2LmR7tYb4Wc';

  it('il Capo e il Manager assegnato collegano; Operatore e Viewer no', async () => {
    const a = await managerA().clientExtras.linkAccount(PILOT_CLIENT_ID, {
      service: 'meta-ads',
      kind: 'ad_account',
      externalId: 'act_410298374651029',
      label: 'Pizzeria Ancora',
    });
    expect(a).toMatchObject({
      clientId: PILOT_CLIENT_ID,
      service: 'meta-ads',
      kind: 'ad_account',
      label: 'Pizzeria Ancora',
    });
    for (const s of [operatoreA(), viewerA()])
      expect(
        await errorOf(
          s.clientExtras.linkAccount(PILOT_CLIENT_ID, { service: 'ghl', kind: 'location', externalId: LOC }),
        ),
      ).toMatch(/permesso negato/);
    const feed = await admin<{ summary: string }>(
      `select summary from public.activity_feed where type = 'client.account_linked' and client_id = $1`,
      [PILOT_CLIENT_ID],
    );
    expect(feed.map((x) => x.summary)).toEqual([expect.stringMatching(/ha collegato l'account Meta a /)]);
  });

  it('il Manager non collega a un cliente che non segue; il Capo sì', async () => {
    expect(
      await errorOf(
        managerA().clientExtras.linkAccount(clientSenzaManager, {
          service: 'ghl',
          kind: 'location',
          externalId: LOC,
        }),
      ),
    ).toMatch(/permesso negato/);
    const a = await capoA().clientExtras.linkAccount(clientSenzaManager, {
      service: 'ghl',
      kind: 'location',
      externalId: LOC,
    });
    expect(a.externalId).toBe(LOC);
    // ripetere è innocuo
    const again = await capoA().clientExtras.linkAccount(clientSenzaManager, {
      service: 'ghl',
      kind: 'location',
      externalId: LOC,
    });
    expect(again.id).toBe(a.id);
  });

  it("una risorsa già collegata a un altro cliente (o a un'altra agenzia): errore leggibile, senza dire di chi è", async () => {
    const err = await errorOf(
      capoA().clientExtras.linkAccount(clienteVuoto, { service: 'ghl', kind: 'location', externalId: LOC }),
    );
    expect(err).toMatch(/Questa Location è già collegata a un'altra agenzia o a un altro cliente/);
    expect(err).not.toMatch(/Senza manager|Agenzia B|Cliente di B/);
    // dall'altra agenzia, la stessa risorsa
    expect(
      await errorOf(
        capoB().clientExtras.linkAccount(clientB, {
          service: 'ghl',
          kind: 'location',
          externalId: LOC.toLowerCase(),
        }),
      ),
    ).toMatch(/Questa Location è già collegata/);
  });

  it('un cliente ha una sola Location GHL; un altro ad account Meta si può aggiungere', async () => {
    expect(
      await errorOf(
        capoA().clientExtras.linkAccount(clientSenzaManager, {
          service: 'ghl',
          kind: 'location',
          externalId: 'zzTop1234567890abcde',
        }),
      ),
    ).toMatch(/ha già una Location/);
    const m2 = await capoA().clientExtras.linkAccount(PILOT_CLIENT_ID, {
      service: 'meta-ads',
      kind: 'ad_account',
      externalId: 'act_410298374651777',
    });
    expect(m2.externalId).toBe('act_410298374651777');
  });

  it("solo GHL e Meta, con ID validi; un cliente di un'altra agenzia non si tocca", async () => {
    expect(
      await errorOf(
        capoA().clientExtras.linkAccount(PILOT_CLIENT_ID, {
          service: 'dropbox',
          kind: 'folder',
          externalId: '/x',
        }),
      ),
    ).toMatch(/account non ammesso/);
    expect(
      await errorOf(
        sql(U.giovanni, `select * from public.link_client_account($1, 'ghl', 'location', 'id con spazi')`, [
          PILOT_CLIENT_ID,
        ]),
      ),
    ).toMatch(/account non ammesso o id non valido/);
    expect(
      await errorOf(
        capoA().clientExtras.linkAccount(clientB, {
          service: 'ghl',
          kind: 'location',
          externalId: 'AbCdEf12345',
        }),
      ),
    ).toMatch(/permesso negato/);
  });
});
