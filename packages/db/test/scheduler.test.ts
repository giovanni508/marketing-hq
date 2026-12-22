import { type AgentManifest, makeEvent, Scheduler, storeStateReader } from '@hq/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PgGateway } from '../src/pglite.ts';
import { createAutomationStateReader } from '../src/store/index.ts';
import { CLIENT, createWorld, switchOnSchedule, U, type World, WS } from './world.ts';

let w: World;
beforeAll(async () => {
  w = await createWorld();
  await switchOnSchedule(w);
});
afterAll(async () => {
  await w.close();
});

const manifests = (): AgentManifest[] => w.registry.list().map((a) => a.manifest);
const sched = (iso: string, extra: Record<string, unknown> = {}) =>
  new Scheduler({ store: w.capo, manifests, now: () => new Date(iso), ...extra });

const jobsOf = async () =>
  (
    await w.root.db.pg.query<{
      automation_id: string;
      client_id: string | null;
      status: string;
      required_capabilities: string[];
      source: string;
      dedupe_key: string;
    }>(
      `select automation_id, client_id, status, required_capabilities, source, dedupe_key from job_queue where kind = 'automation' order by created_at`,
    )
  ).rows;

// 09:00 di Europe/Rome il 21 dicembre 2026 (inverno, UTC+1) = 08:00 UTC; in estate UTC+2.
const NINE_ROME = '2026-12-21T08:00:30.000Z';

