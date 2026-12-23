import { DEMO_USER_IDS, type Draft, type MediaItemResult, PILOT_CLIENT_ID, WORKSPACE_IDS } from '@hq/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DataError, type DraftView } from '../src/data/types.ts';
import { createRuntime, type Runtime } from './runtime.ts';
import { BackendService } from './service.ts';

/**
 * Dopo l'ok, quando qualcosa non va (decisioni 554, 560 e 561): «Riprova», «com'è andata?» e «l'ho fatta a mano», visti
 * dal servizio dell'app con tutti i computer spenti.
 */
const WS = WORKSPACE_IDS.salesProcess;
const U = DEMO_USER_IDS;

let rt: Runtime;
let capo: BackendService;
let manager: BackendService;
let operatore: BackendService;
const call = <T>(s: BackendService, m: string, ...a: unknown[]) => s.call(m, a) as Promise<T>;
const code = (p: Promise<unknown>): Promise<string> =>
  p.then(
    () => 'ok',
    (e) => (e instanceof DataError ? e.code : String(e)),
  );
const view = async (s: BackendService, id: string) =>
  (await call<DraftView[]>(s, 'listDrafts', WS)).find((v) => v.draft.id === id) as DraftView;
const query = async <T>(sql: string, params: unknown[]) => (await rt.root.db.pg.query<T>(sql, params)).rows;
const jobs = (id: string) =>
  query<{ id: string; status: string; dedupe_key: string }>(
    `select id, status, dedupe_key from public.job_queue where payload ->> 'approvedDraftId' = $1 order by created_at`,
    [id],
  );
const costs = (id: string) =>
  query<{ units: string; cost_estimated_eur: string; model: string }>(
    'select units, cost_estimated_eur, model from public.cost_ledger where draft_id = $1',
    [id],
  );
const followers = (id: string) =>
  query<{ automation_id: string }>(
    `select automation_id from public.job_queue where source = 'after_approval' and payload ->> 'draftId' = $1`,
    [id],
  ).then((r) => r.map((x) => x.automation_id));

const FORMATS = ['1080x1350', '1080x1920'];
const spendDraft = (title: string) =>
  rt.service.drafts.create({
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
    estimatedCostEur: 0.18,
    payload: {
      idVarianti: ['V1'],
      formati: FORMATS,
      immagini: 2,
      servizio: 'muapi',
      modello: 'nano-banana-2',
      generazioni: FORMATS.map((formato) => ({
        variante: 'V1',
        formato,
        prompt: 'Una sala pesi la sera, persone viste di spalle, luce calda, nessuna scritta',
      })),
    },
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
  } as Parameters<Runtime['service']['drafts']['create']>[0]);

const item = (formato: string, stato: MediaItemResult['stato']): MediaItemResult => ({
  id: `V1_${formato}`,
  etichetta: `V1, ${formato.replace('x', '×')}`,
  stato,
  richiesta: 'r1',
  file: null,
  pagata: stato === 'salvata',
  motivo: stato === 'salvata' ? null : 'Il servizio era occupato',
});
/** Un tentativo del computer finito male: una immagine sì e una no, oppure senza un esito certo. */
async function attempt(
  id: string,
  unverified = false,
  generazioni = [
    item('1080x1350', 'salvata'),
    item('1080x1920', unverified ? 'da-verificare' : 'non-riuscita'),
  ],
): Promise<void> {
  const store = rt.userStore(U.giovanni).drafts;
  const d = (await store.claimExecution(id, 300, { idempotent: false })) as Draft;
  await store.beginExecution(id, d.executionAttempts ?? 1);
  await store.markExecuted(id, {
    attempt: d.executionAttempts ?? 1,
    ok: false,
    executionResult: {
      esito: { summary: '1 immagine su 2' },
      generazioni,
    } as never,
    ...(unverified ? { unverified: { note: 'La connessione è caduta mentre partiva' } } : {}),
  });
  await query(`update public.job_queue set status = 'succeeded' where payload ->> 'approvedDraftId' = $1`, [
    id,
  ]);
}
const approved = async (title: string) => {
  const d = await spendDraft(title);
  return call<DraftView>(capo, 'decideDraft', WS, d.id, { action: 'approve' });
};

beforeAll(async () => {
  rt = await createRuntime({ dataDir: null, driveDir: null, stateFile: null, llmDelayMs: 0, workers: false });
  capo = new BackendService(rt, U.giovanni);
  manager = new BackendService(rt, U.socio);
  operatore = new BackendService(rt, U.operatore);
  await call(capo, 'setClientAgent', WS, PILOT_CLIENT_ID, 'tony-stark', true);
}, 60_000);
afterAll(async () => {
  await rt.close();
});

