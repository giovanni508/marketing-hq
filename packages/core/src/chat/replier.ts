import { heroNameOf } from '../catalog/agents.ts';
import {
  type AgentChatReply,
  type ChatMessage,
  type ChatReplyClaimStatus,
  type ClaudeExecutor,
  type ClaudeRunRequest,
  chatChannelKey,
  type EventBus,
  type Id,
  type ModelTier,
} from '../contracts/index.ts';
import { type ClaudeLimit, claudeLimitText } from '../executor/limit.ts';
import { DEFAULT_DISALLOWED_TOOLS } from '../executor/local-cli.ts';
import { type ActionGuardFiles, createActionGuard, guardStarted, readGuardLog } from '../guard/files.ts';
import type { ActionGuardPolicy, GuardLogEntry } from '../guard/policy.ts';
import type { HqStore } from '../store/extensions.ts';
import { buildPersonReplyPrompt } from './person-replies.ts';
import {
  buildChatReplyPrompt,
  CHAT_REPLY_CONTEXT_LINES,
  chatReplyCapText,
  chatReplyTargets,
  parseChatReply,
} from './replies.ts';
import type { ChatPostOutcome, ChatService } from './service.ts';

/**
 * Risposte tra agenti nella chat (contratti 1.5, decisione 139), lato Node: prenotazione nel DB, chiamata leggera a
 * Claude senza strumenti, ripulitura e pubblicazione. Gira sul computer che ha prodotto il messaggio (si iscrive al
 * `ChatService` di quel computer, non al bus: gli eventi del ponte Realtime non fanno rispondere nessuno), dopo la run
 * e senza bloccarla. Se la chiamata fallisce non si scrive nulla (solo log).
 */

/** Strumenti negati alla risposta, in più ai divieti fissi dell'esecutore (la guardia nega comunque tutto). */
export const CHAT_REPLY_DENIED_TOOLS: readonly string[] = [
  ...DEFAULT_DISALLOWED_TOOLS,
  'Read',
  'Glob',
  'Grep',
  'LS',
  'WebFetch',
  'WebSearch',
  'Task',
  'Agent',
  'TodoWrite',
  'NotebookRead',
  'ToolSearch',
  'Skill',
  'SlashCommand',
  'Workflow',
  'BashOutput',
  'KillShell',
  'ExitPlanMode',
];

/** Regole della guardia per una risposta: nessuno strumento, né MCP né integrato. */
export const CHAT_REPLY_GUARD_POLICY: ActionGuardPolicy = {
  version: 1,
  draftId: null,
  mcpReadTools: [],
  write: null,
  nonMcpTools: [],
};

/** Una risposta non generata: il motivo finisce nel log, mai in chat. */
export class ChatReplyError extends Error {
  readonly reason: 'no_guard' | 'guard_inactive' | 'tool_use' | 'invalid_output' | 'executor' | 'timeout';
  /** È finito il limite di Claude: chi ha scritto lo deve sapere, altrimenti aspetta una risposta che non arriva. */
  readonly limit: ClaudeLimit | null;
  constructor(reason: ChatReplyError['reason'], message: string, limit: ClaudeLimit | null = null) {
    super(message);
    this.name = 'ChatReplyError';
    this.reason = reason;
    this.limit = limit;
  }
}

export interface ChatReplyUsage {
  model: string;
  inputTokens: number;
  outputTokens: number;
  /** Costo virtuale (USD) riportato da Claude Code; null se non riportato. */
  costUsd: number | null;
  durationMs: number;
}

export interface GenerateChatReplyInput {
  executor: ClaudeExecutor;
  agentSlug: string;
  /** Dal manifest dell'agente menzionato: nome, ruolo e modello leggero (default haiku). */
  agentName?: string;
  role?: string;
  model?: ModelTier;
  message: ChatMessage;
  context?: readonly ChatMessage[];
  /** Tempo massimo della chiamata (default 90 s). */
  timeoutMs?: number;
  /** Cartella base delle cartelle temporanee (default quella del sistema). */
  tmpDir?: string;
  /**
   * Risposta a una PERSONA (decisioni 382-389): prompt dedicato, con i fatti veri sul lavoro dell'agente dentro
   * `<dati_esterni>`. Stessa guardia, nessuno strumento, stesso modello leggero.
   */
  personReply?: { facts: readonly string[]; others?: readonly string[]; channelLabel: string };
}

