import { describe, expect, it } from 'vitest';
import type { AgentManifest, ChatService, HqEvent, HqStore } from '../src/index.ts';
import { ChatNarrator } from '../src/index.ts';

/** Una run partita dall'ok a una bozza di `from`; torna i messaggi scritti dagli agenti. */
async function started(from: string, to: string) {
  const posts: { agentSlug: string; kind: string; mentions?: string[]; text: string }[] = [];
  const run = {
    id: 'run-2',
    workspaceId: 'ws',
    clientId: 'cl',
    agentSlug: to,
    automationId: null,
    jobId: 'job-2',
    chainRunId: null,
    input: {},
  };
  const store = {
    runs: { get: async () => run },
    jobs: { get: async () => ({ id: 'job-2', source: 'after_approval', payload: { draftId: 'dr-1' } }) },
    drafts: { get: async () => ({ id: 'dr-1', workspaceId: 'ws', clientId: 'cl', agentSlug: from }) },
    clients: { get: async () => ({ id: 'cl', name: 'Palestra Demo' }) },
  } as unknown as HqStore;
  const chat = {
    postAgent: async (m: (typeof posts)[number]) => {
      posts.push(m);
      return { status: 'posted' };
    },
  } as unknown as ChatService;
  const narrator = new ChatNarrator({ chat, store, agents: new Map<string, AgentManifest>() } as never);
  await narrator.handle({
    type: 'run.started',
    workspaceId: 'ws',
    payload: { runId: 'run-2', agentSlug: to, clientId: 'cl' },
  } as unknown as HqEvent);
  return posts;
}

describe('il passaggio di consegne in chat', () => {
  it('tra due agenti: chi ha finito chiama chi parte', async () => {
    const posts = await started('stephen-strange', 'giovanni');
    expect(posts.map((p) => p.kind)).toEqual(['handoff', 'status']);
    expect(posts[0]).toMatchObject({ agentSlug: 'stephen-strange', mentions: ['giovanni'] });
  });

  it('se continua lo stesso agente non passa la palla a sé stesso', async () => {
    const posts = await started('tony-stark', 'tony-stark');
    expect(posts.map((p) => p.kind)).toEqual(['status']);
  });
});
