import { fileURLToPath } from 'node:url';
import {
  type AdaptedMedia,
  AgentRegistry,
  afterSocialDecision,
  afterSocialExecution,
  approvedPlanDraft,
  composeSocialPosts,
  type Draft,
  FakeExecutor,
  type HqStore,
  type JsonValue,
  type MediaGenerator,
  type MediaRequest,
  type MontageRequest,
  montageResultOf,
  Runner,
  RunnerRefusal,
  recentOutcomes,
  recordClientDecision,
  relinkSocialPosts,
  Scheduler,
  type SocialPost,
  type SocialPostPayload,
  settlePlan,
  socialPostIsAutomatic,
  socialPostTitle,
} from '@hq/core';
import { driveOutputWriter } from '@hq/drive';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PgGateway } from '../src/pglite.ts';
import { createClientProfileRepository } from '../src/store/client-profile.ts';
import { CLIENT, createWorld, DEVICE, errorOf, U, type World, WS } from './world.ts';

/**
 * Il social di un mese da cima a fondo (decisione 564) con database, Runner e scheduler veri: piano approvato → sì del
 * cliente → immagini e reel → post pronti → programmati. Generatore e montaggio finti: nessuna spesa, niente esce.
 */
const REAL_AGENTS = fileURLToPath(new URL('../../../agents/', import.meta.url));
const SOLE = 'wanda-maximoff';
const PIA = 'kara-danvers';
const JPG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]);
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

let w: World;
let real: AgentRegistry;
beforeAll(async () => {
  w = await createWorld();
  real = new AgentRegistry({ store: w.capo, agentsDir: REAL_AGENTS });
  await real.sync(WS);
  for (const a of [SOLE, PIA]) await w.capo.clients.setAgentEnabled(CLIENT, a, true);
  // le scelte dell'agenzia e quelle del cliente, che vincono
  await w.capo.agents.setWorkspaceOptions(WS, SOLE, { post_a_settimana: 3, reel_al_mese: 2 });
  await createClientProfileRepository(new PgGateway(w.root.db, U.giovanni)).setAgentOptions(
    WS,
    CLIENT,
    SOLE,
    {
      post_a_settimana: 5,
    },
  );
  // le foto e i video del cliente, già nell'indice
  const folder = await w.drive.ensureFolder('1DemoPilotRootFolderId000', '02_Materiali');
  for (const [name, content, mimeType] of [
    ['sala.jpg', JPG, 'image/jpeg'],
    ['giro.mp4', new Uint8Array([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70, 1]), 'video/mp4'],
  ] as const) {
    const link = await w.drive.upload({
      parentId: folder.folder.id,
      name,
      mimeType,
      content,
      logicalPath: '02_Materiali',
    });
    await w.capo.clients.upsertDriveFiles([
      {
        workspaceId: WS,
        clientId: CLIENT,
        driveFileId: link.fileId,
        name,
        mimeType,
        logicalPath: '02_Materiali',
        url: link.url,
        sizeBytes: content.length,
        modifiedAt: new Date().toISOString(),
        uploadedByName: 'cliente',
        runId: null,
        draftId: null,
      } as never,
    ]);
  }
});
afterAll(async () => {
  await w.close();
});

const uscita = (itemRef: string, giorno: string, formato: string, over: Record<string, unknown> = {}) => ({
  itemRef,
  data_ora: `2027-01-${giorno}T18:00:00+01:00`,
  canali: ['facebook', 'instagram'],
  formato,
  rubrica: 'Dietro le quinte',
  caption: `Testo di ${itemRef}`,
  hashtag: ['#palestra'],
  visual: { fonte: 'da-produrre', descrizione: 'La sala al mattino' },
  ...over,
});
const USCITE = [
  uscita('item_01', '05', 'post', {
    visual: { fonte: 'foto-cliente', materiali_drive: ['drive://02_Materiali/sala.jpg'] },
  }),
  uscita('item_02', '08', 'carosello'),
  uscita('item_03', '12', 'reel'),
  uscita('item_04', '15', 'storia', { canali: ['instagram'] }),
];

const newDraft = (agentSlug: string, actionId: string, payload: unknown, over: Partial<Draft> = {}) =>
  w.operatore.drafts.create({
    workspaceId: WS,
    runId: null,
    clientId: CLIENT,
    agentSlug,
    actionId,
    level: 'draft',
    isPublication: false,
    title: 'Piano di gennaio',
    rationale: '',
    estimatedImpact: null,
    estimatedCostEur: null,
    payload: payload as JsonValue,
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
  });
