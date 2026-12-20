import { devices } from '@hq/core/fixtures';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestDb, type TestDb } from '../src/testing/index.ts';
import { CLIENT, U, WS } from './helpers.ts';

/**
 * Un ordine da Telegram il cui job nessun computer idoneo prende in tempo (`expire_unclaimed_jobs`): il gruppo riceve
 * l'esito con la ragione e un'azione chiara (migrazione 20261220000100), non un generico "non riuscito".
 */
let db: TestDb;
const PORTATILE_OPERATORE = devices[2]!.id;

beforeEach(async () => {
  await db?.close();
  db = await createTestDb();
});
afterAll(async () => {
  await db.close();
});

async function launchedOrder(caps: string[]): Promise<{ job: string; status: string; proposal: string }> {
  const group = (
    await db.pg.query<{ id: string }>(
      `insert into public.telegram_groups (workspace_id, client_id, chat_id, chat_type)
       values ($1, $2, -1001000000888, 'supergroup') returning id`,
      [WS.salesProcess, CLIENT],
    )
  ).rows[0]!.id;
  const job = (
    await db.pg.query<{ id: string }>(
      `insert into public.job_queue (workspace_id, client_id, kind, agent_slug, source, required_capabilities, created_by, run_at)
       values ($1, $2, 'agent_run', 'nick-fury', 'manual', $3, $4, now() - interval '30 minutes') returning id`,
      [WS.salesProcess, CLIENT, caps, U.giovanni],
    )
  ).rows[0]!.id;
  const proposal = (
    await db.pg.query<{ id: string }>(
      `insert into public.telegram_order_proposals (workspace_id, client_id, group_id, chat_id, source_message_id, source, requested_by, telegram_user_id, status, text, job_id, confirmed_by, expires_at)
       values ($1, $2, $3, -1001000000888, 1, 'text', $4, 7001, 'launched', 'prepara il piano', $5, $4, now() + interval '1 hour') returning id`,
      [WS.salesProcess, CLIENT, group, U.giovanni, job],
    )
  ).rows[0]!.id;
  const status = (
    await db.pg.query<{ id: string }>(
      `insert into public.telegram_status_messages (workspace_id, client_id, group_id, proposal_id, chat_id, live_until)
       values ($1, $2, $3, $4, -1001000000888, now() + interval '1 hour') returning id`,
      [WS.salesProcess, CLIENT, group, proposal],
    )
  ).rows[0]!.id;
  return { job, status, proposal };
}

const expire = () =>
  db.asService((tx) => tx.query('select * from public.expire_unclaimed_jobs($1, 900)', [WS.salesProcess]));

async function afterExpiry(o: { proposal: string; status: string }) {
  const p = await db.pg.query<{ failure_reason: string | null; status: string }>(
    'select failure_reason, status from public.telegram_order_proposals where id = $1',
    [o.proposal],
  );
  const s = await db.pg.query<{ state: string }>(
    'select state from public.telegram_status_messages where id = $1',
    [o.status],
  );
  const done = await db.pg.query<{ intent: { type: string; statusMessageId: string } }>(
    `select intent from public.telegram_outbox where intent ->> 'type' = 'order_done'`,
  );
  return { proposal: p.rows[0]!, state: s.rows[0]!.state, done: done.rows.map((r) => r.intent) };
}

describe('Telegram: job scaduto in coda', () => {
  it('nessun computer idoneo acceso: la diretta si chiude con l’esito e la ragione nella proposta', async () => {
    const o = await launchedOrder(['claude']);
    await db.pg.query(`update public.devices set last_seen_at = now() - interval '1 day'`);
    await db.pg.query(
      `update public.devices set last_seen_at = now(), capabilities = array['claude'] where id = $1`,
      [PORTATILE_OPERATORE],
    );
    await expire();
    const r = await afterExpiry(o);
    expect(r.state).toBe('finished');
    expect(r.done).toEqual([{ type: 'order_done', statusMessageId: o.status }]);
    expect(r.proposal.status).toBe('launched');
    expect(r.proposal.failure_reason).toMatch(/nessun computer acceso di chi può lavorare su questo cliente/);
  });

  it('persona idonea accesa ma senza connettori: la ragione parla dei connettori', async () => {
    const o = await launchedOrder(['ghl']);
    await db.pg.query(`update public.devices set last_seen_at = now() - interval '1 day'`);
    await db.pg.query(
      `update public.devices set last_seen_at = now(), capabilities = array['claude'] where id = $1`,
      [devices[0]!.id],
    );
    await expire();
    const r = await afterExpiry(o);
    expect(r.state).toBe('finished');
    expect(r.proposal.failure_reason).toMatch(/connettori/);
  });

  it('un job che finisce per altri motivi non cambia la ragione scritta da altri', async () => {
    const o = await launchedOrder(['claude']);
    await db.pg.query(`update public.job_queue set status = 'failed', last_error = 'boom' where id = $1`, [
      o.job,
    ]);
    const r = await afterExpiry(o);
    expect(r.state).toBe('finished');
    expect(r.proposal.failure_reason).toBeNull();
  });
});
