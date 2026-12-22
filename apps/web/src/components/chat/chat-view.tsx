'use client';

import type { ChatChannelKey } from '@hq/core/browser';
import { Badge, cn, ErrorState, Sheet, Skeleton } from '@hq/ui';
import { At, CaretDown, ChatsCircle, Hash } from '@phosphor-icons/react';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { useQuery } from '@/data/provider';
import type { ChatChannelView, Id } from '@/data/types';
import { useApp } from '@/lib/app-context';
import { channelOfClient } from '@/lib/chat';
import { Conversation } from './conversation';
import { useChatChannels } from './use-chat';

const CHANNEL_QUERY = 'canale';

/** Canale scelto: `?canale=` se c'è, altrimenti quello del cliente attivo, altrimenti `#squadra`. */
function initialChannel(clientId: Id | null): ChatChannelKey {
  try {
    const q = new URLSearchParams(window.location.search).get(CHANNEL_QUERY);
    if (q) return q as ChatChannelKey;
  } catch {
    /* niente */
  }
  return channelOfClient(clientId);
}

export function ChatView() {
  const { workspaceId, clientId, role, session } = useApp();
  const channels = useChatChannels(workspaceId);
  const [channel, setChannel] = useState<ChatChannelKey | null>(null);

  useEffect(() => {
    setChannel((c) => c ?? initialChannel(clientId));
  }, [clientId]);

  // un `?canale=` che non esiste (o di un cliente che non vedo) ripiega su #squadra
  const list = channels.data ?? [];
  const current: ChatChannelView | undefined =
    list.find((c) => c.channel.key === channel) ?? (channels.data ? list[0] : undefined);

  const choose = useCallback((key: ChatChannelKey) => {
    setChannel(key);
    try {
      const url = new URL(window.location.href);
      url.searchParams.set(CHANNEL_QUERY, key);
      window.history.replaceState(null, '', url);
    } catch {
      /* niente */
    }
  }, []);

  if (channels.error)
    return (
      <ErrorState
        title="La chat non risponde"
        description={channels.error.message}
        onRetry={channels.reload}
      />
    );
  if (!channels.data || !current)
    return (
      <div
        className="grid grid-cols-1 gap-4 lg:grid-cols-[17rem_minmax(0,1fr)]"
        role="status"
        aria-busy="true"
        aria-label="Caricamento della chat"
      >
        <Skeleton className="h-24 lg:h-[34rem]" />
        <Skeleton className="h-[34rem]" />
      </div>
    );

  return (
    <div className="chat-fit -mx-4 -mb-[calc(6rem+env(safe-area-inset-bottom))] -mt-5 grid grid-cols-1 gap-4 sm:-mx-6 md:mx-0 md:mb-0 md:mt-0 md:h-auto lg:grid-cols-[17rem_minmax(0,1fr)]">
      <ChannelList list={list} current={current.channel.key} onChoose={choose} />
      <Conversation
        key={current.channel.key}
        className="panel h-[calc(100dvh-16rem)] min-h-[26rem] max-md:h-full max-md:min-h-0 max-md:rounded-none max-md:border-x-0 max-md:border-t-0 md:h-full"
        workspaceId={workspaceId as Id}
        view={current}
        me={session?.userId ?? null}
        canWrite={role !== 'viewer'}
        header={({ clientName }) => (
          <header className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-line px-4 py-3 max-md:flex-nowrap max-md:py-2">
            <ChatsCircle size={22} weight="duotone" aria-hidden className="text-signal max-md:hidden" />
            <ChannelPicker list={list} current={current.channel.key} onChoose={choose} />
            <div className="min-w-0 flex-1 max-md:sr-only">
              <h2 className="truncate font-display text-lg leading-tight">{current.channel.label}</h2>
              <p className="truncate text-xs text-text-dim">
                {current.channel.clientId ? (
                  <>
                    Il lavoro degli agenti su{' '}
                    {clientName ? (
                      <Link
                        href={`/clienti/${current.channel.slug}`}
                        className="underline underline-offset-2 hover:text-text"
                      >
                        {clientName}
                      </Link>
                    ) : (
                      'questo cliente'
                    )}
                  </>
                ) : (
                  'Il canale di tutta la squadra: agenti di sistema, collegamenti, briefing'
                )}
              </p>
            </div>
            {role === 'viewer' ? <Badge>Sola lettura</Badge> : null}
          </header>
        )}
      />
    </div>
  );
}