const approve = async (id: string) => {
  await w.capo.drafts.decide(id, { status: 'approved' });
  return (await w.capo.drafts.get(id)) as Draft;
};
const capo = () => ({ store: w.capo as HqStore, userId: U.giovanni });
const planOf = async (period = '2027-01') =>
  (await w.capo.socialReader.listPlans(CLIENT)).find((p) => p.period === period)!;
const posts = async () =>
  (await w.capo.drafts.list(WS, { clientId: CLIENT, actionId: 'pubblica-post' })).sort((a, b) =>
    a.title.localeCompare(b.title),
  );
const payloadOf = (d: Draft) => d.payload as unknown as SocialPostPayload;

/** Generatore finto: tiene il conto di ciò che gli si chiede. */
function studio(over: Partial<MediaGenerator> = {}) {
  const asked: MediaRequest[] = [];
  const adapted: string[] = [];
  const montages: MontageRequest[] = [];
  const media: MediaGenerator = {
    generate: async (r) => {
      asked.push(r);
      return r.item.kind === 'video'
        ? { state: 'ready', requestId: `r-${asked.length}`, content: PNG, extension: 'mp4' }
        : { state: 'ready', requestId: `r-${asked.length}`, content: PNG, extension: 'png' };
    },
    adapt: async (photo, item): Promise<AdaptedMedia> => {
      adapted.push(`${photo.name} ${item.size.width}x${item.size.height}`);
      return { content: JPG, extension: 'jpg' };
    },
    canMontage: async () => true,
    montage: async (m): Promise<AdaptedMedia> => {
      montages.push(m);
      return { content: PNG, extension: 'mp4', note: 'senza audio' };
    },
    ...over,
  };
  return { media, asked, adapted, montages };
}
const runner = (media?: MediaGenerator) =>
  new Runner({
    store: w.capo,
    executor: new FakeExecutor({
      responder: () => {
        throw new Error('Claude qui non serve');
      },
    }),
    drive: w.drive,
    bus: w.bus,
    agents: real,
    outputWriter: driveOutputWriter({ drive: w.drive, store: w.capo.clients }),
    spendPricer: (q: { count?: number }) => ({ eur: 0.09 * (q.count ?? 1), unverified: true }),
    ...(media ? { media } : {}),
  } as never);
const execute = (agentSlug: string, draftId: string, media?: MediaGenerator, confirm = true) =>
  runner(media).launch({
    workspaceId: WS,
    agentSlug,
    clientId: CLIENT,
    launchedBy: U.giovanni,
    deviceId: DEVICE.pcUfficio,
    approvedDraftId: draftId,
    ...(confirm ? { spendConfirmedBy: U.giovanni } : {}),
  });
/** Il lavoro che il database mette in coda dopo l'ok, con le capacità che chiede al computer. */
const queued = async (draftId: string) => {
  const gw = new PgGateway(w.root.db, U.giovanni);
  const id = await gw.rpc('enqueue_draft_execution', { p_draft_id: draftId }, 'scalar', {
    casts: { p_draft_id: 'uuid' },
  });
  const { rows } = await w.root.db.pg.query<{ required_capabilities: string[] }>(
    `update job_queue set status = 'cancelled' where id = $1 returning required_capabilities`,
    [id],
  );
  return rows[0]?.required_capabilities;
};
const scheduler = () => new Scheduler({ store: w.capo, manifests: () => real.list().map((a) => a.manifest) });

