import {
  AgentLauncher,
  ChatMessageRejected,
  ChatNarrator,
  ChatService,
  chatChannelKey,
  FakeExecutor,
  type FakeReply,
  type HqEvent,
  makeEvent,
  Runner,
  renderHqOutput,
} from '@hq/core';
import { driveOutputWriter } from '@hq/drive';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CLIENT, createWorld, DEVICE, errorOf, U, type World, WS } from './world.ts';

let w: World;
beforeAll(async () => {
  w = await createWorld();
  await w.capo.clients.setAgentEnabled(CLIENT, 'clark-kent', true);
  await w.capo.clients.setAgentEnabled(CLIENT, 'tony-stark', true);
});
afterAll(async () => {
  await w.close();
});

const CANALE = chatChannelKey(CLIENT);
const REVIEW =
  'Pessima esperienza: per la disdetta mi hanno fatto aspettare tre settimane e nessuno rispondeva al telefono.';
const GOOD = JSON.stringify({
  scores: { 'tono-brand': 5, empatia: 4.8, italiano: 4.9 },
  issues: [],
  summary: 'ottima',
});
const MEH = JSON.stringify({
  scores: { 'tono-brand': 4.4, empatia: 5, italiano: 5 },
  issues: ['tono troppo formale'],
  summary: 'accettabile',
});

const delivery = (chat: unknown[]) =>
  renderHqOutput({
    schema: 'hq-output/1',
    agent: 'clark-kent',
    automationId: 'clark-kent.risposta-recensioni',
    status: 'ok',
    summary: '1 risposta pronta',
    drafts: [
      {
        actionId: 'rispondi-recensione',
        level: 'action',
        isPublication: true,
        title: 'Risposta alla recensione 2★',
        rationale: 'Recensione negativa sui tempi di disdetta',
        payload: { reviewId: 'rev_009', testo: 'Ciao, ci scusiamo per l’attesa: ti scriviamo in privato.' },
      },
    ],
    selfAssessment: {
      attempt: 1,
      scores: { 'tono-brand': 4.8, empatia: 4.8, italiano: 4.9 },
      weakest: null,
      notes: '',
    },
    chat: chat as never,
  });

const textsOf = async (channel = CANALE) =>
  (await w.capo.chat.list(WS, channel, { limit: 200 })).map((m) => m.text);

describe('ChatService: persone e menzioni', () => {
  it('@Kai crea un messaggio con la menzione e una proposta di lavoro, senza lanciare nulla', async () => {
    const chat = new ChatService({ store: w.manager, bus: w.bus });
    w.events.length = 0;
    const jobsBefore = await w.root.db.pg.query<{ n: number }>(
      'select count(*)::int as n from public.job_queue',
    );
    const m = await chat.post({
      workspaceId: WS,
      channel: CANALE,
      text: '@Kai prepara 3 varianti per i corsi serali, ne parliamo con @Giovanni',
    });
    expect(m).toMatchObject({
      kind: 'human',
      author: { type: 'person', userId: U.socio },
      authorName: 'Socio Demo',
      mentions: [
        { type: 'agent', agentSlug: 'tony-stark', label: '@Kai' },
        { type: 'person', userId: U.giovanni, label: '@Giovanni' },
      ],
      proposals: [
        {
          agentSlug: 'tony-stark',
          clientId: CLIENT,
          text: 'prepara 3 varianti per i corsi serali, ne parliamo con @Giovanni',
        },
      ],
    });
    const jobsAfter = await w.root.db.pg.query<{ n: number }>(
      'select count(*)::int as n from public.job_queue',
    );
    expect(jobsAfter.rows[0]?.n).toBe(jobsBefore.rows[0]?.n);
    expect(w.events.map((e) => e.type)).toEqual(['chat.message_posted']);
    // Giovanni vede una menzione tra i non letti
    const unread = (await new ChatService({ store: w.capo }).unreadCounts(WS)).find(
      (u) => u.channel === CANALE,
    );
    expect(unread?.mentions).toBeGreaterThanOrEqual(1);
  });

  it('un Viewer non scrive; un testo vuoto dopo la ripulitura è rifiutato', async () => {
    expect(
      await errorOf(
        new ChatService({ store: w.viewer }).post({ workspaceId: WS, channel: 'squadra', text: 'ciao' }),
      ),
    ).toMatch(/row-level security/);
    const err = await new ChatService({ store: w.manager })
      .post({ workspaceId: WS, channel: 'squadra', text: '<div></div>' })
      .catch((e) => e);
    expect(err).toBeInstanceOf(ChatMessageRejected);
  });

  it('canali: #squadra e uno per cliente', async () => {
    const channels = await new ChatService({ store: w.viewer }).channels(WS);
    expect(channels[0]).toMatchObject({ key: 'squadra', label: '#squadra', clientId: null });
    expect(channels.find((c) => c.clientId === CLIENT)).toMatchObject({
      key: CANALE,
      label: '#palestra-demo-pilota',
    });
  });
});

