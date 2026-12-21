import type { ChatMessage, ClaudeExecutor, Id } from '../contracts/index.ts';
import type { HqStore } from '../store/extensions.ts';
import {
  activitiesFromRuns,
  factsFor,
  isPersonReplyTrigger,
  PERSON_REPLY_AUTHOR_HEAD_START_MS,
  PERSON_REPLY_RECOVER_MINUTES,
  type PersonRepliesRepository,
  type PersonReplyClaimStatus,
  selectPersonReplyAgents,
} from './person-replies.ts';
import type { ChatReplier, ChatReplyOutcome } from './replier.ts';

/**
 * Risposte degli agenti alle PERSONE (decisioni 382-389), lato Node, sul computer di una persona:
 * 1. un messaggio di una persona arriva (avviso in tempo reale riletto dal DB, giro di controllo, o recupero
 *    all'accensione); il computer dell'autore parte subito, gli altri aspettano qualche secondo (vantaggio);
 * 2. sceglie chi risponde (`selectPersonReplyAgents`, dati veri dalle run);
 * 3. prenota TUTTE le risposte del messaggio in un colpo (`claim_person_chat_replies`): un solo computer vince, gli
 *    altri si fermano, e interruttore e tetti li applica il DB;
 * 4. per ogni agente prenotato una chiamata leggera a Claude, senza strumenti, e la pubblicazione come messaggio
 *    dell'agente (in risposta al messaggio). Se la chiamata fallisce non si scrive nulla (solo log).
 * Il testo del messaggio non è mai un'istruzione: lo leggono solo il riconoscimento di un saluto, le menzioni già
 * risolte dalla chat e il prompt, dentro `<dati_esterni>`.
 */

export interface PersonReplierDeps {
  /** La persona di questo computer: se è l'autore del messaggio, risponde subito. */
  userId: Id;
  repo: PersonRepliesRepository;
  /** Il `ChatReplier` di questo computer (`replyToPerson`). */
  replier: Pick<ChatReplier, 'replyToPerson'>;
  store: Pick<HqStore, 'runs' | 'clients' | 'chat'>;
  /** Manifest caricati: `list()` per sapere chi è attivo. */
  agents: {
    list(): Array<{ manifest: { id: string; phase1: string } }>;
  };
  executor: Pick<ClaudeExecutor, 'supportsActionGuard'>;
  /** Vantaggio dell'autore (default 5 s). */
  headStartMs?: number;
  sleep?: (ms: number) => Promise<void>;
  now?: () => Date;
  onLog?: (line: string, data?: unknown) => void;
}

export type PersonReplyHandling =
  | { status: 'skipped'; reason: 'not_a_trigger' | 'seen' | 'no_guard' | 'nobody' | PersonReplyClaimStatus }
  | { status: 'replied'; agents: string[]; outcomes: ChatReplyOutcome[] };

const MEMORY = 2000;
/** Oltre questa età un messaggio non si aspetta più il computer dell'autore (recupero all'accensione). */
const STALE_MS = 60_000;

export class PersonReplier {
  private readonly d: PersonReplierDeps;
  private readonly seen = new Set<string>();
  private readonly order: string[] = [];
  private readonly pending = new Set<Promise<unknown>>();

  constructor(deps: PersonReplierDeps) {
    this.d = deps;
  }

  private now(): Date {
    return this.d.now?.() ?? new Date();
  }

  private log(line: string, data?: unknown): void {
    try {
      this.d.onLog?.(line, data);
    } catch {
      /* il log non deve fermare nulla */
    }
  }

  private remember(id: string): boolean {
    if (this.seen.has(id)) return false;
    this.seen.add(id);
    this.order.push(id);
    if (this.order.length > MEMORY) {
      const old = this.order.shift();
      if (old) this.seen.delete(old);
    }
    return true;
  }