describe('scheduler: orari', () => {
  it("con l'agente spento per il cliente non parte nulla", async () => {
    const report = await sched(NINE_ROME).tick(WS);
    expect(report.enqueued).toEqual([]);
    expect(report.skipped).toContainEqual({
      automationId: 'clark-kent.risposta-recensioni',
      clientId: CLIENT,
      reason: 'agent_off',
    });
    expect(await jobsOf()).toEqual([]);
  });

  it("con l'agente acceso mette in coda una volta sola per finestra, con i connettori richiesti", async () => {
    await w.capo.clients.setAgentEnabled(CLIENT, 'clark-kent', true);
    const s = sched(NINE_ROME);
    const r1 = await s.tick(WS);
    expect(r1.enqueued.map((e) => [e.automationId, e.clientId])).toEqual([
      ['clark-kent.risposta-recensioni', CLIENT],
    ]);
    const jobs = await jobsOf();
    expect(jobs).toHaveLength(1);
    expect(jobs[0]).toMatchObject({
      source: 'schedule',
      status: 'queued',
      required_capabilities: ['claude', 'ghl'],
    });

    // stessa finestra: nessun doppione, nemmeno da un secondo scheduler (un altro computer)
    expect((await s.tick(WS)).enqueued).toEqual([]);
    expect((await sched('2026-12-21T08:07:00.000Z').tick(WS)).enqueued).toEqual([]);
    expect(await jobsOf()).toHaveLength(1);

    // il giorno dopo è una nuova finestra
    const next = await sched('2026-12-22T08:01:00.000Z').tick(WS);
    expect(next.enqueued).toHaveLength(1);
    expect(await jobsOf()).toHaveLength(2);
  });

  it('automazione spenta per il cliente (client_automations): non parte', async () => {
    await w.capo.clients.setAutomationOverride({
      workspaceId: WS,
      clientId: CLIENT,
      agentSlug: 'clark-kent',
      automationId: 'clark-kent.risposta-recensioni',
      enabled: false,
      options: {},
    });
    const r = await sched('2026-12-23T08:00:10.000Z').tick(WS);
    expect(r.enqueued).toEqual([]);
    expect(r.skipped).toContainEqual({
      automationId: 'clark-kent.risposta-recensioni',
      clientId: CLIENT,
      reason: 'automation_off',
    });
    // riaccesa: riparte
    await w.capo.clients.setAutomationOverride({
      workspaceId: WS,
      clientId: CLIENT,
      agentSlug: 'clark-kent',
      automationId: 'clark-kent.risposta-recensioni',
      enabled: true,
      options: { tono: 'più informale' },
    });
    const again = await sched('2026-12-23T08:00:10.000Z').tick(WS);
    expect(again.enqueued).toHaveLength(1);
  });

  it('solo le automazioni con phase1 "active": le "in arrivo" non partono mai', async () => {
    // venerdì 18/12/2026 17:00 Rome = 16:00Z: report-settimanale è coming_soon
    const r = await sched('2026-12-25T16:00:30.000Z').tick(WS);
    expect(r.enqueued.map((e) => e.automationId)).not.toContain('clark-kent.report-settimanale');
    const all = (await jobsOf()).map((j) => j.automation_id);
    expect(all).not.toContain('clark-kent.report-settimanale');
  });

  it('fuso Europe/Rome: in estate 09:00 locale sono le 07:00 UTC; prima non parte', async () => {
    const early = sched('2027-07-15T06:58:00.000Z'); // 8:58 a Roma: quello di ieri è troppo vecchio
    expect((await early.tick(WS)).enqueued).toEqual([]);
    const summer = sched('2027-07-15T07:02:00.000Z');
    expect((await summer.tick(WS)).enqueued.map((e) => e.automationId)).toContain(
      'clark-kent.risposta-recensioni',
    );
  });

  it('un lavoro del mattino si recupera in giornata, non il giorno dopo', async () => {
    const late = await sched('2026-12-30T18:00:00.000Z').tick(WS); // computer acceso alle 19:00
    expect(late.enqueued).toHaveLength(1);
    const job = await w.capo.jobs.get(late.enqueued[0]?.jobId as string);
    // serve fino al prossimo: chi lo prende dopo lo salta
    expect(job?.payload).toMatchObject({
      fireTime: '2026-12-30T08:00:00.000Z',
      validUntil: '2026-12-31T08:00:00.000Z',
    });
    const tooLate = await sched('2026-12-31T21:30:00.000Z').tick(WS); // più di mezza giornata dopo
    expect(tooLate.enqueued).toEqual([]);
  });

  it('un cliente archiviato o in pausa non riceve job', async () => {
    await w.capo.clients.update(CLIENT, { status: 'paused' });
    const r = await sched('2027-01-04T08:00:20.000Z').tick(WS);
    expect(r.enqueued).toEqual([]);
    await w.capo.clients.update(CLIENT, { status: 'active' });
  });

  it('al cliente manca l’account del servizio: non parte e dice quale', async () => {
    const [ghl] = (await w.capo.clientExtras.listAccounts(CLIENT)).filter((a) => a.service === 'ghl');
    await w.root.db.pg.query(`delete from client_accounts where id = $1`, [ghl?.id]);
    const r = await sched('2027-01-05T08:00:20.000Z').tick(WS);
    expect(r.enqueued).toEqual([]);
    expect(r.skipped).toContainEqual({
      automationId: 'clark-kent.risposta-recensioni',
      clientId: CLIENT,
      reason: 'no_account',
      service: 'ghl',
    });
    await w.root.db.pg.query(
      `insert into client_accounts (workspace_id, client_id, service, kind, external_id) values ($1, $2, 'ghl', 'location', $3)`,
      [WS, CLIENT, ghl?.externalId],
    );
    // stesso orario, un altro computer: adesso l'account c'è
    expect((await sched('2027-01-05T08:05:00.000Z').tick(WS)).enqueued).toHaveLength(1);
  });

  it('una automazione che il computer fa da sé (builtin) non passa mai dagli agenti', async () => {
    const builtin = (): AgentManifest[] =>
      manifests().map((m) => ({ ...m, automations: m.automations.map((a) => ({ ...a, builtin: true })) }));
    const s = new Scheduler({
      store: w.capo,
      manifests: builtin,
      now: () => new Date('2027-01-06T08:00:20.000Z'),
    });
    expect(await s.tick(WS)).toEqual({ enqueued: [], skipped: [], errors: [] });
    expect((await s.weeklyLoad(WS)).items).toEqual([]);
  });

  it('l’orario del briefing è quello scelto in Team, i giorni restano quelli del lavoro', async () => {
    const briefing = (): AgentManifest[] =>
      manifests().map((m) => ({
        ...m,
        automations: m.automations.map((a) =>
          a.id === 'clark-kent.risposta-recensioni'
            ? { ...a, trigger: { ...a.trigger, cron: '0 8 * * 1-5', at: 'briefing' } as never }
            : a,
        ),
      }));
    const at = (iso: string) =>
      new Scheduler({ store: w.capo, manifests: briefing, now: () => new Date(iso) }).tick(WS);
    await w.capo.workspaces.updateSettings(WS, { briefingTime: '07:30' });
    const r = await at('2027-01-07T06:31:00.000Z'); // giovedì, 7:31 a Roma
    expect(r.enqueued.map((e) => e.dedupeKey)).toEqual([
      `schedule:2027-01-07T06:30:00.000Z:clark-kent.risposta-recensioni:${CLIENT}`,
    ]);
    // sabato no
    expect((await at('2027-01-09T06:31:00.000Z')).enqueued).toEqual([]);
    await w.capo.workspaces.updateSettings(WS, { briefingTime: '08:00' });
  });
});

