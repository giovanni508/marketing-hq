import {
  type AgentRunOutputInput,
  CLAUDE_REFUSAL_TEXT,
  FakeExecutor,
  type FakeReply,
  type JsonValue,
  type RunLive,
  Runner,
  renderHqOutput,
  WORKSPACE_IDS,
} from '@hq/core';
import { driveOutputWriter } from '@hq/drive';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CLIENT, createWorld, DEVICE, errorOf, U, type World, WS } from './world.ts';

let w: World;
beforeAll(async () => {
  w = await createWorld();
  await w.capo.clients.setAgentEnabled(CLIENT, 'clark-kent', true);
});
afterAll(async () => {
  await w.close();
});

const VERDICT = JSON.stringify({
  scores: { 'tono-brand': 5, empatia: 4.8, italiano: 4.9 },
  issues: [],
  summary: 'Tono giusto e risposta personale: può passare.',
});

const delivery = (over: Partial<AgentRunOutputInput> = {}): string =>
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
        title: 'Risposta a Chiara L.',
        rationale: 'Recensione da 4 stelle',
        payload: { reviewId: 'rev_002', testo: 'Grazie Chiara!' },
        files: [
          { folder: '06_Report', title: 'Risposte recensioni', format: 'md', content: '# Risposte\nGrazie!' },
        ],
      },
    ],
    selfAssessment: {
      attempt: 1,
      scores: { 'tono-brand': 4.8, empatia: 4.8, italiano: 4.9 },
      weakest: null,
      notes: '',
    },
    ...over,
  });

const responder =
  (text: string = delivery()) =>
  (req: { meta: { phase: string } }): FakeReply =>
    req.meta.phase === 'critique' ? { text: VERDICT } : { text };

function makeRunner(executor: FakeExecutor, extra: Partial<ConstructorParameters<typeof Runner>[0]> = {}) {
  return new Runner({
    store: w.operatore,
    executor,
    drive: w.drive,
    bus: w.bus,
    agents: w.registry,
    mcpReadTools: { ghl: ['list_reviews'] },
    outputWriter: driveOutputWriter({ drive: w.drive, store: w.operatore.clients }),
    ...extra,
  });
}

const launch = (runner: Runner) =>
  runner.launch({
    workspaceId: WS,
    agentSlug: 'clark-kent',
    clientId: CLIENT,
    automationId: 'clark-kent.risposta-recensioni',
    launchedBy: U.operatore,
    deviceId: DEVICE.operatore,
  });

const eventsOf = async (runId: string) =>
  (
    await w.root.db.pg.query<{ kind: string; message: string; data: unknown }>(
      'select kind, message, data from run_events where run_id = $1 order by seq',
      [runId],
    )
  ).rows;

describe('Officina: il Runner racconta di più', () => {
  it('voce del revisore, file salvati su Drive e bozza creata negli eventi della run', async () => {
    const executor = new FakeExecutor({ responder: responder() });
    const result = await launch(makeRunner(executor));
    expect(result.outcome).toBe('delivered');
    const events = await eventsOf(result.run.id);

    const score = events.find((e) => e.kind === 'score');
    expect(score?.data).toMatchObject({ summary: 'Tono giusto e risposta personale: può passare.' });

    const saved = events.filter((e) => (e.data as { driveFile?: unknown } | null)?.driveFile);
    expect(saved.length).toBe(result.files.length);
    expect((saved[0]!.data as { driveFile: { name: string; url: string } }).driveFile).toEqual({
      name: result.files[0]?.name,
      url: result.files[0]?.url,
    });

    const made = events.find((e) => (e.data as { draft?: unknown } | null)?.draft);
    expect(made?.message).toBe('Bozza creata: «Risposta a Chiara L.»');
    expect(made?.data).toEqual({
      draft: {
        id: result.draft?.id,
        title: 'Risposta a Chiara L.',
        actionId: 'rispondi-recensione',
        level: 'action',
      },
    });

    // la frase prima di ogni passo è chiesta nella bozza, non al revisore
    expect(executor.calls[0]?.prompt).toContain('## Racconta mentre lavori');
    expect(executor.calls[1]?.prompt).not.toContain('## Racconta mentre lavori');
  });

  it('il diario della guardia arriva appena la chiamata torna, prima del testo finale', async () => {
    const executor = new FakeExecutor({
      responder: (req) =>
        req.meta.phase === 'critique'
          ? { text: VERDICT }
          : {
              text: delivery(),
              events: [
                { type: 'tool_use', id: 't1', name: 'mcp__server__scrive', input: {} },
                { type: 'tool_result', toolUseId: 't1', isError: false, content: 'ok' },
              ],
            },
    });
    const result = await launch(makeRunner(executor));
    const events = await eventsOf(result.run.id);
    const guard = events.findIndex((e) => e.message.startsWith('Guardia: negato'));
    const firstText = events.findIndex((e) => e.kind === 'text');
    expect(guard).toBeGreaterThan(-1);
    expect(guard).toBeLessThan(firstText);
    expect(events.filter((e) => e.message.startsWith('Guardia: negato'))).toHaveLength(1);
  });
});

