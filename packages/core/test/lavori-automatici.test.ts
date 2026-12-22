import { describe, expect, it } from 'vitest';
import {
  type AgentManifest,
  type AutomationSpec,
  approvalSources,
  CATCH_UP,
  createRunnerHandler,
  firesPerWeek,
  followsDraft,
  type Job,
  JobSkipped,
  lastFireOf,
  matchesSource,
  missingAccountFor,
  nextFireOf,
  type PlanStepRef,
  planCovers,
  type Runner,
  scheduleOf,
} from '../src/index.ts';

/** Quando parte un lavoro automatico, che cosa recupera e che cosa salta (decisione 551). */
const rome = (cron: string) => ({ cron, timezone: 'Europe/Rome' });
const at = (iso: string) => new Date(iso);

describe('orario del briefing', () => {
  const trigger = { cron: '0 8 * * 1-5', timezone: 'Europe/Rome' };

  it("l'ora è quella dell'agenzia, i giorni restano quelli del lavoro", () => {
    expect(scheduleOf({ ...trigger, at: 'briefing' }, { briefingTime: '07:05' })).toEqual({
      cron: '5 7 * * 1-5',
      timezone: 'Europe/Rome',
    });
    expect(scheduleOf({ ...trigger, at: 'briefing' }, { briefingTime: '00:00' }).cron).toBe('0 0 * * 1-5');
  });

  it('un lavoro senza `at`, o un orario illeggibile, tengono il loro cron', () => {
    expect(scheduleOf(trigger, { briefingTime: '07:05' }).cron).toBe('0 8 * * 1-5');
    expect(scheduleOf({ ...trigger, at: 'briefing' }, null).cron).toBe('0 8 * * 1-5');
    expect(scheduleOf({ ...trigger, at: 'briefing' }, { briefingTime: 'presto' }).cron).toBe('0 8 * * 1-5');
  });
});

describe('ultimo orario scattato', () => {
  it('uno di ogni ora si recupera entro mezz’ora', () => {
    const spec = rome('0 * * * *');
    expect(lastFireOf(spec, at('2026-12-21T09:20:00Z'))).toEqual({
      fire: at('2026-12-21T09:00:00Z'),
      next: at('2026-12-21T10:00:00Z'),
      overdue: false,
    });
    expect(lastFireOf(spec, at('2026-12-21T09:31:00Z'))?.overdue).toBe(true);
  });

  it('uno ogni 15 minuti ha comunque un quarto d’ora: non si perde tra un giro e l’altro', () => {
    const last = lastFireOf(rome('*/15 * * * *'), at('2026-12-21T09:14:50Z'));
    expect(last?.fire).toEqual(at('2026-12-21T09:00:00Z'));
    expect(last?.overdue).toBe(false);
    expect(CATCH_UP.minMs).toBe(15 * 60_000);
  });

  it('uno del mattino si recupera in giornata, uno del primo del mese dopo il fine settimana', () => {
    // 21 dicembre 2026, 8:00 a Roma = 7:00 UTC
    expect(lastFireOf(rome('0 8 * * *'), at('2026-12-21T18:00:00Z'))?.overdue).toBe(false);
    expect(lastFireOf(rome('0 8 * * *'), at('2026-12-21T20:00:00Z'))?.overdue).toBe(true);
    // venerdì 1 gennaio 2027: si riaccende lunedì 4
    const monthly = rome('0 7 1 * *');
    expect(lastFireOf(monthly, at('2027-01-04T08:00:00Z'))).toMatchObject({
      fire: at('2027-01-01T06:00:00Z'),
      overdue: false,
    });
    expect(lastFireOf(monthly, at('2027-01-06T08:00:00Z'))?.overdue).toBe(true);
  });

  it('dal lunedì al venerdì: quello del venerdì sera non insegue il fine settimana', () => {
    const last = lastFireOf(rome('0 8 * * 1-5'), at('2026-12-20T10:00:00Z')); // domenica
    expect(last?.fire).toEqual(at('2026-12-18T07:00:00Z'));
    expect(last?.next).toEqual(at('2026-12-21T07:00:00Z'));
    expect(last?.overdue).toBe(true);
  });

  it('l’ora legale non sposta l’orario di Roma', () => {
    expect(lastFireOf(rome('0 9 * * *'), at('2026-07-01T07:00:30Z'))?.fire).toEqual(
      at('2026-07-01T07:00:00Z'),
    );
    expect(nextFireOf(rome('0 9 * * *'), at('2026-07-01T07:00:30Z'))).toEqual(at('2026-07-02T07:00:00Z'));
    // la notte del cambio (28 marzo 2027) le 9:00 passano da 8 a 7 UTC
    expect(nextFireOf(rome('0 9 * * *'), at('2027-03-27T09:00:00Z'))).toEqual(at('2027-03-28T07:00:00Z'));
  });
});

