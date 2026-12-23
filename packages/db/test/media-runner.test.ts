import { readFileSync } from 'node:fs';
import {
  type ActionGuardPolicy,
  type AgentManifest,
  FakeBrowserMcp,
  FakeExecutor,
  GateError,
  type MediaGenerator,
  type MediaOutcome,
  type MediaRequest,
  mediaResultsOf,
  Runner,
  RunnerRefusal,
  renderHqOutput,
} from '@hq/core';
import { driveOutputWriter } from '@hq/drive';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CLIENT, createWorld, DEVICE, U, type World, WS } from './world.ts';

/**
 * Immagini generate dopo l'ok a una spesa (decisione 554) e file dati al browser (559): Runner e database veri, servizio e
 * browser finti. Nessuna spesa.
 */
const ANY = { type: 'object' as const, properties: {} };
const HOST = 'panel.example.com';

let w: World;
beforeAll(async () => {
  w = await createWorld();
  await w.capo.clients.setAgentEnabled(CLIENT, 'tony-stark', true);
});
afterAll(async () => {
  await w.close();
});

/** Tony Stark di prova con le immagini a pagamento e il caricamento dal browser. */
const agents = {
  get: (slug: string) => {
    const a = w.registry.get(slug);
    if (!a || slug !== 'tony-stark') return a;
    const actions: AgentManifest['actions'] = [
      ...a.manifest.actions,
      {
        id: 'creativita-statiche',
        name: 'Creatività statiche',
        level: 'spend',
        connector: 'muapi',
        cost: { service: 'muapi', unit: 'image', maxEur: 2 },
        inputSchema: ANY,
      },
      {
        id: 'carica-annunci',
        name: 'Carica annunci',
        level: 'action',
        connector: 'meta-ads',
        inputSchema: ANY,
        browser: { domains: [HOST] },
      },
    ] as never;
    return { ...a, manifest: { ...a.manifest, actions } };
  },
};

const payload = (generazioni: Array<Record<string, unknown>>) => ({
  idVarianti: ['V1', 'V2'],
  formati: ['1080x1350'],
  immagini: 2,
  servizio: 'muapi',
  modello: 'nano-banana-2',
  generazioni: generazioni.map((g, i) => ({
    variante: `V${i + 1}`,
    formato: '1080x1350',
    prompt: 'Sala pesi al mattino',
    ...g,
  })),
});

const approved = async (over: Record<string, unknown> = {}) => {
  const d = await w.operatore.drafts.create({
    workspaceId: WS,
    runId: null,
    clientId: CLIENT,
    agentSlug: 'tony-stark',
    actionId: 'creativita-statiche',
    level: 'spend',
    isPublication: false,
    title: 'Due immagini',
    rationale: '',
    estimatedImpact: null,
    estimatedCostEur: 0.18,
    payload: payload([{}, {}]),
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
    ...over,
  } as never);
  await w.capo.drafts.decide(d.id, { status: 'approved' });
  return d.id;
};

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);
const ready = (requestId: string): MediaOutcome => ({
  state: 'ready',
  requestId,
  content: PNG,
  extension: 'png',
});
const service = (answer: (r: MediaRequest) => MediaOutcome) => {
  const asked: MediaRequest[] = [];
  const media: MediaGenerator = {
    generate: async (r) => {
      asked.push(r);
      return answer(r);
    },
  };
  return { asked, media };
};

const runner = (extra: Record<string, unknown> = {}) =>
  new Runner({
    store: w.capo,
    executor: new FakeExecutor({
      responder: () => {
        throw new Error('Claude non serve a generare');
      },
    }),
    drive: w.drive,
    bus: w.bus,
    agents,
    outputWriter: driveOutputWriter({ drive: w.drive, store: w.capo.clients }),
    spendPricer: (q: { count: number }) => ({ eur: 0.09 * q.count, unverified: true }),
    ...extra,
  } as never);
const launch = (r: Runner, id: string, over: Record<string, unknown> = {}) =>
  r.launch({
    workspaceId: WS,
    agentSlug: 'tony-stark',
    clientId: CLIENT,
    launchedBy: U.giovanni,
    deviceId: DEVICE.pcUfficio,
    approvedDraftId: id,
    spendConfirmedBy: U.giovanni,
    ...over,
  });
