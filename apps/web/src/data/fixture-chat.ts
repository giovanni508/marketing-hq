import {
  AGENT_CATALOG,
  type AgentCatalogEntry,
  CHAT_PERSON_TEXT_MAX,
  CHAT_WORKSPACE_CHANNEL,
  type ChatChannel,
  type ChatChannelKey,
  type ChatMention,
  type ChatMessage,
  type ChatMessageKind,
  type Client,
  chatChannelClientId,
  chatChannelKey,
  type Member,
  mentionDirectoryOf,
  parseMentions,
  proposalsFrom,
  sanitizeChatText,
} from '@hq/core/browser';
import { DataError, type Id } from './types.ts';

/**
 * Chat delle fixture: messaggi d'esempio e piccole regole che rifanno il lavoro del backend (ripulitura, menzioni,
 * proposte di lavoro, non letti). Le frasi degli agenti vengono dalle stesse frasi pronte del narratore del core.
 */

const uuid = () => globalThis.crypto.randomUUID();

export interface ChatPost {
  workspaceId: Id;
  clientId: Id | null;
  author: ChatMessage['author'];
  authorName: string;
  kind: ChatMessageKind;
  text: string;
  mentions?: ChatMention[];
  proposals?: ChatMessage['proposals'];
  runId?: Id | null;
  draftId?: Id | null;
  replyTo?: Id | null;
  dedupeKey?: string | null;
  at: number;
}

export class FixtureChat {
  readonly messages: ChatMessage[] = [];
  /** persona → canale → ultimo letto (ms). */
  private readonly reads = new Map<Id, Map<string, number>>();

  /** Aggiunge un messaggio (senza controlli: lo usano il seme e il narratore). Null se la chiave c'è già. */
  add(p: ChatPost): ChatMessage | null {
    if (p.dedupeKey && this.messages.some((m) => m.dedupeKey === p.dedupeKey)) return null;
    const m: ChatMessage = {
      id: uuid(),
      workspaceId: p.workspaceId,
      channel: chatChannelKey(p.clientId),
      clientId: p.clientId,
      author: p.author,
      authorName: p.authorName,
      kind: p.kind,
      text: p.text,
      mentions: p.mentions ?? [],
      proposals: p.proposals ?? [],
      runId: p.runId ?? null,
      draftId: p.draftId ?? null,
      replyTo: p.replyTo ?? null,
      dedupeKey: p.dedupeKey ?? null,
      createdAt: new Date(p.at).toISOString(),
    };
    this.messages.push(m);
    return m;
  }

  /** Messaggio di un agente: menzioni risolte dal testo e dall'elenco esplicito. */
  agent(
    ws: Id,
    clientId: Id | null,
    entry: AgentCatalogEntry,
    kind: ChatMessageKind,
    text: string,
    at: number,
    extra: {
      members: Member[];
      mentions?: string[];
      runId?: Id | null;
      draftId?: Id | null;
      dedupeKey?: string | null;
    },
  ): ChatMessage | null {
    const dir = mentionDirectoryOf(extra.members);
    const mentions = parseMentions(text, dir, extra.mentions ?? []).filter(
      (m) => !(m.type === 'agent' && m.agentSlug === entry.slug),
    );
    return this.add({
      workspaceId: ws,
      clientId,
      author: { type: 'agent', agentSlug: entry.slug },
      authorName: entry.hero.name,
      kind,
      text,
      mentions,
      runId: extra.runId ?? null,
      draftId: extra.draftId ?? null,
      dedupeKey: extra.dedupeKey ?? null,
      at,
    });
  }

  system(
    ws: Id,
    clientId: Id | null,
    kind: ChatMessageKind,
    text: string,
    at: number,
    extra: { runId?: Id | null; draftId?: Id | null; dedupeKey?: string | null } = {},
  ): ChatMessage | null {
    return this.add({
      workspaceId: ws,
      clientId,
      author: { type: 'system' },
      authorName: 'HQ',
      kind,
      text,
      ...extra,
      at,
    });
  }