describe("scheduler: l'interruttore dell'agenzia (decisione 551)", () => {
  afterAll(() => switchOnSchedule(w));

  it('spento (com’è alla nascita): nessun orario e nessun evento, e si vede che è spento', async () => {
    await w.capo.workspaces.updateSettings(WS, { automationsOnSince: null });
    const s = sched('2027-02-01T08:00:20.000Z');
    expect(await s.tick(WS)).toEqual({ enqueued: [], skipped: [], errors: [], off: true });
  });

  it('acceso alle 9:05: il lavoro delle 9:00 di oggi non si recupera, quello di domani parte', async () => {
    await switchOnSchedule(w, '2027-02-01T08:05:00.000Z');
    const s = sched('2027-02-01T08:06:00.000Z');
    expect(await s.tick(WS)).toEqual({ enqueued: [], skipped: [], errors: [] });
    expect((await sched('2027-02-02T08:01:00.000Z').tick(WS)).enqueued).toHaveLength(1);
  });

  it('spento un attimo prima che scatti un orario: non parte, anche se il computer lo ricordava acceso', async () => {
    let now = new Date('2027-02-03T07:59:00.000Z');
    const s = new Scheduler({ store: w.capo, manifests, now: () => now });
    expect((await s.tick(WS)).off).toBeUndefined(); // letto e tenuto a mente
    await w.capo.workspaces.updateSettings(WS, { automationsOnSince: null });
    now = new Date('2027-02-03T08:00:30.000Z');
    expect(await s.tick(WS)).toEqual({ enqueued: [], skipped: [], errors: [], off: true });
  });

  it('ogni orario si tratta una volta sola: ai giri dopo non si rilegge il database', async () => {
    await switchOnSchedule(w);
    let reads = 0;
    const s = new Scheduler({
      store: w.capo,
      manifests,
      now: () => new Date('2027-02-04T08:01:00.000Z'),
      states: async (ws, only) => {
        reads++;
        return storeStateReader(w.capo)(ws, only);
      },
    });
    expect((await s.tick(WS)).enqueued).toHaveLength(1);
    await s.tick(WS);
    await s.tick(WS);
    expect(reads).toBe(1);
  });

  it('un errore passeggero si riprova al giro dopo; dopo cinque di fila si aspetta l’orario successivo', async () => {
    let broken = true;
    let reads = 0;
    const s = new Scheduler({
      store: w.capo,
      manifests,
      now: () => new Date('2027-02-05T08:01:00.000Z'),
      states: async (ws, only) => {
        reads++;
        if (broken) throw new Error('rete assente');
        return storeStateReader(w.capo)(ws, only);
      },
    });
    expect((await s.tick(WS)).errors).toEqual([
      { automationId: 'clark-kent.risposta-recensioni', message: 'rete assente' },
    ]);
    broken = false;
    expect((await s.tick(WS)).enqueued).toHaveLength(1);
    // sempre rotto: cinque tentativi, poi basta
    broken = true;
    reads = 0;
    const tired = new Scheduler({
      store: w.capo,
      manifests,
      now: () => new Date('2027-02-06T08:01:00.000Z'),
      states: async () => {
        reads++;
        throw new Error('rete assente');
      },
    });
    for (let i = 0; i < 8; i++) await tired.tick(WS);
    expect(reads).toBe(5);
  });

  it('chi non può lavorare su quel cliente non lo mette in coda: ci pensa il computer di un altro', async () => {
    const other = new Scheduler({
      store: w.operatore,
      manifests,
      now: () => new Date('2027-02-07T08:01:00.000Z'),
    });
    await w.root.db.pg.query(`delete from client_assignments where client_id = $1 and user_id = $2`, [
      CLIENT,
      U.operatore,
    ]);
    const r = await other.tick(WS);
    expect(r.enqueued).toEqual([]);
    expect(r.errors).toEqual([]);
    expect(r.skipped).toContainEqual({
      automationId: 'clark-kent.risposta-recensioni',
      clientId: CLIENT,
      reason: 'not_allowed',
    });
    expect((await sched('2027-02-07T08:02:00.000Z').tick(WS)).enqueued).toHaveLength(1);
    await w.root.db.pg.query(
      `insert into client_assignments (workspace_id, client_id, user_id) values ($1, $2, $3) on conflict do nothing`,
      [WS, CLIENT, U.operatore],
    );
  });

  it('quanto farebbe in una settimana, prima di accendere', async () => {
    await w.capo.workspaces.updateSettings(WS, { automationsOnSince: null });
    const load = await sched('2027-02-08T10:00:00.000Z').weeklyLoad(WS);
    expect(load.items).toEqual([
      {
        agentSlug: 'clark-kent',
        automationId: 'clark-kent.risposta-recensioni',
        name: 'Risposta alle nuove recensioni',
        clients: 1,
        perWeek: 7,
      },
    ]);
    expect(load.perWeek).toBe(7);
    await switchOnSchedule(w);
  });
});