export interface GeneratedChatReply {
  reply: AgentChatReply;
  usage: ChatReplyUsage;
  request: ClaudeRunRequest;
  /** Log della guardia della chiamata (partenza della sessione; nessuna chiamata di strumento attesa). */
  guardLog: GuardLogEntry[];
}

/**
 * Una chiamata leggera a Claude per la risposta di `agentSlug` a `message`. Fallisce chiusa: senza guardia
 * nell'esecutore non chiama nulla; con una chiamata di strumento, o se la guardia non risulta partita, scarta la
 * risposta. La cartella di lavoro è la cartella temporanea della guardia (vuota: niente file di progetto).
 */
export async function generateChatReply(input: GenerateChatReplyInput): Promise<GeneratedChatReply> {
  if (input.executor.supportsActionGuard !== true)
    throw new ChatReplyError(
      'no_guard',
      `l'esecutore "${input.executor.kind}" non installa la guardia: nessuna risposta (non si può garantire che non usi strumenti)`,
    );
  const base = {
    agentSlug: input.agentSlug,
    ...(input.agentName ? { agentName: input.agentName } : {}),
    ...(input.role ? { role: input.role } : {}),
    message: input.message,
    context: input.context ?? [],
  };
  const { system, prompt } = input.personReply
    ? buildPersonReplyPrompt({ ...base, ...input.personReply })
    : buildChatReplyPrompt(base);
  let guard: ActionGuardFiles | null = null;
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, input.timeoutMs ?? 90_000);
  try {
    guard = await createActionGuard(CHAT_REPLY_GUARD_POLICY, input.tmpDir);
    const request: ClaudeRunRequest = {
      prompt,
      systemPrompt: system,
      systemPromptMode: 'replace',
      model: input.model ?? 'haiku',
      allowedTools: [],
      disallowedTools: [...CHAT_REPLY_DENIED_TOOLS],
      noTools: true,
      maxTurns: 1,
      actionGuard: { policyFile: guard.policyFile, logFile: guard.logFile },
      cwd: guard.dir,
      meta: {
        runId: input.message.runId ?? input.message.id,
        agentSlug: input.agentSlug,
        phase: 'light',
        purpose: 'chat-reply',
      },
    };
    let finalText = '';
    const texts: string[] = [];
    const usage: ChatReplyUsage = {
      model: String(request.model),
      inputTokens: 0,
      outputTokens: 0,
      costUsd: null,
      durationMs: 0,
    };
    let isError = false;
    let limit: ClaudeLimit | null = null;
    try {
      for await (const ev of input.executor.run(request, controller.signal)) {
        if (ev.type === 'tool_use') {
          controller.abort();
          throw new ChatReplyError('tool_use', `la risposta ha chiesto uno strumento (${ev.name}): scartata`);
        }
        if (ev.type === 'text') texts.push(ev.text);
        else if (ev.type === 'usage') {
          usage.model = ev.model;
          usage.inputTokens += ev.inputTokens;
          usage.outputTokens += ev.outputTokens;
        } else if (ev.type === 'result') {
          finalText = ev.text;
          isError = ev.isError;
          limit = ev.limit ?? null;
          usage.durationMs = ev.durationMs;
          usage.costUsd = ev.costUsd;
        }
      }
    } catch (e) {
      if (e instanceof ChatReplyError) throw e;
      if (timedOut) throw new ChatReplyError('timeout', 'risposta non arrivata in tempo');
      throw new ChatReplyError('executor', `chiamata non riuscita: ${(e as Error).message}`);
    }
    const guardLog = readGuardLog(guard.logFile);
    if (!guardStarted(guardLog))
      throw new ChatReplyError(
        'guard_inactive',
        "la guardia non risulta partita (hook disattivati?): risposta scartata, non si può garantire l'assenza di strumenti",
      );
    if (isError)
      throw new ChatReplyError(
        'executor',
        limit ? finalText : 'la chiamata è terminata con un errore',
        limit,
      );
    const reply = parseChatReply(finalText || texts.join('\n'));
    if (!reply)
      throw new ChatReplyError('invalid_output', 'la risposta non è un JSON {kind, text} valido: scartata');
    return { reply, usage, request, guardLog };
  } finally {
    clearTimeout(timer);
    await guard?.cleanup().catch(() => {
      /* cartella temporanea: pulizia best effort */
    });
  }
}