describe('quante volte a settimana', () => {
  const from = at('2026-12-21T12:00:00Z');
  it.each([
    ['0 * * * *', 168],
    ['0 9 * * *', 7],
    ['0 8 * * 1-5', 5],
    ['0 8 * * 1', 1],
    ['0 11,15,19 * * *', 21],
    ['0 7 1 * *', 0.25],
  ])('%s vale %d', (cron, n) => {
    expect(firesPerWeek(rome(cron), from)).toBe(n);
  });
});

describe('da quale bozza approvata parte un lavoro', () => {
  const after = (of: string | string[]): Pick<AutomationSpec, 'trigger'> => ({
    trigger: { type: 'after_approval', of },
  });
  const pack = { agentSlug: 'tony-stark', actionId: 'pacchetto-annunci' };

  it('«agente.azione», o la sola azione', () => {
    expect(approvalSources(after('tony-stark.pacchetto-annunci'))).toEqual([pack]);
    expect(approvalSources(after('pacchetto-annunci'))).toEqual([
      { agentSlug: null, actionId: 'pacchetto-annunci' },
    ]);
    expect(followsDraft(after('tony-stark.pacchetto-annunci'), pack)).toBe(true);
    expect(followsDraft(after('pacchetto-annunci'), { ...pack, agentSlug: 'altro' })).toBe(true);
    expect(followsDraft(after('oliver-queen.pacchetto-annunci'), pack)).toBe(false);
  });

  it('una lista: il montaggio segue sia il funnel sia la landing', () => {
    const build = after(['stephen-strange.funnel-completo', 'stephen-strange.landing-page']);
    const by = (actionId: string) => followsDraft(build, { agentSlug: 'stephen-strange', actionId });
    expect([by('funnel-completo'), by('landing-page'), by('email-e-sequenze')]).toEqual([true, true, false]);
  });

  it('evento «bozza approvata» col filtro: si sa da quale bozza, ma parte come evento', () => {
    const glossary: Pick<AutomationSpec, 'trigger'> = {
      trigger: { type: 'event', event: 'draft.approved', filter: { agentSlug: 'diana-prince' } },
    };
    const sources = approvalSources(glossary);
    expect(sources).toEqual([{ agentSlug: 'diana-prince', actionId: null }]);
    expect(matchesSource(sources, { agentSlug: 'diana-prince', actionId: 'traduzione' })).toBe(true);
    expect(followsDraft(glossary, { agentSlug: 'diana-prince', actionId: 'traduzione' })).toBe(false);
  });

  it('gli altri lavori non partono da una bozza', () => {
    expect(approvalSources(null)).toEqual([]);
    expect(approvalSources({ trigger: { type: 'manual' } })).toEqual([]);
    expect(approvalSources({ trigger: { type: 'event', event: 'client.created' } })).toEqual([]);
    expect(
      approvalSources({ trigger: { type: 'schedule', cron: '0 9 * * *', timezone: 'Europe/Rome' } }),
    ).toEqual([]);
  });
});

describe('ciò che fa già il piano di Zeno', () => {
  const step = (position: number, over: Partial<PlanStepRef> = {}): PlanStepRef => ({
    position,
    agentSlug: 'tony-stark',
    automationId: null,
    status: 'pending',
    runId: null,
    ...over,
  });
  const work = {
    agentSlug: 'tony-stark',
    automationId: 'tony-stark.caricamento-campagna-pausa',
    afterRunId: 'run-1',
  };
  const done = step(1, {
    automationId: 'tony-stark.pacchetto-annunci',
    status: 'done',
    runId: 'run-1',
  });

  it('un passo con quella automazione, o uno successivo dello stesso agente', () => {
    expect(planCovers([done, step(2, { automationId: work.automationId })], work)).toBe(true);
    expect(planCovers([done, step(2)], work)).toBe(true);
  });

  it('non conta il passo da cui nasce la bozza, uno di prima, uno saltato o di un altro agente', () => {
    expect(planCovers([done], work)).toBe(false);
    expect(planCovers([step(0, { status: 'done', runId: 'run-0' }), done], work)).toBe(false);
    expect(planCovers([done, step(2, { status: 'skipped' })], work)).toBe(false);
    expect(planCovers([done, step(2, { status: 'stopped' })], work)).toBe(false);
    expect(planCovers([done, step(2, { agentSlug: 'oliver-queen' })], work)).toBe(false);
    expect(planCovers([done, step(2, { automationId: 'tony-stark.refresh-creativita' })], work)).toBe(false);
  });
});

