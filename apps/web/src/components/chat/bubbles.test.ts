import type { ChatMessage } from '@hq/core/browser';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ChatChannelView, ChatPage } from '@/data/types';
import { type Bubble, trackChatBubbles } from './use-chat';

const WS = '00000000-0000-4000-8000-000000000002';

function message(id: string, at: string): ChatMessage {
  return {
    id,
    workspaceId: WS,
    channel: 'squadra',
    clientId: null,
    author: { type: 'agent', agentSlug: 'clark-kent' },
    authorName: 'Nilo',
    kind: 'status',
    text: `Messaggio ${id}`,
    mentions: [],
    proposals: [],
    runId: null,
    draftId: null,
    replyTo: null,
    dedupeKey: null,
    createdAt: at,
  };
}

/** DataSource finto: un canale, i messaggi che il test aggiunge, l'avviso `chat` a mano. */
function fakeSource() {
  const messages: ChatMessage[] = [
    message('00000000-0000-4000-8000-0000000000d0', '2026-12-19T10:00:00.000Z'),
  ];
  let listener: (() => void) | null = null;
  let hold: Promise<void> | null = null;
  const ds = {
    async listChatChannels(): Promise<ChatChannelView[]> {
      const last = messages[messages.length - 1];
      return [
        {
          channel: { key: 'squadra', workspaceId: WS, clientId: null, slug: 'squadra', label: '#squadra' },
          unread: 0,
          mentions: 0,
          lastMessageAt: last?.createdAt ?? null,
        },
      ];
    },
    async listChatMessages(): Promise<ChatPage> {
      if (hold) await hold;
      return { messages: messages.slice(-6), hasMore: false };
    },
    subscribe: vi.fn((_ws: string, _topic: string, l: () => void) => {
      listener = l;
      return () => {
        listener = null;
      };
    }),
  };
  return {
    ds,
    add: (id: string, at: string) => messages.push(message(id, at)),
    notify: () => listener?.(),
    get listening() {
      return listener !== null;
    },
    holdMessages: () => {
      let release = () => {};
      hold = new Promise<void>((r) => {
        release = r;
      });
      return () => {
        hold = null;
        release();
      };
    },
  };
}

const flush = async () => {
  for (let i = 0; i < 10; i++) await Promise.resolve();
};

describe('fumetti della Caverna', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('mostra solo i messaggi nuovi e allo stop svuota fumetti e timer', async () => {
    vi.useFakeTimers();
    const src = fakeSource();
    const seen: Record<string, Bubble>[] = [];
    const stop = trackChatBubbles(src.ds, WS, (b) => seen.push(b), 9000);
    await flush();
    // il messaggio già presente al caricamento non diventa un fumetto
    expect(seen).toEqual([]);
    src.add('00000000-0000-4000-8000-0000000000d1', '2026-12-19T10:01:00.000Z');
    src.notify();
    await flush();
    expect(seen.at(-1)?.['clark-kent']?.text).toBe('Messaggio 00000000-0000-4000-8000-0000000000d1');
    expect(vi.getTimerCount()).toBe(1);

    stop();
    // cambio di workspace o Caverna smontata: niente fumetto (né clip `talking`) appeso, niente timer, niente ascolto
    expect(seen.at(-1)).toEqual({});
    expect(vi.getTimerCount()).toBe(0);
    expect(src.listening).toBe(false);
  });

  it('una lettura ancora in volo allo stop non riaccende il fumetto', async () => {
    vi.useFakeTimers();
    const src = fakeSource();
    const seen: Record<string, Bubble>[] = [];
    const stop = trackChatBubbles(src.ds, WS, (b) => seen.push(b), 9000);
    await flush();
    const release = src.holdMessages();
    src.add('00000000-0000-4000-8000-0000000000d2', '2026-12-19T10:02:00.000Z');
    src.notify();
    await flush();
    stop();
    release();
    await flush();
    expect(seen.every((b) => Object.keys(b).length === 0)).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('il fumetto sparisce da solo dopo il tempo previsto', async () => {
    vi.useFakeTimers();
    const src = fakeSource();
    const seen: Record<string, Bubble>[] = [];
    const stop = trackChatBubbles(src.ds, WS, (b) => seen.push(b), 9000);
    await flush();
    src.add('00000000-0000-4000-8000-0000000000d3', '2026-12-19T10:03:00.000Z');
    src.notify();
    await flush();
    expect(seen.at(-1)?.['clark-kent']).toBeTruthy();
    vi.advanceTimersByTime(9000);
    expect(seen.at(-1)).toEqual({});
    stop();
  });
});
