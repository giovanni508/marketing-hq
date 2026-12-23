import {
  ChatNarrator,
  ChatReplier,
  ChatService,
  claudeLimitText,
  createRunnerHandler,
  FakeExecutor,
  JobQueue,
  makeEvent,
  PersonReplier,
  Runner,
  renderHqOutput,
  Worker,
} from '@hq/core';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { PgGateway, type PgliteDataStore } from '../src/pglite.ts';
import { createPersonRepliesRepository } from '../src/store/chat-person-replies.ts';
import { CLIENT, createWorld, DEVICE, errorOf, U, type World, WS } from './world.ts';

/** Pausa quando finisce il limite di Claude (decisione 553): coda, computer, feed e chat sul database vero. */

let w: World;
beforeAll(async () => {
  w = await createWorld();
  await w.capo.clients.setAgentEnabled(CLIENT, 'clark-kent', true);
});
afterAll(async () => {
  await w.close();
});
beforeEach(async () => {
  await sql(`update job_queue set status = 'cancelled' where status in ('queued','claimed','running')`);
  await sql(`update devices set paused_until = null, last_seen_at = now()`);
  await sql(`delete from activity_feed where type = 'device.paused'`);
});

const sql = async <T>(q: string, p: unknown[] = []): Promise<T[]> =>
  (await w.root.db.pg.query(q, p)).rows as T[];
const inMinutes = (n: number) => new Date(Date.now() + n * 60_000).toISOString();
const queueOf = (store: PgliteDataStore) => new JobQueue({ jobs: store.jobs });

const enqueue = (extra: Record<string, unknown> = {}) =>
  queueOf(w.operatore).enqueue({
    workspaceId: WS,
    kind: 'agent_run',
    source: 'system',
    clientId: CLIENT,
    agentSlug: 'clark-kent',
    requiredCapabilities: ['claude'],
    ...extra,
  });
const claim = (store: PgliteDataStore, device: string, caps = ['claude', 'media']) =>
  queueOf(store).claimNext(device, caps);
const pausedFeed = () =>
  sql<{ summary: string }>(`select summary from activity_feed where type = 'device.paused'`);

describe('il lavoro torna in coda', () => {
  it('non perde il tentativo, resta pronto per un altro computer e questo non lo riprende', async () => {
    const job = await enqueue({ maxAttempts: 1 });
    await claim(w.operatore, DEVICE.operatore);
    const back = await queueOf(w.operatore).postpone(job!.id, DEVICE.operatore, {
      reason: 'È finito il limite di Claude: riprende alle 15:00.',
      until: inMinutes(90),
      pauseDevice: true,
    });
    expect(back).toMatchObject({ status: 'queued', attempts: 0, claimedBy: null, runId: null });
    expect(back.lastError).toContain('limite di Claude');
    expect(await claim(w.operatore, DEVICE.operatore)).toBeNull();
    // il computer del Manager ha il suo account: lo prende subito
    expect((await claim(w.manager, DEVICE.socio))?.id).toBe(job!.id);
  });

  it("alla ripresa lo rifà lui, e con «Riprova adesso» anche prima dell'ora", async () => {
    const job = await enqueue();
    await claim(w.operatore, DEVICE.operatore);
    await queueOf(w.operatore).postpone(job!.id, DEVICE.operatore, {
      reason: 'x',
      until: inMinutes(90),
      pauseDevice: true,
    });
    const device = await w.operatore.collaboration.pauseDevice(DEVICE.operatore, null);
    expect(device.pausedUntil).toBeNull();
    expect((await claim(w.operatore, DEVICE.operatore))?.id).toBe(job!.id);
    await sql(`update devices set paused_until = now() - interval '1 second' where id = $1`, [
      DEVICE.operatore,
    ]);
    const next = await enqueue();
    expect((await claim(w.operatore, DEVICE.operatore))?.id).toBe(next!.id);
  });

  it('limite di un modello solo: aspetta il lavoro, non il computer', async () => {
    const job = await enqueue();
    await claim(w.operatore, DEVICE.operatore);
    const until = inMinutes(60);
    const back = await queueOf(w.operatore).postpone(job!.id, DEVICE.operatore, {
      reason: 'x',
      until,
      pauseDevice: false,
    });
    expect(Math.abs(Date.parse(back.runAt) - Date.parse(until))).toBeLessThan(2000);
    expect(await pausedFeed()).toEqual([]);
    const other = await enqueue();
    expect((await claim(w.operatore, DEVICE.operatore))?.id).toBe(other!.id);
  });

  it('solo il computer che lo ha in carico può rimandarlo', async () => {
    const job = await enqueue();
    await claim(w.operatore, DEVICE.operatore);
    const input = { reason: 'x', until: inMinutes(5), pauseDevice: true };
    expect(await errorOf(queueOf(w.manager).postpone(job!.id, DEVICE.socio, input))).toMatch(
      /non è in carico/,
    );
    expect(await errorOf(queueOf(w.manager).postpone(job!.id, DEVICE.operatore, input))).toMatch(
      /altra persona/,
    );
    await queueOf(w.operatore).complete(job!.id, DEVICE.operatore);
    expect(await errorOf(queueOf(w.operatore).postpone(job!.id, DEVICE.operatore, input))).toMatch(
      /non è in carico/,
    );
  });
});

