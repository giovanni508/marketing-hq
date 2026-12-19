import { makeEvent } from '../bus/event-bus.ts';
import { getAgent, heroNameOf } from '../catalog/agents.ts';
import {
  type AgentChatKind,
  type AgentChatReplyKind,
  CHAT_AGENT_TEXT_MAX,
  CHAT_PERSON_TEXT_MAX,
  CHAT_WORKSPACE_CHANNEL,
  type ChatAuthoredPost,
  type ChatChannel,
  type ChatChannelKey,
  type ChatMessage,
  type ChatRead,
  type ChatReplyClaimStatus,
  type ChatUnread,
  chatChannelClientId,
  chatChannelKey,
  chatReplyKey,
  type EventBus,
  type Id,
  type Member,
} from '../contracts/index.ts';
import type { HqStore } from '../store/extensions.ts';
import { type MentionDirectory, mentionDirectoryOf, parseMentions, proposalsFrom } from './mentions.ts';
import { type ChatSanitizeChange, sanitizeChatText } from './sanitize.ts';

/** Nome con cui firma il sistema. */
export const CHAT_SYSTEM_NAME = 'HQ';

/** Un messaggio scartato dalla ripulitura (vuoto o copia di un testo esterno). */
export class ChatMessageRejected extends Error {
  readonly reason: 'empty' | 'copied_external';
  constructor(reason: 'empty' | 'copied_external') {
    super(
      reason === 'empty'
        ? 'messaggio vuoto dopo la ripulitura'
        : 'il messaggio copia un testo esterno (recensione, email, materiale): va riassunto',
    );
    this.name = 'ChatMessageRejected';
    this.reason = reason;
  }
}

/** Esito di una pubblicazione di agente o sistema: pubblicato, doppione (stessa chiave) o scartato. */
export type ChatPostOutcome =
  | { status: 'posted'; message: ChatMessage; changes: ChatSanitizeChange[] }
  | { status: 'duplicate'; changes: ChatSanitizeChange[] }
  | { status: 'rejected'; reason: 'empty' | 'copied_external'; changes: ChatSanitizeChange[] };

export interface ChatServiceDeps {
  store: Pick<HqStore, 'chat' | 'workspaces'> & { clients?: Pick<HqStore['clients'], 'list'> };
  /** Se c'è, ogni messaggio pubblicato diventa un evento `chat.message_posted`. */
  bus?: EventBus;
  /** Host dell'app ammessi nei link (oltre a Drive e Documenti Google). */
  allowedHosts?: readonly string[];
  /** Validità dell'elenco dei membri per le menzioni (default 60 s). */
  membersTtlMs?: number;
  now?: () => Date;
}

export interface ChatPersonInput {
  workspaceId: Id;
  channel: ChatChannelKey;
  text: string;
  replyTo?: Id | null;
  runId?: Id | null;
  draftId?: Id | null;
}

export interface ChatAgentInput {
  workspaceId: Id;
  /** Cliente della run (null = `#squadra`). */
  clientId: Id | null;
  agentSlug: string;
  kind: AgentChatKind;
  text: string;
  /** Menzioni esplicite (slug o nome dell'eroe, nome di una persona), oltre ai `@nome` nel testo. */
  mentions?: readonly string[];
  runId?: Id | null;
  draftId?: Id | null;
  replyTo?: Id | null;
  dedupeKey?: string | null;
  /** Testi esterni letti nella run: un messaggio che li copia si scarta. */
  externalTexts?: readonly string[];
}

/** Risposta di un agente menzionato (contratti 1.4): nessuna menzione, nessuna run, chiave `reply:<messaggio>:<agente>`. */
export interface ChatReplyInput {
  workspaceId: Id;
  /** Cliente del canale del messaggio a cui si risponde (null = `#squadra`). */
  clientId: Id | null;
  agentSlug: string;
  /** Messaggio a cui si risponde. */
  replyTo: Id;
  kind: AgentChatReplyKind;
  text: string;
  /** Testi da non copiare (il messaggio ricevuto e il contesto del canale): una copia si scarta. */
  externalTexts?: readonly string[];
}

/** Chi ascolta i messaggi di agenti pubblicati da QUESTO servizio (non quelli arrivati da altri computer). */
export type ChatAgentMessageListener = (message: ChatMessage) => void | Promise<void>;

export interface ChatSystemInput {
  workspaceId: Id;
  clientId: Id | null;
  kind: AgentChatKind;
  text: string;
  mentions?: readonly string[];
  runId?: Id | null;
  draftId?: Id | null;
  dedupeKey?: string | null;
}

