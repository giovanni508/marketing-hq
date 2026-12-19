import {
  ApprovedActionExecutor,
  confirmPublicationOutcome,
  createPublishHandler,
  FakeMetaAdsPort,
  type Job,
  type JobHandlerContext,
  JobQueue,
  JobSkipped,
  type MetaAdsPort,
  type PublisherDeps,
  PublishRejectedError,
  resumeExpiredPublications,
  resumePostPublication,
  SocialFlowError,
  schedulePlanPublications,
} from '@hq/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CLIENT, createWorld, DEVICE, U, type World, WS } from './world.ts';

/**
 * Pubblicazione dei post programmati con le porte finte: nessuna chiamata reale a Meta. Le fixture di prova hanno
 * Tony Stark con l'azione `pubblica-post` (operation meta-ads.publishPost): lo stesso schema di Wanda Maximoff.
 */
let w: World;
beforeAll(async () => {
  w = await createWorld();
  await w.root.db.pg.query(
    `insert into client_accounts (workspace_id, client_id, service, kind, external_id, label)
     values ($1, $2, 'meta-ads', 'page', 'page_demo_001', 'Pagina Facebook demo')`,
    [WS, CLIENT],
  );
});
afterAll(async () => {
  await w.close();
});

const AGENT = { agentSlug: 'tony-stark', actionId: 'pubblica-post' };
let periodN = 0;
/** Periodo "AAAA-MM" mai usato prima (il vincolo accetta solo mesi veri). */
const nextPeriod = () => {
  const n = periodN++;
  return `${2030 + Math.floor(n / 12)}-${String((n % 12) + 1).padStart(2, '0')}`;
};

/** Piano portato fino ai contenuti approvati dal Capo (cliente compreso), con voci Facebook e Instagram. */
async function approvedPlan(
  items?: Array<{ ref: string; date: string; time?: string; channels: Array<'facebook' | 'instagram'> }>,
) {
  const period = nextPeriod();
  const plan = await w.operatore.social.createPlan({ workspaceId: WS, clientId: CLIENT, period });
  await w.operatore.social.addVersion({
    workspaceId: WS,
    planId: plan.id,
    items: (
      items ?? [
        { ref: 'p1', date: '2028-02-10', time: '10:00', channels: ['facebook'] },
        { ref: 'p2', date: '2028-02-12', channels: ['facebook', 'instagram'] },
        { ref: 'p3', date: '2028-02-14', channels: ['instagram'] },
      ]
    ).map((i) => ({
      ...i,
      format: 'post' as const,
      theme: `Tema ${i.ref}`,
      copy: `Testo del post ${i.ref}`,
      visualBrief: '',
    })),
    clientFeedback: null,
    createdByAgent: 'wanda-maximoff',
    createdBy: U.operatore,
  });
  await w.operatore.social.transition(plan.id, 'internal_review');
  await w.manager.social.transition(plan.id, 'internal_approved');
  await w.operatore.social.transition(plan.id, 'client_review');
  await w.manager.social.transition(plan.id, 'client_approved');
  await w.manager.social.transition(plan.id, 'production');
  await w.operatore.social.transition(plan.id, 'content_review');
  await w.capo.social.transition(plan.id, 'content_approved');
  return plan.id;
}

const enqueueVia =
  (store = w.capo) =>
  (input: Parameters<typeof store.jobs.enqueue>[0]) =>
    new JobQueue({ jobs: store.jobs }).enqueue(input);

const deps = (meta: MetaAdsPort, now: Date, store = w.operatore): PublisherDeps => ({
  store,
  agents: w.registry,
  bus: w.bus,
  meta,
  now: () => now,
  ...AGENT,
});
const ctx = (): JobHandlerContext => ({
  workspaceId: WS,
  deviceId: DEVICE.operatore,
  userId: U.operatore,
  signal: new AbortController().signal,
});
const schedule = (planId: string) =>
  schedulePlanPublications(
    { ...deps(new FakeMetaAdsPort(), new Date(), w.capo), enqueue: enqueueVia() },
    planId,
  );
