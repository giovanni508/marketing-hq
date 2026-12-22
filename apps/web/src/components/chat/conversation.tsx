'use client';

import type { ChatMessage, ChatWorkProposal } from '@hq/core/browser';
import { Button, cn, EmptyState, ErrorState, Skeleton } from '@hq/ui';
import { ArrowDown, ChatsCircle } from '@phosphor-icons/react';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useToast } from '@/components/toast';
import { useDataSource, useQuery } from '@/data/provider';
import type { ChatChannelView, Id } from '@/data/types';
import { announceNew, dayLabel } from '@/lib/chat';
import { useNow, useReducedMotion } from '@/lib/hooks';
import { Composer } from './composer';
import { LaunchProposalSheet } from './launch-proposal';
import { MessageRow } from './message';
import { NoComputerNote, SendStatus, Typing, WaitingNote } from './typing';
import { useConversation, usePersonReplyActivity, useTypingAgents } from './use-chat';
import { useMarkVisibleRead } from './use-visible-read';

const NEAR_BOTTOM = 96;
const GROUP_MS = 5 * 60_000;

export interface ConversationPerson {
  displayName: string;
  userId: string;
  email: string | null;
}

/**
 * La conversazione di un canale: messaggi in tempo reale, chi sta scrivendo, invio che si vede subito. La usano la
 * pagina Chat e la chat fissa a destra (`dense`): cambiano solo l'intestazione e la casella in fondo.
 */
export function Conversation({
  workspaceId,
  view,
  me,
  canWrite,
  dense = false,
  header,
  footer,
  className,
}: {
  workspaceId: Id;
  view: ChatChannelView;
  me: Id | null;
  canWrite: boolean;
  /** Chat fissa: righe più compatte. */
  dense?: boolean;
  header: (info: { clientName: string | null }) => React.ReactNode;
  /** Casella di scrittura al posto di quella normale (la chat fissa ha anche l'ordine a Zeno). */
  footer?: (p: { send: (text: string) => Promise<boolean>; people: ConversationPerson[] }) => React.ReactNode;
  className?: string;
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

  const people = (team.data?.members ?? []).map((t) => ({
    displayName: t.member.displayName,
    userId: t.member.userId,
    email: t.member.email,
  }));

  return (
    <section
      aria-label={`Conversazione ${view.channel.label}`}
      className={cn('flex min-h-0 min-w-0 flex-col', className)}
    >
      {header({ clientName })}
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
          className={cn(
            'h-full overflow-y-auto overscroll-contain pb-3 pt-1 [scrollbar-width:thin]',
            // a tutto schermo la conversazione sta in una colonna al centro: le righe restano corte da leggere
            dense ? 'px-3.5' : 'px-3 sm:px-4 [&>*]:mx-auto [&>*]:max-w-[50rem]',
          )}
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
                  <Skeleton
                    className={cn('shrink-0 rounded-full', dense ? 'h-[30px] w-[30px]' : 'h-10 w-10')}
                  />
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
                    dense={dense}
                    launched={launched}
                    onLaunch={(msg, p) => setProposal({ m: msg, p })}
                    replyTarget={m.replyTo ? (byId.get(m.replyTo) ?? null) : null}
                    note={
                      replies.noComputer.has(m.id) ? (
                        <NoComputerNote dense={dense} />
                      ) : replies.waiting.has(m.id) ? (
                        <WaitingNote dense={dense} />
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
                  dense={dense}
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
          {typing.length > 0 ? <Typing agents={typing} dense={dense} /> : null}
        </div>
        <p className="sr-only" role="status" aria-live="polite" aria-atomic="true">
          {announce}
        </p>
        {fresh ? (
          <button
            type="button"
            onClick={() => scrollToEnd(true)}
            className="absolute bottom-3 left-1/2 inline-flex min-h-9 -translate-x-1/2 items-center gap-1.5 rounded-full bg-signal px-3.5 text-xs font-bold text-signal-ink"
          >
            <ArrowDown size={14} weight="bold" aria-hidden />
            Nuovi messaggi
          </button>
        ) : null}
      </div>

      <footer
        className={cn(
          'border-t border-line',
          dense
            ? 'px-3 pb-3 pt-2.5'
            : 'px-3 pb-1.5 pt-3 max-md:bg-surface-1 max-md:pb-2 max-md:pt-2 sm:px-4 [&>*]:mx-auto [&>*]:max-w-[50rem]',
        )}
        onFocusCapture={() => {
          // con la tastiera la lista si accorcia: resto sull'ultimo messaggio se ci ero
          if (stick.current) window.setTimeout(() => scrollToEnd(false), 280);
        }}
      >
        {!canWrite ? (
          <p className="pb-3 text-sm text-text-dim">
            Con il ruolo Viewer leggi la chat della squadra ma non puoi scrivere: se serve, chiedilo al Capo.
          </p>
        ) : footer ? (
          footer({ send, people })
        ) : (
          <Composer channelLabel={view.channel.label} people={people} onSend={send} />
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
          <span aria-hidden className="h-px flex-1 bg-line" />
          {day}
          <span aria-hidden className="h-px flex-1 bg-line" />
        </li>
      ) : null}
      {children}
    </>
  );
}
