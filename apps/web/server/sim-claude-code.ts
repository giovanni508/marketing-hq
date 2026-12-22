/**
 * Simulazione di «Passa a Claude Code» (HQ_MODE=simulated): al posto della finestra sul computer, un lanciatore finto
 * che usa le stesse RPC del computer vero (apertura, aperta, eventi a lotti) e scrive a tempo una conversazione
 * credibile. Nessun programma si apre e nessun Claude gira.
 */
import { ClaudeCodeJobPayload, isClaudeCodeOpen, type JobHandler, JobSkipped } from '@hq/core';
import type { ClaudeCodeRepository } from '@hq/db/supabase';
import {
  DEMO_CLAUDE_CODE_FOLDER,
  DEMO_CLAUDE_CODE_SCRIPT,
  withAgentState,
} from '../src/lib/claude-code-demo.ts';

export interface SimClaudeCode {
  /** Il gestore del job `claude_code_session` per il computer finto di una persona. */
  handler(userId: string, repo: ClaudeCodeRepository): JobHandler;
  /** Ferma le conversazioni finte (e aspetta quella che sta scrivendo). */
  stop(): Promise<void>;
}

export function createSimClaudeCode(o: {
  /** Il «tempo» tra un passo e l'altro. */
  tickMs: number;
  onChange: (workspaceId: string) => void;
}): SimClaudeCode {
  const timers = new Map<string, ReturnType<typeof setTimeout>>();
  const running = new Set<Promise<void>>();
  let stopped = false;

  const converse = (repo: ClaudeCodeRepository, sessionId: string, step: number): void => {
    const next = DEMO_CLAUDE_CODE_SCRIPT[step];
    clearTimeout(timers.get(sessionId));
    if (stopped || !next) return;
    const timer = setTimeout(() => {
      const work = (async () => {
        const seq = (await repo.lastSeq(sessionId)) + 1;
        const row = await repo.appendEvents(sessionId, [
          { seq, agentSlug: next.agentSlug, kind: next.kind, text: next.text, at: new Date().toISOString() },
        ]);
        // chiusa dalla persona: la conversazione finta si ferma, come farebbe il computer
        if (row.phase !== 'aperta') return;
        if (next.state)
          await repo.report(sessionId, {
            phase: 'aperta',
            agents: withAgentState(row.agents, next.agentSlug, next.state),
            message: row.message,
          });
        o.onChange(row.workspaceId);
        converse(repo, sessionId, step + 1);
      })().catch(() => undefined);
      running.add(work);
      void work.finally(() => running.delete(work));
    }, o.tickMs);
    timer.unref?.();
    timers.set(sessionId, timer);
  };

  return {
    handler: (userId, repo) => async (job) => {
      const payload = ClaudeCodeJobPayload.safeParse(job.payload);
      if (!payload.success) throw new JobSkipped('job senza sessionId');
      const row = await repo.get(payload.data.sessionId);
      if (!row || row.workspaceId !== job.workspaceId || row.requestedBy !== userId)
        throw new JobSkipped('sessione non trovata');
      if (!isClaudeCodeOpen(row.phase)) throw new JobSkipped(`sessione già ${row.phase}`);
      const opening = await repo.report(row.id, { phase: 'apertura' });
      o.onChange(row.workspaceId);
      if (opening.phase === 'aperta') return { esito: 'riaperta' };
      if (opening.phase !== 'apertura') return { esito: opening.phase };
      await new Promise((r) => setTimeout(r, o.tickMs));
      const open = await repo.report(row.id, {
        phase: 'aperta',
        folder: DEMO_CLAUDE_CODE_FOLDER,
        agents: opening.agents.map((a) => ({ slug: a.slug, state: 'pronto' as const })),
        message: `${opening.agents.length} agenti pronti.`,
      });
      o.onChange(row.workspaceId);
      if (open.phase === 'aperta') converse(repo, row.id, 0);
      return { esito: open.phase };
    },
    async stop() {
      stopped = true;
      for (const t of timers.values()) clearTimeout(t);
      timers.clear();
      await Promise.all(running);
    },
  };
}
