import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createWorld, type World } from './telegram-world.ts';

/** Revisione di feat/telegram-vero, punto 13: `telegram_sweep` pulisce `private.telegram_contacts` (migrazione 20261219002200). */
let w: World;
beforeAll(async () => {
  w = await createWorld();
}, 60_000);
afterAll(async () => {
  await w.close();
});

const ids = async (): Promise<number[]> =>
  (
    await w.db.pg.query<{ id: string }>(
      'select telegram_user_id::text as id from private.telegram_contacts order by 1',
    )
  ).rows.map((r) => Number(r.id));

describe('pulizia dei contatti anti-abuso', () => {
  it('toglie i suggerimenti vecchi e le finestre di tentativi chiuse, tiene quello che conta ancora', async () => {
    await w.db.pg.query(`insert into private.telegram_contacts (telegram_user_id, last_hint_at, failed_codes, failed_since) values
      (1, now() - interval '2 days', 0, null),
      (2, now() - interval '2 days', 3, now() - interval '3 hours'),
      (3, now() - interval '1 hour', 0, null),
      (4, null, 5, now() - interval '10 minutes'),
      (5, now() - interval '2 days', 5, now() - interval '10 minutes')`);
    const r = (
      await w.db.pg.query<{ s: { deleted: number; expiredProposals: number } }>(
        'select public.telegram_sweep() as s',
      )
    ).rows[0]!.s;
    // 1 e 2 non dicono più nulla; 3 (suggerimento di un'ora fa), 4 e 5 (tentativi nell'ultima ora) restano
    expect(await ids()).toEqual([3, 4, 5]);
    expect(r.deleted).toBeGreaterThanOrEqual(2);
    expect(r.expiredProposals).toBe(0);
  });

  it('il limite di tentativi funziona ancora per chi è rimasto', async () => {
    const limited = await w.db.pg.query<{ b: boolean }>('select private.telegram_code_rate_limited(4) as b');
    expect(limited.rows[0]!.b).toBe(true);
  });

  it('la funzione vecchia non è chiamabile da una sessione né da anon', async () => {
    for (const fn of ['public.telegram_sweep()', 'private.telegram_sweep_base()']) {
      const p = await w.db.pg.query<{ a: boolean; b: boolean }>(
        `select has_function_privilege('authenticated', '${fn}', 'execute') as a, has_function_privilege('anon', '${fn}', 'execute') as b`,
      );
      expect(p.rows[0]).toEqual({ a: false, b: false });
    }
    const s = await w.db.pg.query<{ s: boolean }>(
      "select has_function_privilege('service_role', 'public.telegram_sweep()', 'execute') as s",
    );
    expect(s.rows[0]!.s).toBe(true);
  });
});