const costs = async (id: string) =>
  (
    await w.root.db.pg.query<Record<string, unknown>>(
      `select model, units::int, unit, cost_estimated_eur::float8 as eur, confirmed_by from cost_ledger where draft_id = $1 order by created_at`,
      [id],
    )
  ).rows;

describe('immagini generate dopo l’ok', () => {
  it('ogni immagine è su Drive, la spesa è registrata e la bozza è eseguita, senza Claude', async () => {
    const id = await approved();
    const { asked, media } = service((r) => ready(`r-${r.item.id}`));
    let preflight = 0;
    const r = await launch(runner({ media, preflight: async () => void preflight++ }), id);
    expect(r.outcome).toBe('delivered');
    expect(preflight).toBe(0);
    expect(asked.map((a) => a.item.id).sort()).toEqual(['V1_1080x1350', 'V2_1080x1350']);
    expect(r.run).toMatchObject({ status: 'succeeded', error: null });
    const d = await w.capo.drafts.get(id);
    expect(d).toMatchObject({ status: 'executed', executionAttempts: 1 });
    expect(d?.driveLinks).toHaveLength(2);
    expect(d?.driveLinks[0]).toMatchObject({ mimeType: 'image/png', logicalPath: '03_Marketing/Ads Meta' });
    expect(d?.driveLinks.map((l) => l.name).sort()[0]).toMatch(
      new RegExp(`tony-stark_Creatività V1 1080x1350 ${id.slice(0, 6)}\\.png$`),
    );
    expect(d?.executionResult).toMatchObject({
      esito: { summary: '2 immagini pronte su Drive', runId: r.run.id },
      spesaEur: 0.18,
    });
    const [one] = mediaResultsOf(d?.executionResult);
    expect(one?.file?.percorso).toMatch(/^drive:\/\/03_Marketing\/Ads Meta\/.*V1 1080x1350/);
    // il file è davvero quello generato
    expect((await w.drive.readBytes(one?.file?.id ?? '', { maxBytes: 100 })).bytes).toEqual(PNG);
    expect(await costs(id)).toEqual(
      Array(2).fill({
        model: 'nano-banana-2',
        units: 1,
        unit: 'generation',
        eur: 0.09,
        confirmed_by: U.giovanni,
      }),
    );
    expect(w.events.filter((e) => e.type === 'draft.executed').at(-1)?.payload).toMatchObject({
      draftId: id,
      ok: true,
    });
    // una seconda volta non parte
    const again = await launch(runner({ media }), id).catch((e) => e);
    expect(again).toBeInstanceOf(GateError);
    expect(asked).toHaveLength(2);
  });

  it('una non riesce: resta ritentabile e il secondo giro fa e paga solo quella', async () => {
    const id = await approved();
    const first = service((r) =>
      r.item.id.startsWith('V2')
        ? { state: 'failed', reason: 'prompt rifiutato dal servizio', requestId: null }
        : ready('r-1'),
    );
    const r1 = await launch(runner({ media: first.media }), id);
    expect(r1.outcome).toBe('blocked');
    expect(r1.run.error).toBe(
      '1 di 2 immagini su Drive. Non riuscite: V2, 1080×1350 (prompt rifiutato dal servizio)',
    );
    expect(await w.capo.drafts.get(id)).toMatchObject({ status: 'failed', executionUnverifiedAt: null });
    const second = service(() => ready('r-2'));
    const r2 = await launch(runner({ media: second.media }), id);
    expect(r2.outcome).toBe('delivered');
    expect(second.asked.map((a) => a.item.id)).toEqual(['V2_1080x1350']);
    const d = await w.capo.drafts.get(id);
    expect(d).toMatchObject({ status: 'executed', executionAttempts: 2 });
    expect(d?.driveLinks).toHaveLength(2);
    expect(await costs(id)).toHaveLength(2);
  });

  it('invio incerto: da verificare, e dopo il «non è andata» del Capo riparte senza rifare il resto', async () => {
    const id = await approved();
    const first = service((r) =>
      r.item.id.startsWith('V2') ? { state: 'uncertain', reason: 'rete caduta' } : ready('r-1'),
    );
    const r1 = await launch(runner({ media: first.media }), id);
    expect(r1.outcome).toBe('blocked');
    const d1 = await w.capo.drafts.get(id);
    expect(d1?.executionUnverifiedAt).toBeTruthy();
    // finché il Capo non controlla, niente nuovi tentativi
    const blocked = await launch(runner({ media: first.media }), id).catch((e) => e);
    expect(blocked).toBeInstanceOf(RunnerRefusal);
    await w.capo.drafts.confirmExecutionOutcome(id, 'not_executed', 'Non c’è nella cronologia');
    const second = service(() => ready('r-2'));
    const r2 = await launch(runner({ media: second.media }), id);
    expect(r2.outcome).toBe('delivered');
    expect(second.asked.map((a) => [a.item.id, a.resend])).toEqual([['V2_1080x1350', true]]);
    // anche il link della prima immagine, che l'esito incerto non aveva registrato
    expect((await w.capo.drafts.get(id))?.driveLinks).toHaveLength(2);
    expect(await costs(id)).toHaveLength(2);
  });

  /** Il computer si è spento a metà: sulla bozza resta l'ultima fotografia, e la presa in carico scade. */
  const crashed = async (generazioni: Array<Record<string, unknown>>) => {
    const id = await approved();
    const c = await w.capo.drafts.claimExecution(id, 3600, { idempotent: false });
    const attempt = c?.executionAttempts ?? 0;
    await w.capo.drafts.beginExecution(id, attempt);
    await w.capo.drafts.saveExecutionProgress(id, attempt, { generazioni, inCorso: true } as never);
    await w.root.db.pg.exec(
      `begin; set local hq.draft_execution = 'on'; update drafts set execution_lease_until = now() - interval '1 minute' where id = '${id}'; commit;`,
    );
    return { id, attempt };
  };
  const V1 = { id: 'V1_1080x1350', etichetta: 'V1', file: null, pagata: false, motivo: null };
  const V2 = { ...V1, id: 'V2_1080x1350', etichetta: 'V2' };

  it('computer spento a metà, tutto noto: un altro riprende da lì senza chiedere niente', async () => {
    const { id, attempt } = await crashed([
      { ...V1, stato: 'non-riuscita', richiesta: 'r-1' },
      { ...V2, stato: 'non-riuscita', richiesta: null },
    ]);
    const { asked, media } = service((r) => ready(r.requestId ?? 'r-2'));
    const r = await launch(runner({ media }), id);
    expect(r.outcome).toBe('delivered');
    expect(asked.map((a) => [a.item.id, a.requestId, a.resend]).sort()).toEqual([
      ['V1_1080x1350', 'r-1', false],
      ['V2_1080x1350', null, false],
    ]);
    expect(await w.capo.drafts.get(id)).toMatchObject({ status: 'executed', executionAttempts: attempt + 1 });
    expect(await costs(id)).toHaveLength(2);
    // il computer di prima, se si risveglia, non scrive più: quindi non invia più
    const late = await w.capo.drafts.saveExecutionProgress(id, attempt, {}).catch((e) => e as Error);
    expect(String(late)).toMatch(/non è più questa/);
  });

  it('spento durante un invio: si ferma e chiede al Capo, che chiude solo quella', async () => {
    const { id } = await crashed([
      { ...V1, stato: 'da-verificare', richiesta: null },
      { ...V2, stato: 'non-riuscita', richiesta: null },
    ]);
    const { asked, media } = service(() => ready('r-2'));
    expect(await launch(runner({ media }), id).catch((e) => e)).toBeInstanceOf(RunnerRefusal);
    expect((await w.capo.drafts.get(id))?.executionUnverifiedAt).toBeTruthy();
    const half = await w.capo.drafts.confirmExecutionOutcome(id, 'partial');
    expect(half).toMatchObject({ status: 'failed', executionUnverifiedAt: null });
    const r = await launch(runner({ media }), id);
    expect(r.outcome).toBe('delivered');
    expect(asked.map((a) => a.item.id)).toEqual(['V2_1080x1350']);
  });

  it('l’avanzamento lo scrive solo chi ha preso in carico la bozza, e la tiene viva', async () => {
    const id = await approved();
    const save = (who: typeof w.capo, attempt: number, result: unknown = { generazioni: [] }) =>
      who.drafts.saveExecutionProgress(id, attempt, result as never).then(
        () => 'ok',
        (e) => String(e),
      );
    expect(await save(w.capo, 0)).toMatch(/non è più questa/);
    const c = await w.capo.drafts.claimExecution(id, 60, { idempotent: false });
    const attempt = c?.executionAttempts ?? 0;
    expect(await save(w.operatore, attempt)).toMatch(/altra persona/);
    expect(await save(w.capo, attempt + 1)).toMatch(/non è più questa/);
    expect(await save(w.capo, attempt, 'testo')).toMatch(/avanzamento non valido/);
    expect(await save(w.capo, attempt)).toBe('ok');
    const lease = new Date((await w.capo.drafts.get(id))?.executionLeaseUntil ?? 0).getTime();
    expect(lease - Date.now()).toBeGreaterThan(20 * 60_000);
    // chiusa la bozza, niente la riapre
    await w.capo.drafts.markExecuted(id, { ok: true, attempt, executionResult: {} });
    expect(await save(w.capo, attempt)).toMatch(/non è più questa/);
  });

  it('un lavoro inserito a mano con lo stesso id non prende il posto di quello vero', async () => {
    const id = await approved();
    await w.root.db.pg.query(
      `insert into job_queue (workspace_id, client_id, kind, agent_slug, source, payload, dedupe_key, created_by)
       values ($1, $2, 'agent_run', 'tony-stark', 'manual', $3::jsonb, $4, $5)`,
      [WS, CLIENT, JSON.stringify({ approvedDraftId: id }), `finto:${id}`, U.operatore],
    );
    const job = await w.capo.drafts.enqueueExecution?.(id, []);
    const row = await w.root.db.pg.query<{ payload: Record<string, unknown> }>(
      'select payload from job_queue where id = $1',
      [job],
    );
    expect(row.rows[0]?.payload).toMatchObject({ approvedDraftId: id, spendConfirmedBy: U.giovanni });
  });

  it('senza conferma del Capo, senza MuAPI o senza cartella: non parte e non consuma tentativi', async () => {
    const id = await approved();
    const { asked, media } = service(() => ready('r'));
    const refuse = async (r: Promise<unknown>) => {
      const e = await r.catch((x) => x);
      expect(e).toBeInstanceOf(RunnerRefusal);
      return (e as RunnerRefusal).message;
    };
    expect(await refuse(launch(runner({ media }), id, { spendConfirmedBy: null }))).toMatch(
      /conferma del Capo/,
    );
    expect(await refuse(launch(runner(), id))).toMatch(/non sa generare 2 immagini: serve MuAPI/);
    expect(await refuse(launch(runner({ media, outputWriter: undefined }), id))).toMatch(
      /manca la cartella Drive del cliente/,
    );
    expect(asked).toHaveLength(0);
    expect(await w.capo.drafts.get(id)).toMatchObject({ status: 'approved', executionAttempts: 0 });
  });

  it('parte da una foto del cliente solo se è nella sua cartella', async () => {
    const root = '1DemoPilotRootFolderId000';
    const photo = await w.drive.upload({
      parentId: root,
      name: 'sala.jpg',
      mimeType: 'image/jpeg',
      content: PNG,
      logicalPath: '01_Materiali cliente',
    });
    await w.capo.clients.upsertDriveFiles([
      {
        workspaceId: WS,
        clientId: CLIENT,
        driveFileId: photo.fileId,
        name: 'sala.jpg',
        mimeType: 'image/jpeg',
        logicalPath: '01_Materiali cliente',
        url: photo.url,
        sizeBytes: 4,
        modifiedAt: '2026-12-20T10:00:00.000Z',
        uploadedByName: null,
        runId: null,
        draftId: null,
      },
    ]);
    const id = await approved({
      payload: payload([
        { modello: 'nano-banana-2-edit', immagine_di_partenza: 'drive://01_Materiali cliente/sala.jpg' },
        { modello: 'nano-banana-2-edit', immagine_di_partenza: 'drive://01_Materiali cliente/altrui.jpg' },
      ]),
    });
    const { asked, media } = service(() => ready('r'));
    const r = await launch(runner({ media }), id);
    expect(asked.map((a) => [a.item.id, a.startImage?.name])).toEqual([['V1_1080x1350', 'sala.jpg']]);
    expect(r.run.error).toMatch(/V2, 1080×1350 \(immagine di partenza non leggibile: .*non è tra i file/);
  });
});

describe('file del cliente caricati dal browser', () => {
  const use = (id: string, name: string, input: Record<string, unknown>) => ({
    type: 'tool_use' as const,
    id,
    name: `mcp__hq-browser__${name}`,
    input: input as never,
  });
  const upload = (value: string) =>
    approved({
      actionId: 'carica-annunci',
      level: 'action',
      title: 'Carica gli annunci',
      estimatedCostEur: null,
      payload: {
        browser: {
          domain: HOST,
          effect: 'carica l’immagine',
          steps: [
            { kind: 'open', url: `https://${HOST}/post` },
            { kind: 'upload', target: 'Immagine', value },
          ],
        },
      },
    });
  const out = renderHqOutput({
    schema: 'hq-output/1',
    agent: 'tony-stark',
    automationId: null,
    status: 'ok',
    summary: 'Caricata',
    browser: { reason: 'nessun connettore carica le immagini', domains: [HOST] },
  } as never);

  it('il runner scarica il file e il piano porta il percorso vero, uguale per guardia e agente', async () => {
    const files = new Map<string, Uint8Array>();
    const cleared: string[] = [];
    const support = {
      available: true,
      files: {
        put: async (runId: string, name: string, data: Uint8Array) => {
          const path = `C:/hq/${runId}/${name}`;
          files.set(path, data);
          return path;
        },
        clear: async (runId: string) => void cleared.push(runId),
      },
    };
    const id = await upload('drive://01_Materiali cliente/sala.jpg');
    const site = new FakeBrowserMcp();
    let plan: ActionGuardPolicy['browser'] = null;
    const executor = new FakeExecutor({
      browser: site,
      responder: (req) => {
        plan = (JSON.parse(readFileSync(req.actionGuard?.policyFile as string, 'utf8')) as ActionGuardPolicy)
          .browser;
        const path = [...files.keys()][0] as string;
        expect(req.prompt).toContain(path);
        return {
          text: out,
          events: [
            use('s1', 'browser_navigate', { url: `https://${HOST}/post` }),
            use('s2', 'browser_file_upload', { paths: [path] }),
          ],
        };
      },
    });
    const r = await launch(runner({ executor, browser: support }), id, { spendConfirmedBy: null });
    const path = `C:/hq/${r.run.id}/1 sala.jpg`;
    expect([...files]).toEqual([[path, PNG]]);
    expect((plan as unknown as { plan: Array<{ value?: string }> }).plan[1]?.value).toBe(path);
    expect(site.calls.map((c) => c.tool)).toEqual(['browser_navigate', 'browser_file_upload']);
    expect(await w.capo.drafts.get(id)).toMatchObject({ status: 'executed' });
    expect(cleared).toEqual([r.run.id]);
    // il percorso del computer non resta sulla bozza
    expect(JSON.stringify((await w.capo.drafts.get(id))?.payload)).not.toContain('C:/hq');
  });

  it('un documento personale citato con il suo indirizzo non si carica', async () => {
    const doc = await w.drive.upload({
      parentId: '1DemoPilotRootFolderId000',
      name: 'carta d’identità titolare.pdf',
      mimeType: 'application/pdf',
      content: PNG,
      logicalPath: '01_Materiali cliente',
    });
    await w.capo.clients.upsertDriveFiles([
      {
        workspaceId: WS,
        clientId: CLIENT,
        driveFileId: doc.fileId,
        name: 'carta d’identità titolare.pdf',
        mimeType: 'application/pdf',
        logicalPath: '01_Materiali cliente',
        url: doc.url,
        sizeBytes: 4,
        modifiedAt: '2026-12-20T10:00:00.000Z',
        uploadedByName: null,
        runId: null,
        draftId: null,
      },
    ]);
    const id = await upload(`https://drive.google.com/file/d/${doc.fileId}/view`);
    const e = await launch(runner({ browser: { available: true } }), id, { spendConfirmedBy: null }).catch(
      (x) => x,
    );
    expect(e).toBeInstanceOf(RunnerRefusal);
    expect((e as Error).message).toMatch(/sembra un documento personale/);
  });

  it('un file che non è del cliente ferma tutto prima di iniziare', async () => {
    const id = await upload('drive://01_Materiali cliente/listino-altrui.pdf');
    const e = await launch(runner({ browser: { available: true } }), id, { spendConfirmedBy: null }).catch(
      (x) => x,
    );
    expect(e).toBeInstanceOf(RunnerRefusal);
    expect((e as Error).message).toMatch(/file che non trovo nella cartella Drive del cliente: drive:\/\//);
    expect(await w.capo.drafts.get(id)).toMatchObject({ executionAttempts: 0 });
  });
});