const run = (d: PublisherDeps, job: Job | null) => {
  if (!job) throw new Error('job mancante');
  return createPublishHandler(d)(job, ctx());
};
/** Ids di Meta unici tra i test (il vincolo `unique (channel, external_id)` è globale). */
const suffixed = (inner: FakeMetaAdsPort, tag: string): MetaAdsPort =>
  Object.assign(Object.create(inner), {
    publishPost: async (input: Parameters<MetaAdsPort['publishPost']>[0]) => {
      const r = await inner.publishPost(input);
      return { externalId: `${r.externalId}_${tag}`, url: `${r.url}?${tag}` };
    },
  });
const ON = new Date('2028-02-10T10:00:00+01:00');
const feed = async (type: string) =>
  (await w.capo.collaboration.listActivity(WS, { limit: 100 })).filter((a) => a.type === type);

describe('programmazione dei post dal piano approvato', () => {
  it('solo Facebook: post, bozza approvata dal Capo e job alla data e ora del piano; richiamabile senza doppioni', async () => {
    const planId = await approvedPlan();
    const scheduled = await schedule(planId);
    expect(scheduled.map((s) => s.post.itemRef)).toEqual(['p1', 'p2']); // p3 è solo Instagram
    const p1 = scheduled[0]!;
    // 10:00 a Roma a febbraio = 09:00 UTC; senza orario, le 10:00
    expect(p1.post.scheduledAt).toBe('2028-02-10T09:00:00.000Z');
    expect(scheduled[1]!.post.scheduledAt).toBe('2028-02-12T09:00:00.000Z');
    expect(p1.post).toMatchObject({
      status: 'scheduled',
      channel: 'facebook',
      approvedBy: U.giovanni,
      caption: 'Testo del post p1',
    });
    expect(p1.draft).toMatchObject({ status: 'approved', isPublication: true, decidedBy: U.giovanni });
    expect(p1.job).toMatchObject({ kind: 'publish', status: 'queued', runAt: '2028-02-10T09:00:00.000Z' });
    expect(p1.draft.payload).toMatchObject({
      channel: 'facebook',
      pageOrIgId: 'page_demo_001',
      postId: p1.post.id,
    });
    const again = await schedule(planId);
    expect(again.map((s) => s.draft.id)).toEqual(scheduled.map((s) => s.draft.id));
    expect(again.every((s) => s.job === null)).toBe(true); // stessa chiave: nessun job doppio
    expect(await w.capo.social.listPosts(planId)).toHaveLength(2);
  });

  it('un piano non approvato dal Capo non programma nulla', async () => {
    const period = nextPeriod();
    const plan = await w.operatore.social.createPlan({ workspaceId: WS, clientId: CLIENT, period });
    const err = await schedule(plan.id).catch((e) => e);
    expect(err).toBeInstanceOf(SocialFlowError);
    expect(err.message).toMatch(/content_approved/);
  });
});