describe('Officina: cosa resta degli strumenti negli eventi, che leggono anche i Viewer', () => {
  it('né input né risultati grezzi: solo il nome, le pagine pubbliche e il motivo di un errore', async () => {
    const call = (id: string, name: string, input: JsonValue, content: string, isError = false) => [
      { type: 'tool_use' as const, id, name, input },
      { type: 'tool_result' as const, toolUseId: id, isError, content },
    ];
    const executor = new FakeExecutor({
      responder: (req) =>
        req.meta.phase === 'critique'
          ? { text: VERDICT }
          : {
              // la pagina aperta è citata: la consegna passa al primo giro (decisione 490)
              text: delivery({ sources: [{ label: 'Sito', url: 'https://sito.example/a' }] }),
              events: [
                ...call('t1', 'Read', { file_path: 'C:\\Users\\segreto\\nota.md' }, 'segreto nel file'),
                ...call(
                  't2',
                  'WebFetch',
                  { url: 'https://sito.example/a?token=segreto' },
                  'segreto in pagina',
                ),
                ...call(
                  't3',
                  'WebSearch',
                  { query: 'segreto' },
                  'Web search results for query: "segreto"\n\nLinks: [{"title":"segreto","url":"https://uno.example/b"}]',
                ),
                ...call(
                  't4',
                  'mcp__ghl__list_reviews',
                  { email: 'segreto@studio.example' },
                  '{"reviews":[{"name":"segreto"}]}',
                ),
                ...call(
                  't5',
                  'mcp__ghl__list_reviews',
                  { telefono: '3330000000' },
                  '{"error":{"message":"Contatto segreto@studio.example non trovato","code":100}}',
                ),
              ],
            },
    });
    const result = await launch(makeRunner(executor));
    const tools = (await eventsOf(result.run.id)).filter((e) => e.kind.startsWith('tool_'));
    expect(tools.filter((e) => e.kind === 'tool_use').map((e) => [e.message, e.data])).toEqual([
      ['Read', null],
      ['WebFetch', { url: 'https://sito.example/a' }],
      ['WebSearch', null],
      ['mcp__ghl__list_reviews', null],
      ['mcp__ghl__list_reviews', null],
    ]);
    expect(tools.filter((e) => e.kind === 'tool_result').map((e) => [e.message, e.data])).toEqual([
      ['risposta', { toolUseId: 't1' }],
      ['risposta', { toolUseId: 't2', web: [{ url: 'https://sito.example/a', via: 'fetch' }] }],
      ['risposta', { toolUseId: 't3', web: [{ url: 'https://uno.example/b', via: 'search' }] }],
      ['risposta', { toolUseId: 't4' }],
      ['errore (nel testo): Contatto un indirizzo email non trovato', { toolUseId: 't5', esito: 'error' }],
    ]);
    expect(JSON.stringify(tools)).not.toMatch(/segreto|333/);
  });
});