/**
 * Chat della squadra sopra il DataStore (le RLS valgono per la persona della sessione).
 * - `post`: messaggio di una persona; `@agente` crea una proposta di lavoro (nessun lancio).
 * - `postAgent` / `postSystem`: messaggi di agenti e sistema (runner e narratore), ripuliti e senza doppioni.
 * - `list`, `markRead`, `unreadCounts`, `channels` per la UI.
 * La chat è un registro: non si passa mai a un agente come istruzione.
 */
export class ChatService {
  private readonly d: ChatServiceDeps;
  private readonly dirs = new Map<Id, { at: number; dir: MentionDirectory }>();
  private readonly agentListeners = new Set<ChatAgentMessageListener>();

  constructor(deps: ChatServiceDeps) {
    this.d = deps;
  }

  private now(): Date {
    return this.d.now?.() ?? new Date();
  }

  /** Elenco per le menzioni (agenti del catalogo + membri del workspace), con una cache breve. */
  async directory(workspaceId: Id): Promise<MentionDirectory> {
    const ttl = this.d.membersTtlMs ?? 60_000;
    const cached = this.dirs.get(workspaceId);
    const t = this.now().getTime();
    if (cached && t - cached.at < ttl) return cached.dir;
    let members: Member[] = [];
    try {
      members = await this.d.store.workspaces.listMembers(workspaceId);
    } catch {
      /* senza membri si risolvono solo gli agenti */
    }
    const dir = mentionDirectoryOf(members);
    this.dirs.set(workspaceId, { at: t, dir });
    return dir;
  }

  /** `#squadra` e un canale per ogni cliente visibile, in ordine di nome. */
  async channels(workspaceId: Id): Promise<ChatChannel[]> {
    const general: ChatChannel = {
      key: CHAT_WORKSPACE_CHANNEL,
      workspaceId,
      clientId: null,
      slug: CHAT_WORKSPACE_CHANNEL,
      label: `#${CHAT_WORKSPACE_CHANNEL}`,
    };
    const clients = this.d.store.clients ? await this.d.store.clients.list(workspaceId) : [];
    return [
      general,
      ...clients
        .filter((c) => c.status !== 'archived')
        .sort((a, b) => a.name.localeCompare(b.name, 'it'))
        .map((c) => ({
          key: chatChannelKey(c.id),
          workspaceId,
          clientId: c.id,
          slug: c.slug,
          label: `#${c.slug}`,
        })),
    ];
  }

  /**
   * Messaggio di una persona (membri non Viewer). Le menzioni di agenti diventano proposte di lavoro con il cliente
   * del canale: la UI mostra "Lancia" e, se confermato, usa il flusso normale. Lancia `ChatMessageRejected` se il testo
   * è vuoto dopo la ripulitura.
   */
  async post(input: ChatPersonInput): Promise<ChatMessage> {
    const clientId = chatChannelClientId(input.channel);
    const clean = sanitizeChatText(input.text, {
      maxLength: CHAT_PERSON_TEXT_MAX,
      allowedHosts: this.d.allowedHosts ?? [],
    });
    if (!clean.ok) throw new ChatMessageRejected(clean.reason);
    const mentions = parseMentions(clean.text, await this.directory(input.workspaceId));
    const message = await this.d.store.chat.postAsPerson({
      workspaceId: input.workspaceId,
      clientId,
      text: clean.text,
      mentions,
      proposals: proposalsFrom(clean.text, mentions, clientId),
      runId: input.runId ?? null,
      draftId: input.draftId ?? null,
      replyTo: input.replyTo ?? null,
    });
    await this.announce(message);
    return message;
  }

  /** Messaggio di un agente (dalla consegna o dal narratore). Ripulito; scartato se copia un testo esterno. */
  postAgent(input: ChatAgentInput): Promise<ChatPostOutcome> {
    return this.postAuthored(
      {
        workspaceId: input.workspaceId,
        clientId: input.clientId,
        author: { type: 'agent', agentSlug: input.agentSlug },
        authorName: getAgent(input.agentSlug)?.hero.name ?? heroNameOf(input.agentSlug),
        kind: input.kind,
        text: input.text,
        runId: input.runId ?? null,
        draftId: input.draftId ?? null,
        replyTo: input.replyTo ?? null,
        dedupeKey: input.dedupeKey ?? null,
      },
      input.mentions ?? [],
      input.externalTexts ?? [],
    );
  }

  /**
   * Ascolta i messaggi di agenti pubblicati da questo servizio (consegne e narratore di questo computer): così le
   * risposte tra agenti partono dal computer che ha prodotto il messaggio. Il listener non blocca la pubblicazione
   * (non è atteso) e i suoi errori si ignorano. Restituisce la funzione per smettere di ascoltare.
   */
  onAgentMessage(listener: ChatAgentMessageListener): () => void {
    this.agentListeners.add(listener);
    return () => {
      this.agentListeners.delete(listener);
    };
  }

