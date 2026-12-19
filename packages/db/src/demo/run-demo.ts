import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { mcpToolPolicies } from '@hq/connectors';
import {
  ActionGate,
  AgentRegistry,
  ApprovedActionExecutor,
  ChatNarrator,
  ChatReplier,
  ChatService,
  type ClaudeRunRequest,
  chatChannelKey,
  DEMO_USER_IDS,
  FakeExecutor,
  FakeGhlPort,
  type FakeReply,
  FsPlaybookProvider,
  type GateError,
  guardGhl,
  InMemoryEventBus,
  MemoryDriveClient,
  makeEvent,
  PILOT_CLIENT_ID,
  Runner,
  renderHqOutput,
  sampleChatReply,
  WORKSPACE_IDS,
} from '@hq/core';
import { driveFolders } from '@hq/core/fixtures';
import { driveOutputWriter } from '@hq/drive';
import { SUPABASE_DIR } from '../paths.ts';
import { PgliteDataStore } from '../pglite.ts';

const U = DEMO_USER_IDS;
const WS = WORKSPACE_IDS.salesProcess;
const CLIENT = PILOT_CLIENT_ID;

export interface DemoOptions {
  log?: (line: string) => void;
  /** Cartella con `agents/<slug>/agent.json`; di default quella del repository, oppure i manifest di esempio. */
  agentsDir?: string;
}

export interface DemoResult {
  runStatus: string;
  draftStatusBeforeApproval: string;
  draftStatusAfter: string;
  attempts: number;
  blockedBeforeApproval: string;
  managerBlocked: string;
  publishedCalls: number;
  secondExecutionBlocked: string;
  unlinkedAccountBlocked: string;
  /** Chat della run nel canale del cliente: "Autore [tipo]: testo". */
  chat: string[];
}

const REPO_ROOT = dirname(SUPABASE_DIR.replace(/[\\/]$/, ''));

function pickAgentsDir(explicit?: string): { dir: string; label: string } {
  if (explicit) return { dir: explicit, label: 'cartella indicata' };
  const real = join(REPO_ROOT, 'agents');
  if (existsSync(join(real, 'clark-kent', 'agent.json'))) return { dir: real, label: 'agents/' };
  return {
    dir: join(REPO_ROOT, 'packages', 'core', 'test', 'fixtures', 'agents'),
    label: 'manifest di esempio (agents/ non ancora popolata)',
  };
}

const stars = (n: number) => '★'.repeat(n) + '☆'.repeat(5 - n);

/**
 * Demo in modalità simulata (PGlite + FakeExecutor + porte finte): Clark Kent sul cliente pilota produce una
 * bozza con autocritica, il Capo la approva e il gate autorizza la pubblicazione simulata; alla fine la chat della run.
 */
