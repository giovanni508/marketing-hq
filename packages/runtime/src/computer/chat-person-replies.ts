import {
  ChatReplier,
  ChatService,
  type ClaudeExecutor,
  type HqStore,
  type Id,
  PersonReplier,
} from '@hq/core';
import { createPersonRepliesRepository, type Gateway } from '@hq/db';
import type { AgencyContext } from './computer.ts';

/** Chi ascolta e risponde alle persone per UN'agenzia di questo computer. */
export interface PersonReplyRunner {
  start(): void;
  stop(): void;
}

export interface PersonReplyRunnerOptions {
  /** Gateway SQL/PostgREST COME la persona del computer (RLS e prenotazioni valgono per lei). */
  gateway: Gateway;
  store: HqStore;
  userId: Id;
  agency: Pick<AgencyContext, 'workspaceId' | 'workspaceName' | 'role' | 'bus'>;
  agents: ConstructorParameters<typeof ChatReplier>[0]['agents'] & {
    list(): Array<{ manifest: { id: string; phase1: string } }>;
  };
  executor: ClaudeExecutor;
  /** Giro di controllo dei messaggi senza risposta (default 15 s): rete di sicurezza del tempo reale. */
  pollEveryMs?: number;
  onLog?: (line: string) => void;
}

/**
 * Risposte degli agenti alle persone (decisioni 382-389) sul computer di una persona, per un'agenzia: avviso in
 * tempo reale (`chat.message_posted` dal canale privato dell'agenzia), RILETTO dal DB (gli eventi remoti non sono
 * fonte di verità: il testo che arriva nel prompt è quello salvato, non quello dell'avviso), più un giro di controllo
 * e il recupero dei messaggi degli ultimi 30 minuti all'accensione. Il Viewer non risponde (non opera).
 */
export function createPersonReplyRunner(o: PersonReplyRunnerOptions): PersonReplyRunner {
  const log = o.onLog ?? (() => {});
  const chat = new ChatService({ store: o.store });
  const replier = new ChatReplier({
    chat,
    store: o.store,
    executor: o.executor,
    agents: o.agents,
    onLog: (l) => log(`agenzia ${o.agency.workspaceName}: ${l}`),
  });
  const person = new PersonReplier({
    userId: o.userId,
    repo: createPersonRepliesRepository(o.gateway),
    replier,
    store: o.store,
    agents: o.agents,
    executor: o.executor,
    onLog: (l) => log(`agenzia ${o.agency.workspaceName}: ${l}`),
  });
  let off: (() => void) | null = null;
  let timer: ReturnType<typeof setInterval> | null = null;
  const sweep = () =>
    person.recover(o.agency.workspaceId).catch((e: unknown) => {
      log(
        `agenzia ${o.agency.workspaceName}: controllo dei messaggi senza risposta non riuscito: ${(e as Error).message}`,
      );
    });
  return {
    start() {
      if (o.agency.role === 'viewer' || off) return;
      off = o.agency.bus.subscribe('chat.message_posted', async (e) => {
        const m = e.payload.message;
        if (m.author.type !== 'person' || m.workspaceId !== o.agency.workspaceId) return;
        const real = await o.store.chat.get(m.id).catch(() => null);
        if (real) person.schedule(real);
      });
      void sweep();
      timer = setInterval(() => void sweep(), o.pollEveryMs ?? 15_000);
      timer.unref?.();
    },
    stop() {
      off?.();
      off = null;
      if (timer) clearInterval(timer);
      timer = null;
    },
  };
}