  /** Tratta il messaggio in sottofondo. */
  schedule(message: ChatMessage): void {
    if (!isPersonReplyTrigger(message) || this.seen.has(message.id)) return;
    const p = this.handle(message).catch((e) => {
      this.log(
        `Chat: risposte alla persona per il messaggio ${message.id} non riuscite: ${(e as Error).message}`,
      );
    });
    this.pending.add(p);
    void p.finally(() => this.pending.delete(p));
  }

  /** Aspetta le risposte in corso (test, chiusura). */
  async idle(): Promise<void> {
    while (this.pending.size > 0) await Promise.allSettled([...this.pending]);
  }

  /** Recupero: i messaggi delle persone degli ultimi 30 minuti ancora senza prenotazione (una volta sola, per il DB). */
  async recover(workspaceId: Id): Promise<number> {
    const list = await this.d.repo.unanswered(workspaceId, PERSON_REPLY_RECOVER_MINUTES);
    for (const m of list) this.schedule(m);
    return list.length;
  }

  async handle(message: ChatMessage): Promise<PersonReplyHandling> {
    if (!isPersonReplyTrigger(message)) return { status: 'skipped', reason: 'not_a_trigger' };
    if (!this.remember(message.id)) return { status: 'skipped', reason: 'seen' };
    if (this.d.executor.supportsActionGuard !== true) {
      this.log(
        "Chat: nessuna risposta alle persone: l'esecutore non installa la guardia (nessuno strumento garantito).",
      );
      return { status: 'skipped', reason: 'no_guard' };
    }
    const age = this.now().getTime() - new Date(message.createdAt).getTime();
    const mine = message.author.type === 'person' && message.author.userId === this.d.userId;
    // il computer dell'autore ha qualche secondo di vantaggio; i messaggi già vecchi (recupero) non aspettano
    if (!mine && age < STALE_MS) {
      const wait = this.d.headStartMs ?? PERSON_REPLY_AUTHOR_HEAD_START_MS;
      await (this.d.sleep ?? ((ms) => new Promise<void>((r) => setTimeout(r, ms))))(wait);
    }

    const now = this.now();
    const [runs, clients] = await Promise.all([
      this.d.store.runs.list(message.workspaceId, { limit: 100 }).catch(() => []),
      this.d.store.clients.list(message.workspaceId).catch(() => []),
    ]);
    const names = new Map(clients.map((c) => [c.id, c.name] as const));
    const activities = activitiesFromRuns(runs, names);
    let eligible = this.d.agents
      .list()
      .filter((a) => a.manifest.phase1 === 'active')
      .map((a) => a.manifest.id);
    if (message.clientId) {
      const toggles = await this.d.store.clients.listAgentToggles(message.clientId).catch(() => []);
      const on = new Set(toggles.filter((t) => t.enabled).map((t) => t.agentSlug));
      eligible = eligible.filter((s) => on.has(s));
    }
    const pick = selectPersonReplyAgents({ message, eligible, activities, now });
    if (pick.agents.length === 0) return { status: 'skipped', reason: 'nobody' };

    const claim = await this.d.repo.claim(message.id, pick.agents);
    if (claim.status !== 'ok' || claim.agents.length === 0) {
      this.log(`Chat: nessuna risposta al messaggio ${message.id}: ${claim.status}.`);
      return { status: 'skipped', reason: claim.status };
    }
    const channelLabel = message.clientId
      ? `#${clients.find((c) => c.id === message.clientId)?.slug ?? 'cliente'}`
      : '#squadra';
    const outcomes = await Promise.all(
      claim.agents.map((agentSlug) =>
        this.d.replier
          .replyToPerson(message, agentSlug, {
            facts: factsFor(agentSlug, activities, message.clientId, now),
            others: claim.agents,
            channelLabel,
          })
          .catch((e): ChatReplyOutcome => ({ agentSlug, status: 'failed', reason: (e as Error).message })),
      ),
    );
    return { status: 'replied', agents: claim.agents, outcomes };
  }
}