describe('job di pubblicazione', () => {
  it('pubblica una volta sola: post registrato con link, data e approvatore; piano "published" a fine lavoro', async () => {
    const planId = await approvedPlan();
    const [a, b] = await schedule(planId);
    const meta = new FakeMetaAdsPort();
    expect(await run(deps(meta, ON), a!.job)).toMatchObject({ esito: 'pubblicato' });
    const posted = (await w.capo.social.listPosts(planId)).find((p) => p.id === a!.post.id);
    expect(posted).toMatchObject({
      status: 'published',
      approvedBy: U.giovanni,
      externalId: 'sim_facebook_0001',
      publishedUrl: 'https://example.com/simulato/facebook/1',
    });
    expect(posted?.publishedAt).toBeTruthy();
    expect(await w.capo.drafts.get(a!.draft.id)).toMatchObject({ status: 'executed' });
    expect((await w.capo.social.listPosts(planId)).length).toBe(2);
    expect(await w.capo.socialReader.getPlan(planId)).toMatchObject({ status: 'publishing' });
    // richiamato (retry del job, secondo computer): niente doppione
    expect(await run(deps(meta, ON), a!.job)).toMatchObject({ esito: 'già pubblicato' });
    expect(meta.calls.filter((c) => c.method === 'publishPost')).toHaveLength(1);
    // ultimo post: il piano è pubblicato
    await run(deps(meta, new Date('2028-02-12T10:00:00+01:00')), b!.job);
    expect(await w.capo.socialReader.getPlan(planId)).toMatchObject({ status: 'published' });
    expect((await feed('social.published')).length).toBeGreaterThanOrEqual(2);
  });

  it('prima della data e ora del piano non pubblica', async () => {
    const planId = await approvedPlan();
    const [a] = await schedule(planId);
    const meta = new FakeMetaAdsPort();
    await expect(run(deps(meta, new Date('2028-02-10T08:00:00+01:00')), a!.job)).rejects.toThrow(
      /troppo presto/,
    );
    expect(meta.calls).toHaveLength(0);
    expect(await w.capo.drafts.get(a!.draft.id)).toMatchObject({ status: 'approved', executionAttempts: 0 });
  });

  it('errore certo di Meta: avviso in Caverna e nuovo tentativo senza duplicati', async () => {
    const planId = await approvedPlan();
    const [a] = await schedule(planId);
    const inner = new FakeMetaAdsPort();
    const wrapped = suffixed(inner, 'flaky');
    let first = true;
    const flaky: MetaAdsPort = Object.assign(Object.create(inner), {
      publishPost: async (input: Parameters<MetaAdsPort['publishPost']>[0]) => {
        if (first) {
          first = false;
          throw new PublishRejectedError('(#200) token scaduto');
        }
        return wrapped.publishPost(input);
      },
    });
    await expect(run(deps(flaky, ON), a!.job)).rejects.toThrow();
    expect((await w.capo.social.listPosts(planId)).find((p) => p.id === a!.post.id)).toMatchObject({
      status: 'failed',
      attempts: 1,
    });
    const alerts = (await feed('social.publish_failed')).filter((e) => e.subject?.id === a!.post.id);
    expect(alerts[0]?.summary).toMatch(/non riuscita.*token scaduto/);
    expect(await w.capo.drafts.get(a!.draft.id)).toMatchObject({
      status: 'failed',
      executionUnverifiedAt: null,
    });
    // il job riprova: stessa bozza, stessa chiave
    await run(deps(flaky, ON), a!.job);
    expect(inner.calls.filter((c) => c.method === 'publishPost')).toHaveLength(1);
    expect((await w.capo.social.listPosts(planId)).find((p) => p.id === a!.post.id)).toMatchObject({
      status: 'published',
      lastError: null,
    });
  });

  it('esito ignoto (timeout): da verificare, nessun ritentativo finché il Capo non conferma; poi si chiude senza doppioni', async () => {
    const planId = await approvedPlan();
    const [a] = await schedule(planId);
    const inner = new FakeMetaAdsPort();
    const timeout: MetaAdsPort = Object.assign(Object.create(inner), {
      publishPost: async () => {
        throw new Error('ETIMEDOUT dopo l’invio');
      },
    });
    await expect(run(deps(timeout, ON), a!.job)).rejects.toBeInstanceOf(JobSkipped);
    const d = await w.capo.drafts.get(a!.draft.id);
    expect(d?.executionUnverifiedAt).toBeTruthy();
    expect((await feed('social.publish_unverified')).some((e) => e.subject?.id === a!.post.id)).toBe(true);
    // il job rilanciato non pubblica: il servizio non ha idempotenza
    await expect(run(deps(inner, ON), a!.job)).rejects.toBeInstanceOf(JobSkipped);
    expect(inner.calls).toHaveLength(0);
    // il Capo ha controllato la Pagina: il post non c'è, si può ritentare
    await w.capo.drafts.confirmExecutionOutcome(a!.draft.id, 'not_executed', 'nessun post sulla Pagina');
    await run(deps(suffixed(inner, 'dopoverifica'), ON), a!.job);
    expect(inner.calls.filter((c) => c.method === 'publishPost')).toHaveLength(1);
    expect((await w.capo.social.listPosts(planId)).find((p) => p.id === a!.post.id)?.status).toBe(
      'published',
    );
  });

  it('presa in carico scaduta a metà: un esecutore senza elenco esplicito non ripubblica (Meta non ha idempotenza)', async () => {
    const planId = await approvedPlan();
    const [a] = await schedule(planId);
    // il job ha preso in carico la bozza e il computer si è spento durante la pubblicazione
    expect(await w.operatore.drafts.claimExecution(a!.draft.id, 300, { idempotent: false })).toBeTruthy();
    await w.root.db.pg.query(
      `update drafts set execution_lease_until = now() - interval '1 minute' where id = $1`,
      [a!.draft.id],
    );
    // un altro percorso (es. "esegui ora" dall'app) con un esecutore costruito senza nonIdempotentActions
    let calls = 0;
    const executor = new ApprovedActionExecutor({
      store: w.operatore,
      bus: w.bus,
      agents: w.registry,
      handlers: {
        'tony-stark.pubblica-post': async () => {
          calls++;
          return { result: { externalId: 'doppione' } };
        },
      },
    });
    const err = await executor.execute(a!.draft.id, U.operatore).catch((e) => e);
    expect(err.code).toBe('draft_not_claimed');
    expect(calls).toBe(0);
    expect((await w.capo.drafts.get(a!.draft.id))?.executionUnverifiedAt).toBeTruthy();
  });

  it('Instagram non è pubblicabile dal connettore Meta: il job si chiude senza chiamare nulla', async () => {
    const planId = await approvedPlan([
      { ref: 'ig', date: '2028-02-10', time: '10:00', channels: ['facebook'] },
    ]);
    const [a] = await schedule(planId);
    // post che nel frattempo risulta Instagram (dato modificato a mano)
    await w.root.db.pg.query(`alter table social_posts disable trigger user`);
    await w.root.db.pg.query(`update social_posts set channel = 'instagram' where id = $1`, [a!.post.id]);
    const meta = new FakeMetaAdsPort();
    await expect(run(deps(meta, ON), a!.job)).rejects.toBeInstanceOf(JobSkipped);
    expect(meta.calls).toHaveLength(0);
  });
});

