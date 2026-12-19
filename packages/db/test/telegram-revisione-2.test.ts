import { hasHiddenChars } from '@hq/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CLIENT, U } from './helpers.ts';
import { createWorld, GROUP, PEOPLE, SP, type World } from './telegram-world.ts';

/** Residui della riverifica (decisione 162, migrazione 20261219002100). */
let w: World;
beforeAll(async () => {
  w = await createWorld();
  await w.linkPerson(U.giovanni, PEOPLE.giovanni);
  await w.linkPerson(U.operatore, PEOPLE.operatore);
  await w.linkGroup();
}, 60_000);
afterAll(async () => {
  await w.close();
});

const dbClean = async (text: string): Promise<boolean> =>
  (await w.db.pg.query<{ ok: boolean }>('select private.telegram_text_is_clean($1) as ok', [text])).rows[0]!
    .ok;

describe('N1/N2: stesso insieme di caratteri vietati nel DB e nel bot', () => {
  it('DB e JS vietano esattamente gli stessi code point (tutti, uno per uno)', async () => {
    const js = new Set<number>();
    for (let cp = 1; cp <= 0x10ffff; cp++) {
      if (cp >= 0xd800 && cp <= 0xdfff) continue;
      if (hasHiddenChars(String.fromCodePoint(cp))) js.add(cp);
    }
    const rows = await w.db.pg.query<{ cp: number }>(
      `select cp from generate_series(1, 1114111) cp
       where cp not between 55296 and 57343 and not private.telegram_text_is_clean(chr(cp))`,
    );
    const db = new Set(rows.rows.map((r) => r.cp));
    const onlyDb = [...db].filter((c) => !js.has(c) && c !== 9 && c !== 10).map((c) => c.toString(16));
    const onlyJs = [...js].filter((c) => !db.has(c)).map((c) => c.toString(16));
    expect({ onlyDb, onlyJs }).toEqual({ onlyDb: [], onlyJs: [] });
    // i casi della riverifica sono nell'insieme
    for (const cp of [
      0x600, 0x605, 0x890, 0x891, 0x8e2, 0x110bd, 0x110cd, 0x13430, 0x1343f, 0x1bca0, 0x1bca3, 0x1d173,
      0x1d17a, 0xfe00, 0xfe0d, 0xe0100, 0xe01ef, 0x200d,
    ])
      expect(js.has(cp), cp.toString(16)).toBe(true);
  }, 120_000);

  it('selettori di variante: uno solo FE0E/FE0F dopo un’emoji passa; di fila o FE00–FE0D no (anche in sequenza)', async () => {
    const cases: Array<[string, boolean]> = [
      ['ok 👍\uFE0F fatto', true],
      ['testo \u2764\uFE0E', true],
      ['👍\uFE0F\uFE0F', false],
      ['👍\uFE0E\uFE0F', false],
      ['a\uFE0F b \uFE0F', true],
      ['x\uFE00', false],
      ['x\uFE0D', false],
      ['x\u{E0100}', false],
      ['x\u{E01EF}', false],
      ['👨\u200D👩\u200D👧', false], // ZWJ resta vietato anche tra due emoji (decisione 162)
      ['normale, con accenti: caffè perché', true],
    ];
    for (const [text, clean] of cases) {
      expect(await dbClean(text), `DB ${JSON.stringify(text)}`).toBe(clean);
      expect(!hasHiddenChars(text), `JS ${JSON.stringify(text)}`).toBe(clean);
    }
  });

  it('il bot rifiuta subito un testo con selettori nascosti (nessuna proposta che muore in silenzio)', async () => {
    const before = (await w.db.pg.query('select 1 from public.telegram_order_proposals')).rows.length;
    for (const t of ['x\uFE05\uFE0A', '\u0600fai X', 'ok\u{E0100}']) {
      const out = await w.bot.handleUpdate(
        w.updates.message({ chat: GROUP, from: PEOPLE.operatore, text: `/ordine ${t}` }),
      );
      expect(out).toMatchObject({ what: 'order_invalid_text' });
    }
    expect((await w.db.pg.query('select 1 from public.telegram_order_proposals')).rows.length).toBe(before);
  });
});

describe('N5: lanci non recuperabili nello sweep', () => {
  const mk = async (n: number) => {
    const r = await w.botStore.proposals.create({
      place: { chatId: GROUP.id, messageThreadId: null },
      telegramUserId: PEOPLE.operatore.id,
      sourceMessageId: 7000 + n,
      source: 'text',
      text: `ordine ${n}`,
    });
    const id = r.proposal!.id;
    await w.db.pg.query(
      `update public.telegram_order_proposals set status = 'launching', confirmed_by = $2, updated_at = now() - interval '5 minutes' where id = $1`,
      [id, U.giovanni],
    );
    const token = (await w.tokens('order_go', id))[0]!;
    const job = await w.db.pg.query<{ id: string }>(
      `insert into public.job_queue (workspace_id, client_id, kind, source, payload, dedupe_key, created_by)
       values ($1, $2, 'agent_run', 'manual', '{}', $3, $4) returning id`,
      [SP, CLIENT, `telegram:order:${token}`, U.giovanni],
    );
    return { id, jobId: job.rows[0]!.id };
  };

  it('il job esiste e gira ma il recupero fallisce: "lanciata", mai "rimanda l’ordine"; e se fallisce anche il gestore, la riga si salta', async () => {
    const a = await mk(1); // il recupero normale fallisce, il gestore riesce
    const b = await mk(2); // fallisce tutto per questa riga
    const c = await mk(3); // riga sana: si recupera
    await w.db.pg.exec(`
      create function public.test_boom() returns trigger language plpgsql as $$
      begin
        if new.status = 'launched' and (new.id = '${a.id}' and new.failure_reason is null or new.id = '${b.id}') then
          raise exception 'guasto di prova';
        end if;
        return new;
      end $$;
      create trigger test_boom before update on public.telegram_order_proposals
        for each row execute function public.test_boom();`);
    try {
      const out = await w.botStore.sweep();
      expect(out.recoveredLaunches).toBe(1); // solo la riga sana
    } finally {
      await w.db.pg.exec(
        'drop trigger test_boom on public.telegram_order_proposals; drop function public.test_boom();',
      );
    }
    const get = async (id: string) =>
      (
        await w.db.pg.query<{ status: string; job_id: string | null; failure_reason: string | null }>(
          'select status, job_id, failure_reason from public.telegram_order_proposals where id = $1',
          [id],
        )
      ).rows[0]!;
    expect(await get(a.id)).toMatchObject({ status: 'launched', job_id: a.jobId });
    expect((await get(a.id)).failure_reason).toMatch(/guardalo in Live/);
    expect((await get(a.id)).failure_reason).not.toMatch(/rimanda/);
    expect((await get(b.id)).status).toBe('launching'); // saltata, non bloccata né rilanciata
    expect(await get(c.id)).toMatchObject({ status: 'launched', job_id: c.jobId });
    // un solo job per ordine: nessun doppio lancio
    const n = await w.db.pg.query<{ n: number }>(
      `select count(*)::int as n from public.job_queue where dedupe_key like 'telegram:order:%'`,
    );
    expect(n.rows[0]!.n).toBe(3);
  });
});
