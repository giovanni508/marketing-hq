import { existsSync, mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DEMO_USER_IDS, type Draft, PILOT_CLIENT_ID, WORKSPACE_IDS } from '@hq/core';
import { f } from '@hq/db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DataError, type DraftView } from '../src/data/types.ts';
import { createRuntime, type Runtime } from './runtime.ts';
import { BackendService } from './service.ts';
import { openSimDb } from './sim-db.ts';

const WS = WORKSPACE_IDS.salesProcess;
const U = DEMO_USER_IDS;

const files = (dir: string): string[] =>
  !existsSync(dir)
    ? []
    : readdirSync(dir).flatMap((f) => {
        const p = join(dir, f);
        return statSync(p).isDirectory() ? files(p) : [p];
      });

async function rejects(p: Promise<unknown>): Promise<DataError> {
  try {
    await p;
  } catch (e) {
    expect(e).toBeInstanceOf(DataError);
    return e as DataError;
  }
  throw new Error('la chiamata doveva fallire');
}

describe('BackendDataSource (livello server, modalità simulata)', () => {
  let rt: Runtime;
  let capo: BackendService;
  let manager: BackendService;
  let operatore: BackendService;
  let viewer: BackendService;
  const call = <T>(s: BackendService, m: string, ...a: unknown[]) => s.call(m, a) as Promise<T>;

  beforeAll(async () => {
    rt = await createRuntime({ dataDir: null, driveDir: null, stateFile: null, llmDelayMs: 0, pollMs: 20 });
    capo = new BackendService(rt, U.giovanni);
    manager = new BackendService(rt, U.socio);
    operatore = new BackendService(rt, U.operatore);
    viewer = new BackendService(rt, U.ospite);
  }, 60_000);
  afterAll(async () => {
    await rt.close();
  });

  it('identifica la persona dalla sessione e rifiuta chi non è nel workspace', async () => {
    const s = await call<{ displayName: string } | null>(operatore, 'getSession');
    expect(s?.displayName).toBe('Operatore Demo');
    expect(await call(new BackendService(rt, null), 'getSession')).toBeNull();
    const e = await rejects(call(new BackendService(rt, null), 'listMemberships'));
    expect(e.code).toBe('forbidden');
    const inv = await rejects(
      call(new BackendService(rt, null), 'signIn', { method: 'google', email: 'sconosciuto@example.com' }),
    );
    expect(inv.code).toBe('not_found');
  });

  it('Caverna: chi lavora mostra la fase vera e l’ultima frase, non un calcolo sul tempo', async () => {
    const run = await rt.root.runs.create({
      workspaceId: WS,
      agentSlug: 'alfred',
      clientId: null,
      automationId: null,
      chainRunId: null,
      jobId: null,
      status: 'running',
      input: {},
      launchedBy: null,
      deviceId: null,
      promptVersionId: null,
      modelUsage: [],
      costEstimatedEur: 0,
      costActualEur: null,
      score: null,
      attempts: 1,
      error: null,
      startedAt: new Date(Date.now() - 3_600_000).toISOString(),
      finishedAt: null,
      durationMs: null,
    });
    const add = (seq: number, kind: 'phase' | 'text', message: string, data: { phase: string } | null) =>
      rt.root.runs.appendEvent({ workspaceId: WS, runId: run.id, seq, kind, message, data });
    await add(0, 'phase', 'Bozza (opus)', { phase: 'draft' });
    await add(1, 'text', 'Rileggo il playbook del settore.', null);
    const cave = await call<{ stations: { entry: { slug: string }; progress: number; message: string }[] }>(
      capo,
      'getCave',
      WS,
      null,
    );
    expect(cave.stations.find((s) => s.entry.slug === 'alfred')).toMatchObject({
      progress: 0.2,
      message: 'Rileggo il playbook del settore.',
    });
    await rt.root.runs.update(run.id, { status: 'cancelled' });
  });

  it('getDraftFiles: i file della bozza per chi è membro, mai per chi non lo è', async () => {
    const draft = await rt.root.drafts.create({
      workspaceId: WS,
      runId: null,
      clientId: PILOT_CLIENT_ID,
      agentSlug: 'clark-kent',
      actionId: 'rispondi-recensione',
      level: 'draft',
      isPublication: false,
      title: 'Con anteprima',
      rationale: '',
      estimatedImpact: null,
      estimatedCostEur: null,
      payload: {},
      originalPayload: null,
      diff: null,
      status: 'pending',
      decisionReason: null,
      createdBy: null,
      executedAt: null,
      executionResult: null,
      driveLinks: [],
      lockedBy: null,
      lockedUntil: null,
    });
    const file = { name: 'a.html', mime: 'text/html' as const, content: '<p>ciao</p>', position: 0 };
    await rt.root.draftFiles?.add(WS, draft.id, [file]);
    expect(await call(viewer, 'getDraftFiles', WS, draft.id)).toEqual([file]);
    await rejects(call(new BackendService(rt, null), 'getDraftFiles', WS, draft.id));
    await rt.root.db.pg.query('delete from public.drafts where id = $1', [draft.id]);
  });

  it('RPC: solo metodi in lista bianca, argomenti validati con Zod, nessun ripiego sul ruolo service', async () => {
    // metodi interni, del prototipo o dello store: mai raggiungibili per nome
    for (const m of [
      'call',
      'gw',
      'me',
      'ctx',
      'constructor',
      '__proto__',
      'toString',
      'asService',
      'signOut',
    ])
      expect((await rejects(capo.call(m, []))).code, m).toBe('invalid');
    // argomenti malformati: `invalid`, non un errore interno, e lo store non viene toccato
    expect((await rejects(capo.call('listDrafts', ['non-un-uuid']))).code).toBe('invalid');
    expect((await rejects(capo.call('listDrafts', {}))).code).toBe('invalid');
    expect((await rejects(capo.call('listDrafts', [WS, 'in più']))).code).toBe('invalid');
    expect((await rejects(capo.call('voteDraft', [WS, WS, 9]))).code).toBe('invalid');
    expect((await rejects(capo.call('getClientDetail', [WS, '../../workspace/web-state.json']))).code).toBe(
      'invalid',
    );
    expect((await rejects(capo.call('decideDraft', [WS, WS, { action: 'execute', payload: {} }]))).code).toBe(
      'invalid',
    );
    // i campi sconosciuti della patch non arrivano allo store
    const s = await call<Record<string, unknown>>(capo, 'updateSettings', WS, {
      timezone: 'Europe/Rome',
      workspaceId: '00000000-0000-4000-8000-000000000001',
      role: 'service_role',
    });
    expect(s.workspaceId).toBe(WS);
    // senza sessione: nessuna lettura, nemmeno quelle che passano dal gateway SQL
    const anon = new BackendService(rt, null);
    for (const [m, a] of [
      ['listSectors', [WS]],
      ['listMemory', [WS, null]],
      ['getCosts', [WS]],
    ] as const)
      expect((await rejects(anon.call(m, a))).code, m).toBe('forbidden');
  });

  it('lancio come job in coda, poi run, bozze una per recensione, nessun doppione di esecuzione', async () => {
    // Il Manager non ha GHL sul suo computer: il lancio è bloccato dalle spie, come nella UI
    const blocked = await rejects(
      call(manager, 'launchAgent', WS, { agentSlug: 'clark-kent', clientId: PILOT_CLIENT_ID }),
    );
    expect(blocked.code).toBe('blocked');
    const viewerBlocked = await rejects(
      call(viewer, 'launchAgent', WS, { agentSlug: 'clark-kent', clientId: PILOT_CLIENT_ID }),
    );
    expect(viewerBlocked.code).toBe('blocked');

    const launch = await call<{ state: string; run: unknown; job: { id: string; status: string } }>(
      operatore,
      'launchAgent',
      WS,
      { agentSlug: 'clark-kent', clientId: PILOT_CLIENT_ID },
    );
    expect(launch.run).toBeNull();
    expect(['queued', 'claimed', 'running']).toContain(launch.state);
    await rt.idle();

    const runs = await call<{ run: { status: string; jobId: string | null } }[]>(operatore, 'listRuns', WS);
    const mine = runs.find((r) => r.run.jobId === launch.job.id);
    expect(mine?.run.status).toBe('awaiting_approval');
    const events = await call<{ kind: string }[]>(
      operatore,
      'listRunEvents',
      WS,
      (mine as never as { run: { id: string } }).run.id,
    );
    expect(events.length).toBeGreaterThan(4);

    const drafts = (await call<DraftView[]>(capo, 'listDrafts', WS)).filter(
      (d) => d.draft.agentSlug === 'clark-kent',
    );
    expect(drafts).toHaveLength(4);
    expect(drafts.every((d) => d.draft.status === 'pending' && d.draft.isPublication)).toBe(true);
    expect(drafts.every((d) => d.executionMode === 'manual')).toBe(true);

    // il file di riepilogo è nella cartella giusta del Drive simulato
    const report = files(rt.driveDir).filter((f) =>
      /06_Report[\\/]\d{4}-\d{2}[\\/].*Risposte alle recensioni\.md$/.test(f),
    );
    expect(report).toHaveLength(1);

    // RLS e regole: Operatore e Viewer non decidono, il Manager non approva le pubblicazioni
    const first = drafts[0] as DraftView;
    for (const who of [operatore, viewer, manager])
      expect((await rejects(call(who, 'decideDraft', WS, first.draft.id, { action: 'approve' }))).code).toBe(
        'forbidden',
      );

    // il Capo approva: l'azione è manuale, la bozza resta approvata finché non è "segnata come fatta"
    const approved = await call<DraftView>(capo, 'decideDraft', WS, first.draft.id, { action: 'approve' });
    expect(approved.draft.status).toBe('approved');
    expect(approved.canMarkDone).toBe(true);
    expect((await rejects(call(capo, 'decideDraft', WS, first.draft.id, { action: 'approve' }))).code).toBe(
      'conflict',
    );
    expect((await rejects(call(operatore, 'markDraftDone', WS, first.draft.id))).code).toBe('forbidden');
    const done = await call<DraftView>(capo, 'markDraftDone', WS, first.draft.id);
    expect(done.draft.status).toBe('executed');
    expect((await rejects(call(capo, 'markDraftDone', WS, first.draft.id))).code).toBe('conflict');
    expect(rt.ghl.calls).toHaveLength(0);
  }, 60_000);

  it('lock morbido: chi modifica è visibile all’altro, e solo uno alla volta', async () => {
    const d = (await call<DraftView[]>(capo, 'listDrafts', WS)).find((x) => x.draft.status === 'pending');
    expect(d).toBeTruthy();
    const id = (d as DraftView).draft.id;
    await call(capo, 'lockDraft', WS, id, true);
    await call(capo, 'lockDraft', WS, id, true); // rinnovo
    const seen = (await call<DraftView[]>(manager, 'listDrafts', WS)).find((x) => x.draft.id === id);
    expect(seen?.lockedByOther).toBe(true);
    expect(seen?.lockedByName).toBe('Giovanni');
    expect((await rejects(call(manager, 'lockDraft', WS, id, true))).code).toBe('conflict');
    const until = new Date((seen as DraftView).draft.lockedUntil as string).getTime() - Date.now();
    expect(until).toBeLessThanOrEqual(90_000);
    expect(until).toBeGreaterThan(60_000);
    await call(capo, 'lockDraft', WS, id, false);
    const after = (await call<DraftView[]>(manager, 'listDrafts', WS)).find((x) => x.draft.id === id);
    expect(after?.lockedByOther).toBe(false);
  });

  it('Kai: dall’ok al pacchetto nasce la spesa, dall’ok alla spesa le immagini, una volta sola, e poi la campagna', async () => {
    await call(capo, 'saveAgentOptions', WS, 'tony-stark', { numero_varianti: 3 });
    const launch = await call<{ job: { id: string } }>(capo, 'launchAgent', WS, {
      agentSlug: 'tony-stark',
      clientId: PILOT_CLIENT_ID,
    });
    expect(launch.job.id).toBeTruthy();
    await rt.idle();
    const kai = async () =>
      (await call<DraftView[]>(capo, 'listDrafts', WS)).filter((d) => d.draft.agentSlug === 'tony-stark');
    const first = await kai();
    expect(first.map((d) => d.draft.actionId)).toEqual(['pacchetto-annunci']);

    // il Manager modifica e approva il pacchetto (non di spesa, non di pubblicazione)
    const pack = first[0] as DraftView;
    const payload = pack.draft.payload as { varianti: { cta: string }[] };
    const edited = await call<DraftView>(manager, 'decideDraft', WS, pack.draft.id, {
      action: 'edit',
      payload: { ...payload, varianti: payload.varianti.map((v) => ({ ...v, cta: 'Prenota ora' })) },
    });
    expect(edited.draft.status).toBe('edited');
    expect(edited.draft.diff).toContain('@@'); // diff unificato calcolato dal DataStore
    await rt.idle();

    const spend = (await kai()).find((d) => d.draft.level === 'spend') as DraftView;
    expect(spend.draft.estimatedCostEur).toBeGreaterThan(0);
    expect(spend).toMatchObject({ executionMode: 'generate', spend: { capEur: 0, mode: 'confirm' } });
    expect(spend.needsMuapi).toBeUndefined();
    expect(spend.followUps).toMatchObject([
      { automationId: 'tony-stark.caricamento-campagna-pausa', afterFiles: true },
    ]);
    expect(
      (await rejects(call(manager, 'decideDraft', WS, spend.draft.id, { action: 'approve' }))).code,
    ).toBe('forbidden');

    const ok = await call<DraftView>(capo, 'decideDraft', WS, spend.draft.id, { action: 'approve' });
    expect(ok.draft.status).toBe('approved');
    expect(['queued', 'running']).toContain(ok.execution?.state);
    expect([ok.canRetry, ok.canMarkDone]).toEqual([false, false]);
    await rt.idle();
    const done = (await kai()).find((d) => d.draft.id === spend.draft.id) as DraftView;
    expect(done.draft.status).toBe('executed');
    expect(done.execution).toBeNull();
    // accanto alla scheda della bozza ci sono i sei file
    expect(done.draft.driveLinks.filter((l) => l.name.endsWith('.png'))).toHaveLength(6);
    expect(files(rt.driveDir).filter((f) => /03_Marketing[\\/]Ads Meta[\\/].*\.png$/.test(f))).toHaveLength(
      6,
    );
    // solo adesso, con i file pronti, parte la campagna
    const next = await rt.root.db.pg.query<{ n: number }>(
      `select count(*)::int as n from public.job_queue
       where automation_id = 'tony-stark.caricamento-campagna-pausa' and payload ->> 'draftId' = $1`,
      [spend.draft.id],
    );
    expect(next.rows[0]?.n).toBe(1);

    type Costs = {
      entries: {
        entry: {
          service: string;
          confirmedBy: string | null;
          costActualEur: number | null;
          inputTokens?: number | null;
        };
      }[];
      aiByModel: { tier: string; inputTokens: number }[];
    };
    // le risposte tra agenti in chat (Kai a Nilo, run di Clark) sono nel registro a 0 € con i token, a parte
    const spendOf = (c: Costs) => c.entries.filter((e) => e.entry.service !== 'claude');
    const costs = await call<Costs>(capo, 'getCosts', WS);
    expect(spendOf(costs)).toHaveLength(6); // una voce per ogni generazione
    expect(new Set(spendOf(costs).map((e) => e.entry.confirmedBy))).toEqual(new Set([U.giovanni]));
    const replies = costs.entries.filter((e) => e.entry.service === 'claude');
    expect(replies.length).toBeGreaterThan(0);
    for (const r of replies) {
      expect(r.entry.costActualEur).toBe(0);
      expect(r.entry.inputTokens).toBeGreaterThan(0);
    }
    expect(costs.aiByModel.find((a) => a.tier === 'haiku')?.inputTokens).toBeGreaterThan(0);
    // né un secondo ok, né «Riprova», né un'esecuzione diretta rifanno la spesa
    for (const [m, ...a] of [
      ['decideDraft', { action: 'approve' }],
      ['retryDraft'],
      ['markDraftDone'],
    ] as const)
      expect((await rejects(call(capo, m, WS, spend.draft.id, ...a))).code, m).toBe('conflict');
    await expect(rt.executeDraft(spend.draft.id, U.giovanni)).rejects.toThrow();
    expect(spendOf(await call<Costs>(capo, 'getCosts', WS))).toHaveLength(6);
  }, 60_000);

  it('SMS: la modifica deve restare coerente con la chiamata mcp', async () => {
    const op = rt.userStore(U.operatore);
    const mk = (testo: string, message: string) => ({
      contactId: 'c_demo_118',
      testo,
      controlli: { consenso_sms: 'sì (GHL)', dnd: 'no', ultima_richiesta_90gg: 'nessuna' },
      mcp: {
        operationId: 'send-a-new-message',
        params: { body: { type: 'SMS', contactId: 'c_demo_118', message } },
      },
    });
    const d = await op.drafts.create({
      workspaceId: WS,
      runId: null,
      clientId: PILOT_CLIENT_ID,
      agentSlug: 'clark-kent',
      actionId: 'richiesta-recensione',
      level: 'action',
      isPublication: false,
      title: 'Richiesta di recensione a Giulia',
      rationale: '',
      estimatedImpact: null,
      estimatedCostEur: null,
      payload: mk('Ciao Giulia', 'Ciao Giulia'),
      originalPayload: null,
      diff: null,
      status: 'pending',
      decisionReason: null,
      createdBy: U.operatore,
      executedAt: null,
      executionResult: null,
      driveLinks: [],
      lockedBy: null,
      lockedUntil: null,
    });
    const bad = await rejects(
      call(manager, 'decideDraft', WS, d.id, {
        action: 'edit',
        payload: mk('Ciao Giulia, grazie!', 'Ciao Giulia, a presto!'),
      }),
    );
    expect(bad.code).toBe('invalid');
    expect(bad.message).toMatch(/non è uguale in ciò che leggi e in ciò che parte/);
    // cambiato solo il testo che si legge: la chiamata lo segue, e si approva la stessa cosa che parte
    const ok = await call<DraftView>(manager, 'decideDraft', WS, d.id, {
      action: 'edit',
      payload: mk('Ciao Giulia, grazie!', 'Ciao Giulia'),
    });
    expect(['edited', 'executed']).toContain(ok.draft.status);
    expect(ok.draft.payload).toEqual(mk('Ciao Giulia, grazie!', 'Ciao Giulia, grazie!'));
  });

  it('video ads: dopo l’ok il computer genera le clip dello schema, una spesa per clip', async () => {
    const clip = (scene: number[], modello: string, durata_secondi: number, costo_stimato_eur: number) => ({
      scene,
      modello,
      prompt: 'Evening gym, people training seen from behind',
      durata_secondi,
      costo_stimato_eur,
    });
    const payload = {
      durata_secondi: 15,
      formato: '1080x1920',
      hook: 'Tre mesi. Centoventinove euro.',
      scene: [
        { numero: 1, durata_secondi: 5, visivo: 'Scontrino' },
        { numero: 2, durata_secondi: 10, visivo: 'Sala pesi la sera' },
      ],
      sottotitoli: true,
      cta: { testo: 'Prenota la prova', cta_meta: 'BOOK_NOW' },
      controllo_policy: { esito: 'conforme', note: 'Nessun attributo personale' },
      servizio: 'muapi',
      generazioni: [clip([1], 'wan2.2-text-to-video', 5, 0.285), clip([2], 'wan2.2-text-to-video', 8, 0.456)],
      fonte_prezzi: '@hq/costs pricelist.json (da verificare)',
    };
    const op = rt.userStore(U.operatore);
    const d = await op.drafts.create({
      workspaceId: WS,
      runId: null,
      clientId: PILOT_CLIENT_ID,
      agentSlug: 'tony-stark',
      actionId: 'script-video-ads',
      level: 'spend',
      isPublication: false,
      title: 'Video 15 s "Tre mesi a 129 €"',
      rationale: '',
      estimatedImpact: null,
      estimatedCostEur: 0.741,
      payload,
      originalPayload: null,
      diff: null,
      status: 'pending',
      decisionReason: null,
      createdBy: U.operatore,
      executedAt: null,
      executionResult: null,
      driveLinks: [],
      lockedBy: null,
      lockedUntil: null,
    });
    const ok = await call<DraftView>(capo, 'decideDraft', WS, d.id, { action: 'approve' });
    expect(ok.executionMode).toBe('generate');
    await rt.idle();
    const done = (await rt.service.drafts.get(d.id)) as Draft;
    expect(done.status).toBe('executed');
    expect(done.driveLinks).toHaveLength(2);
    expect(done.driveLinks.every((x) => x.name.endsWith('.mp4'))).toBe(true);
    const costs = await call<{
      entries: { entry: { draftId: string | null; units: number; costEstimatedEur: number } }[];
    }>(capo, 'getCosts', WS);
    // listino: 0,30 USD per 5 secondi, cambio 0,95; 8 secondi costano in proporzione
    expect(costs.entries.filter((e) => e.entry.draftId === d.id).map((e) => e.entry)).toMatchObject([
      { units: 1, costEstimatedEur: 0.456 },
      { units: 1, costEstimatedEur: 0.285 },
    ]);
  }, 30_000);

  it("approvazione dall'app con decideDraft: fuori tetto o sopra la stima salvata la spesa non si approva", async () => {
    const op = rt.userStore(U.operatore);
    const clip = (scene: number, modello: string, costo_stimato_eur: number) => ({
      scene: [scene],
      modello,
      prompt: 'Evening gym, people training seen from behind',
      durata_secondi: 5,
      costo_stimato_eur,
    });
    const video = (servizio: string, generazioni: unknown[]) => ({
      durata_secondi: 15,
      formato: '1080x1920',
      hook: 'Tre mesi. Centoventinove euro.',
      scene: [
        { numero: 1, durata_secondi: 5, visivo: 'Scontrino' },
        { numero: 2, durata_secondi: 10, visivo: 'Sala pesi la sera' },
      ],
      sottotitoli: true,
      cta: { testo: 'Prenota la prova', cta_meta: 'BOOK_NOW' },
      controllo_policy: { esito: 'conforme', note: 'Nessun attributo personale' },
      servizio,
      generazioni,
      fonte_prezzi: '@hq/costs pricelist.json (da verificare)',
    });
    const create = (title: string, estimatedCostEur: number, payload: ReturnType<typeof video>) =>
      op.drafts.create({
        workspaceId: WS,
        runId: null,
        clientId: PILOT_CLIENT_ID,
        agentSlug: 'tony-stark',
        actionId: 'script-video-ads',
        level: 'spend',
        isPublication: false,
        title,
        rationale: '',
        estimatedImpact: null,
        estimatedCostEur,
        payload: payload as Draft['payload'],
        originalPayload: null,
        diff: null,
        status: 'pending',
        decisionReason: null,
        createdBy: U.operatore,
        executedAt: null,
        executionResult: null,
        driveLinks: [],
        lockedBy: null,
        lockedUntil: null,
      });
    const costsBefore = (await call<{ entries: unknown[] }>(capo, 'getCosts', WS)).entries.length;

    // Higgsfield (a crediti, fuori listino): vale la somma delle clip, 12 € oltre il tetto di 10 € dell'azione
    const over = await create(
      'Video fuori tetto',
      12,
      video('higgsfield', [clip(1, 'kling-v2.1-master-t2v', 6), clip(2, 'kling-v2.1-master-t2v', 6)]),
    );
    const refused = await rejects(call(capo, 'decideDraft', WS, over.id, { action: 'approve' }));
    expect(refused.code).toBe('invalid');
    expect(refused.message).toMatch(/supera il tetto dell'azione \(10 €\)/);
    expect((await rt.service.drafts.get(over.id))?.status).toBe('pending');
    // nemmeno modificandola con un costo dichiarato più basso ma la stima salvata resta quella
    expect(
      (
        await rejects(
          call(capo, 'decideDraft', WS, over.id, {
            action: 'edit',
            payload: video('higgsfield', [
              clip(1, 'kling-v2.1-master-t2v', 6),
              clip(2, 'kling-v2.1-master-t2v', 5),
            ]),
          }),
        )
      ).message,
    ).toMatch(/supera il tetto/);
    // il rifiuto passa sempre
    const rej = await call<DraftView>(capo, 'decideDraft', WS, over.id, {
      action: 'reject',
      reason: 'Fuori tetto',
    });
    expect(rej.draft.status).toBe('rejected');

    // dentro il tetto, ma la modifica aggiunge una clip: il costo ricalcolato dal listino supera la stima salvata
    const small = await create(
      'Video piccolo',
      0.21,
      video('muapi', [clip(1, 'kling-v2.1-standard-i2v', 0.21)]),
    );
    const raised = await rejects(
      call(capo, 'decideDraft', WS, small.id, {
        action: 'edit',
        payload: video('muapi', [
          clip(1, 'kling-v2.1-standard-i2v', 0.21),
          clip(2, 'kling-v2.1-master-t2v', 1.14),
        ]),
      }),
    );
    expect(raised.code).toBe('invalid');
    expect(raised.message).toMatch(/supera la stima salvata sulla bozza/);
    expect((await rt.service.drafts.get(small.id))?.status).toBe('pending');
    // nessuna spesa registrata
    expect((await call<{ entries: unknown[] }>(capo, 'getCosts', WS)).entries).toHaveLength(costsBefore);
  });

  it('anteprima della spesa coerente con il gate: modello fuori listino o video chiedono conferma anche con tetto', async () => {
    const op = rt.userStore(U.operatore);
    const create = (title: string, payload: Record<string, unknown>, estimatedCostEur: number) =>
      op.drafts.create({
        workspaceId: WS,
        runId: null,
        clientId: PILOT_CLIENT_ID,
        agentSlug: 'tony-stark',
        actionId: 'creativita-statiche',
        level: 'spend',
        isPublication: false,
        title,
        rationale: '',
        estimatedImpact: null,
        estimatedCostEur,
        payload: payload as Draft['payload'],
        originalPayload: null,
        diff: null,
        status: 'pending',
        decisionReason: null,
        createdBy: U.operatore,
        executedAt: null,
        executionResult: null,
        driveLinks: [],
        lockedBy: null,
        lockedUntil: null,
      });
    const statiche = (modello: string) => ({
      idVarianti: ['V1', 'V2'],
      formati: ['1080x1350', '1080x1920'],
      immagini: 4,
      servizio: 'muapi',
      modello,
    });
    const known = await create('Creatività note', statiche('flux-kontext-pro-t2i'), 0.11);
    const unknown = await create('Creatività fuori listino', statiche('modello-nuovo'), 0.5);
    await call(capo, 'updateSettings', WS, { monthlySpendCapEur: 100 });
    try {
      const views = await call<DraftView[]>(capo, 'listDrafts', WS);
      const k = views.find((v) => v.draft.id === known.id);
      const u = views.find((v) => v.draft.id === unknown.id);
      expect(k?.spend?.mode).toBe('autonomous');
      // prima l'anteprima usava la stima dichiarata (0,50 €) e diceva "autonoma": il gate chiederà conferma
      expect(u?.spend?.mode).toBe('confirm');
      expect(u?.spend?.reasons.join(' ')).toMatch(/costo non stimabile/);
      const video = views.find(
        (v) => v.draft.actionId === 'script-video-ads' && v.draft.status === 'pending',
      );
      expect(video).toBeTruthy(); // "Video piccolo" del test precedente, rimasto da approvare
      expect(video?.spend?.reasons.join(' ')).toMatch(/i video chiedono sempre conferma/);
    } finally {
      await call(capo, 'updateSettings', WS, { monthlySpendCapEur: 0 });
      await call(capo, 'decideDraft', WS, known.id, { action: 'reject', reason: 'prova' });
      await call(capo, 'decideDraft', WS, unknown.id, { action: 'reject', reason: 'prova' });
    }
  });

  it('team, impostazioni e lezioni rispettano ruolo e contratti 1.1', async () => {
    const t = await call<{ canManage: boolean }>(manager, 'getTeam', WS);
    expect(t.canManage).toBe(false);
    expect((await rejects(call(manager, 'updateSettings', WS, { monthlySpendCapEur: 5 }))).code).toBe(
      'forbidden',
    );
    const s = await call<{ monthlySpendCapEur: number }>(capo, 'updateSettings', WS, {
      monthlySpendCapEur: 0,
    });
    expect(s.monthlySpendCapEur).toBe(0);
    const detail = await call<{ client: { monthlySpendCapEur: number | null } }>(
      capo,
      'getClientDetail',
      WS,
      'palestra-demo-pilota',
    );
    expect(detail.client.monthlySpendCapEur).toBeNull(); // nessun sotto-tetto
    const l = await rt.userStore(U.giovanni).learning.proposeLesson({
      workspaceId: WS,
      scope: 'agent',
      agentSlug: 'clark-kent',
      clientId: null,
      sectorId: null,
      text: 'Niente proposte commerciali nelle risposte pubbliche.',
      evidence: [],
      proposedBy: { type: 'agent', agentSlug: 'alfred' },
    });
    // valgono per tutta l’agenzia: il Manager le legge, le decide il Capo (come nel database)
    expect((await rejects(call(manager, 'decideLesson', WS, l.id, 'active'))).code).toBe('forbidden');
    await call(capo, 'decideLesson', WS, l.id, 'retired');
    expect((await rejects(call(capo, 'decideLesson', WS, l.id, 'active'))).code).toBe('conflict');
  });

  it('gli altri agenti attivi consegnano un hq-output/1 valido (rubriche dei manifest veri)', async () => {
    for (const slug of ['charles-xavier', 'victor-stone', 'alfred']) {
      const launch = await call<{ job: { id: string } }>(capo, 'launchAgent', WS, {
        agentSlug: slug,
        clientId: null,
      });
      await rt.idle();
      const runs = await call<{ run: { status: string; jobId: string | null; error: string | null } }[]>(
        capo,
        'listRuns',
        WS,
      );
      const r = runs.find((x) => x.run.jobId === launch.job.id);
      expect(r?.run.error, slug).toBeNull();
      expect(r?.run.status, slug).toBe('succeeded');
    }
  }, 60_000);
  it('decisioni e "Segna come fatto" contemporanei sulla stessa bozza: una sola scrittura, un solo feedback', async () => {
    const d = (await call<DraftView[]>(capo, 'listDrafts', WS)).find(
      (x) =>
        x.draft.agentSlug === 'clark-kent' && x.draft.status === 'pending' && x.executionMode === 'manual',
    ) as DraftView;
    expect(d).toBeTruthy();
    const id = d.draft.id;
    const decided = await Promise.allSettled([
      call(capo, 'decideDraft', WS, id, { action: 'approve' }),
      call(capo, 'decideDraft', WS, id, { action: 'approve' }),
    ]);
    expect(decided.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const lost = decided.find((r) => r.status === 'rejected') as PromiseRejectedResult;
    expect((lost.reason as DataError).code).toBe('conflict');
    expect(await rt.gateway(null).select('feedback', { where: [f.eq('draft_id', id)] })).toHaveLength(1);

    // il Manager non può approvare le pubblicazioni, quindi nemmeno segnarle come fatte
    expect((await rejects(call(manager, 'markDraftDone', WS, id))).code).toBe('forbidden');
    const done = await Promise.allSettled([
      call(capo, 'markDraftDone', WS, id),
      call(capo, 'markDraftDone', WS, id),
    ]);
    expect(done.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const after = await rt.service.drafts.get(id);
    expect(after?.status).toBe('executed');
    expect(after?.executionAttempts).toBe(1);
    const feed = await rt.service.collaboration.listActivity(WS, { limit: 500 });
    expect(feed.filter((e) => e.type === 'draft.executed' && e.subject?.id === id)).toHaveLength(1);
  });

  it('stop, voto e lock agiscono solo nel workspace indicato (lo stop in memoria non passa dalle RLS)', async () => {
    const G = WORKSPACE_IDS.giovanni;
    const svc = rt.gateway(null);
    // l'Operatore entra come Viewer nel workspace personale del Capo, dove c'è una run in corso e una bozza
    await svc.insert('members', {
      workspace_id: G,
      user_id: U.operatore,
      role: 'viewer',
      display_name: 'Operatore Demo',
      email: 'operatore.demo@example.com',
    });
    const [run] = await svc.insert('runs', {
      workspace_id: G,
      agent_slug: 'charles-xavier',
      status: 'running',
      started_at: new Date().toISOString(),
    });
    const draft = await rt.service.drafts.create({
      workspaceId: G,
      runId: null,
      clientId: null,
      agentSlug: 'charles-xavier',
      actionId: 'briefing',
      level: 'draft',
      isPublication: false,
      title: 'Bozza del workspace personale',
      rationale: '',
      estimatedImpact: null,
      estimatedCostEur: null,
      payload: {},
      originalPayload: null,
      diff: null,
      status: 'pending',
      decisionReason: null,
      createdBy: null,
      executedAt: null,
      executionResult: null,
      driveLinks: [],
      lockedBy: null,
      lockedUntil: null,
    });
    try {
      const runId = (run as { id: string }).id;
      // con il ruolo di Operatore del workspace demo non si tocca ciò che sta nell'altro
      expect((await rejects(call(operatore, 'stopRun', WS, runId))).code).toBe('not_found');
      expect((await rejects(call(operatore, 'voteDraft', WS, draft.id, 5))).code).toBe('not_found');
      expect((await rejects(call(operatore, 'lockDraft', WS, draft.id, true))).code).toBe('not_found');
      // e nel workspace dove è Viewer è di sola lettura
      expect((await rejects(call(operatore, 'stopRun', G, runId))).code).toBe('forbidden');
      expect((await rt.service.runs.get(runId))?.status).toBe('running');
      expect((await rt.service.drafts.get(draft.id))?.lockedBy).toBeNull();
    } finally {
      await svc.delete('members', [f.eq('workspace_id', G), f.eq('user_id', U.operatore)]);
    }
  });

  it('opzioni e test dei connettori solo per agenti e connettori del catalogo', async () => {
    expect((await rejects(call(capo, 'saveAgentOptions', WS, 'agente-inventato', { a: 1 }))).code).toBe(
      'not_found',
    );
    expect((await rejects(call(capo, 'testConnector', WS, 'connettore-inventato'))).code).toBe('not_found');
  });
  it('Aggiorna i connettori in simulazione: riscrive subito le mie spie; Viewer negato', async () => {
    const matrix = async () =>
      (
        await call<{ people: { userId: string; lastCheckedAt: string | null }[] }>(
          capo,
          'getConnectionsMatrix',
          WS,
          null,
        )
      ).people;
    const before = (await matrix()).find((p) => p.userId === U.giovanni)?.lastCheckedAt ?? null;
    await new Promise((r) => setTimeout(r, 20));
    const r = await call<{ state: string; startedAt: string }>(capo, 'refreshMyConnectors', WS);
    expect(r.state).toBe('queued');
    const after = (await matrix()).find((p) => p.userId === U.giovanni)?.lastCheckedAt;
    expect(after).toBeTruthy();
    expect(after).not.toBe(before);
    expect((await rejects(call(viewer, 'refreshMyConnectors', WS))).code).toBe('forbidden');
  });
  it('limite di Claude finito (decisione 553): postazione e matrice dicono quando riparte; «Riprova adesso» solo ai miei', async () => {
    const pg = rt.root.db.pg;
    const until = new Date(Date.now() + 2 * 3_600_000).toISOString();
    await pg.query(`update devices set paused_until = $1, last_seen_at = now() where workspace_id = $2`, [
      until,
      WS,
    ]);
    const job = await rt.root.jobs.enqueue({
      workspaceId: WS,
      kind: 'agent_run',
      source: 'system',
      clientId: PILOT_CLIENT_ID,
      agentSlug: 'barry-allen',
      requiredCapabilities: ['claude', 'connettore-che-non-c-e'],
    });
    const station = async () =>
      (
        await call<{ stations: { entry: { slug: string }; message: string }[] }>(capo, 'getCave', WS, null)
      ).stations.find((s) => s.entry.slug === 'barry-allen')?.message;
    const paused = async () =>
      (
        await call<{ people: { userId: string; devices: { pausedUntil: string | null }[] }[] }>(
          capo,
          'getConnectionsMatrix',
          WS,
          null,
        )
      ).people
        .filter((p) => p.devices.some((d) => d.pausedUntil))
        .map((p) => p.userId);
    try {
      expect(await station()).toMatch(
        /^In coda: è finito il limite di Claude, il lavoro riprende .*alle \d\d:\d\d\.$/,
      );
      expect(await paused()).toEqual(expect.arrayContaining([U.giovanni, U.socio]));
      expect((await rejects(call(viewer, 'resumeMyComputers', WS))).code).toBe('forbidden');
      await call(capo, 'resumeMyComputers', WS);
      const left = await paused();
      expect(left).not.toContain(U.giovanni);
      expect(left).toContain(U.socio);
      expect(await station()).toBe('In coda: aspetto un computer con i connettori giusti.');
    } finally {
      await pg.query(`update devices set paused_until = null`);
      await pg.query(`update job_queue set status = 'cancelled' where id = $1`, [job?.id]);
    }
  });
  it('Elimina bozze (decisioni 470-471): come chi decide, mai in esecuzione, feed con chi e cosa', async () => {
    const mk = (title: string, level: 'action' | 'spend' = 'action') =>
      rt.service.drafts.create({
        workspaceId: WS,
        runId: null,
        clientId: PILOT_CLIENT_ID,
        agentSlug: 'clark-kent',
        actionId: 'richiesta-recensione',
        level,
        isPublication: false,
        title,
        rationale: '',
        estimatedImpact: null,
        estimatedCostEur: null,
        payload: { testo: title },
        originalPayload: null,
        diff: null,
        status: 'pending',
        decisionReason: null,
        createdBy: U.operatore,
        executedAt: null,
        executionResult: null,
        driveLinks: [],
        lockedBy: null,
        lockedUntil: null,
      });
    const a = await mk('Da eliminare (Manager)');
    const spesa = await mk('Spesa da eliminare', 'spend');
    const views = await call<DraftView[]>(manager, 'listDrafts', WS);
    expect(views.find((v) => v.draft.id === a.id)?.canDelete).toBe(true);
    expect(views.find((v) => v.draft.id === spesa.id)?.cannotDeleteReason).toBe(
      'Le spese le elimina solo il Capo.',
    );
    expect((await rejects(call(operatore, 'deleteDrafts', WS, [a.id]))).code).toBe('forbidden');
    expect((await rejects(call(viewer, 'deleteDrafts', WS, [a.id]))).code).toBe('forbidden');
    expect((await rejects(call(capo, 'deleteDrafts', WS, []))).code).toBe('invalid');
    const r = await call<{ deleted: number; skipped: { label: string; reason: string }[] }>(
      manager,
      'deleteDrafts',
      WS,
      [a.id, spesa.id],
    );
    expect(r.deleted).toBe(1);
    expect(r.skipped).toEqual([
      { id: spesa.id, label: 'Spesa da eliminare', reason: 'Le spese le elimina solo il Capo.' },
    ]);
    expect(await rt.service.drafts.get(a.id)).toBeNull();
    // in esecuzione: resta anche per il Capo
    const svc = rt.gateway(null);
    await svc.update('drafts', [f.eq('id', spesa.id)], {
      execution_lease_until: new Date(Date.now() + 60_000).toISOString(),
    });
    const blocked = await call<{ deleted: number; skipped: { reason: string }[] }>(capo, 'deleteDrafts', WS, [
      spesa.id,
    ]);
    expect(blocked.deleted).toBe(0);
    expect(blocked.skipped[0]?.reason).toMatch(/in esecuzione/);
    await svc.update('drafts', [f.eq('id', spesa.id)], { execution_lease_until: null });
    expect((await call<{ deleted: number }>(capo, 'deleteDrafts', WS, [spesa.id])).deleted).toBe(1);
    const feed = await svc.select('activity_feed', {
      where: [f.eq('workspace_id', WS), f.eq('type', 'draft.deleted')],
    });
    expect(feed.map((x) => x.summary)).toEqual(
      expect.arrayContaining([
        expect.stringMatching(/ha eliminato la bozza di .*: Da eliminare \(Manager\)$/),
      ]),
    );
  });

  it('Ferma tutto e Ferma ed elimina (decisioni 472-474): il job non riparte, la run resta nel DB', async () => {
    const svc = rt.gateway(null);
    const [job] = await svc.insert('job_queue', {
      workspace_id: WS,
      client_id: PILOT_CLIENT_ID,
      kind: 'agent_run',
      agent_slug: 'clark-kent',
      status: 'running',
      source: 'manual',
      created_by: U.giovanni,
    });
    const jobId = (job as { id: string }).id;
    const [run] = await svc.insert('runs', {
      workspace_id: WS,
      client_id: PILOT_CLIENT_ID,
      agent_slug: 'clark-kent',
      status: 'running',
      launched_by: U.giovanni,
      job_id: jobId,
      cost_estimated_eur: 0.3,
      started_at: new Date().toISOString(),
    });
    const runId = (run as { id: string }).id;
    const views = await call<{ run: { id: string }; canStop?: boolean; canRemove?: boolean }[]>(
      viewer,
      'listRuns',
      WS,
    );
    expect(views.find((v) => v.run.id === runId)).toMatchObject({ canStop: false, canRemove: false });
    expect((await rejects(call(viewer, 'stopAllRuns', WS, null))).code).toBe('forbidden');
    expect((await rejects(call(viewer, 'removeRuns', WS, [runId]))).code).toBe('forbidden');
    const stop = await call<{ stopped: number }>(capo, 'stopAllRuns', WS, { clientId: PILOT_CLIENT_ID });
    expect(stop.stopped).toBeGreaterThanOrEqual(1);
    const [j] = await svc.select('job_queue', { where: [f.eq('id', jobId)] });
    expect(j?.status).toBe('cancelled');
    expect((await rt.service.runs.get(runId))?.status).toBe('cancelled');
    const rem = await call<{ stopped: number; removed: number }>(capo, 'removeRuns', WS, [runId]);
    expect(rem).toEqual({ stopped: 0, removed: 1, skipped: [] });
    expect((await call<{ run: { id: string } }[]>(capo, 'listRuns', WS)).map((v) => v.run.id)).not.toContain(
      runId,
    );
    // nel DB c'è ancora, con i suoi costi
    expect((await rt.service.runs.get(runId))?.costEstimatedEur).toBe(0.3);
    const feed = await svc.select('activity_feed', {
      where: [f.eq('workspace_id', WS), f.in('type', ['run.stopped_all', 'run.removed'])],
    });
    expect(feed.map((x) => x.type)).toEqual(expect.arrayContaining(['run.stopped_all', 'run.removed']));
  });

  it('Drive simulato: nessun percorso fuori dalla cartella, né la radice come cartella di un cliente', async () => {
    const id = (rel: string) => `simdrive_${Buffer.from(`p:${rel}`, 'utf8').toString('base64url')}`;
    const before = files(rt.driveDir).length;
    for (const input of ['..', '.hq', 'a/b', 'C:', '..\\..\\fuori'])
      expect((await rejects(call(capo, 'linkDriveFolder', WS, PILOT_CLIENT_ID, input))).code, input).toBe(
        'invalid',
      );
    for (const rel of ['../..', '../fuori', '..\\..\\fuori', 'C:\\Windows', '/etc'])
      expect((await rejects(call(capo, 'linkDriveFolder', WS, PILOT_CLIENT_ID, id(rel)))).code, rel).toMatch(
        /not_found|invalid/,
      );
    expect((await rejects(call(capo, 'linkDriveFolder', WS, PILOT_CLIENT_ID, id('')))).code).toBe('invalid');
    expect(files(rt.driveDir).length).toBe(before);
    expect(existsSync(join(rt.driveDir, '..', 'fuori'))).toBe(false);
  });
});

describe('persistenza su disco', () => {
  it('database e Drive simulato sopravvivono a un riavvio, senza rifare la preparazione demo', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'hq-persist-'));
    const opts = {
      dataDir: join(dir, 'pglite'),
      driveDir: join(dir, 'drive'),
      stateFile: join(dir, 'state.json'),
      llmDelayMs: 0,
      pollMs: 20,
    };
    try {
      let rt = await createRuntime(opts);
      const op = new BackendService(rt, U.operatore);
      await op.call('launchAgent', [WS, { agentSlug: 'clark-kent', clientId: PILOT_CLIENT_ID }]);
      await rt.idle();
      await new BackendService(rt, U.giovanni).call('saveAgentOptions', [
        WS,
        'tony-stark',
        { numero_varianti: 4 },
      ]);
      await rt.close();

      rt = await createRuntime(opts);
      const capo = new BackendService(rt, U.giovanni);
      const drafts = (await capo.call('listDrafts', [WS])) as DraftView[];
      expect(drafts.filter((d) => d.draft.agentSlug === 'clark-kent')).toHaveLength(4);
      const detail = (await capo.call('getAgentDetail', [WS, 'tony-stark', null])) as {
        optionValues: { numero_varianti: number };
      };
      expect(detail.optionValues.numero_varianti).toBe(4);
      expect(files(opts.driveDir).some((f) => f.includes('Risposte alle recensioni'))).toBe(true);
      const cave = (await capo.call('getCave', [WS, null])) as { feed: { type: string }[] };
      expect(cave.feed.filter((e) => e.type === 'client_agent.toggled')).toHaveLength(2); // preparazione non ripetuta
      await rt.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 90_000);
  it('una sola istanza di PGlite per cartella, nello stesso processo e tra processi', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'hq-lock-'));
    const dataDir = join(dir, 'pglite');
    try {
      const a = await openSimDb(dataDir);
      await expect(openSimDb(dataDir)).rejects.toThrow(/già aperto in questo processo/);
      await a.db.close();
      expect(existsSync(`${dataDir}.lock`)).toBe(false);
      // un altro processo vivo (qui il genitore) tiene il lock: non si apre
      writeFileSync(`${dataDir}.lock`, String(process.ppid));
      await expect(openSimDb(dataDir)).rejects.toThrow(/già aperto dal processo/);
      // il lock rimasto da un processo che non c'è più si riprende
      writeFileSync(`${dataDir}.lock`, '2147483646');
      const b = await openSimDb(dataDir);
      await b.db.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 60_000);
});