describe('account che manca al cliente', () => {
  const manifest = (mcp: string[]) => ({ requires: { mcp } }) as unknown as Pick<AgentManifest, 'requires'>;
  const state = (...accounts: Array<[string, string]>) => ({
    accounts: accounts.map(([service, kind]) => ({ service, kind })),
  });

  it('il connettore obbligatorio senza il suo account', () => {
    const m = manifest(['ghl']);
    expect(missingAccountFor(m, { tools: ['ghl', 'google-drive'] }, state())).toBe('ghl');
    expect(missingAccountFor(m, { tools: ['ghl', 'google-drive'] }, state(['ghl', 'location']))).toBeNull();
  });

  it('con più fonti facoltative ne basta una', () => {
    const m = manifest([]);
    const report = { tools: ['meta-ads', 'ghl', 'hq-memory'] };
    expect(missingAccountFor(m, report, state(['meta-ads', 'page']))).toBeNull();
    expect(missingAccountFor(m, report, state(['ghl', 'location']))).toBeNull();
    expect(missingAccountFor(m, report, state())).toBe('meta-ads');
  });

  it('per la pubblicità serve l’ad account: la sola pagina non basta', () => {
    const m = manifest(['meta-ads']);
    expect(missingAccountFor(m, { tools: ['meta-ads'] }, state(['meta-ads', 'page']))).toBe('meta-ads');
    expect(missingAccountFor(m, { tools: ['meta-ads'] }, state(['meta-ads', 'ad_account']))).toBeNull();
  });

  it('chi lavora con il web o con i dati di HQ non aspetta nessun account', () => {
    const m = manifest(['google-drive']);
    expect(missingAccountFor(m, { tools: ['google-drive', 'hq-memory'] }, state())).toBeNull();
    expect(missingAccountFor(m, { tools: ['web', 'google-drive'] }, state())).toBeNull();
    expect(missingAccountFor(m, { tools: ['*'] }, state())).toBeNull();
    // il web è una fonte: il lavoro ha senso anche senza Meta
    expect(missingAccountFor(m, { tools: ['web', 'meta-ads'] }, state())).toBeNull();
  });
});

describe('lavoro a orario rimasto in coda', () => {
  const job = (over: Partial<Job>): Job =>
    ({
      id: 'job',
      workspaceId: 'ws',
      clientId: 'cliente',
      agentSlug: 'gus',
      automationId: 'gus.report',
      source: 'schedule',
      createdBy: null,
      payload: {},
      ...over,
    }) as unknown as Job;
  const launches: unknown[] = [];
  const runner = {
    launch: async (req: unknown) => {
      launches.push(req);
      return { run: { id: 'run' }, outcome: 'succeeded', draft: null };
    },
  } as unknown as Runner;
  const ctx = { userId: 'u', deviceId: 'd', signal: new AbortController().signal } as never;
  const past = new Date(Date.now() - 1000).toISOString();
  const future = new Date(Date.now() + 60_000).toISOString();

  it('quando c’è già l’orario dopo si salta, senza consumare', async () => {
    launches.length = 0;
    const handler = createRunnerHandler(runner);
    await expect(handler(job({ payload: { validUntil: past } }), ctx)).rejects.toThrow(JobSkipped);
    expect(launches).toEqual([]);
    await handler(job({ payload: { validUntil: future } }), ctx);
    expect(launches).toHaveLength(1);
  });

  it('un lancio a mano o un lavoro che segue un ok non scadono', async () => {
    launches.length = 0;
    const handler = createRunnerHandler(runner);
    await handler(job({ source: 'manual', payload: { validUntil: past } }), ctx);
    await handler(job({ source: 'after_approval', payload: { validUntil: past, draftId: 'b1' } }), ctx);
    expect(launches).toHaveLength(2);
  });

  it('la bozza di partenza arriva al runner da chi segue un ok, o da chi la sceglie lanciando', async () => {
    launches.length = 0;
    const handler = createRunnerHandler(runner);
    await handler(job({ source: 'after_approval', payload: { draftId: 'b1' } }), ctx);
    await handler(
      job({ source: 'event', payload: { event: 'draft.approved', eventPayload: { draftId: 'b2' } } }),
      ctx,
    );
    await handler(
      job({ source: 'event', payload: { event: 'run.finished', eventPayload: { draftId: 'b3' } } }),
      ctx,
    );
    await handler(job({ source: 'manual', payload: { draftId: 'b4' } }), ctx);
    await handler(job({ source: 'manual', payload: { sourceDraftId: 'b5' } }), ctx);
    await handler(job({ source: 'manual', payload: { sourceDraftId: null } }), ctx);
    await handler(job({ source: 'schedule', payload: { sourceDraftId: 'b6' } }), ctx);
    expect(launches.map((r) => (r as { sourceDraftId?: string | null }).sourceDraftId)).toEqual([
      'b1',
      'b2',
      undefined,
      undefined,
      'b5',
      null,
      undefined,
    ]);
  });
});