const visuals = (planId: string) => ({
  socialPlanId: planId,
  servizio: 'muapi',
  fonte_prezzi: 'listino',
  contenuti: [
    {
      itemRef: 'item_01',
      data_ora: '2027-01-05T18:00:00+01:00',
      canali: ['facebook', 'instagram'],
      formato: 'post',
      caption: 'Si comincia',
      hashtag: ['#palestra'],
      visual: {
        fonte: 'foto-cliente',
        formato: '1080x1350',
        immagini: 1,
        materiali_drive: ['drive://02_Materiali/sala.jpg'],
      },
      costo_stimato_eur: 0,
    },
    {
      itemRef: 'item_02',
      data_ora: '2027-01-08T18:00:00+01:00',
      canali: ['facebook', 'instagram'],
      formato: 'carosello',
      caption: 'Tre esercizi',
      visual: {
        fonte: 'generata',
        formato: '1080x1350',
        immagini: 2,
        modello: 'nano-banana-2',
        prompt: ['Manubri', 'Panca'],
      },
      costo_stimato_eur: 0.18,
    },
    {
      itemRef: 'item_04',
      data_ora: '2027-01-15T18:00:00+01:00',
      canali: ['instagram'],
      formato: 'storia',
      caption: 'Ci vediamo in sala',
      visual: {
        fonte: 'generata',
        formato: '1080x1920',
        immagini: 1,
        modello: 'nano-banana-2',
        prompt: ['La porta della palestra con scritto "Ci vediamo in sala"'],
      },
      costo_stimato_eur: 0.09,
    },
  ],
});
const reel = (planId: string, generata = true) => ({
  socialPlanId: planId,
  itemRef: 'item_03',
  data_pubblicazione: '2027-01-12T18:00:00+01:00',
  concept: 'Un giro in sala',
  durata_secondi: 8,
  formato: '1080x1920',
  hook: 'Entra con noi',
  scene: [
    {
      numero: 2,
      durata_secondi: 3,
      inquadratura: 'totale',
      azione: 'giro della sala',
      fonte: 'materiale-cliente',
      materiale_drive: 'drive://02_Materiali/giro.mp4',
    },
    {
      numero: 1,
      durata_secondi: 5,
      inquadratura: 'dettaglio',
      azione: 'mani sul bilanciere',
      testo_a_schermo: 'Entra con noi',
      ...(generata
        ? { fonte: 'generata' }
        : { fonte: 'materiale-cliente', materiale_drive: 'drive://02_Materiali/sala.jpg' }),
    },
    ...(generata
      ? []
      : [
          {
            numero: 3,
            durata_secondi: 3,
            inquadratura: 'solo testo',
            azione: 'invito',
            testo_a_schermo: 'Ti aspettiamo',
            fonte: 'testo',
            colore_sfondo: '#1F3A5F',
          },
        ]),
  ],
  audio: 'musica con licenza',
  sottotitoli: true,
  montaggio: ['scena 1', 'scena 2'],
  servizio: 'muapi',
  generazioni: generata
    ? [
        {
          scena: 1,
          modello: 'wan2.2-text-to-video',
          prompt: 'Mani sul bilanciere',
          durata_secondi: 5,
          costo_stimato_eur: 0.09,
        },
      ]
    : [],
  fonte_prezzi: 'listino',
});

/** Gli account del pianificatore di GoHighLevel, come se fossero già agganciati. */
function withAccounts(store: World['capo'], kinds: string[]): HqStore {
  const accounts = kinds.map((kind) => ({
    service: 'ghl',
    kind,
    externalId: `${kind}_1`,
    label: kind === 'user' ? 'Giovanni' : `Pagina ${kind}`,
  }));
  return new Proxy(store, {
    get: (t, k) =>
      k === 'clientExtras'
        ? new Proxy(t.clientExtras, {
            get: (x, m) => (m === 'listAccounts' ? async () => accounts : Reflect.get(x, m)),
          })
        : Reflect.get(t, k),
  }) as unknown as HqStore;
}

