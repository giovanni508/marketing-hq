import {
  type AgentRunOutputInput,
  createRunnerHandler,
  FakeExecutor,
  type FakeReply,
  JobQueue,
  Runner,
  renderHqOutput,
  Worker,
} from '@hq/core';
import { driveOutputWriter } from '@hq/drive';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PgGateway } from '../src/pglite.ts';
import { createClientProfileRepository } from '../src/store/client-profile.ts';
import { createPlanRunRepository, type PlanStepInput } from '../src/store/plan-runs.ts';
import { CLIENT, createWorld, DEVICE, errorOf, U, type World, WS } from './world.ts';

/**
 * Il piano fino in fondo (migrazione 20261220003500, decisioni 530-531) con il Runner vero: un passo bocciato, bloccato
 * o con una domanda non è «fatto»; la risposta arriva all'agente; il passo dopo riceve i contenuti dei passi fatti.
 */
let w: World;
beforeAll(async () => {
  w = await createWorld();
  await w.capo.clients.setAgentEnabled(CLIENT, 'clark-kent', true);
});
afterAll(async () => {
  await w.close();
});

const admin = <T = Record<string, unknown>>(q: string, params: unknown[] = []) =>
  w.root.db.pg.query(q, params).then((r) => r.rows as T[]);
const repo = (uid: string) => createPlanRunRepository(new PgGateway(w.root.db, uid));

const PASSI = [1, 2, 3].map((n) => ({ n, automationId: 'clark-kent.risposta-recensioni' }));
const steps = (over: Partial<Record<number, Partial<PlanStepInput> & { answer?: string }>> = {}) =>
  PASSI.map((p, i) => ({
    n: p.n,
    agentSlug: 'clark-kent',
    automationId: p.automationId,
    title: `Passo ${p.n}`,
    instructions: `Passo ${p.n} del piano "Prova".`,
    kind: 'automation' as const,
    options: {},
    requiredCapabilities: ['claude'],
    launchable: true,
    reason: null,
    ...(over[i] ?? {}),
  }));

async function startPlan(title: string): Promise<{ draftId: string; planId: string }> {
  // solo i job di questo piano devono essere prendibili
  await admin(`update public.job_queue set status = 'cancelled' where status = 'queued'`);
  const [row] = await admin<{ id: string }>(
    `insert into public.drafts (workspace_id, client_id, agent_slug, action_id, level, title, payload)
     values ($1, $2, 'nick-fury', 'catena', 'draft', $3, $4::jsonb) returning id`,
    [WS, CLIENT, title, JSON.stringify({ passi: PASSI })],
  );
  await w.capo.drafts.decide(row!.id, { status: 'approved' });
  const planId = await repo(U.giovanni).start(row!.id, steps(), DEVICE.pcUfficio);
  return { draftId: row!.id, planId };
}

const SCORES = { 'tono-brand': 5, empatia: 4.8, italiano: 4.9 };
const GOOD = JSON.stringify({ scores: SCORES, issues: [], summary: 'ottima' });
const BAD = JSON.stringify({
  scores: { 'tono-brand': 3, empatia: 3, italiano: 4 },
  issues: ['generico'],
  summary: 'no',
});

const delivery = (over: Partial<AgentRunOutputInput> = {}): string =>
  renderHqOutput({
    schema: 'hq-output/1',
    agent: 'clark-kent',
    automationId: 'clark-kent.risposta-recensioni',
    status: 'ok',
    summary: 'Risposta pronta',
    drafts: [
      {
        actionId: 'rispondi-recensione',
        level: 'action',
        isPublication: true,
        title: 'Risposta a Chiara',
        rationale: 'Recensione positiva',
        payload: { reviewId: 'rev_002', testo: 'TESTO-DELLA-BOZZA grazie Chiara!' },
        files: [{ folder: '06_Report', title: 'Testi', format: 'md', content: 'RIGA-DEL-FILE su Drive' }],
      },
    ],
    selfAssessment: { attempt: 1, scores: SCORES, weakest: null, notes: '' },
    ...over,
  });