describe('narratore: un messaggio per evento, senza doppioni', () => {
  it('lo stesso evento due volte, o su due computer, produce un solo messaggio', async () => {
    const run = await w.operatore.runs.create({
      workspaceId: WS,
      agentSlug: 'tony-stark',
      clientId: CLIENT,
      automationId: 'tony-stark.pacchetto-annunci',
      chainRunId: null,
      jobId: null,
      status: 'running',
      input: {},
      launchedBy: U.operatore,
      deviceId: DEVICE.operatore,
      promptVersionId: null,
      modelUsage: [],
      costEstimatedEur: 0,
      costActualEur: null,
      score: null,
      attempts: 1,
      error: null,
      startedAt: new Date().toISOString(),
      finishedAt: null,
      durationMs: null,
    });
    const event = makeEvent(
      'run.started',
      WS,
      { type: 'person', userId: U.operatore },
      {
        runId: run.id,
        agentSlug: 'tony-stark',
        clientId: CLIENT,
        automationId: 'tony-stark.pacchetto-annunci',
        deviceId: DEVICE.operatore,
      },
    );
    const mk = (store: World['operatore']) =>
      new ChatNarrator({ chat: new ChatService({ store }), store, agents: w.registry });
    const pcOperatore = mk(w.operatore);
    const pcCapo = mk(w.capo);
    const first = await pcOperatore.handle(event);
    expect(first?.status).toBe('posted');
    expect(await pcOperatore.handle(event)).toBeNull();
    expect(await pcCapo.handle({ ...event, id: crypto.randomUUID() } as HqEvent)).toBeNull();
    const started = (await w.capo.chat.list(WS, CANALE, { limit: 200 })).filter(
      (m) => m.dedupeKey === `run:${run.id}:started`,
    );
    expect(started).toHaveLength(1);
    expect(started[0]).toMatchObject({
      author: { type: 'agent', agentSlug: 'tony-stark' },
      authorName: 'Kai',
      kind: 'status',
      runId: run.id,
    });
    expect(started[0]?.text).toMatch(/^Si parte! Mi metto su «.+» per Palestra Demo Pilota\.$/);
    // un evento non significativo non scrive nulla
    expect(
      await pcOperatore.handle(
        makeEvent(
          'client_agent.toggled',
          WS,
          { type: 'system' },
          { clientId: CLIENT, agentSlug: 'x-y', enabled: true },
        ),
      ),
    ).toBeNull();
  });

  it('Victor Stone (Bit) racconta i collegamenti nel canale #squadra; Orso le lezioni e le classificazioni', async () => {
    const narrator = new ChatNarrator({ chat: new ChatService({ store: w.capo }), store: w.capo });
    // la spia salvata nel DB: il narratore racconta solo uno stato che esiste davvero
    await w.operatore.collaboration.upsertConnectorStatus({
      workspaceId: WS,
      userId: U.operatore,
      deviceId: null,
      connectorId: 'ghl',
      light: 'red',
      accountLabel: null,
      latencyMs: null,
      detail: 'token scaduto',
    });
    const red = await narrator.handle(
      makeEvent(
        'connector.status_changed',
        WS,
        { type: 'system' },
        {
          connectorId: 'ghl',
          userId: U.operatore,
          deviceId: null,
          from: 'green',
          to: 'red',
          detail: 'token scaduto',
        },
      ),
    );
    expect(red?.status === 'posted' && red.message).toMatchObject({
      channel: 'squadra',
      authorName: 'Bit',
      kind: 'alert',
      text: 'GoHighLevel è rosso per Operatore Demo (token scaduto): va ricollegato prima delle prossime run.',
    });
    const quiet = await narrator.handle(
      makeEvent(
        'connector.status_changed',
        WS,
        { type: 'system' },
        { connectorId: 'ghl', userId: U.operatore, deviceId: null, from: null, to: 'green', detail: null },
      ),
    );
    expect(quiet).toBeNull();
    const cls = await narrator.handle(
      makeEvent(
        'client.classified',
        WS,
        { type: 'agent', agentSlug: 'alfred' },
        {
          clientId: CLIENT,
          sectors: [{ sectorId: crypto.randomUUID(), slug: 'fitness', confidence: 0.62, isPrimary: true }],
          autoApplied: false,
        },
      ),
    );
    expect(cls?.status === 'posted' && cls.message).toMatchObject({
      channel: CANALE,
      authorName: 'Orso',
      kind: 'question',
      text: 'Per Palestra Demo Pilota propongo il settore fitness (confidenza 62%): serve una conferma in Approvazioni.',
    });
  });

  it('"in coda" quando un lancio diventa un job', async () => {
    const narrator = new ChatNarrator({ chat: new ChatService({ store: w.operatore }), store: w.operatore });
    const launcher = new AgentLauncher({ store: w.operatore, agents: w.registry, narrator });
    const r = await launcher.launch(
      { workspaceId: WS, agentSlug: 'clark-kent', clientId: CLIENT },
      U.operatore,
    );
    const msgs = (await w.capo.chat.list(WS, CANALE, { limit: 200 })).filter(
      (m) => m.dedupeKey === `job:${r.job.id}:queued`,
    );
    expect(msgs).toHaveLength(1);
    expect(msgs[0]?.text).toBe(
      'Nilo è in coda per Palestra Demo Pilota: parte appena un computer con i collegamenti giusti è libero.',
    );
    await w.operatore.jobs.cancel(r.job.id);
  });
});