describe('dal piano al cliente', () => {
  it('l’ok interno salva le uscite e porta il piano al cliente; immagini e reel aspettano', async () => {
    const d = await newDraft(SOLE, 'piano-editoriale', { mese: '2027-01', uscite: USCITE.slice(0, 2) });
    const step = await afterSocialDecision(capo(), await approve(d.id));
    expect(step).toMatchObject({ kind: 'plan', plan: { period: '2027-01', status: 'client_review' } });
    const v = await w.capo.socialReader.latestVersion((await planOf()).id);
    expect(v?.items).toMatchObject([
      {
        ref: 'item_01',
        date: '2027-01-05',
        time: '18:00',
        format: 'post',
        visualSource: 'client',
        materials: ['drive://02_Materiali/sala.jpg'],
      },
      { ref: 'item_02', format: 'carousel', hashtags: ['#palestra'], visualSource: 'new' },
    ]);
    const r = await scheduler().handleDraftApproved({
      workspaceId: WS,
      draftId: d.id,
      agentSlug: SOLE,
      actionId: 'piano-editoriale',
      clientId: CLIENT,
    });
    expect(r.enqueued).toEqual([]);
    expect(r.skipped.map((s) => [s.automationId, s.reason]).sort()).toEqual([
      ['kara-danvers.produzione-reel', 'waits_client'],
      ['wanda-maximoff.visual-e-caption', 'waits_client'],
    ]);
    const next = await scheduler().followUps(WS, [d]);
    expect(next.get(d.id)?.every((f) => f.afterClient)).toBe(true);
  });

  it('il cliente chiede modifiche: servono le sue parole, e il piano nuovo torna da lui', async () => {
    const plan = await planOf();
    expect(await errorOf(recordClientDecision(w.capo, plan.id, { answer: 'changes', notes: ' ' }))).toMatch(
      /cosa vuole cambiare/,
    );
    const back = await recordClientDecision(w.capo, plan.id, {
      answer: 'changes',
      notes: 'Aggiungete un reel e una storia',
    });
    expect(back).toMatchObject({
      status: 'client_changes_requested',
      clientNotes: 'Aggiungete un reel e una storia',
    });
    // Sole riparte dalla coda comune, con le opzioni scelte per il cliente; due clic fanno un lavoro solo
    const at = new Date('2026-12-23T09:00:10Z');
    const sched = new Scheduler({
      store: w.capo,
      manifests: () => real.list().map((a) => a.manifest),
      now: () => at,
    });
    const again = { workspaceId: WS, planId: plan.id, automationId: 'wanda-maximoff.piano-editoriale' };
    const first = await sched.restartSocial(again);
    expect(first).toMatchObject({ errors: [], enqueued: [{ agentSlug: SOLE, clientId: CLIENT }] });
    expect((await sched.restartSocial(again)).skipped).toMatchObject([{ reason: 'duplicate' }]);
    const { rows } = await w.root.db.pg.query<{ payload: { options: object }; source: string }>(
      'select payload, source from job_queue where id = $1',
      [first.enqueued[0]?.jobId],
    );
    expect(rows[0]).toMatchObject({
      source: 'after_approval',
      payload: { options: { socialPlanId: plan.id, post_a_settimana: 5, reel_al_mese: 2 } },
    });
    // un lavoro di un altro agente o già di HQ non si lancia da qui
    for (const automationId of ['tony-stark.creativita-statiche', 'wanda-maximoff.pubblicazione-fb-ig'])
      expect(await sched.restartSocial({ ...again, automationId })).toEqual({
        enqueued: [],
        skipped: [],
        errors: [],
      });
    const d = await newDraft(SOLE, 'piano-editoriale', { mese: '2027-01', uscite: USCITE });
    const step = await afterSocialDecision(capo(), await approve(d.id));
    expect(step).toMatchObject({ kind: 'plan', plan: { id: plan.id, status: 'client_review' } });
    expect((await w.capo.socialReader.latestVersion(plan.id))?.items).toHaveLength(4);
    expect((await approvedPlanDraft(w.capo, plan))?.id).toBe(d.id);
  });

  it('una bozza vecchia, senza uscite leggibili, si approva ma dice perché non va avanti', async () => {
    const d = await newDraft(SOLE, 'piano-editoriale', { mese: '2027-04', uscite: ['testo libero'] });
    expect(await afterSocialDecision(capo(), await approve(d.id))).toMatchObject({
      kind: 'plan_refused',
      reason: expect.stringContaining('uscita 1'),
    });
  });
});