const timeout = (inner: FakeMetaAdsPort): MetaAdsPort =>
  Object.assign(Object.create(inner), {
    publishPost: async () => {
      throw new Error('ETIMEDOUT dopo l’invio');
    },
  });
const resumeDeps = (meta: MetaAdsPort) => ({ ...deps(meta, ON, w.capo), enqueue: enqueueVia() });
const publishCalls = (m: FakeMetaAdsPort) => m.calls.filter((c) => c.method === 'publishPost');

describe('ripresa delle pubblicazioni bloccate (da verificare, needs_device)', () => {
  it('"non eseguita" confermata dal Capo: la pubblicazione si rimette in coda con una chiave nuova e parte una volta sola', async () => {
    const planId = await approvedPlan();
    const [a] = await schedule(planId);
    const inner = new FakeMetaAdsPort();
    await expect(run(deps(timeout(inner), ON), a!.job)).rejects.toBeInstanceOf(JobSkipped);
    // finché il Capo non conferma, niente da riprendere
    const early = await resumePostPublication(resumeDeps(inner), planId, a!.post.id);
    expect(early.outcome).toBe('awaiting_verification');
    expect(early.job).toBeNull();
    const confirmed = await confirmPublicationOutcome(
      resumeDeps(inner),
      planId,
      a!.post.id,
      'not_executed',
      'nessun post sulla Pagina',
    );
    expect(confirmed.outcome).toBe('requeued');
    const job = confirmed.job!;
    expect(job).toMatchObject({ kind: 'publish', status: 'queued' });
    expect(job.id).not.toBe(a!.job!.id);
    expect(job.dedupeKey).not.toBe(a!.job!.dedupeKey);
    // richiamata prima che il job giri: nessun job doppio
    const again = await resumePostPublication(resumeDeps(inner), planId, a!.post.id);
    expect(again).toMatchObject({ outcome: 'already_queued', job: null });
    // il nuovo job pubblica; il vecchio, rilanciato, non ripubblica
    await run(deps(suffixed(inner, 'ripresa1'), ON), job);
    expect(publishCalls(inner)).toHaveLength(1);
    expect((await w.capo.social.listPosts(planId)).find((p) => p.id === a!.post.id)?.status).toBe(
      'published',
    );
    expect(await run(deps(inner, ON), a!.job)).toMatchObject({ esito: 'già pubblicato' });
    expect(publishCalls(inner)).toHaveLength(1);
    // a cose fatte non c'è più niente da riprendere
    expect((await resumePostPublication(resumeDeps(inner), planId, a!.post.id)).outcome).toBe('not_needed');
  });

  it('"eseguita" confermata dal Capo: il post risulta pubblicato con il link, nessun job, nessuna chiamata a Meta', async () => {
    const planId = await approvedPlan();
    const [a] = await schedule(planId);
    const inner = new FakeMetaAdsPort();
    await expect(run(deps(timeout(inner), ON), a!.job)).rejects.toBeInstanceOf(JobSkipped);
    const done = await confirmPublicationOutcome(
      resumeDeps(inner),
      planId,
      a!.post.id,
      'executed',
      'visto sulla Pagina',
      {
        publishedUrl: 'https://facebook.com/pagina/posts/123',
        externalId: 'fb_123_ripresa',
      },
    );
    expect(done.outcome).toBe('published');
    expect(done.job).toBeNull();
    const post = (await w.capo.social.listPosts(planId)).find((p) => p.id === a!.post.id);
    expect(post).toMatchObject({
      status: 'published',
      publishedUrl: 'https://facebook.com/pagina/posts/123',
      externalId: 'fb_123_ripresa',
      approvedBy: U.giovanni,
    });
    expect(post?.publishedAt).toBeTruthy();
    expect(await w.capo.drafts.get(a!.draft.id)).toMatchObject({ status: 'executed' });
    // il job originale, rilanciato, non ripubblica
    expect(await run(deps(inner, ON), a!.job)).toMatchObject({ esito: 'già pubblicato' });
    expect(inner.calls).toHaveLength(0);
  });

  it('job scaduto per needs_device: si riprogramma una sola volta e pubblica una sola volta', async () => {
    const planId = await approvedPlan([
      { ref: 'nd', date: '2028-02-10', time: '10:00', channels: ['facebook'] },
    ]);
    const [a] = await schedule(planId);
    await w.root.db.pg.query(`update job_queue set run_at = now() - interval '30 minutes' where id = $1`, [
      a!.job!.id,
    ]);
    // nessun computer acceso: il job non ha un computer che lo aspetta
    await w.root.db.pg.query(`update devices set last_seen_at = now() - interval '1 day'`);
    const expired = await w.capo.jobs.expireUnclaimed(WS, 900);
    expect(expired.map((j) => j.id)).toContain(a!.job!.id);
    const inner = new FakeMetaAdsPort();
    const first = await resumeExpiredPublications(resumeDeps(inner), expired);
    const mine = first.find((r) => r.postId === a!.post.id)!;
    expect(mine.outcome).toBe('requeued');
    expect(mine.job?.id).not.toBe(a!.job!.id);
    // lo scheduler richiama con la stessa lista: nessun job doppio
    const second = await resumeExpiredPublications(resumeDeps(inner), expired);
    expect(second.find((r) => r.postId === a!.post.id)).toMatchObject({
      outcome: 'already_queued',
      job: null,
    });
    await run(deps(suffixed(inner, 'nd1'), ON), mine.job!);
    expect(publishCalls(inner)).toHaveLength(1);
    expect((await w.capo.social.listPosts(planId))[0]).toMatchObject({ status: 'published' });
    expect(
      (await resumeExpiredPublications(resumeDeps(inner), expired)).find((r) => r.postId === a!.post.id)
        ?.outcome,
    ).toBe('not_needed');
  });

  it('tentativi esauriti: nessun nuovo job, avviso nel feed', async () => {
    const planId = await approvedPlan([
      { ref: 'ex', date: '2028-02-10', time: '10:00', channels: ['facebook'] },
    ]);
    const [a] = await schedule(planId);
    await w.root.db.pg.query(`update drafts set status = 'failed', execution_attempts = 3 where id = $1`, [
      a!.draft.id,
    ]);
    const r = await resumePostPublication(resumeDeps(new FakeMetaAdsPort()), planId, a!.post.id);
    expect(r).toMatchObject({ outcome: 'exhausted', job: null });
    expect(
      (await feed('social.publish_failed')).some(
        (e) => e.subject?.id === a!.post.id && /tentativi/.test(e.summary),
      ),
    ).toBe(true);
  });
});

