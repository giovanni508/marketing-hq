'use client';

import type { ChatChannelKey } from '@hq/core/browser';
import { Badge, cn, ErrorState, Sheet, Skeleton } from '@hq/ui';
import { At, CaretDown, Hash, TerminalWindow } from '@phosphor-icons/react';
import Link from 'next/link';
import { type ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import { ClaudeCodeChannel } from '@/components/claude-code/channel';
import { ClaudeCodeEntry } from '@/components/claude-code/entry';
import { CLAUDE_CODE_CHANNEL } from '@/components/claude-code/logic';
import { useClaudeCode } from '@/components/claude-code/provider';
import { useDock } from '@/components/shell/dock-context';
import { useQuery } from '@/data/provider';
import type { ChatChannelView, Id } from '@/data/types';
import { useApp } from '@/lib/app-context';
import { channelOfClient } from '@/lib/chat';
import { Conversation } from './conversation';
import { useChatChannels } from './use-chat';

const CHANNEL_QUERY = 'canale';
/** I canali della squadra, più quello che arriva da Claude Code. */
type Place = ChatChannelKey | typeof CLAUDE_CODE_CHANNEL;

/** Canale scelto: `?canale=` se c'è, altrimenti quello del cliente attivo, altrimenti `#squadra`. */
function initialChannel(clientId: Id | null): Place {
  try {
    const q = new URLSearchParams(window.location.search).get(CHANNEL_QUERY);
    if (q) return q as Place;
  } catch {
    /* niente */
  }
  return channelOfClient(clientId);
}

export function ChatView() {
  const { workspaceId, clientId, role, session } = useApp();
  const channels = useChatChannels(workspaceId);
  const claude = useClaudeCode();
  const { claudeAsked, setPlace } = useDock();
  const asked = useRef(claudeAsked);
  const [channel, setChannel] = useState<Place | null>(null);

  useEffect(() => {
    setChannel((c) => c ?? initialChannel(clientId));
  }, [clientId]);

  // un `?canale=` che non esiste (o di un cliente che non vedo) ripiega su #squadra
  const list = channels.data ?? [];
  const current: ChatChannelView | undefined =
    list.find((c) => c.channel.key === channel) ?? (channels.data ? list[0] : undefined);

  const choose = useCallback(
    (key: Place) => {
      setChannel(key);
      // tornando alle altre schermate la chat a destra resta sulla stessa conversazione
      setPlace(key === CLAUDE_CODE_CHANNEL ? 'claude-code' : 'squadra');
      try {
        const url = new URL(window.location.href);
        url.searchParams.set(CHANNEL_QUERY, key);
        window.history.replaceState(null, '', url);
      } catch {
        /* niente */
      }
    },
    [setPlace],
  );

  // il bottone «Passa a Claude Code» si può premere anche da qui: la pagina passa a quel canale
  useEffect(() => {
    if (asked.current === claudeAsked) return;
    asked.current = claudeAsked;
    choose(CLAUDE_CODE_CHANNEL);
  }, [claudeAsked, choose]);

  if (channel === CLAUDE_CODE_CHANNEL && claude.can)
    return (
      <Frame side={<ChannelList list={list} current={channel} onChoose={choose} />}>
        <ClaudeCodeChannel
          className="panel h-full max-md:rounded-none max-md:border-x-0 max-md:border-t-0"
          header={
            <header className="flex shrink-0 items-center gap-3 px-4 pb-1 pt-3 max-md:py-2">
              <ChannelPicker list={list} current={channel} onChoose={choose} />
              <div className="hidden min-w-0 flex-1 @3xl:block">
                <h2 className="truncate font-display text-lg leading-tight text-text">Claude Code</h2>
              </div>
            </header>
          }
        />
      </Frame>
    );
  if (channels.error)
    return (
      <>
        <Title />
        <ErrorState
          title="La chat non risponde"
          description={channels.error.message}
          onRetry={channels.reload}
        />
      </>
    );
  if (!channels.data || !current)
    return (
      <Frame side={<Skeleton className="h-64 rounded-card" />}>
        <div role="status" aria-busy="true" aria-label="Caricamento della chat" className="h-full">
          <Skeleton className="h-full rounded-card max-md:rounded-none" />
        </div>
      </Frame>
    );

  return (
    <Frame side={<ChannelList list={list} current={current.channel.key} onChoose={choose} />}>
      <Conversation
        key={current.channel.key}
        className="panel h-full max-md:rounded-none max-md:border-x-0 max-md:border-t-0"
        workspaceId={workspaceId as Id}
        view={current}
        me={session?.userId ?? null}
        canWrite={role !== 'viewer'}
        header={({ clientName }) => (
          <header className="flex shrink-0 items-center gap-3 border-b border-line px-4 py-3 max-md:py-2">
            <ChannelPicker list={list} current={current.channel.key} onChoose={choose} />
            <div className="hidden min-w-0 flex-1 @3xl:block">
              <h2 className="truncate font-display text-lg leading-tight text-text">
                {clientName ?? (current.channel.clientId ? current.channel.label : 'Tutta la squadra')}
              </h2>
              <p className="truncate text-[13px] text-text-dim">
                {current.channel.clientId ? (
                  <>
                    Il lavoro degli agenti per questo cliente.{' '}
                    <Link
                      href={`/clienti/${current.channel.slug}`}
                      className="underline underline-offset-2 transition-colors hover:text-text"
                    >
                      Apri la scheda
                    </Link>
                  </>
                ) : (
                  'Collegamenti, briefing e tutto ciò che riguarda l’agenzia'
                )}
              </p>
            </div>
            {role === 'viewer' ? <Badge>Sola lettura</Badge> : null}
          </header>
        )}
      />
    </Frame>
  );
}

const Title = () => (
  // sul telefono e nella lastra stretta la conversazione prende tutto lo spazio: il titolo resta per chi ascolta
  <h1 className="mb-4 font-display text-[2rem] leading-[1.08] text-text max-md:sr-only @max-3xl:sr-only">
    Chat
  </h1>
);

/** I canali a sinistra e la conversazione che riempie il resto. Sul telefono occupa lo spazio tra le due barre. */
function Frame({ side, children }: { side: ReactNode; children: ReactNode }) {
  return (
    <div
      data-piena=""
      className="chat-fit flex min-h-0 max-md:-mx-4 max-md:-mb-6 max-md:-mt-3 max-md:sm:-mx-6 md:h-full @3xl:gap-5"
    >
      <div className="flex min-h-0 flex-col @3xl:w-[15.5rem] @3xl:shrink-0">
        <Title />
        <div className="hidden min-h-0 flex-1 overflow-y-auto [scrollbar-width:thin] @3xl:block">{side}</div>
      </div>
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}

// ------------------------------------------------------------ canali
/** Una riga di canale: il cliente, da leggere e menzioni. Uguale nell'elenco e nel menu del telefono. */
function ChannelRow({
  c,
  name,
  on,
  onChoose,
}: {
  c: ChatChannelView;
  name: string | null;
  on: boolean;
  onChoose: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onChoose}
      aria-current={on ? 'true' : undefined}
      className="flex min-h-12 w-full items-center gap-2.5 rounded-ctl border border-transparent px-3 py-2 text-left transition-colors hover:bg-surface-3/45 aria-[current=true]:border-line-strong aria-[current=true]:bg-surface-3/80"
    >
      <Hash
        size={17}
        weight={on ? 'bold' : 'regular'}
        aria-hidden
        className={cn('shrink-0', on ? 'text-text' : 'text-text-faint')}
      />
      <span className="min-w-0 flex-1">
        <span
          className={cn(
            'block truncate text-sm leading-snug',
            c.unread > 0 ? 'font-bold text-text' : 'font-medium text-text-dim',
            on && 'text-text',
          )}
        >
          {name ?? c.channel.slug}
        </span>
        <span className="block truncate text-xs text-text-faint">{c.channel.slug}</span>
      </span>
      {c.mentions > 0 ? (
        <span
          className="num inline-flex h-5 min-w-5 items-center justify-center gap-0.5 rounded-full bg-bad px-1 text-[10px] font-bold text-cave"
          title={`${c.mentions} ${c.mentions === 1 ? 'menzione' : 'menzioni'} per te`}
        >
          <At size={10} weight="bold" aria-hidden />
          {c.mentions}
          <span className="sr-only"> {c.mentions === 1 ? 'menzione' : 'menzioni'}</span>
        </span>
      ) : null}
      {c.unread > 0 ? (
        <span className="num grid h-5 min-w-5 place-items-center rounded-full bg-signal px-1 text-[10px] font-bold text-signal-ink">
          {c.unread}
          <span className="sr-only"> non letti</span>
        </span>
      ) : null}
    </button>
  );
}

function useChannelName() {
  const { workspaceId } = useApp();
  const clients = useQuery(workspaceId, ['clients'], (d) => d.listClients(workspaceId as string), [
    workspaceId,
  ]);
  return (c: ChatChannelView): string | null =>
    c.channel.clientId
      ? (clients.data?.find((x) => x.client.id === c.channel.clientId)?.client.name ?? null)
      : 'Tutta la squadra';
}

function ChannelList({
  list,
  current,
  onChoose,
}: {
  list: ChatChannelView[];
  current: Place;
  onChoose: (k: Place) => void;
}) {
  const nameOf = useChannelName();
  return (
    <nav aria-label="Canali della chat">
      <ul className="flex flex-col gap-1">
        {list.map((c) => (
          <li key={c.channel.key}>
            <ChannelRow
              c={c}
              name={nameOf(c)}
              on={c.channel.key === current}
              onChoose={() => onChoose(c.channel.key)}
            />
          </li>
        ))}
        <li className="mt-1 empty:hidden">
          <ClaudeCodeEntry
            on={current === CLAUDE_CODE_CHANNEL}
            onChoose={() => onChoose(CLAUDE_CODE_CHANNEL)}
          />
        </li>
      </ul>
    </nav>
  );
}

/** Dove l'elenco non ci sta (telefono, lastra stretta): il canale aperto, e un foglio per cambiarlo. */
function ChannelPicker({
  list,
  current,
  onChoose,
}: {
  list: ChatChannelView[];
  current: Place;
  onChoose: (k: Place) => void;
}) {
  const [open, setOpen] = useState(false);
  const nameOf = useChannelName();
  const cur = list.find((c) => c.channel.key === current);
  const others = list.filter((c) => c.channel.key !== current);
  const unread = others.reduce((n, c) => n + c.unread, 0);
  const mentions = others.reduce((n, c) => n + c.mentions, 0);
  return (
    <div className="min-w-0 flex-1 @3xl:hidden">
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-haspopup="dialog"
        className="flex h-11 w-full max-w-md items-center gap-2 rounded-ctl border border-line bg-surface-2/70 px-3 text-left transition-colors hover:border-line-strong"
      >
        {current === CLAUDE_CODE_CHANNEL ? (
          <TerminalWindow size={18} aria-hidden className="shrink-0 text-text-dim" />
        ) : (
          <Hash size={17} weight="bold" aria-hidden className="shrink-0 text-text-dim" />
        )}
        <span className="min-w-0 flex-1 truncate text-sm font-semibold">
          {current === CLAUDE_CODE_CHANNEL ? 'Claude Code' : cur ? (nameOf(cur) ?? cur.channel.slug) : ''}
        </span>
        {unread > 0 ? (
          <span
            className={cn(
              'num grid h-5 min-w-5 place-items-center rounded-full px-1 text-[10px] font-bold',
              mentions > 0 ? 'bg-bad text-cave' : 'bg-signal text-signal-ink',
            )}
          >
            {unread}
            <span className="sr-only"> non letti negli altri canali</span>
          </span>
        ) : null}
        <CaretDown size={14} aria-hidden className="shrink-0 text-text-dim" />
        <span className="sr-only">Cambia canale</span>
      </button>
      <Sheet open={open} onOpenChange={setOpen} title="Canali" side="bottom">
        <ul className="flex flex-col gap-1">
          {list.map((c) => (
            <li key={c.channel.key}>
              <ChannelRow
                c={c}
                name={nameOf(c)}
                on={c.channel.key === current}
                onChoose={() => {
                  onChoose(c.channel.key);
                  setOpen(false);
                }}
              />
            </li>
          ))}
          <li className="empty:hidden">
            <ClaudeCodeEntry
              on={current === CLAUDE_CODE_CHANNEL}
              onChoose={() => {
                onChoose(CLAUDE_CODE_CHANNEL);
                setOpen(false);
              }}
            />
          </li>
        </ul>
      </Sheet>
    </div>
  );
}
