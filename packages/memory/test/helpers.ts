import type { LearningRepository, Lesson } from '@hq/core';
import { InMemoryMemoryRepository, type MemoryContext, MemoryService, staticClients } from '../src/index.ts';
import { PILOT_CLIENT_ID, pilotClientFixture, WORKSPACE_IDS } from './fixtures.ts';

export const WS = WORKSPACE_IDS.salesProcess;
export const CLIENT = PILOT_CLIENT_ID;

export const agentCtx = (over: Partial<MemoryContext> = {}): MemoryContext => ({
  workspaceId: WS,
  actor: { type: 'agent', agentSlug: 'tony-stark' },
  agentSlug: 'tony-stark',
  clientId: CLIENT,
  runId: null,
  ...over,
});

export class FakeLessons implements Pick<LearningRepository, 'proposeLesson'> {
  lessons: Lesson[] = [];
  async proposeLesson(input: Omit<Lesson, 'id' | 'createdAt' | 'status' | 'decidedBy' | 'decidedAt'>) {
    const l: Lesson = {
      ...input,
      id: crypto.randomUUID(),
      status: 'proposed',
      decidedBy: null,
      decidedAt: null,
      createdAt: new Date().toISOString(),
    };
    this.lessons.push(l);
    return l;
  }
}

export function makeService(now?: () => Date) {
  const memory = new InMemoryMemoryRepository(now ? { now } : {});
  const learning = new FakeLessons();
  const events: unknown[] = [];
  const service = new MemoryService({
    memory,
    learning,
    clients: staticClients([pilotClientFixture]),
    bus: { publish: async (e) => void events.push(e) },
    ...(now ? { now } : {}),
  });
  return { service, memory, learning, events };
}