describe('modifica del piano approvato dopo la programmazione', () => {
  const newVersion = (
    planId: string,
    items: Array<{ ref: string; date: string; time?: string; copy: string }>,
  ) =>
    w.operatore.social.addVersion({
      workspaceId: WS,
      planId,
      items: items.map((i) => ({
        ...i,
        channels: ['facebook' as const],
        format: 'post' as const,
        theme: `Tema ${i.ref}`,
        visualBrief: '',
      })),
      clientFeedback: null,
      createdByAgent: 'wanda-maximoff',
      createdBy: U.operatore,
    });

  it('didascalia cambiata: nuova bozza e nuovo job, la vecchia bozza è superata e il vecchio job non pubblica; mai doppioni', async () => {
    const planId = await approvedPlan([
      { ref: 'c1', date: '2028-02-10', time: '10:00', channels: ['facebook'] },
    ]);
    const [a] = await schedule(planId);
    await newVersion(planId, [{ ref: 'c1', date: '2028-02-10', time: '10:00', copy: 'Didascalia corretta' }]);
    const [b] = await schedule(planId);
    expect(b!.post.id).toBe(a!.post.id);
    expect(b!.post.caption).toBe('Didascalia corretta');
    expect(b!.draft.id).not.toBe(a!.draft.id);
    expect(b!.draft.payload).toMatchObject({ caption: 'Didascalia corretta' });
    expect(b!.job).toBeTruthy();
    expect(b!.job!.id).not.toBe(a!.job!.id);
    // una sola bozza attiva per il post: la vecchia non è più eseguibile da nessuno
    expect(await w.capo.drafts.claimExecution(a!.draft.id)).toBeNull();
    expect(await w.capo.drafts.get(a!.draft.id)).toMatchObject({ status: 'failed', executionAttempts: 3 });
    // richiamata senza modifiche: niente di nuovo
    const same = await schedule(planId);
    expect(same[0]!.draft.id).toBe(b!.draft.id);
    expect(same[0]!.job).toBeNull();
    // il vecchio job non pubblica il testo vecchio; il nuovo sì, una sola volta
    const meta = new FakeMetaAdsPort();
    await expect(run(deps(meta, ON), a!.job)).rejects.toBeInstanceOf(JobSkipped);
    expect(meta.calls).toHaveLength(0);
    await run(deps(suffixed(meta, 'cap1'), ON), b!.job);
    await expect(run(deps(meta, ON), a!.job)).resolves.toMatchObject({ esito: 'già pubblicato' });
    expect(publishCalls(meta)).toHaveLength(1);
    expect(publishCalls(meta)[0]?.input).toMatchObject({ caption: 'Didascalia corretta' });
    expect(await w.capo.social.listPosts(planId)).toHaveLength(1);
  });

  it('orario cambiato (anche più tardi): il post si riprogramma, il vecchio job non pubblica prima del tempo', async () => {
    const planId = await approvedPlan([
      { ref: 't1', date: '2028-02-10', time: '10:00', channels: ['facebook'] },
    ]);
    const [a] = await schedule(planId);
    await newVersion(planId, [{ ref: 't1', date: '2028-02-11', time: '18:30', copy: 'Testo del post t1' }]);
    const [b] = await schedule(planId);
    expect(b!.post.scheduledAt).toBe('2028-02-11T17:30:00.000Z');
    expect(b!.job).toMatchObject({ runAt: '2028-02-11T17:30:00.000Z' });
    expect(b!.draft.id).not.toBe(a!.draft.id);
    const meta = new FakeMetaAdsPort();
    // alla vecchia ora il vecchio job non pubblica
    await expect(run(deps(meta, ON), a!.job)).rejects.toBeInstanceOf(JobSkipped);
    // alla nuova ora pubblica il nuovo
    await run(deps(suffixed(meta, 'ora1'), new Date('2028-02-11T18:30:00+01:00')), b!.job);
    expect(publishCalls(meta)).toHaveLength(1);
    expect((await w.capo.social.listPosts(planId))[0]).toMatchObject({ status: 'published' });
  });

  it('con un esito da verificare in corso la modifica non tocca nulla (si rifà dopo la conferma del Capo)', async () => {
    const planId = await approvedPlan([
      { ref: 'u1', date: '2028-02-10', time: '10:00', channels: ['facebook'] },
    ]);
    const [a] = await schedule(planId);
    const inner = new FakeMetaAdsPort();
    await expect(run(deps(timeout(inner), ON), a!.job)).rejects.toBeInstanceOf(JobSkipped);
    await newVersion(planId, [{ ref: 'u1', date: '2028-02-10', time: '10:00', copy: 'Altro testo' }]);
    const [b] = await schedule(planId);
    expect(b!.draft.id).toBe(a!.draft.id);
    expect(b!.job).toBeNull();
    expect((await w.capo.social.listPosts(planId))[0]?.caption).toBe('Testo del post u1');
    expect((await feed('social.publish_change_blocked')).some((e) => e.subject?.id === a!.post.id)).toBe(
      true,
    );
  });

  /** Bozze di pubblicazione di un post (qualunque stato). */
  const draftsOf = async (postId: string) =>
    (await w.capo.drafts.list(WS, { clientId: CLIENT })).filter(
      (d) => (d.payload as { postId?: string } | null)?.postId === postId,
    );

  it('presa in carico interrotta a metà (Meta forse ha pubblicato): la modifica non crea una seconda bozza', async () => {
    const planId = await approvedPlan([
      { ref: 'x1', date: '2028-02-10', time: '10:00', channels: ['facebook'] },
    ]);
    const [a] = await schedule(planId);
    // il job ha preso in carico la bozza e il computer si è spento durante la pubblicazione
    expect(await w.operatore.drafts.claimExecution(a!.draft.id, 300, { idempotent: false })).toBeTruthy();
    await w.root.db.pg.query(
      `update drafts set execution_lease_until = now() - interval '1 minute' where id = $1`,
      [a!.draft.id],
    );
    await newVersion(planId, [{ ref: 'x1', date: '2028-02-10', time: '10:00', copy: 'Testo nuovo x1' }]);
    const [b] = await schedule(planId);
    expect(b!.draft.id).toBe(a!.draft.id);
    expect(b!.job).toBeNull();
    expect(await draftsOf(a!.post.id)).toHaveLength(1);
    expect((await w.capo.social.listPosts(planId))[0]?.caption).toBe('Testo del post x1');
    expect((await feed('social.publish_change_blocked')).some((e) => e.subject?.id === a!.post.id)).toBe(
      true,
    );
    // la ripresa rimette in coda la bozza attuale, ma il job la trova interrotta: da verificare, nessuna chiamata
    const meta = new FakeMetaAdsPort();
    const resumed = await resumePostPublication(resumeDeps(meta), planId, a!.post.id);
    await expect(run(deps(meta, ON), resumed.job)).rejects.toBeInstanceOf(JobSkipped);
    expect(publishCalls(meta)).toHaveLength(0);
    expect((await w.capo.drafts.get(a!.draft.id))?.executionUnverifiedAt).toBeTruthy();
  });

  it('un job prende la bozza mentre la modifica la sta superando: niente seconda bozza, niente doppione', async () => {
    const planId = await approvedPlan([
      { ref: 'r1', date: '2028-02-10', time: '10:00', channels: ['facebook'] },
    ]);
    const [a] = await schedule(planId);
    await newVersion(planId, [{ ref: 'r1', date: '2028-02-10', time: '10:00', copy: 'Testo nuovo r1' }]);
    // il job vecchio prende in carico la bozza subito prima che la modifica provi a superarla
    let raced = false;
    const racing = new Proxy(w.capo, {
      get(target, prop, recv) {
        const v = Reflect.get(target, prop, recv);
        if (prop !== 'drafts') return v;
        return new Proxy(v as typeof w.capo.drafts, {
          get(dt, dp, dr) {
            const fn = Reflect.get(dt, dp, dr);
            if (dp !== 'claimExecution' || typeof fn !== 'function') return fn;
            return async (...args: Parameters<typeof w.capo.drafts.claimExecution>) => {
              if (!raced) {
                raced = true;
                await w.operatore.drafts.claimExecution(args[0], 300, { idempotent: false });
              }
              return fn.apply(dt, args);
            };
          },
        });
      },
    });
    const [b] = await schedulePlanPublications(
      { ...deps(new FakeMetaAdsPort(), new Date(), racing), enqueue: enqueueVia() },
      planId,
    );
    expect(raced).toBe(true);
    expect(b!.job).toBeNull();
    expect(await draftsOf(a!.post.id)).toHaveLength(1);
    // il post non cambia: il job vecchio, che ha la bozza, è l'unico che può pubblicare
    expect((await w.capo.social.listPosts(planId))[0]?.caption).toBe('Testo del post r1');
  });

  it('conferma del Capo: si chiude la bozza da verificare, non una bozza vecchia esaurita dello stesso post', async () => {
    const planId = await approvedPlan([
      { ref: 'e1', date: '2028-02-10', time: '10:00', channels: ['facebook'] },
    ]);
    const [a] = await schedule(planId);
    // tre errori certi: la prima bozza è esaurita (non superata)
    for (let i = 0; i < 3; i++) {
      const c = await w.operatore.drafts.claimExecution(a!.draft.id, 300, { idempotent: false });
      await w.operatore.drafts.markExecuted(a!.draft.id, {
        ok: false,
        executionResult: { errore: 'rifiutata da Meta' },
        attempt: c!.executionAttempts ?? 0,
      });
    }
    await newVersion(planId, [{ ref: 'e1', date: '2028-02-10', time: '10:00', copy: 'Testo nuovo e1' }]);
    const [b] = await schedule(planId);
    expect(b!.draft.id).not.toBe(a!.draft.id);
    const inner = new FakeMetaAdsPort();
    await expect(run(deps(timeout(inner), ON), b!.job)).rejects.toBeInstanceOf(JobSkipped);
    const r = await confirmPublicationOutcome(
      resumeDeps(inner),
      planId,
      a!.post.id,
      'executed',
      'visto sulla Pagina',
    );
    expect(r).toMatchObject({ outcome: 'published', draftId: b!.draft.id });
    expect((await w.capo.drafts.get(b!.draft.id))?.status).toBe('executed');
    expect(publishCalls(inner)).toHaveLength(0);
  });
});
