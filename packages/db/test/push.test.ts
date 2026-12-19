import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PgGateway } from '../src/store/pg-gateway.ts';
import { createPushDirectory, createPushRepository } from '../src/store/push.ts';
import { createTestDb, type TestDb } from '../src/testing/index.ts';
import { CLIENT, errorOf, U, WS } from './helpers.ts';

/** Notifiche push: iscrizioni e scelte con le RLS, e la rubrica del server fidato (ruolo di servizio). */
let db: TestDb;
const KEYS = {
  p256dh: 'BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM',
  auth: 'tBHItJI5svbpez7KI4CCXg',
};
const ep = (n: string) => `https://fcm.googleapis.com/fcm/send/${n}`;
const repo = (userId: string) => createPushRepository(new PgGateway(db, userId));
const directory = () => createPushDirectory(new PgGateway(db, null));

beforeAll(async () => {
  db = await createTestDb();
});
afterAll(async () => {
  await db.close();
});

describe('iscrizioni (RLS)', () => {
  it('ognuno registra, vede e cancella solo le proprie', async () => {
    const a = await repo(U.giovanni).register({ endpoint: ep('giovanni'), keys: KEYS, label: 'Telefono' });
    await repo(U.socio).register({ endpoint: ep('socio'), keys: KEYS });
    expect(a).toMatchObject({ userId: U.giovanni, endpoint: ep('giovanni'), label: 'Telefono' });
    expect((await repo(U.giovanni).listMine()).map((s) => s.endpoint)).toEqual([ep('giovanni')]);
    expect((await repo(U.socio).listMine()).map((s) => s.endpoint)).toEqual([ep('socio')]);
    // lettura diretta della tabella: la RLS nasconde le righe altrui
    const seen = await db.asUser(
      U.operatore,
      async (tx) => (await tx.query('select * from public.push_subscriptions')).rows.length,
    );
    expect(seen).toBe(0);
    // cancellare quella di un altro non fa nulla
    expect(await repo(U.operatore).unsubscribe(ep('giovanni'))).toBe(false);
    expect((await repo(U.giovanni).listMine()).length).toBe(1);
    expect(await repo(U.giovanni).unsubscribe(ep('giovanni'))).toBe(true);
    expect(await repo(U.giovanni).unsubscribe(ep('giovanni'))).toBe(false);
  });

  it('nessuna scrittura diretta: né insert né update, solo la RPC', async () => {
    await repo(U.giovanni).register({ endpoint: ep('g2'), keys: KEYS });
    const ins = db.asUser(U.giovanni, (tx) =>
      tx.query(
        `insert into public.push_subscriptions (user_id, endpoint, p256dh, auth) values ($1, $2, $3, $4)`,
        [U.giovanni, ep('diretto'), KEYS.p256dh, KEYS.auth],
      ),
    );
    expect(await errorOf(ins)).toMatch(/permission denied/);
    const upd = db.asUser(U.giovanni, (tx) =>
      tx.query(`update public.push_subscriptions set user_id = $1`, [U.socio]),
    );
    expect(await errorOf(upd)).toMatch(/permission denied/);
    await repo(U.giovanni).unsubscribe(ep('g2'));
  });

  it('lo stesso endpoint registrato da un\u2019altra persona (account cambiato) passa a lei', async () => {
    await repo(U.giovanni).register({ endpoint: ep('condiviso'), keys: KEYS });
    await repo(U.socio).register({ endpoint: ep('condiviso'), keys: KEYS });
    expect((await repo(U.giovanni).listMine()).map((s) => s.endpoint)).not.toContain(ep('condiviso'));
    expect((await repo(U.socio).listMine()).map((s) => s.endpoint)).toContain(ep('condiviso'));
    await repo(U.socio).unsubscribe(ep('condiviso'));
  });

  it('endpoint e chiavi non validi sono rifiutati (anche dal DB)', async () => {
    await expect(repo(U.giovanni).register({ endpoint: 'http://x.test/a', keys: KEYS })).rejects.toThrow();
    const raw = db.asUser(U.giovanni, (tx) =>
      tx.query(`select * from public.register_push_subscription('http://x.test/a', $1, $2)`, [
        KEYS.p256dh,
        KEYS.auth,
      ]),
    );
    expect(await errorOf(raw)).toMatch(/check constraint/);
    const badKey = db.asUser(U.giovanni, (tx) =>
      tx.query(`select * from public.register_push_subscription($1, 'non valida!', $2)`, [
        ep('k'),
        KEYS.auth,
      ]),
    );
    expect(await errorOf(badKey)).toMatch(/check constraint/);
  });

  it('il DB ammette solo i servizi push noti, porta 443, niente IP (SSRF)', async () => {
    const call = (endpoint: string) =>
      db.asUser(U.giovanni, (tx) =>
        tx.query(`select * from public.register_push_subscription($1, $2, $3)`, [
          endpoint,
          KEYS.p256dh,
          KEYS.auth,
        ]),
      );
    for (const e of [
      'https://127.0.0.1:6379/x',
      'https://localhost:3100/api',
      'https://169.254.169.254/latest/meta-data/',
      'https://10.0.0.5/',
      'https://[::1]/x',
      'https://0x7f000001/x',
      'https://fcm.googleapis.com:8443/x',
      'https://fcm.googleapis.com@evil.example/x',
      'https://fcm.googleapis.com.evil.example/x',
      'https://push.apple.com/x',
    ])
      expect(await errorOf(call(e)), e).toMatch(/check constraint/);
    for (const e of [
      'https://fcm.googleapis.com/fcm/send/ok1',
      'https://fcm.googleapis.com:443/fcm/send/ok2',
      'https://updates.push.services.mozilla.com/wpush/v2/ok3',
      'https://web.push.apple.com/ok4',
      'https://db5p.notify.windows.com/?token=ok5',
    ]) {
      await call(e);
      await repo(U.giovanni).unsubscribe(e);
    }
  });

  it('la RPC senza sessione è rifiutata; max 10 dispositivi per persona (restano i più recenti)', async () => {
    const anon = db.asService((tx) =>
      tx.query(`select * from public.register_push_subscription($1, $2, $3)`, [
        ep('anon'),
        KEYS.p256dh,
        KEYS.auth,
      ]),
    );
    expect(await errorOf(anon)).toMatch(/serve una persona con sessione/);
    for (let i = 0; i < 12; i++) await repo(U.operatore).register({ endpoint: ep(`op${i}`), keys: KEYS });
    const mine = (await repo(U.operatore).listMine()).map((s) => s.endpoint);
    expect(mine).toHaveLength(10);
    expect(mine).toContain(ep('op11'));
    expect(mine).not.toContain(ep('op0'));
  });

  it('un account senza sessione (service) non usa il repository della persona', async () => {
    const r = createPushRepository(new PgGateway(db, null));
    expect(await errorOf(r.listMine())).toMatch(/serve una persona con sessione/);
  });
});