describe('non è partita', () => {
  it('con il computer spento aspetta in coda; scaduta, «Riprova» fa un lavoro nuovo', async () => {
    const v = await approved('Mai partita');
    const id = v.draft.id;
    expect(v).toMatchObject({ executionMode: 'generate', canRetry: false, canMarkDone: false });
    expect(v.execution).toEqual({ state: 'queued', note: null });
    expect(await code(call(capo, 'retryDraft', WS, id))).toBe('conflict');

    await query(
      `update public.job_queue set status = 'failed', last_error = 'needs_device: nessun computer con i connettori richiesti (media) ha preso il job entro 3 giorni: …' where payload ->> 'approvedDraftId' = $1`,
      [id],
    );
    const stuck = await view(capo, id);
    expect(stuck).toMatchObject({ canRetry: true, canMarkDone: true, execution: { state: 'not_started' } });
    expect(stuck.execution?.note).toContain('MuAPI');
    // è una spesa: né il Manager né l'Operatore la fanno ripartire
    for (const s of [manager, operatore]) {
      expect((await view(s, id)).canRetry).toBe(false);
      expect(await code(call(s, 'retryDraft', WS, id))).toBe('forbidden');
    }
    const again = await call<DraftView>(capo, 'retryDraft', WS, id);
    expect(again.execution?.state).toBe('queued');
    expect((await jobs(id)).map((j) => j.status)).toEqual(['failed', 'queued']);
    // un doppio clic non ne mette un terzo
    expect(await code(call(capo, 'retryDraft', WS, id))).toBe('conflict');
    expect(await jobs(id)).toHaveLength(2);
  }, 30_000);
});

describe('non è riuscita', () => {
  it('si vede quali file mancano; fatta a mano, si registra solo la spesa che mancava e parte la campagna', async () => {
    const id = (await approved('Riuscita a metà')).draft.id;
    await attempt(id);
    const v = await view(capo, id);
    expect(v).toMatchObject({
      canRetry: true,
      canMarkDone: true,
      execution: { state: 'failed', note: '1 immagine su 2' },
    });
    expect(await followers(id)).toEqual([]);

    const done = await call<DraftView>(capo, 'markDraftDone', WS, id);
    expect(done.draft.status).toBe('executed');
    // ciò che aveva fatto il computer resta leggibile
    expect(done.draft.executionResult).toMatchObject({
      manuale: true,
      esitoPrecedente: { esito: { summary: '1 immagine su 2' } },
    });
    const rows = await costs(id);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ model: 'nano-banana-2' });
    expect(Number(rows[0]?.units)).toBe(1);
    expect(Number(rows[0]?.cost_estimated_eur)).toBeGreaterThan(0);
    expect(await followers(id)).toEqual(['tony-stark.caricamento-campagna-pausa']);
    expect(await code(call(capo, 'markDraftDone', WS, id))).toBe('conflict');
    expect(await costs(id)).toHaveLength(1);
  }, 30_000);
});

describe('non si sa se è andata', () => {
  it('non si riprova e non si segna fatta finché il Capo non ha controllato', async () => {
    const id = (await approved('Incerta')).draft.id;
    await attempt(id, true);
    const v = await view(capo, id);
    expect(v).toMatchObject({ canRetry: false, canMarkDone: false, canConfirmOutcome: true });
    expect(v.execution).toEqual({ state: 'unverified', note: 'La connessione è caduta mentre partiva' });
    expect((await view(manager, id)).canConfirmOutcome).toBe(false);
    for (const m of ['retryDraft', 'markDraftDone'])
      expect(await code(call(capo, m, WS, id)), m).toBe('conflict');
    expect(await code(call(manager, 'confirmDraftOutcome', WS, id, 'executed'))).toBe('forbidden');

    const no = await call<DraftView>(capo, 'confirmDraftOutcome', WS, id, 'not_executed');
    expect(no).toMatchObject({ canRetry: true, canConfirmOutcome: false, execution: { state: 'failed' } });
    expect(await costs(id)).toHaveLength(0);
    expect(await followers(id)).toEqual([]);
    expect(await code(call(capo, 'confirmDraftOutcome', WS, id, 'executed'))).toBe('conflict');
    expect((await call<DraftView>(capo, 'retryDraft', WS, id)).execution?.state).toBe('queued');
  }, 30_000);

  it('«è andata» vale solo per i file incerti: quelli mai partiti restano da fare', async () => {
    const id = (await approved('Incerta a metà')).draft.id;
    await attempt(id, true, [
      item('1080x1350', 'da-verificare'),
      { ...item('1080x1920', 'non-riuscita'), richiesta: null },
    ]);
    const half = await call<DraftView>(capo, 'confirmDraftOutcome', WS, id, 'executed');
    expect(half.draft.status).toBe('failed');
    expect(half).toMatchObject({ canRetry: true, canConfirmOutcome: false, execution: { state: 'failed' } });
    // quella incerta è pagata, l'altra no; la campagna aspetta che ci siano tutte
    expect((await costs(id)).map((r) => Number(r.units))).toEqual([1]);
    expect(await followers(id)).toEqual([]);
    expect((await call<DraftView>(capo, 'retryDraft', WS, id)).execution?.state).toBe('queued');

    // finita a mano: nei costi entra solo l'altra
    await query(`update public.job_queue set status = 'failed' where payload ->> 'approvedDraftId' = $1`, [
      id,
    ]);
    expect((await call<DraftView>(capo, 'markDraftDone', WS, id)).draft.status).toBe('executed');
    expect((await costs(id)).map((r) => Number(r.units))).toEqual([1, 1]);
    expect(await followers(id)).toEqual(['tony-stark.caricamento-campagna-pausa']);
  }, 30_000);

  it('«è andata»: si chiude, la spesa entra nei costi e parte ciò che la aspettava', async () => {
    const id = (await approved('Incerta ma fatta')).draft.id;
    await attempt(id, true);
    const yes = await call<DraftView>(capo, 'confirmDraftOutcome', WS, id, 'executed');
    expect(yes.draft.status).toBe('executed');
    expect(yes.execution).toBeNull();
    expect(await costs(id)).toHaveLength(1);
    expect(await followers(id)).toEqual(['tony-stark.caricamento-campagna-pausa']);
  }, 30_000);
});