describe('Officina: dal vivo e rifiuti', () => {
  it('pubblica lo stato della run fino al file; un trasporto rotto non tocca la run', async () => {
    const sent: RunLive[] = [];
    const ok = await launch(
      makeRunner(new FakeExecutor({ responder: responder() }), {
        live: { publish: (l) => void sent.push(l) },
      }),
    );
    expect(sent[0]).toMatchObject({ runId: ok.run.id, clientId: CLIENT, phase: 'draft' });
    expect(sent.at(-1)).toMatchObject({
      phase: 'critique',
      artifact: { name: 'Risposte recensioni.md', content: '# Risposte\nGrazie!', complete: true },
    });

    const broken = await launch(
      makeRunner(new FakeExecutor({ responder: responder() }), {
        live: { publish: () => Promise.reject(new Error('rete giù')) },
      }),
    );
    expect(broken.outcome).toBe('delivered');
  });

  it('un rifiuto di Claude chiude la run con la fase, senza correzioni né altri tentativi', async () => {
    const executor = new FakeExecutor({ responder: responder() });
    const run = executor.run.bind(executor);
    executor.run = async function* (request, signal) {
      for await (const ev of run(request, signal))
        yield ev.type === 'result' ? { ...ev, isError: true, text: CLAUDE_REFUSAL_TEXT } : ev;
    };
    const result = await launch(makeRunner(executor));
    expect(result.outcome).toBe('failed');
    expect(result.run.error).toBe(
      `${CLAUDE_REFUSAL_TEXT} durante la fase «Bozza». La run si chiude qui: lo stesso testo non si ritenta.`,
    );
    expect(executor.calls).toHaveLength(1);
    expect(result.run.modelUsage.length).toBeGreaterThan(0);
  });
});