describe('scelte', () => {
  it('di default tutto acceso e silenzio spento; si salvano a pezzi; sono solo proprie', async () => {
    expect(await repo(U.giovanni).getPreferences()).toEqual({
      draft: true,
      alert: true,
      order: true,
      mention: true,
      quietEnabled: false,
      quietFrom: 22,
      quietTo: 7,
    });
    const p = await repo(U.giovanni).setPreferences({ mention: false });
    expect(p).toMatchObject({ mention: false, draft: true });
    const p2 = await repo(U.giovanni).setPreferences({ quietEnabled: true, quietFrom: 23, quietTo: 6 });
    expect(p2).toMatchObject({ mention: false, quietEnabled: true, quietFrom: 23, quietTo: 6 });
    expect((await repo(U.socio).getPreferences()).mention).toBe(true);
    const rows = await db.asUser(
      U.socio,
      async (tx) => (await tx.query('select * from public.push_preferences')).rows,
    );
    expect(rows).toHaveLength(0);
  });

  it('valori non validi rifiutati; nessuno scrive le scelte di un altro', async () => {
    await expect(repo(U.giovanni).setPreferences({ quietFrom: 25 })).rejects.toThrow();
    await expect(repo(U.giovanni).setPreferences({ altro: true } as never)).rejects.toThrow();
    const other = db.asUser(U.socio, (tx) =>
      tx.query(`insert into public.push_preferences (user_id, draft) values ($1, false)`, [U.giovanni]),
    );
    expect(await errorOf(other)).toMatch(/row-level security/);
    const upd = await db.asUser(
      U.socio,
      async (tx) =>
        (await tx.query(`update public.push_preferences set draft = false where user_id = $1`, [U.giovanni]))
          .affectedRows,
    );
    expect(upd).toBe(0);
    expect((await repo(U.giovanni).getPreferences()).draft).toBe(true);
  });
});