/** Esito per agente menzionato (per test, log e strumenti di prova). */
export type ChatReplyOutcome =
  | { agentSlug: string; status: 'posted'; message: ChatMessage; usage: ChatReplyUsage }
  | {
      agentSlug: string;
      status: 'skipped';
      reason: Exclude<ChatReplyClaimStatus, 'ok'> | 'seen' | 'no_guard' | 'rejected';
    }
  | { agentSlug: string; status: 'failed'; reason: string };

export interface ChatReplierDeps {
  /** Il servizio della chat di QUESTO computer (sessione della persona: le RLS valgono per lei). */
  chat: Pick<ChatService, 'postReply' | 'postSystem' | 'list' | 'claimReply' | 'onAgentMessage'>;
  store: Pick<HqStore, 'workspaces' | 'clients' | 'costs' | 'runs'>;
  executor: ClaudeExecutor;
  /** Manifest caricati: ruolo, stato di Fase 1 e modello leggero dell'agente menzionato. */
  agents: {
    get(
      slug: string,
    ):
      | { manifest: { id: string; name: string; role: string; phase1: string; models: { light: ModelTier } } }
      | undefined;
  };
  /** Se c'è, la risposta a un messaggio della propria run aspetta la fine della run (mai bloccante). */
  bus?: EventBus;
  /** Righe del canale date come contesto (default 8, massimo 20). */
  contextLines?: number;
  /** Tempo massimo di una chiamata (default 90 s). */
  timeoutMs?: number;
  /** Attesa massima della fine della run (default 30 minuti): poi si risponde comunque. */
  runWaitMs?: number;
  /** Log delle risposte non pubblicate (fallite, scartate, tetti): mai in chat, salvo l'avviso dei tetti. */
  onLog?: (line: string, data?: unknown) => void;
  now?: () => Date;
}

/** Righe di contesto al massimo. */
const CONTEXT_LINES_MAX = 20;

/** Quante coppie (messaggio, agente) già trattate si ricordano in memoria (oltre, fa fede il DB). */
const MEMORY = 5000;

/**
 * Risposte tra agenti di un computer. `attach()` si iscrive ai messaggi di agenti pubblicati dal `ChatService`;
 * `handle()` tratta un messaggio (per i test e per chi vuole attendere).
 * Regole: solo messaggi di agenti `handoff`/`question`, mai risposte (marcatore `reply:`), mai se stesso; ogni agente
 * menzionato e attivo per il cliente risponde una volta. Prima della chiamata la prenotazione nel DB
 * (`claim_chat_reply`) controlla di nuovo tutto, l'interruttore del workspace e i tetti; a tetto raggiunto un messaggio
 * di sistema una volta sola (per ora o per run). Token e costo virtuale vanno nel registro costi (0 €).
 */
export class ChatReplier {
  private readonly d: ChatReplierDeps;
  private readonly seen = new Set<string>();
  private readonly order: string[] = [];
  private readonly pending = new Set<Promise<unknown>>();
  private detach: (() => void) | null = null;

  constructor(deps: ChatReplierDeps) {
    this.d = deps;
  }

