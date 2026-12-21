import { buildWorkspaceCatalog, DEMO_USER_IDS, WORKSPACE_IDS } from '@hq/core';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { PgGateway, PgliteDataStore } from '../src/pglite.ts';
import { createClaudeLoginRepository } from '../src/store/claude-login.ts';
import { errorOf } from './helpers.ts';

/**
 * Cambio dell'account Claude dall'app e indirizzi "Autorizza" (migrazione 20261220002500, decisioni 401-408): chi
 * può chiederlo, il job (un `health_check` con azione, mai scritto a mano), la privacy della sessione, il codice
 * incollato che sparisce, il job che muore, gli indirizzi dei connettori.
 */
const U = DEMO_USER_IDS;
const SP = WORKSPACE_IDS.salesProcess;
const ADMIN = '00000000-0000-4000-8000-0000000000f1';
const EVIL = '00000000-0000-4000-8000-0000000000f2';
const LOGIN_URL =
  'https://claude.ai/oauth/authorize?code=true&client_id=prova&response_type=code&state=abc123';
const ORG = '11111111-2222-4333-8444-555555555555';
const LINK = `https://claude.ai/api/organizations/${ORG}/mcp/start-auth/mcpsrv_01AbCdEf2GhIjKl?product_surface=cli`;

let root: PgliteDataStore;
let B: string;
const repo = (uid: string) => createClaudeLoginRepository(new PgGateway(root.db, uid));
const admin = <T extends Record<string, unknown> = Record<string, unknown>>(
  q: string,
  params: unknown[] = [],
) => root.db.pg.query<T>(q, params).then((r) => r.rows);
const sql = <T extends Record<string, unknown> = Record<string, unknown>>(
  uid: string,
  q: string,
  params: unknown[] = [],
) => root.db.asUser(uid, (tx) => tx.query<T>(q, params)).then((r) => r.rows);
const deviceOf = async (uid: string) =>
  (
    await admin<{ id: string }>(`select id from public.devices where workspace_id = $1 and user_id = $2`, [
      SP,
      uid,
    ])
  )[0]?.id as string;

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
}, 60_000);
afterAll(async () => {
  await root.close();
});

beforeEach(async () => {
  // ogni test parte da zero: nessuna sessione, nessun codice, computer di tutti accesi adesso
  await admin(`delete from public.claude_login_sessions`);
  await admin(`delete from public.connector_auth_links`);
  await admin(`update public.job_queue set status = 'cancelled' where status = 'queued'`);
  await admin(`update public.devices set last_seen_at = now()`);
});