describe('il cliente dice sì', () => {
  it('prima del sì non si produce niente', async () => {
    const plan = await planOf();
    const r = await runner(studio().media)
      .launch({
        workspaceId: WS,
        agentSlug: SOLE,
        clientId: CLIENT,
        automationId: 'wanda-maximoff.visual-e-caption',
        launchedBy: U.giovanni,
        deviceId: DEVICE.pcUfficio,
      })
      .catch((e: Error) => e);
    expect((r as Error).message).toMatch(/nessun piano editoriale approvato dal cliente/);
    expect(plan.status).toBe('client_review');
  });

  it('partono Sole e Pia con il piano giusto, una volta sola', async () => {
    const plan = await planOf();
    expect(await recordClientDecision(w.capo, plan.id, { answer: 'yes' })).toMatchObject({
      status: 'production',
    });
    // premuto due volte: non è un errore
    expect((await recordClientDecision(w.capo, plan.id, { answer: 'yes' })).status).toBe('production');
    const r = await scheduler().handlePlanApproved({ workspaceId: WS, planId: plan.id });
    expect(r.errors).toEqual([]);
    expect(r.enqueued.map((e) => e.automationId).sort()).toEqual([
      'kara-danvers.produzione-reel',
      'wanda-maximoff.visual-e-caption',
    ]);
    const draft = await approvedPlanDraft(w.capo, plan);
    const { rows } = await w.root.db.pg.query<{ source: string; payload: Record<string, unknown> }>(
      `select source, payload from job_queue where agent_slug = any($1) and dedupe_key like 'after_approval:%'`,
      [[SOLE, PIA]],
    );
    expect(rows).toHaveLength(2);
    for (const row of rows)
      expect(row.payload).toMatchObject({ draftId: draft?.id, options: { socialPlanId: plan.id } });
    const again = await scheduler().handlePlanApproved({ workspaceId: WS, planId: plan.id });
    expect(again.enqueued).toEqual([]);
  });

  it('chi prepara la spesa riceve i modelli con i prezzi, chi scrive un report no', async () => {
    const plan = await planOf();
    const promptOf = async (automationId: string, options: Record<string, string>) => {
      let prompt = '';
      await new Runner({
        store: w.capo,
        executor: new FakeExecutor((req) => {
          prompt = req.prompt;
          return 'niente';
        }),
        drive: w.drive,
        bus: w.bus,
        agents: real,
        outputWriter: driveOutputWriter({ drive: w.drive, store: w.capo.clients }),
        spendPricer: () => ({ eur: 0.0855, unverified: true }),
      } as never)
        .launch({
          workspaceId: WS,
          agentSlug: SOLE,
          clientId: CLIENT,
          launchedBy: U.giovanni,
          deviceId: DEVICE.pcUfficio,
          automationId,
          options,
        } as never)
        .catch(() => null);
      return prompt;
    };
    const spend = await promptOf('wanda-maximoff.visual-e-caption', { socialPlanId: plan.id });
    expect(spend).toContain('## Modelli per immagini e video, con il prezzo');
    expect(spend).toContain("- `nano-banana-2`: 0,09 € l'una");
    const report = await promptOf('wanda-maximoff.report-social', {});
    expect(report).toContain('## Formato della consegna');
    expect(report).not.toContain('## Modelli per immagini e video');
  });
});