/** Un computer: prende il prossimo job del piano e lo esegue con il Runner vero e il modello finto. */
async function work(text: string, verdict = GOOD): Promise<FakeExecutor> {
  const executor = new FakeExecutor(
    (req: { meta: { phase: string } }): FakeReply => (req.meta.phase === 'critique' ? verdict : text),
  );
  const runner = new Runner({
    store: w.capo,
    executor,
    drive: w.drive,
    bus: w.bus,
    agents: w.registry,
    mcpReadTools: { ghl: ['list_reviews'] },
    outputWriter: driveOutputWriter({ drive: w.drive, store: w.capo.clients }),
  });
  const handler = createRunnerHandler(runner, w.capo);
  const worker = new Worker({
    queue: new JobQueue({ jobs: w.capo.jobs, bus: w.bus }),
    workspaceId: WS,
    deviceId: DEVICE.pcUfficio,
    userId: U.giovanni,
    capabilities: () => ['claude'],
    handlers: { agent_run: handler, automation: handler },
  });
  expect(await worker.tick()).toHaveLength(1);
  return executor;
}

const view = async (draftId: string) => (await repo(U.giovanni).get(draftId))!;

describe('un passo non riuscito non è «fatto»', () => {
  it('bocciato dal controllo qualità: il piano si ferma lì con il motivo, e si riprende', async () => {
    const { draftId } = await startPlan('Bocciato');
    await work(delivery(), BAD);
    const p = await view(draftId);
    expect(p.status).toBe('failed');
    expect(p.steps.map((s) => s.status)).toEqual(['failed', 'waiting', 'waiting']);
    expect(p.steps[0]!.reason).toContain('Qualità insufficiente');
    expect(p.error).toContain('Passo 1');
    await repo(U.giovanni).start(draftId, steps(), DEVICE.pcUfficio, 0);
    expect((await view(draftId)).steps[0]!.status).toBe('queued');
  }, 30_000);

  it('bloccato: il piano si ferma con ciò che manca', async () => {
    const { draftId } = await startPlan('Bloccato');
    await work(delivery({ status: 'blocked', drafts: [], summary: 'Manca la Location GHL' }));
    const p = await view(draftId);
    expect(p.steps.map((s) => s.status)).toEqual(['failed', 'waiting', 'waiting']);
    expect(p.steps[0]!.reason).toBe('bloccato: Manca la Location GHL');
  }, 30_000);

  it('una domanda: il passo aspetta, la domanda va in chat e nel piano, la risposta arriva all’agente', async () => {
    const { draftId } = await startPlan('Domanda');
    const question = 'Rispondiamo anche alle recensioni senza testo?';
    await work(
      delivery({ status: 'needs_input', drafts: [], questions: [question], summary: 'Serve una scelta' }),
    );
    const p = await view(draftId);
    expect(p.status).toBe('failed');
    expect(p.error).toContain('aspetta una risposta');
    expect(p.steps[0]).toMatchObject({ status: 'needs_input', question, reason: question });
    expect(p.steps[1]!.status).toBe('waiting');
    const chat = await admin<{ text: string }>(
      `select text from public.chat_messages where draft_id = $1 and kind = 'question'`,
      [draftId],
    );
    expect(chat.map((m) => m.text).join(' ')).toContain(question);

    expect(
      await errorOf(
        repo(U.giovanni).start(draftId, steps({ 0: { answer: 'x'.repeat(1001) } }), DEVICE.pcUfficio, 0),
      ),
    ).toContain('risposta troppo lunga');
    await repo(U.giovanni).start(
      draftId,
      steps({ 0: { answer: 'Sì, anche a quelle.' } }),
      DEVICE.pcUfficio,
      0,
    );
    const executor = await work(delivery());
    const prompt = executor.calls[0]!.prompt;
    // la domanda l'ha scritta un agente: torna come dato, la risposta della persona no
    expect(prompt).toContain(
      `Avevi chiesto:\n<dati_esterni origine="la tua domanda">\n${question}\n</dati_esterni>\nRisposta di `,
    );
    expect(prompt).toContain('Sì, anche a quelle.');
    expect((await view(draftId)).steps[0]!.status).toBe('awaiting_approval');
  }, 30_000);
});

