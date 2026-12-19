import { describe, expect, it } from 'vitest';
import {
  AgentLaunchRequest,
  AgentLaunchResult,
  canTransitionLesson,
  DRAFT_LOCK_SECONDS,
  diffPayloads,
  type Job,
  LESSON_TRANSITIONS,
  launchStateOf,
  type Run,
} from '../src/browser.ts';
import { jobs, runs } from '../src/fixtures/index.ts';

describe('lancio di un agente: si accoda un job, la run nasce dopo', () => {
  const job = (status: Job['status']): Job => ({ ...(jobs[0] as Job), status });
  const run = (status: Run['status']): Run => ({ ...(runs[0] as Run), status });

  it('la richiesta di lancio è validata dal contratto', () => {
    const ok = AgentLaunchRequest.safeParse({
      workspaceId: jobs[0]!.workspaceId,
      agentSlug: 'clark-kent',
      clientId: null,
      instructions: 'Rispondi alle recensioni di ieri',
    });
    expect(ok.success).toBe(true);
    expect(
      AgentLaunchRequest.safeParse({ workspaceId: 'x', agentSlug: 'clark-kent', clientId: null }).success,
    ).toBe(false);
  });

  it('lo stato del lancio dipende dal job e, quando esiste, dalla run', () => {
    expect(launchStateOf(job('queued'), null)).toBe('queued');
    expect(launchStateOf(job('claimed'), null)).toBe('claimed');
    expect(launchStateOf(job('running'), run('running'))).toBe('running');
    expect(launchStateOf(job('succeeded'), run('awaiting_approval'))).toBe('awaiting_approval');
    expect(launchStateOf(job('succeeded'), run('succeeded'))).toBe('done');
    expect(launchStateOf(job('failed'), null)).toBe('failed');
    expect(launchStateOf(job('cancelled'), null)).toBe('cancelled');
    const r = AgentLaunchResult.parse({ job: job('queued'), run: null, state: 'queued' });
    expect(r.run).toBeNull();
  });
});

describe('allineamenti con il frontend', () => {
  it('lock morbido delle bozze: 90 secondi, rinnovato mentre si scrive', () => {
    expect(DRAFT_LOCK_SECONDS).toBe(90);
  });

  it('lezioni: proposta → attiva | ritirata; attiva → ritirata; ritirata non torna indietro', () => {
    expect(LESSON_TRANSITIONS.proposed).toEqual(['active', 'retired']);
    expect(canTransitionLesson('active', 'retired')).toBe(true);
    expect(canTransitionLesson('retired', 'active')).toBe(false);
    expect(canTransitionLesson('active', 'proposed')).toBe(false);
  });

  it('il diff della modifica è un diff unificato, lo stesso per frontend e backend', () => {
    const d = diffPayloads({ testo: 'Grazie!' }, { testo: 'Grazie di cuore!' });
    expect(d.unified).toMatch(/^--- /m);
    expect(d.unified).toMatch(/^\+\+\+ /m);
    expect(d.unified).toContain('-  "testo": "Grazie!"');
    expect(d.unified).toContain('+  "testo": "Grazie di cuore!"');
  });
});