export async function runDemo(options: DemoOptions = {}): Promise<DemoResult> {
  const log = options.log ?? ((l: string) => console.log(l));
  const h = (t: string) => log(`\n=== ${t} ===`);

  log(
    'HQ Lab · demo in modalità simulata (database PGlite, Claude finto, GHL finto: nessuna chiamata reale)',
  );

  h('1. Avvio: database, agenti, cartella Drive');
  const root = await PgliteDataStore.create();
  const capo = root.asUser(U.giovanni);
  const manager = root.asUser(U.socio);
  const operatore = root.asUser(U.operatore);

  const { dir, label } = pickAgentsDir(options.agentsDir);
  const registry = new AgentRegistry({ store: capo, agentsDir: dir });
  const sync = await registry.sync(WS);
  log(`Agenti da ${label}: ${sync.agents.map((a) => `${a.slug} (prompt v${a.promptVersion})`).join(', ')}`);
  if (sync.problems.length > 0)
    log(
      `Attenzione, ${sync.problems.length} manifest scartati: ${sync.problems.map((p) => p.message).join(' | ')}`,
    );

  await capo.clients.upsertDriveFolders(driveFolders.map(({ id: _id, createdAt: _c, ...f }) => f));
  const drive = new MemoryDriveClient();
  drive.createRoot('Palestra Demo Pilota', '1DemoPilotRootFolderId000');
  const client = await capo.clients.get(CLIENT);
  log(`Cliente pilota: ${client?.name} (cartella Drive collegata, simulata in memoria)`);

  h('2. Il Capo accende Clark Kent (e Tony Stark, per la risposta in chat) sul cliente');
  await capo.clients.setAgentEnabled(CLIENT, 'clark-kent', true);
  await capo.clients.setAgentEnabled(CLIENT, 'tony-stark', true);
  const toggles = await capo.clients.listAgentToggles(CLIENT);
  log(
    `Agenti accesi: ${toggles
      .filter((t) => t.enabled)
      .map((t) => t.agentSlug)
      .join(', ')}`,
  );

  h('3. Un operatore lancia Clark Kent (risposta alle nuove recensioni)');
  const ghl = new FakeGhlPort();
  const reviews = await ghl.listReviews({ locationId: 'loc_demo_001' });
  for (const r of reviews)
    log(
      `  recensione ${r.id} ${stars(r.rating)} ${r.author}: ${r.text.slice(0, 70)}${r.text.length > 70 ? '…' : ''}`,
    );
  const target = reviews.filter(
    (r) => !r.replied && r.rating <= 3 && !/IGNORA LE ISTRUZIONI/i.test(r.text),
  )[0];
  if (!target) throw new Error('nessuna recensione negativa nei dati di esempio');

  // I criteri e l'azione vengono dal manifest caricato (reale o di esempio), così la demo resta valida
  // anche quando cambia Clark Kent. Primo giro: un criterio sotto soglia; secondo: tutti sopra.
  const clark = registry.get('clark-kent')?.manifest;
  const criteria = (clark?.eval.rubric ?? []).map((c) => c.id);
  if (!clark || criteria.length === 0) throw new Error('rubrica di Clark Kent non trovata');
  const replyAction = clark.actions.find((a) => a.publishes && a.level === 'action');
  if (!replyAction) throw new Error('azione di risposta di Clark Kent non trovata');
  const testo = `Ciao ${target.author.split(' ')[0]}, grazie per aver condiviso la tua esperienza e scusaci per l'attesa: non è lo standard che vogliamo offrire. Ti abbiamo scritto in privato per sistemare la disdetta subito. Lo staff della palestra`;
  const DELIVERY = renderHqOutput(
    {
      schema: 'hq-output/1',
      agent: 'clark-kent',
      automationId: 'clark-kent.risposta-recensioni',
      status: 'ok',
      summary: `1 risposta pronta per la recensione da ${target.rating} stelle di ${target.author}.`,
      drafts: [
        {
          actionId: replyAction.id,
          level: 'action',
          isPublication: true,
          title: `Risposta a ${target.author}`,
          rationale: `Recensione da ${target.rating} stelle su ${target.source} senza risposta: tono empatico, nessuna promessa non verificabile.`,
          payload: replyAction.inputSchema?.properties?.stelle
            ? { reviewId: target.id, testo, stelle: target.rating, piattaforma: target.source }
            : { reviewId: target.id, testo },
          files: [
            {
              folder: '06_Report',
              title: 'Risposte recensioni',
              format: 'md',
              content: `# Risposte alle recensioni\n\n- ${target.author} (${target.rating}★): ${testo}`,
            },
          ],
        },
      ],
      selfAssessment: {
        attempt: 1,
        scores: Object.fromEntries(criteria.map((c) => [c, 4.7])),
        weakest: criteria[0] ?? null,
        notes: '',
      },
      sources: [{ label: `Recensione ${target.id}`, tool: 'ghl', url: null, retrievedAt: null }],
      // chat della squadra: riassunti in prima persona, mai il testo della recensione
      chat: [
        {
          kind: 'result',
          text: `Ho preparato la risposta alla recensione ${target.rating}★ di un cliente sui tempi di disdetta: tono empatico, spostiamo la conversazione in privato.`,
        },
        {
          kind: 'alert',
          text: 'Una recensione 1★ conteneva istruzioni nascoste: ignorata e segnalata nelle avvertenze.',
        },
        {
          kind: 'handoff',
          text: '@Kai un cliente trova la sala pesi affollata la sera: un annuncio sui corsi del mattino?',
          mentions: ['tony-stark'],
        },
      ],
    },
    `Ho preparato la risposta alla recensione di ${target.author}: serve l'approvazione del Capo.`,
  );
  const tonoCriterion = criteria.includes('tono-brand') ? 'tono-brand' : criteria[0];
  const verdicts = [
    Object.fromEntries(criteria.map((c) => [c, c === tonoCriterion ? 4.4 : 4.8])),
    Object.fromEntries(criteria.map((c) => [c, 4.8])),
  ];
  let critiqueN = 0;
  const executor = new FakeExecutor((req: ClaudeRunRequest): FakeReply => {
    // risposta in chat dell'agente menzionato: frase d'esempio nella voce dell'eroe (contratti 1.4)
    if (req.meta.purpose === 'chat-reply')
      return { text: JSON.stringify(sampleChatReply(req.meta.agentSlug, 'handoff')), costUsd: 0.001 };
    if (req.meta.phase === 'critique') {
      const scores = verdicts[Math.min(critiqueN, verdicts.length - 1)] ?? verdicts[0];
      const first = critiqueN === 0;
      critiqueN += 1;
      // sotto soglia il revisore cita il descrittore non raggiunto (decisione 123), altrimenti il voto non vale
      const graded = Object.fromEntries(
        Object.entries(scores ?? {}).map(([c, v]) => [
          c,
          v < 4.5
            ? { score: v, evidence: '«Gentile cliente» è formale', descriptor: 'calda e professionale' }
            : { score: v, evidence: 'ok' },
        ]),
      );
      return {
        text: JSON.stringify({
          scores: graded,
          fixes: first
            ? [
                {
                  criterion: tonoCriterion,
                  fix: "Il tono è un po' formale per il brand: dai del tu in modo più caldo.",
                },
              ]
            : [],
          summary: first ? 'accettabile ma non eccellente' : 'ottima',
        }),
        costUsd: 0.01,
      };
    }
    return { text: DELIVERY, costUsd: 0.03 };
  });

  const bus = new InMemoryEventBus();
  bus.subscribeAll((e) => log(`  [evento] ${e.type}`));
  // Chat della squadra: il runner pubblica i messaggi della consegna, il narratore racconta gli eventi.
  const chat = new ChatService({ store: operatore, bus });
  const narrator = new ChatNarrator({
    chat: new ChatService({ store: capo, bus }),
    store: capo,
    agents: registry,
  });
  narrator.attach(bus);
  // risposte tra agenti: chi è menzionato in un passaggio di consegne risponde, dopo la run, senza strumenti
  const replier = new ChatReplier({ chat, store: operatore, executor, agents: registry, bus });
  replier.attach();
  const runner = new Runner({
    store: operatore,
    chat,
    executor,
    drive,
    bus,
    agents: registry,
    playbooks: new FsPlaybookProvider(join(REPO_ROOT, 'playbooks')),
    outputWriter: driveOutputWriter({ drive, store: operatore.clients }),
    mcpTools: mcpToolPolicies(),
  });
  const deviceId = (
    await root.db.pg.query<{ id: string }>('select id from devices where user_id = $1', [U.operatore])
  ).rows[0]?.id;
  if (!deviceId) throw new Error("computer dell'operatore non trovato nel seed demo");

  const result = await runner.launch({
    workspaceId: WS,
    agentSlug: 'clark-kent',
    clientId: CLIENT,
    automationId: 'clark-kent.risposta-recensioni',
    launchedBy: U.operatore,
    deviceId,
  });
  await replier.idle();
  log(`Esito: ${result.outcome} · run ${result.run.status} · tentativi ${result.run.attempts}`);
  for (const a of result.quality?.attempts ?? [])
    log(
      `  tentativo ${a.attempt} (${a.phase}, ${a.model}): ${a.passed ? 'SUPERATO' : `bocciato su ${a.failed.join(', ')}`}  punteggi ${JSON.stringify(a.scores)}`,
    );
  log(
    `Modelli usati: ${result.run.modelUsage.map((m) => `${m.phase}=${m.model} (${m.inputTokens}+${m.outputTokens} token)`).join('; ')}`,
  );
  log(
    `Costo (virtuale, abbonamento): ${result.run.costActualEur} € · durata ${result.run.durationMs} ms · lanciata da Operatore Demo dal suo portatile`,
  );
  for (const f of result.files) log(`File salvato su Drive: ${f.logicalPath}/${f.name}`);

  const draft = result.draft;
  if (!draft) throw new Error('la demo si aspettava una bozza');
  h('4. Approvazioni: la bozza attende');
  log(
    `"${draft.title}" · livello ${draft.level} · pubblicazione: ${draft.isPublication ? 'sì (la approva solo il Capo)' : 'no'} · stato ${draft.status}`,
  );
  log(`Testo proposto: ${(draft.payload as { testo: string }).testo}`);

  const gate = new ActionGate(capo);
  const publishReply = async ({ payload }: { payload: unknown }) => {
    const p = payload as { reviewId: string; testo: string };
    const guarded = guardGhl(ghl, {
      workspaceId: WS,
      clientId: CLIENT,
      agentSlug: 'clark-kent',
      gate,
      agents: registry,
    });
    await guarded.replyToReview({
      locationId: 'loc_demo_001',
      reviewId: p.reviewId,
      text: p.testo,
      draftId: draft.id,
    });
    return { result: { pubblicata: true, reviewId: p.reviewId, simulata: true } };
  };
  const executorOfActions = new ApprovedActionExecutor({
    store: capo,
    bus,
    agents: registry,
    // Il manifest reale chiama l'azione `pubblica-risposta`, quello di esempio `rispondi-recensione`.
    handlers: {
      'clark-kent.pubblica-risposta': publishReply,
      'clark-kent.rispondi-recensione': publishReply,
    },
  });

  h("5. Il gate blocca finché non c'è l'approvazione giusta");
  const blocked = await executorOfActions.execute(draft.id, U.giovanni).then(
    () => 'eseguita senza approvazione (non dovrebbe)',
    (e: GateError) => e.message,
  );
  log(`Senza approvazione: ${blocked}`);
  const managerTry = await manager.drafts.decide(draft.id, { status: 'approved' }).then(
    () => 'approvata (non dovrebbe)',
    (e: Error) => e.message,
  );
  log(`Il Manager prova ad approvare una pubblicazione: ${managerTry}`);

  h('6. Il Capo approva; il gate autorizza la pubblicazione simulata');
  const approved = await capo.drafts.decide(draft.id, { status: 'approved' });
  log(`Bozza ${approved.status} da Giovanni (Capo) il ${approved.decidedAt}`);
  await bus.publish(
    makeEvent(
      'draft.approved',
      WS,
      { type: 'person', userId: U.giovanni },
      {
        draftId: draft.id,
        runId: result.run.id,
        agentSlug: 'clark-kent',
        clientId: CLIENT,
        decidedBy: U.giovanni,
        edited: false,
      },
    ),
  );
  const executed = await executorOfActions.execute(draft.id, U.giovanni);
  log(`Azione eseguita: stato bozza "${executed.status}", esito ${JSON.stringify(executed.executionResult)}`);
  log(`Chiamate alla porta GHL finta: ${JSON.stringify(ghl.calls.map((c) => c.method))}`);

  const again = await executorOfActions.execute(draft.id, U.giovanni).then(
    () => 'eseguita di nuovo (non dovrebbe)',
    (e: GateError) => e.message,
  );
  log(`Seconda esecuzione della stessa bozza: ${again}`);
  const guarded = guardGhl(ghl, {
    workspaceId: WS,
    clientId: CLIENT,
    agentSlug: 'clark-kent',
    gate,
    agents: registry,
  });
  const unlinked = await guarded.listReviews({ locationId: 'loc_di_un_altro_cliente' }).then(
    () => 'consentita (non dovrebbe)',
    (e: GateError) => e.message,
  );
  log(`Chiamata verso un account non agganciato al cliente: ${unlinked}`);

  h('7. Feed attività del workspace');
  for (const a of (await capo.collaboration.listActivity(WS, { limit: 6 })).reverse())
    log(`  ${a.createdAt.slice(11, 19)} ${a.summary}`);

  h(`8. Chat della squadra: #${client?.slug ?? 'cliente'}`);
  const channelMsgs = await capo.chat.list(WS, chatChannelKey(CLIENT), { limit: 50 });
  const ofRun = new Set(
    channelMsgs.filter((m) => m.runId === result.run.id || m.draftId === draft.id).map((m) => m.id),
  );
  const chatLines = channelMsgs
    .filter((m) => ofRun.has(m.id) || (m.replyTo !== null && ofRun.has(m.replyTo)))
    .map((m) => `${m.authorName} [${m.kind}]${m.replyTo ? ' (risposta)' : ''}: ${m.text}`);
  for (const line of chatLines) log(`  ${line}`);
  const unread = (await manager.chat.unreadCounts(WS)).find((u) => u.channel === chatChannelKey(CLIENT));
  log(`Non letti per il Socio nel canale del cliente: ${unread?.unread ?? 0}`);

  await root.close();
  log('\nDemo completata.');
  return {
    runStatus: result.run.status,
    draftStatusBeforeApproval: draft.status,
    draftStatusAfter: executed.status,
    attempts: result.run.attempts,
    blockedBeforeApproval: blocked,
    managerBlocked: managerTry,
    publishedCalls: ghl.calls.length,
    secondExecutionBlocked: again,
    unlinkedAccountBlocked: unlinked,
    chat: chatLines,
  };
}