  /** Si iscrive ai messaggi di agenti pubblicati dal servizio della chat. Restituisce la funzione per scollegarsi. */
  attach(): () => void {
    this.detach?.();
    const off = this.d.chat.onAgentMessage((m) => {
      this.schedule(m);
    });
    this.detach = off;
    return () => {
      off();
      if (this.detach === off) this.detach = null;
    };
  }

  /** Tratta il messaggio in sottofondo (non blocca chi pubblica). */
  schedule(message: ChatMessage): void {
    if (chatReplyTargets(message).length === 0) return;
    const p = this.handle(message).catch((e) => {
      this.log(`Chat: risposte al messaggio ${message.id} non riuscite: ${(e as Error).message}`);
    });
    this.pending.add(p);
    void p.finally(() => this.pending.delete(p));
  }

  /** Aspetta che le risposte in corso finiscano (test, chiusura dell'app). */
  async idle(): Promise<void> {
    while (this.pending.size > 0) await Promise.allSettled([...this.pending]);
  }

  /** Risposte degli agenti menzionati in `message` (in serie). Non lancia per un singolo agente. */
  async handle(message: ChatMessage): Promise<ChatReplyOutcome[]> {
    const targets = chatReplyTargets(message);
    if (targets.length === 0) return [];
    await this.afterRun(message);
    const out: ChatReplyOutcome[] = [];
    for (const agentSlug of targets) out.push(await this.replyAs(message, agentSlug));
    return out;
  }

  private log(line: string, data?: unknown): void {
    try {
      this.d.onLog?.(line, data);
    } catch {
      /* il log non deve fermare nulla */
    }
  }

  private remember(key: string): boolean {
    if (this.seen.has(key)) return false;
    this.seen.add(key);
    this.order.push(key);
    if (this.order.length > MEMORY) {
      const old = this.order.shift();
      if (old) this.seen.delete(old);
    }
    return true;
  }

  private now(): Date {
    return this.d.now?.() ?? new Date();
  }

  /** Un messaggio della run in corso del suo autore: si risponde dopo la fine della run (o dopo l'attesa massima). */
  private async afterRun(message: ChatMessage): Promise<void> {
    const bus = this.d.bus;
    if (!bus || !message.runId || message.author.type !== 'agent') return;
    const runId = message.runId;
    const author = message.author.agentSlug;
    let resolveEnd: () => void = () => {};
    const ended = new Promise<void>((r) => {
      resolveEnd = r;
    });
    const off = bus.subscribeAll((e) => {
      if (
        (e.type === 'run.finished' || e.type === 'run.failed' || e.type === 'run.cancelled') &&
        e.payload.runId === runId
      )
        resolveEnd();
    });
    let timer: ReturnType<typeof setTimeout> | null = null;
    try {
      const run = await this.d.store.runs.get(runId).catch(() => null);
      if (!run || run.agentSlug !== author || (run.status !== 'running' && run.status !== 'queued')) return;
      await Promise.race([
        ended,
        new Promise<void>((r) => {
          timer = setTimeout(r, this.d.runWaitMs ?? 30 * 60_000);
        }),
      ]);
    } finally {
      off();
      if (timer) clearTimeout(timer);
    }
  }

  private async isActive(agentSlug: string, clientId: Id | null): Promise<boolean> {
    const manifest = this.d.agents.get(agentSlug)?.manifest;
    if (manifest?.phase1 !== 'active') return false;
    if (!clientId) return true;
    const toggles = await this.d.store.clients.listAgentToggles(clientId).catch(() => []);
    return toggles.some((t) => t.agentSlug === agentSlug && t.enabled);
  }

