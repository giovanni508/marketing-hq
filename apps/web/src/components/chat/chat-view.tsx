'use client';

import type { ChatChannelKey, ChatMessage, ChatWorkProposal } from '@hq/core/browser';
import { Badge, Button, cn, EmptyState, ErrorState, Sheet, Skeleton } from '@hq/ui';
import { ArrowDown, At, CaretDown, ChatsCircle, Hash } from '@phosphor-icons/react';
import Link from 'next/link';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useToast } from '@/components/toast';
import { useDataSource, useQuery } from '@/data/provider';
import type { ChatChannelView, Id } from '@/data/types';
import { useApp } from '@/lib/app-context';
import { announceNew, channelOfClient, dayLabel } from '@/lib/chat';
import { useNow, useReducedMotion } from '@/lib/hooks';
import { Composer } from './composer';
import { LaunchProposalSheet } from './launch-proposal';
import { MessageRow } from './message';
import { NoComputerNote, SendStatus, Typing, WaitingNote } from './typing';
import { useChatChannels, useConversation, usePersonReplyActivity, useTypingAgents } from './use-chat';
import { useMarkVisibleRead } from './use-visible-read';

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
        list={list}
        onChoose={choose}
        key={current.channel.key}
        workspaceId={workspaceId as Id}
        view={current}
        me={session?.userId ?? null}
        canWrite={role !== 'viewer'}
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
                  'ink-panel-flat flex min-h-12 w-52 items-center gap-2.5 px-3 py-2 text-left transition-colors hover:bg-surface-2 lg:w-full',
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
                    className="num inline-flex h-5 min-w-5 items-center justify-center gap-0.5 rounded-full border-2 border-ink bg-bad px-1 text-[10px] font-bold text-cave"
                    title={`${c.mentions} ${c.mentions === 1 ? 'menzione' : 'menzioni'} per te`}
                  >
                    <At size={10} weight="bold" aria-hidden />
                    {c.mentions}
                    <span className="sr-only"> {c.mentions === 1 ? 'menzione' : 'menzioni'}</span>
                  </span>
                ) : null}
                {c.unread > 0 ? (
                  <span className="num grid h-5 min-w-5 place-items-center rounded-full border-2 border-ink bg-signal px-1 text-[10px] font-bold text-signal-ink">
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

// ------------------------------------------------------------ conversazione
const NEAR_BOTTOM = 96;
const GROUP_MS = 5 * 60_000;

function Conversation({
  workspaceId,
  view,
  me,
  canWrite,
  list,
  onChoose,
}: {
  list: ChatChannelView[];
  onChoose: (k: ChatChannelKey) => void;
  workspaceId: Id;
  view: ChatChannelView;
  me: Id | null;
  canWrite: boolean;
}) {
  const ds = useDataSource();
  const toast = useToast();
  const now = useNow();
  const reduce = useReducedMotion();
  const key = view.channel.key;
  const clientId = view.channel.clientId;
  const conv = useConversation(workspaceId, key);
  const runTyping = useTypingAgents(workspaceId, clientId);
  const replies = usePersonReplyActivity(workspaceId, key, conv.messages, me);
  // chi lavora in una run e chi sta preparando una risposta a una persona: un solo indicatore, senza doppioni
  const typing = useMemo(
    () => [...runTyping, ...replies.typing.filter((a) => !runTyping.some((r) => r.slug === a.slug))],
    [runTyping, replies.typing],
  );
  const team = useQuery(workspaceId, [], (d) => d.getTeam(workspaceId), [workspaceId]);
  const clients = useQuery(workspaceId, ['clients'], (d) => d.listClients(workspaceId), [workspaceId]);
  const clientName = clientId
    ? (clients.data?.find((c) => c.client.id === clientId)?.client.name ?? null)
    : null;

  const scroller = useRef<HTMLDivElement>(null);
  const topSentinel = useRef<HTMLLIElement>(null);
  const stick = useRef(true);
  const lastCount = useRef(0);
  const lastTop = useRef<{ h: number; first: string | null } | null>(null);
  const [fresh, setFresh] = useState(false);
  // messaggi appena scritti: si vedono subito, prima della risposta del server
  const [outbox, setOutbox] = useState<{ id: string; text: string; failed: boolean; at: string }[]>([]);
  const [proposal, setProposal] = useState<{ m: ChatMessage; p: ChatWorkProposal } | null>(null);
  const [launched, setLaunched] = useState<ReadonlySet<string>>(new Set());

  const scrollToEnd = useCallback(
    (smooth: boolean) => {
      const el = scroller.current;
      if (!el) return;
      el.scrollTo({ top: el.scrollHeight, behavior: smooth && !reduce ? 'smooth' : 'auto' });
      setFresh(false);
    },
    [reduce],
  );

  const first = conv.messages[0]?.id ?? null;
  const count = conv.messages.length;
  // dopo ogni cambio: restano in fondo se ero in fondo; se ho caricato messaggi vecchi, tengo ferma la posizione
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const t = lastTop.current;
    if (t && first !== t.first && count > lastCount.current) {
      el.scrollTop += el.scrollHeight - t.h;
    } else if (count > lastCount.current) {
      if (stick.current || lastCount.current === 0) scrollToEnd(lastCount.current > 0);
      else setFresh(true);
    }
    lastTop.current = { h: el.scrollHeight, first };
    lastCount.current = count;
  }, [count, first, scrollToEnd]);

  // gli screen reader sentono solo i messaggi nuovi in fondo (non il primo caricamento né le pagine più vecchie)
  const [announce, setAnnounce] = useState('');
  const seenMessages = useRef<ChatMessage[]>([]);
  useEffect(() => {
    const text = announceNew(seenMessages.current, conv.messages, me);
    seenMessages.current = conv.messages;
    if (text) setAnnounce(text);
  }, [conv.messages, me]);

  const onScroll = () => {
    const el = scroller.current;
    if (!el) return;
    stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < NEAR_BOTTOM;
    if (stick.current) setFresh(false);
  };

  // si caricano i messaggi vecchi quando in cima compare il segnaposto
  const { hasMore, loadOlder, loading } = conv;
  useEffect(() => {
    const el = topSentinel.current;
    const root = scroller.current;
    if (!el || !root || !hasMore || loading) return;
    const io = new IntersectionObserver(
      (e) => {
        if (e.some((x) => x.isIntersecting)) void loadOlder();
      },
      { root, rootMargin: '120px 0px 0px 0px' },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [hasMore, loading, loadOlder]);

  // segno letto solo ciò che si vede (fino al messaggio più recente visibile, a scheda in primo piano)
  useMarkVisibleRead({ ds, workspaceId, channel: key, scroller, messages: conv.messages });

  const deliver = async (id: string, text: string) => {
    setOutbox((o) => o.map((x) => (x.id === id ? { ...x, failed: false } : x)));
    try {
      const m = await ds.postChatMessage(workspaceId, key, text);
      conv.append(m);
      setOutbox((o) => o.filter((x) => x.id !== id));
    } catch (e) {
      setOutbox((o) => o.map((x) => (x.id === id ? { ...x, failed: true } : x)));
      toast(e instanceof Error ? e.message : 'Non sono riuscito a inviare il messaggio.', 'error');
    }
  };
  // la casella si svuota subito e il messaggio compare in chat con "Invio…": mai un'attesa senza segni di vita
  const send = async (text: string): Promise<boolean> => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    setOutbox((o) => [...o, { id, text, failed: false, at: new Date().toISOString() }]);
    stick.current = true;
    void deliver(id, text);
    return true;
  };

  const meName = team.data?.members.find((t) => t.member.userId === me)?.member.displayName ?? 'Tu';
  const outRows = outbox.map((x) => ({
    ...x,
    m: {
      id: `outbox-${x.id}`,
      workspaceId,
      channel: key,
      clientId,
      author: { type: 'person', userId: me ?? '' },
      authorName: meName,
      kind: 'human',
      text: x.text,
      mentions: [],
      proposals: [],
      runId: null,
      draftId: null,
      replyTo: null,
      dedupeKey: null,
      createdAt: x.at,
    } as ChatMessage,
  }));

  // un messaggio nuovo in coda, o "sta scrivendo" che compare: se ero in fondo resto in fondo
  const bottomSig = `${outbox.length}|${typing.map((a) => a.slug).join(',')}|${replies.waiting.size}`;
  // biome-ignore lint/correctness/useExhaustiveDependencies: `bottomSig` riassume cosa è comparso in fondo
  useEffect(() => {
    if (stick.current) scrollToEnd(true);
  }, [bottomSig, scrollToEnd]);

  const byId = useMemo(() => new Map(conv.messages.map((x) => [x.id, x])), [conv.messages]);
  const rows = useMemo(() => {
    const out: { m: ChatMessage; grouped: boolean; day: string | null }[] = [];
    let prev: ChatMessage | null = null;
    for (const m of conv.messages) {
      const day = dayLabel(m.createdAt, now);
      const newDay = !prev || dayLabel(prev.createdAt, now) !== day;
      const same =
        prev &&
        !newDay &&
        m.kind !== 'alert' &&
        prev.kind !== 'alert' &&
        JSON.stringify(prev.author) === JSON.stringify(m.author) &&
        new Date(m.createdAt).getTime() - new Date(prev.createdAt).getTime() < GROUP_MS &&
        m.author.type !== 'system';
      out.push({ m, grouped: !!same, day: newDay ? day : null });
      prev = m;
    }
    return out;
  }, [conv.messages, now]);

  return (
    <section
      aria-label={`Conversazione ${view.channel.label}`}
      className="ink-panel flex h-[calc(100dvh-16rem)] min-h-[26rem] min-w-0 flex-col max-md:h-full max-md:min-h-0 max-md:rounded-none max-md:border-x-0 max-md:border-t-0 max-md:shadow-none lg:min-h-[32rem]"
    >
      <header className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b-2 border-ink px-4 py-3 max-md:flex-nowrap max-md:py-2">
        <ChatsCircle size={22} weight="duotone" aria-hidden className="text-signal max-md:hidden" />
        <ChannelPicker list={list} current={view.channel.key} onChoose={onChoose} />
        <div className="min-w-0 flex-1 max-md:sr-only">
          <h2 className="truncate font-display text-lg leading-tight">{view.channel.label}</h2>
          <p className="truncate text-xs text-text-dim">
            {clientId ? (
              <>
                Il lavoro degli agenti su{' '}
                {clientName ? (
                  <Link
                    href={`/clienti/${view.channel.slug}`}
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
        {!canWrite ? <Badge>Sola lettura</Badge> : null}
      </header>

      <div className="relative min-h-0 flex-1">
        <div
          ref={scroller}
          onScroll={onScroll}
          // biome-ignore lint/a11y/noNoninteractiveTabindex: l'area scorre: serve il focus da tastiera
          tabIndex={0}
          role="log"
          // l'annuncio dei messaggi nuovi è nella regione qui sotto: la lista intera non si legge a ogni caricamento
          aria-live="off"
          aria-label={`Messaggi di ${view.channel.label}`}
          className="h-full overflow-y-auto overscroll-contain px-3 pb-3 pt-1 sm:px-4"
        >
          {conv.error && conv.messages.length === 0 ? (
            <ErrorState
              className="mt-3"
              title="Non riesco a caricare i messaggi"
              description={conv.error.message}
              onRetry={conv.reload}
            />
          ) : conv.loading && conv.messages.length === 0 ? (
            <div
              role="status"
              aria-busy="true"
              aria-label="Caricamento dei messaggi"
              className="flex flex-col gap-4 pt-4"
            >
              {[0, 1, 2].map((i) => (
                <div key={i} className="flex gap-2.5">
                  <Skeleton className="h-10 w-10 shrink-0" />
                  <Skeleton className="h-16 flex-1 max-w-md" />
                </div>
              ))}
            </div>
          ) : conv.messages.length === 0 && outbox.length === 0 ? (
            <EmptyState
              className="mt-4"
              glyph={<ChatsCircle size={36} weight="duotone" aria-hidden />}
              title={`${view.channel.label} è ancora vuoto`}
              description={
                clientId
                  ? 'Quando un agente lavora per questo cliente racconta qui cosa fa. Puoi scrivere anche tu e menzionare @Nilo o @Kai.'
                  : 'Qui parlano gli agenti di sistema e la squadra. Quando parte una run lo racconta chi ci lavora.'
              }
            />
          ) : (
            <ol className="flex flex-col">
              {conv.hasMore ? (
                <li ref={topSentinel} className="flex justify-center pt-3">
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => void conv.loadOlder()}
                    disabled={conv.loadingOlder}
                  >
                    {conv.loadingOlder ? 'Carico…' : 'Carica i messaggi più vecchi'}
                  </Button>
                </li>
              ) : (
                <li className="pt-3 text-center text-[11px] text-text-faint">
                  Questo è l’inizio di {view.channel.label}.
                </li>
              )}
              {rows.map(({ m, grouped, day }) => (
                <FragmentRow key={m.id} day={day}>
                  <MessageRow
                    m={m}
                    me={me}
                    grouped={grouped}
                    launched={launched}
                    onLaunch={(msg, p) => setProposal({ m: msg, p })}
                    replyTarget={m.replyTo ? (byId.get(m.replyTo) ?? null) : null}
                    note={
                      replies.noComputer.has(m.id) ? (
                        <NoComputerNote />
                      ) : replies.waiting.has(m.id) ? (
                        <WaitingNote />
                      ) : null
                    }
                  />
                </FragmentRow>
              ))}
              {outRows.map((x) => (
                <MessageRow
                  key={x.m.id}
                  m={x.m}
                  me={me}
                  grouped={false}
                  launched={launched}
                  onLaunch={() => {}}
                  pending={!x.failed}
                  note={
                    <SendStatus
                      failed={x.failed}
                      onRetry={() => void deliver(x.id, x.text)}
                      onDiscard={() => setOutbox((o) => o.filter((y) => y.id !== x.id))}
                    />
                  }
                />
              ))}
            </ol>
          )}
          {typing.length > 0 ? <Typing agents={typing} /> : null}
        </div>
        <p className="sr-only" role="status" aria-live="polite" aria-atomic="true">
          {announce}
        </p>
        {fresh ? (
          <button
            type="button"
            onClick={() => scrollToEnd(true)}
            className="absolute bottom-3 left-1/2 inline-flex min-h-9 -translate-x-1/2 items-center gap-1.5 rounded-full border-2 border-ink bg-signal px-3.5 text-xs font-bold text-signal-ink shadow-ink-sm"
          >
            <ArrowDown size={14} weight="bold" aria-hidden />
            Nuovi messaggi
          </button>
        ) : null}
      </div>

      <footer
        className="border-t-2 border-ink px-3 pb-1 pt-3 max-md:bg-surface-1 max-md:pb-2 max-md:pt-2 sm:px-4"
        onFocusCapture={() => {
          // con la tastiera la lista si accorcia: resto sull'ultimo messaggio se ci ero
          if (stick.current) window.setTimeout(() => scrollToEnd(false), 280);
        }}
      >
        {canWrite ? (
          <Composer
            channelLabel={view.channel.label}
            people={(team.data?.members ?? []).map((t) => ({
              displayName: t.member.displayName,
              userId: t.member.userId,
              email: t.member.email,
            }))}
            onSend={send}
          />
        ) : (
          <p className="pb-3 text-sm text-text-dim">
            Con il ruolo Viewer leggi la chat della squadra ma non puoi scrivere: se serve, chiedilo al Capo.
          </p>
        )}
      </footer>

      <LaunchProposalSheet
        workspaceId={workspaceId}
        // il cliente è sempre quello del canale, mai quello scritto nella proposta
        proposal={proposal ? { ...proposal.p, clientId } : null}
        clientName={clientName}
        onClose={() => setProposal(null)}
        onLaunched={() => {
          if (proposal) setLaunched((s) => new Set([...s, `${proposal.m.id}:${proposal.p.agentSlug}`]));
        }}
      />
    </section>
  );
}

/** Separatore di giorno + riga del messaggio dentro la stessa `<ol>`. */
function FragmentRow({ day, children }: { day: string | null; children: React.ReactNode }) {
  return (
    <>
      {day ? (
        <li className="mt-4 flex items-center gap-3 text-[11px] font-semibold text-text-faint">
          <span aria-hidden className="hatch h-px flex-1 bg-line" />
          {day}
          <span aria-hidden className="hatch h-px flex-1 bg-line" />
        </li>
      ) : null}
      {children}
    </>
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
        className="flex h-11 w-full items-center gap-2 rounded-ink border-2 border-ink bg-surface-2 px-3 text-left"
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
              'num grid h-5 min-w-5 place-items-center rounded-full border-2 border-ink px-1 text-[10px] font-bold',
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
                    'ink-panel-flat flex min-h-14 w-full items-center gap-2.5 px-3 py-2 text-left',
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
                    <span className="num inline-flex h-5 min-w-5 items-center justify-center gap-0.5 rounded-full border-2 border-ink bg-bad px-1 text-[10px] font-bold text-cave">
                      <At size={10} weight="bold" aria-hidden />
                      {c.mentions}
                      <span className="sr-only"> {c.mentions === 1 ? 'menzione' : 'menzioni'}</span>
                    </span>
                  ) : null}
                  {c.unread > 0 ? (
                    <span className="num grid h-5 min-w-5 place-items-center rounded-full border-2 border-ink bg-signal px-1 text-[10px] font-bold text-signal-ink">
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