describe('cambio account Claude: chi può chiederlo e il job', () => {
  it("chiunque operi (anche l'Operatore) lo chiede per il PROPRIO computer; il job è un health_check con azione", async () => {
    const s = await repo(U.operatore).enqueue(SP);
    expect(s).toMatchObject({
      workspaceId: SP,
      phase: 'in_coda',
      loginUrl: null,
      needsCode: false,
      codePending: false,
    });
    const [job] = await admin<Record<string, unknown>>(
      `select kind::text as kind, payload, target_user_id, target_device_id, created_by, max_attempts, required_capabilities
         from public.job_queue where dedupe_key = $1`,
      [`claude_switch:${s.id}`],
    );
    expect(job).toMatchObject({
      kind: 'health_check',
      payload: { action: 'switch_claude_account', sessionId: s.id },
      target_user_id: U.operatore,
      target_device_id: await deviceOf(U.operatore),
      created_by: U.operatore,
      max_attempts: 1,
      required_capabilities: [],
    });
  });

  it("il Viewer no; chi non è dell'agenzia no", async () => {
    expect(await errorOf(repo(U.ospite).enqueue(SP))).toMatch(/permesso negato/);
    expect(await errorOf(repo(EVIL).enqueue(SP))).toMatch(/permesso negato/);
    expect(B).toBeTruthy();
  });

  it('computer spento o assente: errore chiaro, nessun job', async () => {
    await admin(`update public.devices set last_seen_at = now() - interval '10 minutes' where user_id = $1`, [
      U.socio,
    ]);
    expect(await errorOf(repo(U.socio).enqueue(SP))).toMatch(/computer HQ è spento/);
    const saved = await admin(`select to_jsonb(d) as row from public.devices d where user_id = $1`, [
      U.socio,
    ]);
    await admin(`delete from public.devices where user_id = $1`, [U.socio]);
    expect(await errorOf(repo(U.socio).enqueue(SP))).toMatch(/nessun computer tuo/);
    expect(
      await admin(
        `select 1 from public.job_queue where payload ->> 'action' = 'switch_claude_account' and status = 'queued'`,
      ),
    ).toEqual([]);
    for (const r of saved)
      await admin(
        `insert into public.devices select * from jsonb_populate_record(null::public.devices, $1::jsonb)`,
        [JSON.stringify(r.row)],
      );
  });

  it("un health_check con un'azione non si inserisce a mano (nemmeno su se stessi o per un altro)", async () => {
    for (const target of [U.giovanni, U.socio]) {
      const err = await errorOf(
        sql(
          U.giovanni,
          `insert into public.job_queue (workspace_id, kind, source, payload, target_user_id, created_by)
           values ($1, 'health_check', 'manual', '{"action":"switch_claude_account","sessionId":"x"}'::jsonb, $2, $3)`,
          [SP, target, U.giovanni],
        ),
      );
      expect(err).toMatch(/row-level security/);
    }
    // l'"Aggiorna i connettori" di sempre (senza azione) resta ammesso
    await sql(
      U.giovanni,
      `insert into public.job_queue (workspace_id, kind, source, payload, created_by) values ($1, 'health_check', 'manual', '{}'::jsonb, $2)`,
      [SP, U.giovanni],
    );
  });

  it("lo prende solo il computer di chi l'ha chiesto", async () => {
    const s = await repo(U.socio).enqueue(SP);
    const claim = async (uid: string) =>
      sql<{ id: string }>(uid, `select * from public.claim_job($1, array['claude'], 60)`, [
        await deviceOf(uid),
      ]);
    expect(await claim(U.giovanni)).toEqual([]);
    expect(await claim(U.operatore)).toEqual([]);
    const got = await claim(U.socio);
    expect(got).toHaveLength(1);
    const [row] = await admin<{ job_id: string }>(
      `select job_id from public.claude_login_sessions where id = $1`,
      [s.id],
    );
    expect(got[0]?.id).toBe(row?.job_id);
  });

  it('una nuova richiesta ritira la precedente, con il suo job e il suo codice', async () => {
    const first = await repo(U.socio).enqueue(SP);
    await repo(U.socio).report(first.id, { phase: 'attesa_codice', needsCode: true, url: LOGIN_URL });
    await repo(U.socio).submitCode(first.id, 'Zq9mKt#Lp3Wd8');
    const second = await repo(U.socio).enqueue(SP);
    const rows = await admin<{ id: string; phase: string; message: string | null }>(
      `select id, phase, message from public.claude_login_sessions where user_id = $1 order by created_at`,
      [U.socio],
    );
    expect(rows.find((r) => r.id === first.id)).toMatchObject({ phase: 'annullato', message: null });
    expect(rows.find((r) => r.id === second.id)?.phase).toBe('in_coda');
    expect(await admin(`select 1 from public.claude_login_codes`)).toEqual([]);
    const [j] = await admin<{ status: string }>(`select status from public.job_queue where dedupe_key = $1`, [
      `claude_switch:${first.id}`,
    ]);
    expect(j?.status).toBe('cancelled');
  });
});

describe('cambio account Claude: privacy', () => {
  it('la sessione la legge solo la persona stessa (nemmeno il Capo o il Manager)', async () => {
    const s = await repo(U.operatore).enqueue(SP);
    expect((await repo(U.operatore).latest(SP))?.id).toBe(s.id);
    for (const uid of [U.giovanni, U.socio, U.ospite, EVIL])
      expect(await sql(uid, `select id from public.claude_login_sessions`)).toEqual([]);
  });

  it('nessuna scrittura diretta sulle tabelle, nemmeno della persona stessa', async () => {
    const s = await repo(U.socio).enqueue(SP);
    expect(
      await errorOf(
        sql(U.socio, `update public.claude_login_sessions set phase = 'fatto' where id = $1`, [s.id]),
      ),
    ).toMatch(/permission denied/);
    expect(
      await errorOf(sql(U.socio, `delete from public.claude_login_sessions where id = $1`, [s.id])),
    ).toMatch(/permission denied/);
    expect(
      await errorOf(
        sql(
          U.socio,
          `insert into public.connector_auth_links (workspace_id, user_id, server_name) values ($1, $2, 'x')`,
          [SP, U.socio],
        ),
      ),
    ).toMatch(/permission denied/);
  });

  it("il report e il codice di un'altra persona sono vietati", async () => {
    const s = await repo(U.socio).enqueue(SP);
    expect(await errorOf(repo(U.giovanni).report(s.id, { phase: 'avvio' }))).toMatch(/permesso negato/);
    expect(await errorOf(repo(U.giovanni).submitCode(s.id, 'Zq9mKt#Lp3Wd8'))).toMatch(/permesso negato/);
    expect(await errorOf(repo(U.giovanni).takeCode(s.id))).toMatch(/permesso negato/);
    expect(await errorOf(repo(U.giovanni).cancel(s.id))).toMatch(/permesso negato/);
  });
});