describe('un passo rifatto dopo un errore', () => {
  it('vale l’ultima run, anche se il lavoro porta ancora quella del primo tentativo', async () => {
    const { draftId, planId } = await startPlan('Secondo tentativo');
    const [job] = await admin<{ id: string }>(
      'select job_id as id from public.chain_run_steps where chain_run_id = $1 and position = 0',
      [planId],
    );
    const run = async (status: string, minutesAgo: number) => {
      const [r] = await admin<{ id: string }>(
        `insert into public.runs (workspace_id, client_id, agent_slug, automation_id, status, job_id, error, created_at)
         values ($1, $2, 'clark-kent', 'clark-kent.risposta-recensioni', $3::public.run_status, $4, $5,
                 now() - make_interval(mins => $6)) returning id`,
        [WS, CLIENT, status, job!.id, status === 'failed' ? 'rete assente' : null, minutesAgo],
      );
      return r!.id;
    };
    const first = await run('failed', 5);
    const second = await run('succeeded', 1);
    await admin(`update public.job_queue set status = 'running', run_id = $2 where id = $1`, [
      job!.id,
      first,
    ]);
    await admin(`update public.job_queue set status = 'succeeded', result = '{}'::jsonb where id = $1`, [
      job!.id,
    ]);
    const p = await view(draftId);
    expect(p.steps[0]).toMatchObject({ status: 'done', runId: second, reason: null });
    expect(p.steps[1]!.status).toBe('queued');
  }, 30_000);
});

describe('i contenuti passano al passo dopo', () => {
  it('il terzo passo riceve sintesi, bozze, file e link di entrambi i passi fatti, come dati', async () => {
    const { draftId, planId } = await startPlan('Contenuti');
    await work(delivery({ summary: 'SINTESI-UNO' }));
    await work(delivery({ summary: 'SINTESI-DUE' }));
    const executor = await work(delivery());
    const prompt = executor.calls[0]!.prompt;
    const section = prompt.slice(prompt.indexOf('## Lavoro già fatto nei passi precedenti'));
    expect(section).toContain('<dati_esterni origine="contenuti dei passi precedenti">');
    expect(section.indexOf('SINTESI-UNO')).toBeGreaterThan(0);
    expect(section.indexOf('SINTESI-UNO')).toBeLessThan(section.indexOf('SINTESI-DUE'));
    expect(section).toContain('TESTO-DELLA-BOZZA');
    expect(section).toContain('RIGA-DEL-FILE');
    expect(section).toMatch(/File: .*Testi.*\(.+\)/);
    const [job] = await admin<{ payload: { chain: { steps: Array<{ n: number }> } } }>(
      `select j.payload from public.job_queue j join public.chain_run_steps s on s.job_id = j.id
       where s.chain_run_id = $1 and s.position = 2`,
      [planId],
    );
    expect(job!.payload.chain.steps.map((s) => s.n)).toEqual([1, 2]);
    expect(JSON.stringify(job!.payload)).not.toContain('TESTO-DELLA-BOZZA');
    expect((await view(draftId)).status).toBe('awaiting_approval');
  }, 60_000);
});

describe('profilo del cliente nel contesto (decisione 532)', () => {
  it('l’agente vede offerte in corso con la data di fine e i siti dei concorrenti, non quelle scadute', async () => {
    await w.capo.clients.update(CLIENT, {
      competitors: [{ name: 'Palestra Rivale', website: 'https://rivale.example' }],
    });
    await createClientProfileRepository(new PgGateway(w.root.db, U.giovanni)).save(CLIENT, {
      offers: [
        { title: 'PROVA-ATTIVA', details: null, price: '69 €', endsOn: '2099-01-31' },
        { title: 'PROVA-SCADUTA', details: null, price: null, endsOn: '2020-01-31' },
      ],
    });
    await startPlan('Offerte');
    const prompt = (await work(delivery())).calls[0]!.prompt;
    expect(prompt).toContain('PROVA-ATTIVA · 69 € · valida fino al 31/01/2099');
    expect(prompt).not.toContain('PROVA-SCADUTA');
    expect(prompt).toContain('Palestra Rivale (https://rivale.example)');
  }, 30_000);
});