  private async replyAs(message: ChatMessage, agentSlug: string): Promise<ChatReplyOutcome> {
    const who = `${heroNameOf(agentSlug)} (${agentSlug})`;
    if (!this.remember(`${message.id}:${agentSlug}`)) return { agentSlug, status: 'skipped', reason: 'seen' };
    let settings: Awaited<ReturnType<HqStore['workspaces']['getSettings']>> | null = null;
    try {
      settings = await this.d.store.workspaces.getSettings(message.workspaceId);
    } catch {
      /* decide il DB nella prenotazione */
    }
    if (settings && settings.chatAgentReplies === false)
      return { agentSlug, status: 'skipped', reason: 'disabled' };
    if (!(await this.isActive(agentSlug, message.clientId)))
      return { agentSlug, status: 'skipped', reason: 'agent_inactive' };
    if (this.d.executor.supportsActionGuard !== true) {
      this.log(
        `Chat: ${who} non risponde: l'esecutore non installa la guardia (nessuno strumento garantito).`,
      );
      return { agentSlug, status: 'skipped', reason: 'no_guard' };
    }

    let claim: ChatReplyClaimStatus;
    try {
      claim = await this.d.chat.claimReply(message.id, agentSlug);
    } catch (e) {
      this.log(`Chat: risposta di ${who} non prenotata: ${(e as Error).message}`, e);
      return { agentSlug, status: 'failed', reason: (e as Error).message };
    }
    if (claim !== 'ok') {
      if (claim === 'hour_cap' || claim === 'run_cap') await this.capNotice(message, claim, settings);
      this.log(`Chat: ${who} non risponde al messaggio ${message.id}: ${claim}.`);
      return { agentSlug, status: 'skipped', reason: claim };
    }

    return this.generateAndPost(message, agentSlug);
  }

  /**
   * Risposta a una PERSONA già prenotata dal chiamante (`PersonReplier`, RPC `claim_person_chat_replies`): genera con
   * il prompt per le persone e pubblica come messaggio dell'agente, in risposta al messaggio. Non prenota di nuovo e
   * non tocca interruttore e tetti (li ha applicati il DB alla prenotazione).
   */
  replyToPerson(
    message: ChatMessage,
    agentSlug: string,
    personReply: NonNullable<GenerateChatReplyInput['personReply']>,
  ): Promise<ChatReplyOutcome> {
    return this.generateAndPost(message, agentSlug, personReply);
  }

  private async generateAndPost(
    message: ChatMessage,
    agentSlug: string,
    personReply?: GenerateChatReplyInput['personReply'],
  ): Promise<ChatReplyOutcome> {
    const who = `${heroNameOf(agentSlug)} (${agentSlug})`;
    const manifest = this.d.agents.get(agentSlug)?.manifest;
    let generated: GeneratedChatReply;
    let contextTexts: string[] = [];
    try {
      const context = await this.d.chat
        .list(message.workspaceId, chatChannelKey(message.clientId), {
          limit: Math.min(this.d.contextLines ?? CHAT_REPLY_CONTEXT_LINES, CONTEXT_LINES_MAX) + 10,
        })
        .catch(() => [] as ChatMessage[]);
      // testi delle persone nel contesto: possono contenere testi di clienti incollati (quelli di agenti e sistema
      // sono già riassunti ripuliti, e una risposta può riprenderne le parole)
      contextTexts = context.filter((c) => c.author.type === 'person').map((c) => c.text);
      generated = await generateChatReply({
        executor: this.d.executor,
        agentSlug,
        ...(manifest ? { agentName: manifest.name, role: manifest.role, model: manifest.models.light } : {}),
        message,
        ...(personReply ? { personReply } : {}),
        context: context
          .filter((c) => c.id !== message.id && c.createdAt <= message.createdAt)
          .slice(-Math.min(this.d.contextLines ?? CHAT_REPLY_CONTEXT_LINES, CONTEXT_LINES_MAX)),
        ...(this.d.timeoutMs ? { timeoutMs: this.d.timeoutMs } : {}),
      });
    } catch (e) {
      this.log(`Chat: risposta di ${who} non generata: ${(e as Error).message}`, e);
      if (personReply && e instanceof ChatReplyError && e.limit) await this.limitNotice(message, e.limit);
      return { agentSlug, status: 'failed', reason: (e as Error).message };
    }
    await this.recordUsage(message, agentSlug, generated.usage);

    let posted: ChatPostOutcome;
    try {
      posted = await this.d.chat.postReply({
        workspaceId: message.workspaceId,
        clientId: message.clientId,
        agentSlug,
        replyTo: message.id,
        kind: generated.reply.kind,
        text: generated.reply.text,
        // il messaggio ricevuto e i messaggi delle persone non si copiano (testo iniettato compreso)
        externalTexts: [message.text, ...contextTexts],
      });
    } catch (e) {
      this.log(`Chat: risposta di ${who} non pubblicata: ${(e as Error).message}`, e);
      return { agentSlug, status: 'failed', reason: (e as Error).message };
    }
    if (posted.status === 'posted')
      return { agentSlug, status: 'posted', message: posted.message, usage: generated.usage };
    if (posted.status === 'duplicate') return { agentSlug, status: 'skipped', reason: 'duplicate' };
    this.log(`Chat: risposta di ${who} scartata dalla ripulitura (${posted.reason}).`);
    return { agentSlug, status: 'skipped', reason: 'rejected' };
  }

