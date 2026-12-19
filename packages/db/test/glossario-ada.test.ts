import { fileURLToPath } from 'node:url';
import { type AgentManifest, AgentRegistry, makeEvent, Scheduler } from '@hq/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CLIENT, createWorld, U, type World, WS } from './world.ts';

/**
 * Glossario di Ada (#41, decisione 131): parte dopo l'approvazione delle traduzioni di Ada (evento `draft.approved`
 * con agente `diana-prince`, verificato sul DB), non dopo le bozze degli altri agenti; acceso di default.
 */
const REAL_AGENTS = fileURLToPath(new URL('../../../agents/', import.meta.url));
const GLOSSARIO = 'diana-prince.aggiornamento-glossario';

let w: World;
let real: AgentRegistry;
beforeAll(async () => {
  w = await createWorld();
  real = new AgentRegistry({ store: w.capo, agentsDir: REAL_AGENTS });
  await real.sync(WS);
  await w.capo.clients.setAgentEnabled(CLIENT, 'diana-prince', true);
  await w.capo.clients.setAgentEnabled(CLIENT, 'clark-kent', true);
});
afterAll(async () => {
  await w.close();
});

const manifests = (): AgentManifest[] => real.list().map((a) => a.manifest);
const scheduler = () => new Scheduler({ store: w.capo, manifests });

async function approvedDraft(agentSlug: string, actionId: string, level: 'draft' | 'action' = 'draft') {
  const d = await w.capo.drafts.create({
    workspaceId: WS,
    runId: null,
    clientId: CLIENT,
    agentSlug,
    actionId,
    level,
    isPublication: false,
    title: `Bozza di ${agentSlug}`,
    rationale: '',
    estimatedImpact: null,
    estimatedCostEur: null,
    payload: { testo: 'Hello' },
    originalPayload: null,
    diff: null,
    createdBy: null,
    driveLinks: [],
    status: 'pending',
    decisionReason: null,
    executedAt: null,
    executionResult: null,
    lockedBy: null,
    lockedUntil: null,
  } as never);
  return w.capo.drafts.decide(d.id, { status: 'approved' });
}

const approvedEvent = (draftId: string, agentSlug: string) =>
  makeEvent(
    'draft.approved',
    WS,
    { type: 'person', userId: U.giovanni },
    { draftId, runId: null, agentSlug, clientId: CLIENT, decidedBy: U.giovanni, edited: false },
  );

const glossaryJobs = (r: Awaited<ReturnType<Scheduler['handleEvent']>>) =>
  r.enqueued.filter((e) => e.automationId === GLOSSARIO);

describe('glossario di Ada dopo le sue traduzioni', () => {
  it('nel manifest: evento draft.approved filtrato su diana-prince, acceso di default', () => {
    const a = real.get('diana-prince')?.manifest.automations.find((x) => x.id === GLOSSARIO);
    expect(a?.trigger).toEqual({
      type: 'event',
      event: 'draft.approved',
      filter: { agentSlug: 'diana-prince' },
    });
    expect(a?.defaultEnabled).toBe(true);
    expect(a?.level).toBe('read');
  });

  it('una traduzione di Ada approvata fa partire il glossario per quel cliente', async () => {
    const d = await approvedDraft('diana-prince', 'traduzione');
    const e = approvedEvent(d.id, 'diana-prince');
    const r = await scheduler().handleEvent({
      id: e.id,
      name: e.type,
      workspaceId: WS,
      clientId: CLIENT,
      payload: e.payload as never,
    });
    expect(glossaryJobs(r).map((x) => x.clientId)).toEqual([CLIENT]);
  });

  it('lo stesso draft.approved ripetuto con un id nuovo non rifà il glossario (dedupe sulla bozza)', async () => {
    const d = await approvedDraft('diana-prince', 'traduzione');
    const once = async () => {
      const e = approvedEvent(d.id, 'diana-prince');
      return scheduler().handleEvent({
        id: e.id,
        name: e.type,
        workspaceId: WS,
        clientId: CLIENT,
        payload: e.payload as never,
      });
    };
    expect(glossaryJobs(await once())).toHaveLength(1);
    expect(glossaryJobs(await once())).toEqual([]);
  });

  it('la bozza approvata di un altro agente non lo fa partire', async () => {
    const d = await approvedDraft('clark-kent', 'rispondi-recensione', 'action');
    const e = approvedEvent(d.id, 'clark-kent');
    const r = await scheduler().handleEvent({
      id: e.id,
      name: e.type,
      workspaceId: WS,
      clientId: CLIENT,
      payload: e.payload as never,
    });
    expect(glossaryJobs(r)).toEqual([]);
  });

  it('un evento falso che dice "diana-prince" su una bozza di un altro agente non lo fa partire (si legge il DB)', async () => {
    const d = await approvedDraft('clark-kent', 'rispondi-recensione', 'action');
    const e = approvedEvent(d.id, 'diana-prince');
    const r = await scheduler().handleEvent({
      id: e.id,
      name: e.type,
      workspaceId: WS,
      clientId: CLIENT,
      payload: e.payload as never,
    });
    expect(glossaryJobs(r)).toEqual([]);
  });

  it('una bozza di Ada non ancora approvata, o inesistente, non lo fa partire', async () => {
    const pending = await w.capo.drafts.create({
      workspaceId: WS,
      runId: null,
      clientId: CLIENT,
      agentSlug: 'diana-prince',
      actionId: 'traduzione',
      level: 'draft',
      isPublication: false,
      title: 'In attesa',
      rationale: '',
      estimatedImpact: null,
      estimatedCostEur: null,
      payload: {},
      originalPayload: null,
      diff: null,
      createdBy: null,
      driveLinks: [],
    } as never);
    for (const draftId of [pending.id, '00000000-0000-4000-8000-0000000000ff']) {
      const e = approvedEvent(draftId, 'diana-prince');
      const r = await scheduler().handleEvent({
        id: e.id,
        name: e.type,
        workspaceId: WS,
        clientId: CLIENT,
        payload: e.payload as never,
      });
      expect(glossaryJobs(r), draftId).toEqual([]);
    }
  });
});