describe('dai file ai post', () => {
  it('le immagini approvate si generano, le foto del cliente si ritagliano, e nascono i post', async () => {
    const plan = await planOf();
    const d = await newDraft(SOLE, 'visual-e-caption', visuals(plan.id), {
      level: 'spend',
      estimatedCostEur: 0.27,
      title: 'Immagini di gennaio',
    });
    await approve(d.id);
    expect(await queued(d.id)).toEqual(['media']);
    const s = studio();
    const before = w.events.length;
    const r = await execute(SOLE, d.id, s.media);
    expect(r.run.error).toBeNull();
    expect(s.asked.map((a) => a.item.id).sort()).toEqual(['item_02_1', 'item_02_2', 'item_04_1']);
    expect(s.adapted).toEqual(['sala.jpg 1080x1350']);
    const done = await w.capo.drafts.get(d.id);
    expect(done).toMatchObject({ status: 'executed', executionResult: { spesaEur: 0.27 } });
    // i file del mese stanno insieme, con il nome dell'uscita
    expect(new Set(done?.driveLinks.map((l) => l.logicalPath))).toEqual(
      new Set(['04_Social/Contenuti/2027-01']),
    );
    expect(done?.driveLinks.map((l) => l.name).join(' ')).toMatch(/Post \d\d-\d\d \d\d\.\d\d immagine 2/);

    const list = await posts();
    expect(list.map((x) => payloadOf(x).itemRef).sort()).toEqual(['item_01', 'item_02', 'item_04']);
    const carousel = list.find((x) => payloadOf(x).itemRef === 'item_02')!;
    expect(carousel).toMatchObject({
      status: 'pending',
      requiresCapo: true,
      isPublication: true,
      agentSlug: SOLE,
      title: expect.stringMatching(/^Carosello di venerdì 8 gennaio alle 18:00 su Facebook e Instagram/),
    });
    expect(payloadOf(carousel)).toMatchObject({
      socialPlanId: plan.id,
      scheduledAt: '2027-01-08T17:00:00.000Z',
      caption: 'Tre esercizi',
      media: [{ tipo: 'image/png' }, { tipo: 'image/png' }],
    });
    // senza account collegati si pubblica a mano, con i passi scritti
    expect(payloadOf(carousel).mcp).toBeUndefined();
    expect(payloadOf(carousel).istruzioni_operatore?.join(' ')).toMatch(
      /Programma per il giorno e l’ora scritti qui/,
    );
    // spostato di un'ora in Approvazioni: il titolo dice la data vera
    expect(
      socialPostTitle({
        ...carousel,
        payload: { ...payloadOf(carousel), scheduledAt: '2027-01-09T18:00:00.000Z' } as never,
      }),
    ).toMatch(/^Carosello di sabato 9 gennaio alle 19:00 su Facebook e Instagram: /);
    expect(carousel.rationale).toMatch(/non sono collegati al pianificatore social/);
    // la storia non ha testo: è dentro l'immagine
    expect(payloadOf(list.find((x) => payloadOf(x).itemRef === 'item_04')!).caption).toBeUndefined();
    // una notizia sola per tre post
    const news = w.events.slice(before).filter((e) => e.type === 'draft.created');
    expect(news).toHaveLength(1);
    expect(news[0]?.payload).toMatchObject({ more: 2 });
    // manca ancora il reel: il piano resta in lavorazione
    expect((await planOf()).status).toBe('production');
  });

  it('rifarlo non crea doppioni', async () => {
    expect(await composeSocialPosts(capo(), (await planOf()).id)).toEqual([]);
    expect(await posts()).toHaveLength(3);
  });

  it('un computer senza ffmpeg non paga clip che non saprebbe montare', async () => {
    const plan = await planOf();
    const d = await newDraft(PIA, 'produzione-reel', reel(plan.id), {
      level: 'spend',
      estimatedCostEur: 0.09,
      title: 'Reel di prova',
    });
    await approve(d.id);
    const s = studio({ canMontage: async () => false });
    const e = await execute(PIA, d.id, s.media).catch((x) => x);
    expect(e).toBeInstanceOf(RunnerRefusal);
    expect(e.message).toMatch(/ffmpeg/);
    expect(s.asked).toEqual([]);
    expect(await w.capo.drafts.get(d.id)).toMatchObject({ status: 'approved' });

    // montaggio andato male: le clip restano, «Riprova» rifà solo quello
    const bad = studio({
      montage: async () => {
        throw new Error('ffmpeg si è fermato');
      },
    });
    const r1 = await execute(PIA, d.id, bad.media);
    expect(r1.run.error).toMatch(/Reel non montato: ffmpeg si è fermato/);
    expect(bad.asked).toHaveLength(1);
    expect(await posts()).toHaveLength(3);
    const good = studio();
    const r2 = await execute(PIA, d.id, good.media);
    expect(r2.outcome).toBe('delivered');
    expect(good.asked).toEqual([]);
    // nell'ordine delle scene, non in quello in cui sono scritte
    expect(
      good.montages[0]?.scenes.map((x) => [x.seconds, x.text, 'name' in x.media && x.media.name.slice(-4)]),
    ).toEqual([
      [5, 'Entra con noi', '.mp4'],
      [3, null, '.mp4'],
    ]);
    const done = await w.capo.drafts.get(d.id);
    expect(montageResultOf(done?.executionResult)).toMatchObject({
      stato: 'salvata',
      motivo: 'senza audio',
      file: { percorso: expect.stringContaining('04_Social/Reel/2027-01') },
    });
    const post = (await posts()).find((x) => payloadOf(x).itemRef === 'item_03')!;
    expect(payloadOf(post)).toMatchObject({
      formato: 'reel',
      caption: 'Testo di item_03\n\n#palestra',
      media: [{ tipo: 'video/mp4' }],
    });
    // ogni uscita ha il suo post: tocca all'ultimo ok
    expect((await planOf()).status).toBe('content_review');
  });

  it('un reel fatto solo con i file del cliente non chiede conferme di spesa e non registra costi', async () => {
    const plan = await planOf();
    const d = await newDraft(PIA, 'produzione-reel', reel(plan.id, false), {
      level: 'spend',
      estimatedCostEur: 0,
    });
    await approve(d.id);
    // niente da pagare: basta un computer acceso, anche senza MuAPI
    expect(await queued(d.id)).toEqual([]);
    const s = studio();
    const r = await execute(PIA, d.id, s.media, false);
    expect(r.outcome).toBe('delivered');
    expect(s.asked).toEqual([]);
    // il solo testo non cerca nessun file: arriva a chi monta con il suo colore
    expect(s.montages[0]?.scenes.at(-1)).toEqual({
      seconds: 3,
      text: 'Ti aspettiamo',
      media: { background: '#1F3A5F' },
    });
    const { rows } = await w.root.db.pg.query('select 1 from cost_ledger where draft_id = $1', [d.id]);
    expect(rows).toEqual([]);
  });
});

