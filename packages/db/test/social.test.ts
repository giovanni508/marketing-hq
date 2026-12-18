import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestDb, type TestDb } from '../src/testing/index.ts';
import { CLIENT, errorOf, U, WS } from './helpers.ts';

let db: TestDb;
let plan: string;
beforeAll(async () => {
  db = await createTestDb();
  const r = await db.asUser(U.operatore, (tx) =>
    tx.query<{ id: string }>(
      `insert into public.social_plans (workspace_id, client_id, period) values ($1, $2, '2027-01') returning id`,
      [WS.salesProcess, CLIENT],
    ),
  );
  plan = r.rows[0]!.id;
});
afterAll(async () => {
  await db.close();
});

const move = (userId: string, status: string) =>
  db.asUser(userId, (tx) =>
    tx.query<{ status: string }>(
      'update public.social_plans set status = $2 where id = $1 returning status',
      [plan, status],
    ),
  );

describe('piano social: tre approvazioni in sequenza', () => {
  it('non si salta dalla bozza alla produzione', async () => {
    expect(await errorOf(move(U.giovanni, 'client_approved'))).toMatch(/non ammesso/);
    expect(await errorOf(move(U.giovanni, 'production'))).toMatch(/non ammesso/);
  });

  it('percorso completo con i ruoli giusti', async () => {
    await move(U.operatore, 'internal_review');
    expect(await errorOf(move(U.operatore, 'internal_approved'))).toMatch(/Capo o Manager/);
    await move(U.socio, 'internal_approved');
    await move(U.operatore, 'client_review');
    await move(U.socio, 'client_changes_requested');
    await move(U.operatore, 'internal_review');
    await move(U.socio, 'internal_approved');
    await move(U.operatore, 'client_review');
    await move(U.socio, 'client_approved');
    await move(U.socio, 'production');
    await move(U.operatore, 'content_review');
    expect(await errorOf(move(U.socio, 'content_approved'))).toMatch(/solo il Capo/);
    await move(U.giovanni, 'content_approved');
    await move(U.operatore, 'publishing');
    await move(U.operatore, 'published');

    const r = await db.pg.query<Record<string, string>>(
      'select internal_approved_by, client_decision_recorded_by, content_approved_by from public.social_plans where id = $1',
      [plan],
    );
    expect(r.rows[0]).toEqual({
      internal_approved_by: U.socio,
      client_decision_recorded_by: U.socio,
      content_approved_by: U.giovanni,
    });
    expect(await errorOf(move(U.giovanni, 'draft'))).toMatch(/non ammesso/);
  });
});