  /** Token e costo virtuale nel registro costi (0 €, servizio `claude`, unità `token`). Mai bloccante. */
  private async recordUsage(message: ChatMessage, agentSlug: string, usage: ChatReplyUsage): Promise<void> {
    try {
      await this.d.store.costs.record({
        workspaceId: message.workspaceId,
        runId: message.runId,
        draftId: null,
        clientId: message.clientId,
        service: 'claude',
        model: usage.model,
        units: usage.inputTokens + usage.outputTokens,
        unit: 'token',
        costEstimatedEur: 0,
        costActualEur: 0,
        userId: null,
        accountLabel: `Risposta in chat di ${heroNameOf(agentSlug)}`,
        confirmedBy: null,
        inputTokens: usage.inputTokens,
        outputTokens: usage.outputTokens,
        virtualCostUsd: usage.costUsd,
      });
    } catch (e) {
      this.log(`Chat: consumo della risposta non registrato: ${(e as Error).message}`, e);
    }
  }

  /** Finito il limite di Claude: lo si dice a chi ha scritto, una volta sola per canale e per ripresa. */
  private async limitNotice(message: ChatMessage, limit: ClaudeLimit): Promise<void> {
    const key = `claude-limit:${message.clientId ?? 'squadra'}:${limit.until.slice(0, 13)}`;
    if (!this.remember(key)) return;
    try {
      await this.d.chat.postSystem({
        workspaceId: message.workspaceId,
        clientId: message.clientId,
        kind: 'status',
        text: `${claudeLimitText(limit, this.now())} Fino ad allora la squadra non può rispondere.`,
        dedupeKey: key,
      });
    } catch (e) {
      this.log(`Chat: avviso del limite non pubblicato: ${(e as Error).message}`, e);
    }
  }

  /** Tetto raggiunto: un messaggio di sistema una volta sola (per ora di calendario o per run), nessuna risposta. */
  private async capNotice(
    message: ChatMessage,
    cap: 'hour_cap' | 'run_cap',
    settings: { chatRepliesPerHour?: number; chatRepliesPerRun?: number } | null,
  ): Promise<void> {
    const hour = this.now().toISOString().slice(0, 13);
    const key =
      cap === 'hour_cap'
        ? `chat-replies:hour-cap:${hour}`
        : `chat-replies:run-cap:${message.runId ?? message.id}`;
    if (!this.remember(key)) return;
    try {
      await this.d.chat.postSystem({
        workspaceId: message.workspaceId,
        clientId: message.clientId,
        kind: 'status',
        text:
          cap === 'hour_cap'
            ? chatReplyCapText('hour', settings?.chatRepliesPerHour ?? 20)
            : chatReplyCapText('run', settings?.chatRepliesPerRun ?? 3),
        dedupeKey: key,
      });
    } catch (e) {
      this.log(`Chat: avviso del tetto non pubblicato: ${(e as Error).message}`, e);
    }
  }
}