describe('i post si approvano e si programmano', () => {
  it('con gli account collegati il post porta le chiamate esatte; con un canale solo, l’altro è a mano', async () => {
    const plan = await planOf();
    const one = (await posts()).find((x) => payloadOf(x).itemRef === 'item_01')!;
    await w.capo.drafts.decide(one.id, { status: 'rejected', reason: 'lo rifaccio con gli account' });
    // rifiutato: non si rifà da solo
    const linked = { store: withAccounts(w.capo, ['location', 'facebook', 'user']), userId: U.giovanni };
    expect(await composeSocialPosts(linked, plan.id)).toEqual([]);
    const made = await composeSocialPosts(linked, plan.id, { onlyRef: 'item_01' });
    expect(made.map((d) => payloadOf(d).canali)).toEqual([['facebook'], ['instagram']]);
    const [auto, hand] = made as [Draft, Draft];
    expect(payloadOf(auto)).toMatchObject({
      account: [{ id: 'facebook_1', canale: 'facebook' }],
      utente: { id: 'user_1' },
      locationId: 'location_1',
    });
    expect(payloadOf(auto).mcp).toHaveLength(2);
    expect(auto.rationale).toMatch(/si programma da solo/);
    expect(payloadOf(hand).mcp).toBeUndefined();
    expect(hand.rationale).toMatch(/Instagram non è collegato/);
  });

  it('trovati gli account, i post a mano in attesa diventano automatici da soli (decisione 571)', async () => {
    const all = ['location', 'facebook', 'instagram', 'user'];
    const as = (store: World['capo'], userId: string, kinds = all) =>
      relinkSocialPosts({ store: withAccounts(store, kinds), userId }, WS, CLIENT);
    const waiting = async () => (await posts()).filter((d) => d.status === 'pending');
    const auto = (list: Draft[]) => list.filter((d) => socialPostIsAutomatic(payloadOf(d)));
    // la data cambiata da una persona non si perde
    const moved = (await waiting()).find((d) => payloadOf(d).itemRef === 'item_03')!;
    const at = '2027-01-13T09:30:00.000Z';
    await w.capo.drafts.updatePayload(moved.id, { ...payloadOf(moved), scheduledAt: at } as never);
    const before = await waiting();
    expect(auto(before)).toHaveLength(1);
    // manca ancora un account, o non è il Capo (solo lui toglie una pubblicazione): non cambia niente
    expect(await as(w.capo, U.giovanni, ['location', 'facebook', 'user'])).toEqual([]);
    expect(await as(w.manager, U.socio)).toEqual([]);
    // una che qualcun altro sta modificando resta com'è
    const busy = before.find((d) => payloadOf(d).itemRef === 'item_04')!;
    await w.manager.drafts.lock(busy.id, 60);
    const made = await as(w.capo, U.giovanni);
    expect(made.map((d) => payloadOf(d).itemRef).sort()).toEqual(['item_01', 'item_02', 'item_03']);
    expect((await waiting()).map((d) => d.id)).toContain(busy.id);
    await w.manager.drafts.unlock(busy.id);
    expect((await as(w.capo, U.giovanni)).map((d) => payloadOf(d).itemRef)).toEqual(['item_04']);
    expect(await as(w.capo, U.giovanni)).toEqual([]);

    const after = await waiting();
    expect(auto(after)).toHaveLength(before.length);
    const same = (list: Draft[]) =>
      list
        .map(payloadOf)
        .map((p) => [p.itemRef, p.canali, p.formato, p.scheduledAt, p.caption, p.media])
        .sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
    expect(same(after)).toEqual(same(before));
    expect(after.find((d) => payloadOf(d).itemRef === 'item_03')).toMatchObject({
      title: expect.stringMatching(/^Reel di mercoledì 13 gennaio alle 10:30 su Facebook e Instagram: /),
      rationale: expect.stringMatching(/si programma da solo/),
    });
    expect((await planOf()).status).toBe('content_review');
  });

  it('l’ok all’ultimo post porta il piano in pubblicazione', async () => {
    for (const d of (await posts()).filter((x) => x.status === 'pending')) {
      expect((await planOf()).status).toBe('content_review');
      await afterSocialDecision(capo(), await approve(d.id));
    }
    expect((await planOf()).status).toBe('publishing');
    expect((await settlePlan(w.capo, (await planOf()).id))?.status).toBe('publishing');
  });

  it('un post fatto entra nel calendario del cliente, uno per canale', async () => {
    const d = (await posts()).find((x) => payloadOf(x).itemRef === 'item_02')!;
    await w.capo.drafts.claimExecution(d.id, 60, { idempotent: false });
    const attempt = (await w.capo.drafts.get(d.id))?.executionAttempts ?? 0;
    await w.capo.drafts.markExecuted(d.id, {
      ok: true,
      attempt,
      executionResult: { esito: {}, prova: {}, idEsterno: 'post_ghl_1' },
    });
    expect(await afterSocialExecution(capo(), d.id)).toMatchObject({ kind: 'scheduled' });
    await afterSocialExecution(capo(), d.id);
    const { rows } = await w.root.db.pg.query(
      `select channel, status, external_id, item_ref from social_posts where item_ref = 'item_02' order by channel`,
    );
    expect(rows).toEqual([
      { channel: 'facebook', status: 'scheduled', external_id: 'post_ghl_1', item_ref: 'item_02' },
      { channel: 'instagram', status: 'scheduled', external_id: 'post_ghl_1', item_ref: 'item_02' },
    ]);
  });

  it('il report della settimana riceve i post con il loro esito, non quelli programmati (decisione 569)', async () => {
    const plan = await planOf();
    const ago = (days: number) => new Date(Date.now() - days * 24 * 3_600_000).toISOString();
    const add = (
      itemRef: string,
      scheduledAt: string,
      status: SocialPost['status'],
      lastError: string | null,
    ) =>
      w.capo.social.upsertPost({
        workspaceId: WS,
        planId: plan.id,
        clientId: CLIENT,
        itemRef,
        channel: 'facebook',
        scheduledAt,
        caption: `Testo di ${itemRef}`,
        assets: [],
        status,
        approvedBy: U.giovanni,
        externalId: `rep_${itemRef}`,
        publishedUrl: status === 'published' ? 'https://www.facebook.com/p/1' : null,
        publishedAt: null,
        attempts: 1,
        lastError,
      });
    await add('r_uscito', ago(3), 'published', null);
    await add('r_perso', ago(2), 'failed', 'Token scaduto');
    await add('r_dubbio', ago(1), 'scheduled', null);
    await add('r_vecchio', ago(20), 'published', null);
    expect(await recentOutcomes(w.capo, CLIENT)).toMatchObject([
      { uscita: 'r_uscito', esito: 'uscito', dettaglio: 'https://www.facebook.com/p/1' },
      { uscita: 'r_perso', esito: 'non uscito', dettaglio: 'Token scaduto' },
      { uscita: 'r_dubbio', esito: 'da verificare', dettaglio: null },
    ]);
    let prompt = '';
    const claude = new FakeExecutor((req) => {
      prompt = `${req.systemPrompt ?? ''}\n${req.prompt}`;
      return 'niente';
    });
    await new Runner({
      store: w.capo,
      executor: claude,
      drive: w.drive,
      bus: w.bus,
      agents: real,
      outputWriter: driveOutputWriter({ drive: w.drive, store: w.capo.clients }),
    } as never)
      .launch({
        workspaceId: WS,
        agentSlug: SOLE,
        clientId: CLIENT,
        launchedBy: U.giovanni,
        deviceId: DEVICE.pcUfficio,
        automationId: 'wanda-maximoff.report-social',
      })
      .catch(() => null);
    expect(prompt).toContain('uscite_recenti');
    expect(prompt).toContain('Token scaduto');
    expect(prompt).not.toContain('r_vecchio');
  });

  it('un operatore non può dire il sì del cliente', async () => {
    const plan = await w.capo.social.createPlan({ workspaceId: WS, clientId: CLIENT, period: '2027-06' });
    const d = await newDraft(SOLE, 'piano-editoriale', {
      mese: '2027-06',
      uscite: [uscita('u1', '05', 'post', { data_ora: '2027-06-05T18:00:00+02:00' })],
    });
    await afterSocialDecision(capo(), await approve(d.id));
    expect(await errorOf(recordClientDecision(w.operatore, plan.id, { answer: 'yes' }))).toMatch(/./);
    expect((await planOf('2027-06')).status).toBe('client_review');
  });
});