describe('il computer in pausa', () => {
  it('fa ancora ciò che non usa il limite: immagini, controlli, cambio di account, finestra di Claude Code', async () => {
    await w.operatore.collaboration.pauseDevice(DEVICE.operatore, inMinutes(90));
    await enqueue({ priority: 100 });
    const media = await enqueue({ requiredCapabilities: ['media'] });
    expect((await claim(w.operatore, DEVICE.operatore))?.id).toBe(media!.id);
    expect(await claim(w.operatore, DEVICE.operatore)).toBeNull();
    await sql(`update job_queue set kind = 'claude_code_session' where status = 'queued'`);
    expect((await claim(w.operatore, DEVICE.operatore))?.kind).toBe('claude_code_session');
  });

  it("l'ora detta da un orologio sbagliato resta tra un minuto e otto giorni", async () => {
    const minutes = async (until: string) => {
      const d = await w.operatore.collaboration.pauseDevice(DEVICE.operatore, until);
      return Math.round((Date.parse(d.pausedUntil as string) - Date.now()) / 60_000);
    };
    expect(await minutes(inMinutes(-600))).toBe(1);
    expect(await minutes(inMinutes(60 * 24 * 90))).toBe(8 * 24 * 60);
  });

  it('il feed lo dice una volta, quando comincia', async () => {
    const pause = (n: number) => w.operatore.collaboration.pauseDevice(DEVICE.operatore, inMinutes(n));
    await pause(90);
    await pause(95);
    const rows = await pausedFeed();
    expect(rows).toHaveLength(1);
    expect(rows[0]?.summary).toMatch(
      /^È finito il limite di Claude sul computer .+: i lavori riprendono da soli (il \d\d\/\d\d )?alle \d\d:\d\d\.$/,
    );
    await w.operatore.collaboration.pauseDevice(DEVICE.operatore, null);
    await pause(90);
    expect(await pausedFeed()).toHaveLength(2);
  });

  it('la pausa la tocca solo il proprietario; chi non è entrato non chiama niente', async () => {
    for (const store of [w.capo, w.manager, w.viewer])
      expect(await errorOf(store.collaboration.pauseDevice(DEVICE.operatore, inMinutes(5)))).toMatch(
        /altra persona/,
      );
    const [r] = await sql<Record<string, boolean>>(
      `select has_function_privilege('anon', 'public.pause_device(uuid, timestamptz)', 'execute') as pausa,
              has_function_privilege('anon', 'public.postpone_job(uuid, uuid, text, timestamptz, boolean)', 'execute') as rimanda,
              has_function_privilege('authenticated', 'private.set_device_pause(uuid, timestamptz)', 'execute') as interna`,
    );
    expect(r).toEqual({ pausa: false, rimanda: false, interna: false });
  });

  it('se è il preferito, i lavori a orario li prende un altro', async () => {
    await sql('update workspace_settings set preferred_device_id = $1 where workspace_id = $2', [
      DEVICE.pcUfficio,
      WS,
    ]);
    await sql(`update devices set capabilities = '{claude}' where id = $1`, [DEVICE.pcUfficio]);
    const job = await enqueue({ source: 'schedule' });
    expect(await claim(w.manager, DEVICE.socio)).toBeNull();
    await w.capo.collaboration.pauseDevice(DEVICE.pcUfficio, inMinutes(90));
    expect((await claim(w.manager, DEVICE.socio))?.id).toBe(job!.id);
    await sql('update workspace_settings set preferred_device_id = null where workspace_id = $1', [WS]);
  });

  it("chi spegne il computer nell'attesa non perde il lavoro; passata la ripresa vale la regola di sempre", async () => {
    const job = await enqueue();
    await sql(
      `update job_queue set created_at = now() - interval '2 hours', run_at = now() - interval '2 hours' where id = $1`,
      [job!.id],
    );
    await sql(
      `update devices set last_seen_at = now() - interval '1 hour', capabilities = '{claude}',
         paused_until = case when id = $1 then now() + interval '1 hour' end`,
      [DEVICE.operatore],
    );
    const status = async () =>
      (await sql<{ status: string }>('select status from job_queue where id = $1', [job!.id]))[0]?.status;
    await w.operatore.jobs.expireUnclaimed(WS, 900);
    expect(await status()).toBe('queued');
    await sql(`update devices set paused_until = now() - interval '20 minutes' where id = $1`, [
      DEVICE.operatore,
    ]);
    await w.operatore.jobs.expireUnclaimed(WS, 900);
    expect(await status()).toBe('failed');
  });
});