describe('stato dei clienti in poche letture', () => {
  it('il database dà lo stesso stato delle letture una per una', async () => {
    const g = new PgGateway(w.root.db, U.giovanni);
    const fast = createAutomationStateReader(g);
    const slow = storeStateReader(w.capo);
    const plain = (s: Awaited<ReturnType<typeof fast>>) =>
      s
        .map((x) => ({
          clientId: x.clientId,
          agents: [...x.agents].sort(),
          overrides: [...x.overrides].sort(),
          accounts: x.accounts.map((a) => `${a.service}/${a.kind}`).sort(),
        }))
        .sort((a, b) => a.clientId.localeCompare(b.clientId));
    expect(plain(await fast(WS))).toEqual(plain(await slow(WS)));
    expect(plain(await fast(WS, CLIENT))).toEqual(plain(await slow(WS, CLIENT)));
    expect(await fast(WS, CLIENT)).toHaveLength(1);
    await w.capo.clients.update(CLIENT, { status: 'paused' });
    expect(await fast(WS, CLIENT)).toEqual([]);
    expect(await slow(WS, CLIENT)).toEqual([]);
    await w.capo.clients.update(CLIENT, { status: 'active' });
  });
});

describe('scheduler: eventi e dopo approvazione', () => {
  const withEventAutomation = (): AgentManifest[] =>
    manifests().map((m) =>
      m.id === 'clark-kent'
        ? {
            ...m,
            automations: [
              ...m.automations,
              {
                id: 'clark-kent.nuovo-cliente',
                name: 'Controllo iniziale',
                trigger: { type: 'event' as const, event: 'client.created' },
                tools: ['ghl'],
                level: 'read' as const,
                options: {},
                phase1: 'active' as const,
                defaultEnabled: true,
              },
              {
                id: 'clark-kent.dopo-run',
                name: 'Dopo ogni run',
                trigger: { type: 'event' as const, event: 'run.finished' },
                tools: [],
                level: 'read' as const,
                options: {},
                phase1: 'active' as const,
                defaultEnabled: true,
              },
              {
                id: 'clark-kent.filtrata',
                name: 'Solo questo evento',
                trigger: {
                  type: 'event' as const,
                  event: 'ghl.appointment_completed',
                  filter: { tipo: 'prova' },
                },
                tools: ['ghl'],
                level: 'draft' as const,
                options: {},
                phase1: 'active' as const,
                defaultEnabled: true,
              },
            ],
          }
        : m,
    );

  const evt = (
    id: string,
    name: string,
    payload: Record<string, never | string>,
    clientId: string | null = CLIENT,
  ) => ({
    id,
    name,
    workspaceId: WS,
    clientId,
    payload: payload as never,
  });

  it("un'automazione nata spenta (defaultEnabled false) parte solo se accesa per il cliente", async () => {
    const spenta = (): AgentManifest[] =>
      withEventAutomation().map((m) =>
        m.id === 'clark-kent'
          ? {
              ...m,
              automations: m.automations.map((a) =>
                a.id === 'clark-kent.nuovo-cliente' ? { ...a, defaultEnabled: false } : a,
              ),
            }
          : m,
      );
    await w.capo.clients.setAgentEnabled(CLIENT, 'clark-kent', true);
    const s = new Scheduler({ store: w.capo, manifests: spenta });
    const r1 = await s.handleEvent(evt('evt-spenta-1', 'client.created', { clientId: CLIENT }));
    expect(r1.enqueued).toEqual([]);
    expect(r1.skipped).toContainEqual({
      automationId: 'clark-kent.nuovo-cliente',
      clientId: CLIENT,
      reason: 'automation_off',
    });
    await w.capo.clients.setAutomationOverride({
      workspaceId: WS,
      clientId: CLIENT,
      agentSlug: 'clark-kent',
      automationId: 'clark-kent.nuovo-cliente',
      enabled: true,
      options: {},
    });
    const r2 = await s.handleEvent(evt('evt-spenta-2', 'client.created', { clientId: CLIENT }));
    expect(r2.enqueued.map((e) => e.automationId)).toEqual(['clark-kent.nuovo-cliente']);
  });

  it("un evento fa partire le automazioni con quel trigger, per i clienti con l'agente acceso, senza doppioni", async () => {
    const s = new Scheduler({ store: w.capo, manifests: withEventAutomation });
    const r1 = await s.handleEvent(evt('evt-1', 'client.created', { clientId: CLIENT, name: 'Nuovo' }));
    expect(r1.enqueued.map((e) => e.automationId)).toEqual(['clark-kent.nuovo-cliente']);
    expect((await s.handleEvent(evt('evt-1', 'client.created', { clientId: CLIENT }))).enqueued).toEqual([]);
    const row = (await jobsOf()).find((j) => j.automation_id === 'clark-kent.nuovo-cliente');
    expect(row).toMatchObject({
      source: 'event',
      client_id: CLIENT,
      required_capabilities: ['claude', 'ghl'],
    });
  });

  it("l'agente spento sul cliente non viene innescato dagli eventi", async () => {
    await w.capo.clients.setAgentEnabled(CLIENT, 'clark-kent', false);
    const s = new Scheduler({ store: w.capo, manifests: withEventAutomation });
    const r = await s.handleEvent(evt('evt-off', 'client.created', { clientId: CLIENT }));
    expect(r.enqueued).toEqual([]);
    expect(r.skipped.some((x) => x.reason === 'agent_off')).toBe(true);
    await w.capo.clients.setAgentEnabled(CLIENT, 'clark-kent', true);
  });

  it('filtro sul payload e nessun auto-innesco sugli eventi dello stesso agente', async () => {
    const s = new Scheduler({ store: w.capo, manifests: withEventAutomation });
    expect(
      (await s.handleEvent(evt('evt-f1', 'ghl.appointment_completed', { tipo: 'altro' }))).enqueued,
    ).toEqual([]);
    expect(
      (await s.handleEvent(evt('evt-f2', 'ghl.appointment_completed', { tipo: 'prova' }))).enqueued,
    ).toHaveLength(1);
    const self = await s.handleEvent(
      evt('evt-s', 'run.finished', { agentSlug: 'clark-kent', clientId: CLIENT }),
    );
    expect(self.enqueued).toEqual([]);
    expect(self.skipped.some((x) => x.reason === 'self_event')).toBe(true);
    const other = await s.handleEvent(
      evt('evt-o', 'run.finished', { agentSlug: 'tony-stark', clientId: CLIENT }),
    );
    expect(other.enqueued).toHaveLength(1);
  });

  it('un evento senza cliente crea un solo job di workspace, non uno per ogni cliente', async () => {
    await w.capo.clients.setAgentEnabled(CLIENT, 'clark-kent', true);
    const s = new Scheduler({ store: w.capo, manifests: withEventAutomation });
    const r = await s.handleEvent(
      evt('evt-ws-1', 'run.finished', { agentSlug: 'victor-stone', clientId: null as never }, null),
    );
    expect(r.enqueued).toHaveLength(1);
    expect(r.enqueued[0]).toMatchObject({ automationId: 'clark-kent.dopo-run', clientId: null });
  });

  it('collegato al bus: client.created fa partire le automazioni', async () => {
    const s = new Scheduler({ store: w.capo, manifests: withEventAutomation });
    const off = s.attachBus(w.bus);
    const before = (await jobsOf()).length;
    await w.bus.publish(
      makeEvent(
        'client.created',
        WS,
        { type: 'person', userId: U.giovanni },
        { clientId: CLIENT, name: 'Palestra' },
      ),
    );
    off();
    expect((await jobsOf()).length).toBe(before + 1);
  });

  it('dopo l\'approvazione di una bozza parte l\'automazione "after_approval" che la cita', async () => {
    await w.capo.clients.setAgentEnabled(CLIENT, 'tony-stark', true);
    const withActive = (): AgentManifest[] =>
      manifests().map((m) =>
        m.id === 'tony-stark'
          ? {
              ...m,
              automations: m.automations.map((a) =>
                a.id === 'tony-stark.crea-campagna'
                  ? { ...a, phase1: 'active' as const, defaultEnabled: true }
                  : a,
              ),
            }
          : m,
      );
    const draft = await w.operatore.drafts.create({
      workspaceId: WS,
      runId: null,
      clientId: CLIENT,
      agentSlug: 'tony-stark',
      actionId: 'pacchetto-annunci',
      level: 'draft',
      isPublication: false,
      title: 'Pacchetto',
      rationale: '',
      estimatedImpact: null,
      estimatedCostEur: null,
      payload: {},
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
    const s = new Scheduler({ store: w.capo, manifests: withActive });
    const r = await s.handleDraftApproved({
      workspaceId: WS,
      draftId: draft.id,
      agentSlug: 'tony-stark',
      actionId: 'pacchetto-annunci',
      clientId: CLIENT,
    });
    expect(r.enqueued.map((e) => e.automationId)).toEqual(['tony-stark.crea-campagna']);
    expect(
      (
        await s.handleDraftApproved({
          workspaceId: WS,
          draftId: draft.id,
          agentSlug: 'tony-stark',
          actionId: 'pacchetto-annunci',
          clientId: CLIENT,
        })
      ).enqueued,
    ).toEqual([]);
  });
});

describe('scheduler: heartbeat di sistema', () => {
  it('un job heartbeat ogni 5 minuti, senza doppioni', async () => {
    const s = sched('2027-03-01T10:01:00.000Z');
    expect(await s.ensureHeartbeat(WS)).toBe(true);
    expect(await s.ensureHeartbeat(WS)).toBe(false);
    expect(await sched('2027-03-01T10:06:00.000Z').ensureHeartbeat(WS)).toBe(true);
  });
});

describe('scheduler: ambito dichiarato nel manifest', () => {
  it("un'automazione con scope workspace crea un solo job di workspace, non uno per cliente", async () => {
    await w.root.db.pg.query(`delete from job_queue`);
    await w.capo.clients.setAgentEnabled(CLIENT, 'clark-kent', true);
    const scoped = (): AgentManifest[] =>
      manifests().map((m) =>
        m.id === 'clark-kent'
          ? {
              ...m,
              automations: m.automations.map((a) =>
                a.id === 'clark-kent.risposta-recensioni' ? { ...a, scope: 'workspace' as const } : a,
              ),
            }
          : m,
      );
    const r = await new Scheduler({
      store: w.capo,
      manifests: scoped,
      now: () => new Date('2026-12-28T08:00:30.000Z'),
    }).tick(WS);
    expect(r.enqueued.map((e) => [e.automationId, e.clientId])).toEqual([
      ['clark-kent.risposta-recensioni', null],
    ]);
  });
});