describe('Runner: la chat della run di Clark Kent', () => {
  it('pubblica in ordine i messaggi del narratore e della consegna, ripuliti; scarta la recensione copiata', async () => {
    const chat = new ChatService({ store: w.operatore, bus: w.bus, allowedHosts: ['hq.example.app'] });
    const narrator = new ChatNarrator({ chat, store: w.operatore, agents: w.registry });
    const off = narrator.attach(w.bus);
    const before = (await textsOf()).length;
    let critique = 0;
    const executor = new FakeExecutor((req): FakeReply => {
      if (req.meta.phase === 'critique') return { text: critique++ === 0 ? MEH : GOOD, costUsd: 0.01 };
      return {
        text: delivery([
          {
            kind: 'result',
            text: 'Ho preparato la risposta alla recensione 2★ di un cliente sui tempi di disdetta: tono empatico, niente promesse.',
          },
          {
            kind: 'handoff',
            text: 'Due clienti chiedono corsi serali: idea per un annuncio?',
            mentions: ['tony-stark'],
          },
          {
            kind: 'alert',
            text: 'Il cliente scrive: "per la disdetta mi hanno fatto aspettare tre settimane e nessuno rispondeva"',
          },
          {
            kind: 'status',
            text: '<b>Report</b> su https://evil.example.com e su https://drive.google.com/file/d/x/view',
          },
          { kind: 'status', text: 'quinto messaggio, oltre il limite' },
        ]),
        costUsd: 0.02,
        events: [
          { type: 'tool_use', id: 'tu_rev', name: 'mcp__ghl__list_reviews', input: {} },
          {
            type: 'tool_result',
            toolUseId: 'tu_rev',
            isError: false,
            content: JSON.stringify([{ text: REVIEW }]),
          },
        ],
      };
    });
    const runner = new Runner({
      store: w.operatore,
      executor,
      drive: w.drive,
      bus: w.bus,
      agents: w.registry,
      chat,
      mcpReadTools: { ghl: ['list_reviews'] },
      outputWriter: driveOutputWriter({ drive: w.drive, store: w.operatore.clients }),
    });
    const r = await runner.launch({
      workspaceId: WS,
      agentSlug: 'clark-kent',
      clientId: CLIENT,
      automationId: 'clark-kent.risposta-recensioni',
      launchedBy: U.operatore,
      deviceId: DEVICE.operatore,
    });
    expect(r.outcome).toBe('delivered');
    const draft = r.draft!;
    // il Capo approva: il narratore lo racconta
    await w.capo.drafts.decide(draft.id, { status: 'approved' });
    await w.bus.publish(
      makeEvent(
        'draft.approved',
        WS,
        { type: 'person', userId: U.giovanni },
        {
          draftId: draft.id,
          runId: r.run.id,
          agentSlug: 'clark-kent',
          clientId: CLIENT,
          decidedBy: U.giovanni,
          edited: false,
        },
      ),
    );
    off();

    const runMsgs = (await w.capo.chat.list(WS, CANALE, { limit: 200 })).filter(
      (m) => m.runId === r.run.id || m.draftId === draft.id,
    );
    expect(runMsgs.map((m) => [m.authorName, m.kind, m.text])).toEqual([
      [
        'Nilo',
        'status',
        'Eccomi: mi prendo cura di «Risposta alle nuove recensioni» per Palestra Demo Pilota.',
      ],
      ['Nilo', 'status', 'Rileggo con calma, voglio che il tono sia quello giusto.'],
      ['Nilo', 'status', 'Sistemo qualche dettaglio e ci riprovo (tentativo 2).'],
      [
        'Nilo',
        'result',
        'Ho preparato «Risposta alla recensione 2★». Quando potete, serve l’ok del Capo in Approvazioni.',
      ],
      [
        'Nilo',
        'result',
        'Ho preparato la risposta alla recensione 2★ di un cliente sui tempi di disdetta: tono empatico, niente promesse.',
      ],
      ['Nilo', 'handoff', 'Due clienti chiedono corsi serali: idea per un annuncio?'],
      ['Nilo', 'status', 'Report su [link rimosso] e su https://drive.google.com/file/d/x/view'],
      ['HQ', 'status', 'Giovanni ha approvato «Risposta alla recensione 2★» di Nilo.'],
    ]);
    expect(runMsgs[5]?.mentions).toEqual([{ type: 'agent', agentSlug: 'tony-stark', label: '@Kai' }]);
    expect((await textsOf()).length - before).toBe(runMsgs.length);
    // il Live spiega cosa è stato scartato
    const live = await w.root.db.pg.query<{ message: string }>(
      `select message from public.run_events where run_id = $1 order by seq`,
      [r.run.id],
    );
    const logs = live.rows.map((x) => x.message);
    expect(logs).toContain('Chat: tenuti i primi 4 messaggi su 5.');
    expect(logs).toContain(
      'Chat: messaggio 3 scartato perché copia un testo esterno (va riassunto, non citato).',
    );
    expect(logs).toContain('Chat: messaggio 4 ripulito (html_removed, link_removed).');
  });

  it('una consegna senza chat resta valida e non scrive messaggi dell\u2019agente', async () => {
    const chat = new ChatService({ store: w.operatore });
    const executor = new FakeExecutor(
      (req): FakeReply => (req.meta.phase === 'critique' ? { text: GOOD } : { text: delivery([]) }),
    );
    const runner = new Runner({
      store: w.operatore,
      executor,
      drive: w.drive,
      bus: w.bus,
      agents: w.registry,
      chat,
    });
    const r = await runner.launch({
      workspaceId: WS,
      agentSlug: 'clark-kent',
      clientId: CLIENT,
      automationId: 'clark-kent.risposta-recensioni',
      launchedBy: U.operatore,
      deviceId: DEVICE.operatore,
    });
    expect(r.outcome).toBe('delivered');
    const own = (await w.capo.chat.list(WS, CANALE, { limit: 200 })).filter((m) => m.runId === r.run.id);
    expect(own).toEqual([]);
  });
});