/** Claude finto con il limite finito, come lo racconta `parseStreamLine`. */
function limited(until: string): FakeExecutor {
  const executor = new FakeExecutor(() => 'mai letto');
  const run = executor.run.bind(executor);
  const limit = { until, allModels: true };
  executor.run = async function* (request, signal) {
    for await (const ev of run(request, signal))
      yield ev.type === 'result'
        ? { ...ev, isError: true, text: claudeLimitText(limit, new Date()), limit }
        : ev;
  };
  return executor;
}

describe('una run fermata dal limite, da cima a fondo', () => {
  const runnerWith = (executor: FakeExecutor) =>
    new Runner({ store: w.operatore, executor, drive: w.drive, bus: w.bus, agents: w.registry });
  const workerWith = (executor: FakeExecutor) =>
    new Worker({
      queue: queueOf(w.operatore),
      workspaceId: WS,
      deviceId: DEVICE.operatore,
      userId: U.operatore,
      capabilities: () => ['claude', 'ghl'],
      handlers: { agent_run: createRunnerHandler(runnerWith(executor)) },
    });
  const jobRow = async (id: string) =>
    (
      await sql<{ status: string; attempts: number; run_id: string | null }>(
        'select status, attempts, run_id from job_queue where id = $1',
        [id],
      )
    )[0];

  it('rimandata, detta in chat senza allarme, e rifatta alla ripresa', async () => {
    const job = await enqueue({ maxAttempts: 1 });
    await workerWith(limited(inMinutes(90))).tick();
    expect(await jobRow(job!.id)).toEqual({ status: 'queued', attempts: 0, run_id: null });
    const [run] = await w.operatore.runs.list(WS, { limit: 1 });
    expect(run?.status).toBe('failed');
    expect(run?.error).toMatch(/^È finito il limite di Claude: riprende .+\. Il lavoro riparte da solo\.$/);

    const chat = new ChatService({ store: w.operatore });
    const told = await new ChatNarrator({ store: w.operatore, chat }).handle(
      makeEvent(
        'run.failed',
        WS,
        { type: 'system' },
        { runId: run!.id, agentSlug: 'clark-kent', clientId: CLIENT, error: 'altro' },
      ),
    );
    expect(told?.status === 'posted' && told.message).toMatchObject({ kind: 'status' });
    expect(told?.status === 'posted' && told.message.text).toMatch(
      /^Nilo si ferma: è finito il limite di Claude, riprende .+\. Poi il lavoro riparte da solo\.$/,
    );

    // in pausa: il giro dopo non parte niente
    const idle = new FakeExecutor(() => 'mai chiamato');
    await workerWith(idle).tick();
    expect(idle.calls).toHaveLength(0);

    await w.operatore.collaboration.pauseDevice(DEVICE.operatore, null);
    const ok = renderHqOutput({
      schema: 'hq-output/1',
      agent: 'clark-kent',
      automationId: null,
      status: 'nothing_to_do',
      summary: 'Nessuna recensione nuova',
    });
    await workerWith(new FakeExecutor(() => ok)).tick();
    expect(await jobRow(job!.id)).toMatchObject({ status: 'succeeded', attempts: 1 });
  });

  it('lanciata senza coda: la frase non promette una ripresa', async () => {
    const r = await runnerWith(limited(inMinutes(90))).launch({
      workspaceId: WS,
      agentSlug: 'clark-kent',
      clientId: CLIENT,
      automationId: null,
      launchedBy: U.operatore,
      deviceId: DEVICE.operatore,
    });
    expect(r).toMatchObject({ outcome: 'failed', limit: { allModels: true } });
    expect(r.run.error).not.toContain('riparte da solo');
  });

  it('chi scrive in chat lo viene a sapere, una volta sola', async () => {
    await sql('delete from chat_reply_claims');
    const chat = new ChatService({ store: w.capo, bus: w.bus });
    const executor = limited(inMinutes(90));
    const replier = new ChatReplier({ chat, store: w.capo, executor, agents: w.registry });
    const person = new PersonReplier({
      userId: U.giovanni,
      repo: createPersonRepliesRepository(new PgGateway(w.root.db, U.giovanni)),
      replier,
      store: w.capo,
      agents: w.registry,
      executor,
      headStartMs: 0,
    });
    for (const text of ['ciao, come va?', 'ci siete?'])
      await person.handle(await chat.post({ workspaceId: WS, channel: 'squadra', text }));
    const said = (await w.capo.chat.list(WS, 'squadra', { limit: 50 })).filter((m) =>
      m.text.includes('limite di Claude'),
    );
    expect(said).toHaveLength(1);
    expect(said[0]).toMatchObject({ kind: 'status' });
    expect(said[0]?.text).toMatch(/Fino ad allora la squadra non può rispondere\.$/);
  });
});
