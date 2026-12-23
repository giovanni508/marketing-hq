import { DEMO_USER_IDS, PILOT_CLIENT_ID, WORKSPACE_IDS } from '@hq/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { HistoryPage } from '../src/lib/cronologia.ts';
import { createRuntime, type Runtime } from './runtime.ts';
import { BackendService } from './service.ts';

/** Cronologia delle cose fatte (decisione 581), letta dal database vero con i permessi della persona. */

const WS = WORKSPACE_IDS.salesProcess;
let rt: Runtime;
let ospite: BackendService;
const read = (q?: unknown) => ospite.call('listHistory', q ? [WS, q] : [WS]) as Promise<HistoryPage>;

beforeAll(async () => {
  rt = await createRuntime({ dataDir: null, driveDir: null, stateFile: null, llmDelayMs: 0, pollMs: 20 });
  ospite = new BackendService(rt, DEMO_USER_IDS.ospite);
  await rt.root.db.pg.query('delete from public.activity_feed');
  // 70 righe nate nello stesso istante (una sola transazione) e una partenza, che non si deve vedere
  await rt.root.db.pg.query(
    `insert into public.activity_feed (workspace_id, client_id, actor_type, type, summary, created_at)
     select $1, case when n <= 5 then $2::uuid end, 'system', 'draft.created', 'Riga ' || n, now()
     from generate_series(1, 70) n`,
    [WS, PILOT_CLIENT_ID],
  );
  await rt.root.db.pg.query(
    `insert into public.activity_feed (workspace_id, actor_type, type, summary)
     values ($1, 'system', 'run.started', 'Partenza')`,
    [WS],
  );
}, 60_000);
afterAll(async () => {
  await rt.close();
});

describe('listHistory', () => {
  it('anche chi guarda soltanto la legge; sfogliando si vedono tutte, una volta sola', async () => {
    const seen: string[] = [];
    let before: HistoryPage['next'] = null;
    for (let i = 0; i < 10; i++) {
      const p: HistoryPage = await read({ before });
      seen.push(...p.items.map((x) => x.text));
      before = p.next;
      if (!before) break;
    }
    expect(seen).toHaveLength(70);
    expect(new Set(seen).size).toBe(70);
    expect(seen).not.toContain('Partenza');
  });

  it('un cliente solo, con nome e collegamento alla sua scheda', async () => {
    const p = await read({ clientId: PILOT_CLIENT_ID });
    expect(p.items).toHaveLength(5);
    expect(p.next).toBeNull();
    expect(p.items[0]?.clientName).toBeTruthy();
    expect(p.items[0]?.href).toMatch(/^\/clienti\//);
  });

  it('un punto di partenza malformato è un errore chiaro, non arriva al database', async () => {
    await expect(read({ before: { at: 'ieri', id: 'x' } })).rejects.toMatchObject({ code: 'invalid' });
  });
});