describe('cambio account Claude: fasi, indirizzo e codice', () => {
  it('il computer riporta avvio, indirizzo e "serve il codice"; l\'app li legge', async () => {
    const s = await repo(U.socio).enqueue(SP);
    const a = await repo(U.socio).report(s.id, { phase: 'avvio', message: "Esco dall'account attuale…" });
    expect(a.phase).toBe('avvio');
    const b = await repo(U.socio).report(s.id, { phase: 'attesa_browser', url: LOGIN_URL });
    expect(b).toMatchObject({ phase: 'attesa_browser', loginUrl: LOGIN_URL, needsCode: false });
    const c = await repo(U.socio).report(s.id, { phase: 'attesa_codice', needsCode: true });
    expect(c).toMatchObject({ phase: 'attesa_codice', needsCode: true, loginUrl: LOGIN_URL });
    expect(await repo(U.socio).latest(SP)).toMatchObject({ loginUrl: LOGIN_URL, needsCode: true });
  });

  it("l'indirizzo deve essere di claude.ai (https, percorso oauth/authorize)", async () => {
    const s = await repo(U.socio).enqueue(SP);
    for (const bad of [
      'http://claude.ai/oauth/authorize?x=1',
      'https://evil.example/oauth/authorize?x=1',
      'https://claude.ai.evil.example/oauth/authorize?x=1',
      'https://claude.ai/login',
      'javascript:alert(1)',
      'https://claude.ai/oauth/authorize?x=1 y',
    ])
      expect(await errorOf(repo(U.socio).report(s.id, { phase: 'attesa_browser', url: bad })), bad).toMatch(
        /check constraint/,
      );
  });

  it('il codice: incollato, preso UNA volta (e cancellato), mai leggibile dalla tabella', async () => {
    const s = await repo(U.socio).enqueue(SP);
    await repo(U.socio).report(s.id, { phase: 'attesa_codice', needsCode: true, url: LOGIN_URL });
    const after = await repo(U.socio).submitCode(s.id, '  Zq9mKt#Lp3Wd8  ');
    expect(after.codePending).toBe(true);
    // la tabella dei codici non si legge (nemmeno dalla persona stessa), e la sessione non lo contiene
    expect(await errorOf(sql(U.socio, `select code from public.claude_login_codes`))).toMatch(
      /permission denied/,
    );
    expect(JSON.stringify(await repo(U.socio).latest(SP))).not.toContain('Zq9mKt');
    expect(await repo(U.socio).takeCode(s.id)).toBe('Zq9mKt#Lp3Wd8');
    expect(await admin(`select 1 from public.claude_login_codes`)).toEqual([]);
    expect((await repo(U.socio).latest(SP))?.codePending).toBe(false);
    expect(await repo(U.socio).takeCode(s.id)).toBeNull();
  });

  it('codice non valido o a sessione non aperta: rifiutato', async () => {
    const s = await repo(U.socio).enqueue(SP);
    expect(await errorOf(repo(U.socio).submitCode(s.id, 'Zq9mKt#Lp3Wd8'))).toMatch(/non è più in corso/);
    await repo(U.socio).report(s.id, { phase: 'avvio' });
    for (const bad of ['', 'ab', 'con spazi dentro 123', 'x'.repeat(401), 'a;b;c;d;e;f', 'ciao<script>'])
      expect(await errorOf(repo(U.socio).submitCode(s.id, bad)), bad).toMatch(/non sembra giusto/);
    await repo(U.socio).cancel(s.id);
    expect(await errorOf(repo(U.socio).submitCode(s.id, 'Zq9mKt#Lp3Wd8'))).toMatch(/non è più in corso/);
    expect(await admin(`select 1 from public.claude_login_codes`)).toEqual([]);
  });

  it('a fine sessione (fatto, errore, annullato) il codice non resta e non si consegna', async () => {
    for (const end of ['fatto', 'errore'] as const) {
      const s = await repo(U.socio).enqueue(SP);
      await repo(U.socio).report(s.id, { phase: 'attesa_codice', needsCode: true });
      await repo(U.socio).submitCode(s.id, 'Zq9mKt#Lp3Wd8');
      const done = await repo(U.socio).report(s.id, {
        phase: end,
        message: end === 'errore' ? 'Scaduto.' : 'Fatto.',
      });
      expect(done).toMatchObject({ phase: end, codePending: false });
      expect(done.finishedAt).not.toBeNull();
      expect(await admin(`select 1 from public.claude_login_codes`)).toEqual([]);
      expect(await repo(U.socio).takeCode(s.id)).toBeNull();
    }
  });

  it('chi annulla: il computer lo vede dalla fase restituita e il job è chiuso', async () => {
    const s = await repo(U.socio).enqueue(SP);
    await repo(U.socio).report(s.id, { phase: 'attesa_browser', url: LOGIN_URL });
    const cancelled = await repo(U.socio).cancel(s.id);
    expect(cancelled.phase).toBe('annullato');
    const seen = await repo(U.socio).report(s.id, { phase: 'verifica' });
    expect(seen.phase).toBe('annullato');
    const [j] = await admin<{ status: string }>(`select status from public.job_queue where dedupe_key = $1`, [
      `claude_switch:${s.id}`,
    ]);
    expect(j?.status).toBe('cancelled');
  });

  it('una richiesta rimasta in coda oltre 3 minuti non apre il browser: errore alla prima fase', async () => {
    const s = await repo(U.socio).enqueue(SP);
    await admin(
      `update public.claude_login_sessions set created_at = now() - interval '4 minutes' where id = $1`,
      [s.id],
    );
    const r = await repo(U.socio).report(s.id, { phase: 'avvio' });
    expect(r.phase).toBe('errore');
    expect(r.message).toMatch(/troppo vecchia/);
  });

  it('se il job muore (nessun computer, tentativi finiti) la sessione passa a errore e il codice sparisce', async () => {
    const s = await repo(U.socio).enqueue(SP);
    await repo(U.socio).report(s.id, { phase: 'attesa_codice', needsCode: true });
    await repo(U.socio).submitCode(s.id, 'Zq9mKt#Lp3Wd8');
    await admin(`update public.job_queue set status = 'failed' where dedupe_key = $1`, [
      `claude_switch:${s.id}`,
    ]);
    const after = await repo(U.socio).latest(SP);
    expect(after?.phase).toBe('errore');
    expect(after?.message).toMatch(/computer HQ non ha risposto/);
    expect(await admin(`select 1 from public.claude_login_codes`)).toEqual([]);
  });
});