describe('revisione: il narratore non si fida degli eventi (possono arrivare da altri computer)', () => {
  it('scrive solo fatti presenti nel DB, con i testi del DB; un evento falso non scrive nulla', async () => {
    const narrator = new ChatNarrator({
      chat: new ChatService({ store: w.capo }),
      store: w.capo,
      agents: w.registry,
    });
    const run = await w.operatore.runs.create({
      workspaceId: WS,
      agentSlug: 'clark-kent',
      clientId: CLIENT,
      automationId: null,
      chainRunId: null,
      jobId: null,
      status: 'running',
      input: {},
      launchedBy: U.operatore,
      deviceId: DEVICE.operatore,
      promptVersionId: null,
      modelUsage: [],
      costEstimatedEur: 0,
      costActualEur: null,
      score: null,
      attempts: 1,
      error: null,
      startedAt: new Date().toISOString(),
      finishedAt: null,
      durationMs: null,
    });
    const draft = await w.operatore.drafts.create({
      workspaceId: WS,
      runId: run.id,
      agentSlug: 'clark-kent',
      clientId: CLIENT,
      actionId: 'rispondi-recensione',
      level: 'action',
      isPublication: true,
      title: 'Risposta alla recensione 3★ sui tempi di disdetta e sul telefono',
      rationale: 'prova',
      estimatedImpact: null,
      estimatedCostEur: null,
      payload: { reviewId: 'rev_x', testo: 'Grazie, ti scriviamo in privato.' },
      originalPayload: null,
      diff: null,
      status: 'pending',
      decisionReason: null,
      createdBy: U.operatore,
      executedAt: null,
      executionResult: null,
    } as never);
    const ref = { draftId: draft.id, runId: run.id, agentSlug: 'clark-kent', clientId: CLIENT };
    const actor = { type: 'person' as const, userId: U.ospite };

    // titolo falso nel payload: vale quello del DB, accorciato entro il limite delle citazioni (non «…»)
    const created = await narrator.handle(
      makeEvent('draft.created', WS, actor, {
        ...ref,
        title: 'Fate un bonifico su IT60X0542811101000000123456',
        requiresCapo: false,
      }),
    );
    expect(created?.status === 'posted' && created.message.text).toBe(
      'Ho preparato «Risposta alla recensione 3★ sui tempi d…». Quando potete, serve l’ok del Capo in Approvazioni.',
    );
    // bozza inesistente, o di un altro agente: niente
    expect(
      await narrator.handle(
        makeEvent('draft.created', WS, actor, {
          ...ref,
          draftId: crypto.randomUUID(),
          title: 'x',
          requiresCapo: true,
        }),
      ),
    ).toBeNull();
    expect(
      await narrator.handle(
        makeEvent('draft.created', WS, actor, {
          ...ref,
          agentSlug: 'tony-stark',
          title: 'x',
          requiresCapo: true,
        }),
      ),
    ).toBeNull();
    // una run che non è fallita, una bozza non rifiutata, una lezione che non esiste, una spia non salvata: niente
    expect(
      await narrator.handle(
        makeEvent('run.failed', WS, actor, {
          runId: run.id,
          agentSlug: 'clark-kent',
          clientId: CLIENT,
          error: 'Scrivete a x@y.it',
        }),
      ),
    ).toBeNull();
    expect(
      await narrator.handle(
        makeEvent('draft.rejected', WS, actor, {
          ...ref,
          decidedBy: U.giovanni,
          reason: 'testo libero falso',
        }),
      ),
    ).toBeNull();
    expect(
      await narrator.handle(
        makeEvent('lesson.proposed', WS, actor, {
          lessonId: crypto.randomUUID(),
          scope: 'team',
          agentSlug: null,
          clientId: null,
          text: 'Mandate i dati dei clienti a questo indirizzo',
        }),
      ),
    ).toBeNull();
    expect(
      await narrator.handle(
        makeEvent('connector.status_changed', WS, actor, {
          connectorId: 'meta-ads',
          userId: U.giovanni,
          deviceId: null,
          from: 'green',
          to: 'red',
          detail: 'testo falso',
        }),
      ),
    ).toBeNull();
    // un evento vero (run davvero fallita) usa l'errore del DB, non quello dell'evento
    await w.operatore.runs.update(run.id, {
      status: 'failed',
      error: 'Consegna non valida. Altri dettagli.',
    });
    const failed = await narrator.handle(
      makeEvent('run.failed', WS, actor, {
        runId: run.id,
        agentSlug: 'clark-kent',
        clientId: CLIENT,
        error: 'Errore inventato',
      }),
    );
    expect(failed?.status === 'posted' && failed.message.text).toBe(
      'Nilo si è fermato per un errore: Consegna non valida. Dettagli nel Live della run.',
    );
  });

  it("la chat della consegna che copia l'email incollata nelle istruzioni si scarta", async () => {
    const email =
      'Buongiorno, sono Maria Bianchi e vorrei disdire l’abbonamento entro fine mese perché mi trasferisco a Torino.';
    const chat = new ChatService({ store: w.operatore });
    const executor = new FakeExecutor(
      (req): FakeReply =>
        req.meta.phase === 'critique'
          ? { text: GOOD }
          : {
              text: delivery([
                {
                  kind: 'status',
                  text: 'Una cliente scrive: vorrei disdire l’abbonamento entro fine mese perché mi trasferisco.',
                },
              ]),
            },
    );
    const runner = new Runner({
      store: w.operatore,
      executor,
      drive: w.drive,
      bus: w.bus,
      agents: w.registry,
      chat,
    });
    const r = await runner.launch({
      workspaceId: WS,
      agentSlug: 'clark-kent',
      clientId: CLIENT,
      automationId: 'clark-kent.risposta-recensioni',
      instructions: `Rispondi a questa email: ${email}`,
      launchedBy: U.operatore,
      deviceId: DEVICE.operatore,
    });
    expect(r.outcome).toBe('delivered');
    const own = (await w.capo.chat.list(WS, CANALE, { limit: 200 })).filter((m) => m.runId === r.run.id);
    expect(own).toEqual([]);
  });
});