describe('rubrica del server fidato', () => {
  it('rifiuta una sessione di persona', async () => {
    const d = createPushDirectory(new PgGateway(db, U.giovanni));
    const err = await errorOf(d.subscriptions([U.giovanni]));
    expect(err).toMatch(/solo del ruolo di servizio/);
  });

  it('vede le iscrizioni di tutti, le scelte (con i default) e cancella quelle scadute', async () => {
    await repo(U.giovanni).register({ endpoint: ep('dir-g'), keys: KEYS });
    await repo(U.socio).register({ endpoint: ep('dir-s'), keys: KEYS });
    const d = directory();
    const subs = await d.subscriptions([U.giovanni, U.socio]);
    expect(subs.map((s) => s.endpoint)).toEqual(expect.arrayContaining([ep('dir-g'), ep('dir-s')]));
    const prefs = await d.preferences([U.giovanni, U.socio, U.ospite]);
    expect(prefs.get(U.giovanni)?.mention).toBe(false);
    expect(prefs.get(U.socio)?.mention).toBe(true);
    expect(prefs.get(U.ospite)?.draft).toBe(true);
    await d.removeSubscription(ep('dir-s'));
    expect((await repo(U.socio).listMine()).map((s) => s.endpoint)).not.toContain(ep('dir-s'));
  });

  it('membri con ruolo e assegnazioni, nome del cliente, chi ha lanciato la run', async () => {
    const d = directory();
    const members = await d.members(WS.salesProcess);
    const by = new Map(members.map((m) => [m.userId, m]));
    expect(by.get(U.giovanni)?.role).toBe('capo');
    expect(by.get(U.ospite)?.role).toBe('viewer');
    expect(by.get(U.operatore)?.assignedClientIds).toContain(CLIENT);
    expect(await d.clientName(WS.salesProcess, CLIENT)).toBe('Palestra Demo Pilota');
    const run = await db.pg.query<{ id: string }>(
      `insert into public.runs (workspace_id, client_id, agent_slug, launched_by) values ($1, $2, 'nick-fury', $3) returning id`,
      [WS.salesProcess, CLIENT, U.socio],
    );
    expect(await d.runLauncher(run.rows[0]!.id)).toBe(U.socio);
    expect(await d.runLauncher('00000000-0000-4000-8000-00000000ffff')).toBeNull();
  });

  it('una persona cancellata porta via i suoi dispositivi e le sue scelte', async () => {
    await db.pg.query(
      `insert into auth.users (id, email) values ('00000000-0000-4000-8000-0000000000b9', 'x@example.com')`,
    );
    await repo('00000000-0000-4000-8000-0000000000b9').register({ endpoint: ep('via'), keys: KEYS });
    await db.pg.query(`delete from auth.users where id = '00000000-0000-4000-8000-0000000000b9'`);
    expect((await directory().subscriptions(['00000000-0000-4000-8000-0000000000b9'])).length).toBe(0);
  });
});