// ------------------------------------------------------------ elenco canali
function ChannelList({
  list,
  current,
  onChoose,
}: {
  list: ChatChannelView[];
  current: ChatChannelKey;
  onChoose: (k: ChatChannelKey) => void;
}) {
  const { workspaceId } = useApp();
  const clients = useQuery(workspaceId, ['clients'], (d) => d.listClients(workspaceId as string), [
    workspaceId,
  ]);
  const nameOf = (id: Id | null) =>
    id ? clients.data?.find((c) => c.client.id === id)?.client.name : undefined;
  return (
    <nav aria-label="Canali della chat" className="min-w-0 max-md:hidden">
      <ul className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-2 sm:-mx-6 sm:px-6 lg:mx-0 lg:flex-col lg:overflow-visible lg:px-0 lg:pb-0">
        {list.map((c) => {
          const on = c.channel.key === current;
          const name = c.channel.clientId ? nameOf(c.channel.clientId) : 'Tutta la squadra';
          return (
            <li key={c.channel.key} className="shrink-0 lg:shrink">
              <button
                type="button"
                onClick={() => onChoose(c.channel.key)}
                aria-current={on ? 'true' : undefined}
                className={cn(
                  'panel-flat flex min-h-12 w-52 items-center gap-2.5 px-3 py-2 text-left transition-colors hover:bg-surface-2 lg:w-full',
                  on && 'border-signal bg-surface-2',
                )}
              >
                <Hash
                  size={18}
                  weight={on ? 'bold' : 'regular'}
                  aria-hidden
                  className={on ? 'text-signal' : 'text-text-faint'}
                />
                <span className="min-w-0 flex-1">
                  <span
                    className={cn('block truncate text-sm', c.unread > 0 ? 'font-bold' : 'font-semibold')}
                  >
                    {c.channel.slug}
                  </span>
                  {name ? <span className="block truncate text-xs text-text-dim">{name}</span> : null}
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
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

// ------------------------------------------------------------ menu dei canali (telefono)
function ChannelPicker({
  list,
  current,
  onChoose,
}: {
  list: ChatChannelView[];
  current: ChatChannelKey;
  onChoose: (k: ChatChannelKey) => void;
}) {
  const { workspaceId } = useApp();
  const [open, setOpen] = useState(false);
  const clients = useQuery(workspaceId, ['clients'], (d) => d.listClients(workspaceId as string), [
    workspaceId,
  ]);
  const cur = list.find((c) => c.channel.key === current);
  const others = list.filter((c) => c.channel.key !== current);
  const unread = others.reduce((n, c) => n + c.unread, 0);
  const mentions = others.reduce((n, c) => n + c.mentions, 0);
  const nameOf = (c: ChatChannelView) =>
    c.channel.clientId
      ? clients.data?.find((x) => x.client.id === c.channel.clientId)?.client.name
      : 'Tutta la squadra';
  return (
    <div className="min-w-0 flex-1 md:hidden">
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-haspopup="dialog"
        className="flex h-11 w-full items-center gap-2 rounded-ctl border border-line bg-surface-2 px-3 text-left"
      >
        <Hash size={18} weight="bold" aria-hidden className="shrink-0 text-signal" />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-semibold leading-tight">{cur?.channel.slug}</span>
          <span className="block truncate text-[11px] leading-tight text-text-dim">
            {cur ? nameOf(cur) : ''}
          </span>
        </span>
        {unread > 0 ? (
          <span
            className={cn(
              'num grid h-5 min-w-5 place-items-center rounded-full border border-line px-1 text-[10px] font-bold',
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
        <ul className="flex flex-col gap-2">
          {list.map((c) => {
            const on = c.channel.key === current;
            return (
              <li key={c.channel.key}>
                <button
                  type="button"
                  aria-current={on ? 'true' : undefined}
                  onClick={() => {
                    onChoose(c.channel.key);
                    setOpen(false);
                  }}
                  className={cn(
                    'panel-flat flex min-h-14 w-full items-center gap-2.5 px-3 py-2 text-left',
                    on && 'border-signal bg-surface-2',
                  )}
                >
                  <Hash size={18} aria-hidden className={on ? 'text-signal' : 'text-text-faint'} />
                  <span className="min-w-0 flex-1">
                    <span
                      className={cn('block truncate text-sm', c.unread > 0 ? 'font-bold' : 'font-semibold')}
                    >
                      {c.channel.slug}
                    </span>
                    <span className="block truncate text-xs text-text-dim">{nameOf(c)}</span>
                  </span>
                  {c.mentions > 0 ? (
                    <span className="num inline-flex h-5 min-w-5 items-center justify-center gap-0.5 rounded-full bg-bad px-1 text-[10px] font-bold text-cave">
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
              </li>
            );
          })}
        </ul>
      </Sheet>
    </div>
  );
}