describe('Officina: file delle bozze (draft_files)', () => {
  const file = (title: string, format: 'md' | 'html', content: string) => ({
    folder: '06_Report',
    title,
    format,
    content,
  });
  const withFiles = (files: ReturnType<typeof file>[]) =>
    delivery({
      drafts: [
        {
          actionId: 'rispondi-recensione',
          level: 'action',
          isPublication: true,
          title: 'Con file',
          payload: { reviewId: 'r', testo: 't' },
          files,
        },
      ],
    });
  const admin = <T>(q: string, p: unknown[] = []) => w.root.db.pg.query(q, p).then((r) => r.rows as T[]);
  const asUser = (uid: string, q: string, p: unknown[] = []) =>
    w.root.db.asUser(uid, (tx) => tx.query(q, p)).then((r) => r.rows);
  /** Messaggio d'errore dell'inserimento ('' se riesce). */
  const insert = (uid: string, draftId: string, position = 9) =>
    asUser(
      uid,
      `insert into public.draft_files (workspace_id, draft_id, name, mime, content, position)
       values ($1, $2, 'x.txt', 'text/plain', 'x', $3)`,
      [WS, draftId, position],
    ).then(
      () => '',
      (e: Error) => e.message,
    );

  let draftId = '';
  let runId = '';

  it('il Runner salva i file di testo alla creazione della bozza; con il nome e il tipo giusti', async () => {
    const text = withFiles([
      file('landing', 'html', '<h1>Dieci sedute</h1>'),
      file('note.md', 'md', 'due righe'),
    ]);
    const result = await launch(makeRunner(new FakeExecutor({ responder: responder(text) })));
    expect([result.outcome, result.run.error]).toEqual(['delivered', null]);
    draftId = result.draft!.id;
    runId = result.run.id;
    expect(await w.viewer.draftFiles!.list(WS, draftId)).toEqual([
      { name: 'landing.html', mime: 'text/html', content: '<h1>Dieci sedute</h1>', position: 0 },
      { name: 'note.md', mime: 'text/markdown', content: 'due righe', position: 1 },
    ]);
  });

  it('un deposito rotto non fa fallire la consegna', async () => {
    const store = Object.create(w.operatore, {
      draftFiles: {
        value: {
          add: () => Promise.reject(new Error('tabella assente')),
          list: async () => [],
        },
      },
    });
    const result = await launch(makeRunner(new FakeExecutor({ responder: responder() }), { store }));
    expect(result.outcome).toBe('delivered');
    expect((await eventsOf(result.run.id)).map((e) => e.message)).toContain(
      'Anteprima dei file non salvata in HQ: tabella assente',
    );
  });

  it('RLS: legge chi è membro, scrive solo chi opera sulle proprie run in corso, nessuno modifica', async () => {
    // run finita: nemmeno chi l'ha lanciata aggiunge più nulla
    expect(await insert(U.operatore, draftId)).toContain('row-level security');
    await admin(`update public.runs set status = 'running' where id = $1`, [runId]);
    expect(await insert(U.ospite, draftId)).toContain('row-level security');
    expect(await insert(U.giovanni, draftId)).toContain('row-level security');
    expect(await insert(U.operatore, draftId)).toBe('');
    // bozza già decisa: niente file aggiunti dopo
    await admin(`update public.drafts set status = 'approved' where id = $1`, [draftId]);
    expect(await insert(U.operatore, draftId, 10)).toContain('row-level security');
    for (const q of ["update public.draft_files set content = 'y'", 'delete from public.draft_files'])
      expect(await errorOf(asUser(U.giovanni, q))).toContain('permission denied');
    // se ne vanno con la bozza
    await admin('delete from public.drafts where id = $1', [draftId]);
    expect(await admin('select 1 from public.draft_files where draft_id = $1', [draftId])).toEqual([]);
  });

  it('un’altra agenzia: chi non ne è membro non legge file ed eventi e non può attaccare nulla', async () => {
    // l'agenzia «Giovanni» ha solo Giovanni: Socio, Operatore e Ospite sono membri veri, ma di un'altra
    const B = WORKSPACE_IDS.giovanni;
    const [run] = await admin<{ id: string }>(
      `insert into public.runs (workspace_id, agent_slug, status, launched_by) values ($1, 'clark-kent', 'running', $2)
       returning id`,
      [B, U.giovanni],
    );
    const [draft] = await admin<{ id: string }>(
      `insert into public.drafts (workspace_id, run_id, agent_slug, action_id, level, title, payload)
       values ($1, $2, 'clark-kent', 'landing', 'draft', 'Bozza di B', '{}'::jsonb) returning id`,
      [B, run!.id],
    );
    const attach = (uid: string, workspaceId: string) =>
      asUser(
        uid,
        `insert into public.draft_files (workspace_id, draft_id, name, mime, content, position)
         values ($1, $2, 'b.html', 'text/html', '<p>di B</p>', 0)`,
        [workspaceId, draft!.id],
      ).then(
        () => '',
        (e: Error) => e.message,
      );
    await admin(
      `insert into public.run_events (workspace_id, run_id, seq, kind, message) values ($1, $2, 0, 'log', 'di B')`,
      [B, run!.id],
    );
    // né nell'agenzia altrui né dichiarando la propria con la bozza di un'altra
    for (const uid of [U.socio, U.operatore, U.ospite])
      for (const ws of [B, WS]) expect(await attach(uid, ws)).toContain('row-level security');
    // neanche chi è membro di tutte e due sposta la bozza nell'agenzia sbagliata
    expect(await attach(U.giovanni, WS)).toContain('row-level security');
    expect(await attach(U.giovanni, B)).toBe('');

    for (const store of [w.manager, w.operatore, w.viewer])
      expect(await store.draftFiles!.list(B, draft!.id)).toEqual([]);
    expect(await w.capo.draftFiles!.list(B, draft!.id)).toHaveLength(1);
    // le RLS sono le stesse che Realtime applica agli inserimenti di run_events
    for (const [uid, seen] of [
      [U.socio, 0],
      [U.ospite, 0],
      [U.giovanni, 1],
    ] as const)
      for (const table of ['draft_files', 'run_events'])
        expect(
          await asUser(uid, `select id from public.${table} where workspace_id = $1`, [B]),
          `${table} per ${uid}`,
        ).toHaveLength(seen);
    await admin('delete from public.drafts where id = $1', [draft!.id]);
    await admin('delete from public.runs where id = $1', [run!.id]);
  });

  it('un job fermato da un rifiuto non torna in coda; gli altri errori sì', async () => {
    const make = async (error: string) => {
      const [job] = await admin<{ id: string }>(
        `insert into public.job_queue (workspace_id, kind, agent_slug, source, payload, max_attempts, created_by)
         values ($1, 'agent_run', 'clark-kent', 'manual', '{}'::jsonb, 3, $2) returning id`,
        [WS, U.operatore],
      );
      await admin(`update public.job_queue set status = 'claimed', claimed_by = $2 where id = $1`, [
        job!.id,
        DEVICE.operatore,
      ]);
      await asUser(U.operatore, `select public.fail_job($1, $2, $3, 0)`, [job!.id, DEVICE.operatore, error]);
      return (
        await admin<{ status: string }>('select status from public.job_queue where id = $1', [job!.id])
      )[0]?.status;
    };
    expect(await make(`${CLAUDE_REFUSAL_TEXT} durante la fase «Bozza».`)).toBe('failed');
    expect(await make('rete assente')).toBe('queued');
  });
});