  /**
   * Risposta di un agente menzionato a un messaggio (contratti 1.4): ripulita come ogni messaggio di agente (filtro
   * delle copie compreso), senza menzioni né run, con la chiave `reply:<messaggio>:<agente>` (un solo messaggio per
   * coppia, anche tra computer; il DB accetta solo risposte prenotate con `claimReply`).
   */
  postReply(input: ChatReplyInput): Promise<ChatPostOutcome> {
    return this.postAuthored(
      {
        workspaceId: input.workspaceId,
        clientId: input.clientId,
        author: { type: 'agent', agentSlug: input.agentSlug },
        authorName: getAgent(input.agentSlug)?.hero.name ?? heroNameOf(input.agentSlug),
        kind: input.kind,
        text: input.text,
        runId: null,
        draftId: null,
        replyTo: input.replyTo,
        dedupeKey: chatReplyKey(input.replyTo, input.agentSlug),
      },
      [],
      input.externalTexts ?? [],
      // nessun link: senza strumenti la risposta non ne ha di suoi, verrebbero dal messaggio o dal contesto
      { mentions: false, noLinks: true },
    );
  }

  /** Messaggio del sistema (frasi pronte del narratore). */
  postSystem(input: ChatSystemInput): Promise<ChatPostOutcome> {
    return this.postAuthored(
      {
        workspaceId: input.workspaceId,
        clientId: input.clientId,
        author: { type: 'system' },
        authorName: CHAT_SYSTEM_NAME,
        kind: input.kind,
        text: input.text,
        runId: input.runId ?? null,
        draftId: input.draftId ?? null,
        dedupeKey: input.dedupeKey ?? null,
      },
      input.mentions ?? [],
      [],
    );
  }

  list(
    workspaceId: Id,
    channel: ChatChannelKey,
    options: { beforeId?: Id | null; limit?: number } = {},
  ): Promise<ChatMessage[]> {
    return this.d.store.chat.list(workspaceId, channel, options);
  }

  markRead(workspaceId: Id, channel: ChatChannelKey, upToMessageId?: Id | null): Promise<ChatRead> {
    return this.d.store.chat.markRead(workspaceId, channel, upToMessageId ?? null);
  }

  unreadCounts(workspaceId: Id): Promise<ChatUnread[]> {
    return this.d.store.chat.unreadCounts(workspaceId);
  }

  /** Prenota la risposta di un agente (RPC `claim_chat_reply`): da chiamare prima del modello. */
  claimReply(messageId: Id, agentSlug: string): Promise<ChatReplyClaimStatus> {
    return this.d.store.chat.claimReply(messageId, agentSlug);
  }

  private async postAuthored(
    post: Omit<ChatAuthoredPost, 'mentions'>,
    explicitMentions: readonly string[],
    externalTexts: readonly string[],
    options: { mentions?: boolean; noLinks?: boolean } = {},
  ): Promise<ChatPostOutcome> {
    const clean = sanitizeChatText(post.text, {
      maxLength: CHAT_AGENT_TEXT_MAX,
      allowedHosts: this.d.allowedHosts ?? [],
      externalTexts,
      ...(options.noLinks ? { noLinks: true } : {}),
    });
    if (!clean.ok) return { status: 'rejected', reason: clean.reason, changes: clean.changes };
    const mentions =
      options.mentions === false
        ? []
        : parseMentions(clean.text, await this.directory(post.workspaceId), explicitMentions).filter(
            // un agente non menziona se stesso
            (m) =>
              !(m.type === 'agent' && post.author.type === 'agent' && m.agentSlug === post.author.agentSlug),
          );
    const message = await this.d.store.chat.postAuthored({ ...post, text: clean.text, mentions });
    if (!message) return { status: 'duplicate', changes: clean.changes };
    await this.announce(message);
    if (message.author.type === 'agent') this.notifyAgentMessage(message);
    return { status: 'posted', message, changes: clean.changes };
  }

  private notifyAgentMessage(message: ChatMessage): void {
    for (const listener of this.agentListeners) {
      try {
        const out = listener(message);
        if (out && typeof (out as Promise<void>).catch === 'function')
          (out as Promise<void>).catch(() => {
            /* chi ascolta registra da sé i propri errori: il messaggio è già pubblicato */
          });
      } catch {
        /* idem */
      }
    }
  }

  private async announce(message: ChatMessage): Promise<void> {
    if (!this.d.bus) return;
    const actor =
      message.author.type === 'person'
        ? ({ type: 'person', userId: message.author.userId } as const)
        : message.author.type === 'agent'
          ? ({ type: 'agent', agentSlug: message.author.agentSlug } as const)
          : ({ type: 'system' } as const);
    try {
      await this.d.bus.publish(
        makeEvent('chat.message_posted', message.workspaceId, actor, { message }, this.now()),
      );
    } catch {
      /* l'evento è solo un avviso: il messaggio è già salvato */
    }
  }
}
