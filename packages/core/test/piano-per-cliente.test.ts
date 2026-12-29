import { describe, expect, it } from 'vitest';
import {
  type ClientPlanInput,
  clientPlan,
  isClientKnown,
  needsMetaAccount,
  neverStarted,
  planIsMissing,
} from '../src/index.ts';

/** Un piano per ogni cliente (decisione 585): cosa si sa di lui, cosa serve al lavoro, a che punto è il suo piano. */
const base: ClientPlanInput = {
  period: '2027-01',
  status: null,
  saved: 0,
  proposal: null,
  job: null,
  tried: false,
  agentOn: true,
  known: true,
  automatic: true,
};
const state = (over: Partial<ClientPlanInput> = {}) => clientPlan({ ...base, ...over }).state;

describe('a che punto è il piano di un cliente', () => {
  it('se non c’è parte da solo, o si dice cosa lo ferma', () => {
    expect(state()).toBe('soon');
    expect(state({ status: 'draft' })).toBe('soon');
    expect(state({ agentOn: false })).toBe('agent_off');
    expect(state({ automatic: false })).toBe('by_hand');
    expect(state({ tried: true })).toBe('stopped');
    // di chi non si sa niente non si propone di accendere Sole: scriverebbe un piano inventato
    expect(state({ known: false, agentOn: false, automatic: false })).toBe('unknown');
    for (const s of ['soon', 'unknown', 'agent_off', 'by_hand', 'stopped'] as const)
      expect(planIsMissing({ state: s })).toBe(true);
  });

  it('in coda o in scrittura conta il lavoro, qualunque sia il resto', () => {
    expect(state({ job: 'queued', known: false })).toBe('queued');
    expect(state({ job: 'working', agentOn: false })).toBe('writing');
    expect(state({ job: 'working', status: 'client_changes_requested' })).toBe('writing');
    expect(planIsMissing({ state: 'queued' })).toBe(false);
  });

  it('con un piano dice dove si trova e quante uscite ha', () => {
    const uscita = (itemRef: string) => ({
      itemRef,
      data_ora: '2027-01-12T18:00:00+01:00',
      canali: ['instagram'],
      formato: 'post',
      tema: 'Dietro le quinte',
      caption: 'Vieni a provare.',
    });
    const proposal = { mese: '2027-01', uscite: [uscita('p01'), uscita('p02')] };
    expect(clientPlan({ ...base, status: 'internal_review', saved: 9, proposal, tried: true })).toEqual({
      period: '2027-01',
      state: 'approve',
      items: 2,
    });
    expect(clientPlan({ ...base, status: 'client_review', saved: 9, tried: true })).toMatchObject({
      state: 'client',
      items: 9,
    });
    for (const s of ['client_approved', 'production', 'content_review', 'publishing'] as const)
      expect(state({ status: s, saved: 9 })).toBe('working');
    expect(state({ status: 'published' })).toBe('done');
    expect(state({ status: 'cancelled' })).toBe('cancelled');
  });
});

describe('cosa basta sapere di un cliente', () => {
  it('una cosa sola; con il solo nome, o con campi vuoti, niente', () => {
    const none = {
      website: null,
      description: null,
      brandVoice: {},
      services: [],
      priceList: [],
      offers: [],
    };
    expect(isClientKnown({ sectors: 0 })).toBe(false);
    expect(isClientKnown({ ...none, sectors: 0 })).toBe(false);
    expect(isClientKnown({ ...none, website: '  ', sectors: 0 })).toBe(false);
    expect(isClientKnown({ ...none, sectors: 1 })).toBe(true);
    expect(isClientKnown({ ...none, website: 'https://pizzeria.example', sectors: 0 })).toBe(true);
    expect(isClientKnown({ ...none, description: 'Pizzeria in centro', sectors: 0 })).toBe(true);
    expect(isClientKnown({ ...none, services: ['Corsi'], sectors: 0 })).toBe(true);
    expect(isClientKnown({ ...none, brandVoice: { tono: 'amichevole' }, sectors: 0 })).toBe(true);
  });
});

describe('Meta serve solo ai lavori che la usano', () => {
  const sole = { requires: { mcp: ['meta-ads'], optionalMcp: ['ghl'] } } as unknown as Parameters<
    typeof needsMetaAccount
  >[0];
  it('conta il lavoro; di una bozza approvata, l’azione; un lancio libero può usare tutto', () => {
    expect(needsMetaAccount(sole, { automation: { tools: ['hq-memory', 'playbook'] } })).toBe(false);
    expect(needsMetaAccount(sole, { automation: { tools: ['meta-ads'] } })).toBe(true);
    expect(needsMetaAccount(sole, { approvedAction: { connector: 'ghl' } })).toBe(false);
    expect(needsMetaAccount(sole, { approvedAction: { connector: 'meta-ads' } })).toBe(true);
    expect(needsMetaAccount(sole, {})).toBe(true);
    const bruno = { requires: { mcp: ['ghl'], optionalMcp: ['meta-ads'] } } as unknown as typeof sole;
    expect(needsMetaAccount(bruno, { automation: { tools: ['meta-ads'] } })).toBe(false);
  });
});

describe('un lavoro mai partito si può rifare', () => {
  const job = (status: string, lastError: string | null = null, result: unknown = null) =>
    neverStarted({ status, lastError, result } as Parameters<typeof neverStarted>[0]);
  it('nessun computer, agente spento, piani automatici spenti: sì; finito o annullato da una persona: no', () => {
    expect(job('failed', 'needs_device: nessun computer acceso')).toBe(true);
    expect(job('succeeded', null, { skipped: 'agente spento' })).toBe(true);
    expect(job('cancelled', 'client_plans_off')).toBe(true);
    expect(job('cancelled')).toBe(false);
    expect(job('failed', 'errore')).toBe(false);
    expect(job('succeeded', null, { outcome: 'delivered' })).toBe(false);
  });
});