  /** Messaggio di una persona: stessa ripulitura, menzioni e proposte del backend. Nessun lancio. */
  person(
    ws: Id,
    channel: ChatChannelKey,
    me: Member,
    members: Member[],
    text: string,
    at: number,
    replyTo: Id | null,
  ): ChatMessage {
    const clean = sanitizeChatText(text, { maxLength: CHAT_PERSON_TEXT_MAX });
    if (!clean.ok)
      throw new DataError(
        'invalid',
        clean.reason === 'empty' ? 'Scrivi qualcosa prima di inviare.' : 'Il messaggio non è valido.',
      );
    const clientId = chatChannelClientId(channel);
    const mentions = parseMentions(clean.text, mentionDirectoryOf(members));
    const m = this.add({
      workspaceId: ws,
      clientId,
      author: { type: 'person', userId: me.userId },
      authorName: me.displayName,
      kind: 'human',
      text: clean.text,
      mentions,
      proposals: proposalsFrom(clean.text, mentions, clientId),
      replyTo,
      at,
    });
    return m as ChatMessage;
  }

  list(
    channel: ChatChannelKey,
    beforeId: Id | null,
    limit: number,
  ): { messages: ChatMessage[]; hasMore: boolean } {
    const all = this.messages
      .filter((m) => m.channel === channel)
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
    const end = beforeId ? all.findIndex((m) => m.id === beforeId) : all.length;
    const upto = end < 0 ? all.length : end;
    const start = Math.max(0, upto - limit);
    return { messages: all.slice(start, upto), hasMore: start > 0 };
  }

  markRead(userId: Id, channel: ChatChannelKey, upTo: Id | null, now: number): void {
    const own = this.reads.get(userId) ?? new Map<string, number>();
    const target = upTo ? this.messages.find((m) => m.id === upTo) : null;
    const at = target ? new Date(target.createdAt).getTime() : now;
    own.set(channel, Math.max(own.get(channel) ?? 0, at));
    this.reads.set(userId, own);
  }

  setRead(userId: Id, channel: ChatChannelKey, at: number): void {
    const own = this.reads.get(userId) ?? new Map<string, number>();
    own.set(channel, at);
    this.reads.set(userId, own);
  }

  unread(
    userId: Id,
    channel: ChatChannelKey,
  ): { unread: number; mentions: number; lastMessageAt: string | null } {
    const readAt = this.reads.get(userId)?.get(channel) ?? 0;
    const inChannel = this.messages.filter((m) => m.channel === channel);
    const fresh = inChannel.filter(
      (m) =>
        new Date(m.createdAt).getTime() > readAt &&
        !(m.author.type === 'person' && m.author.userId === userId),
    );
    const last = inChannel.reduce<string | null>(
      (a, m) => (a === null || m.createdAt > a ? m.createdAt : a),
      null,
    );
    return {
      unread: fresh.length,
      mentions: fresh.filter((m) => m.mentions.some((x) => x.type === 'person' && x.userId === userId))
        .length,
      lastMessageAt: last,
    };
  }
}

/** `#squadra` e un canale per cliente (stesso criterio di `ChatService.channels`). */
export function chatChannelsOf(ws: Id, clients: readonly Client[]): ChatChannel[] {
  return [
    {
      key: CHAT_WORKSPACE_CHANNEL,
      workspaceId: ws,
      clientId: null,
      slug: CHAT_WORKSPACE_CHANNEL,
      label: '#squadra',
    },
    ...clients
      .filter((c) => c.status !== 'archived')
      .slice()
      .sort((a, b) => a.name.localeCompare(b.name, 'it'))
      .map((c) => ({
        key: chatChannelKey(c.id),
        workspaceId: ws,
        clientId: c.id,
        slug: c.slug,
        label: `#${c.slug}`,
      })),
  ];
}

export const agentEntry = (slug: string): AgentCatalogEntry | undefined =>
  AGENT_CATALOG.find((a) => a.slug === slug);