describe('indirizzi "Autorizza" dei connettori', () => {
  it("il computer scrive l'elenco, sostituito a ogni controllo; solo la persona stessa lo legge", async () => {
    const dev = await deviceOf(U.socio);
    const n = await repo(U.socio).reportAuthLinks(SP, dev, [
      { serverName: 'claude.ai CRM', connectorId: 'ghl', url: LINK },
      { serverName: 'claude.ai Gmail', connectorId: null, url: null },
    ]);
    expect(n).toBe(2);
    expect(await repo(U.socio).listAuthLinks(SP)).toEqual([
      { serverName: 'claude.ai CRM', connectorId: 'ghl', url: LINK },
      { serverName: 'claude.ai Gmail', connectorId: null, url: null },
    ]);
    for (const uid of [U.giovanni, U.operatore, EVIL])
      expect(await sql(uid, `select 1 from public.connector_auth_links`)).toEqual([]);
    await repo(U.socio).reportAuthLinks(SP, dev, []);
    expect(await repo(U.socio).listAuthLinks(SP)).toEqual([]);
  });

  it('forma controllata dal DB: solo claude.ai/api/organizations/…/mcp/start-auth/mcpsrv_…', async () => {
    const dev = await deviceOf(U.socio);
    for (const url of [
      'https://evil.example/api/organizations/aaaaaaaa/mcp/start-auth/mcpsrv_abcdef?product_surface=cli',
      `https://claude.ai/api/organizations/${ORG}/mcp/start-auth/mcpsrv_abcdef`,
      `http://claude.ai/api/organizations/${ORG}/mcp/start-auth/mcpsrv_abcdef?product_surface=cli`,
      `https://claude.ai/api/organizations/${ORG}/mcp/start-auth/../x?product_surface=cli`,
    ])
      expect(
        await errorOf(
          repo(U.socio).reportAuthLinks(SP, dev, [{ serverName: 'claude.ai CRM', connectorId: 'ghl', url }]),
        ),
        url,
      ).toMatch(/check constraint/);
  });

  it("il computer deve essere della persona; il Viewer o un'altra agenzia no", async () => {
    expect(await errorOf(repo(U.socio).reportAuthLinks(SP, await deviceOf(U.operatore), []))).toMatch(
      /computer non è tuo/,
    );
    expect(await errorOf(repo(EVIL).reportAuthLinks(SP, await deviceOf(U.socio), []))).toMatch(
      /permesso negato/,
    );
  });
});
