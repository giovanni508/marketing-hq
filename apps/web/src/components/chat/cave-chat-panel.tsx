'use client';

import { AgentAvatar, EmptyState, ErrorState, PersonAvatar, Skeleton } from '@hq/ui';
import { ArrowRight, Warning } from '@phosphor-icons/react';
import Link from 'next/link';
import { useMemo } from 'react';
import { useQuery } from '@/data/provider';
import type { Id } from '@/data/types';
import { agentOf, channelOfClient, clockTime, speakerOf } from '@/lib/chat';
import { ReplyHint, RichText } from './message';
import { NoComputerNote, Typing, WaitingNote } from './typing';
import { useConversation, usePersonReplyActivity, useTypingAgents } from './use-chat';

const SHOWN = 6;

/**
 * Chat della squadra in piccolo, per la Caverna: gli ultimi messaggi del canale attivo (quello del cliente
 * selezionato, altrimenti `#squadra`), sola lettura. Per scrivere si apre la pagina Chat.
 */
export function CaveChatPanel({
  workspaceId,
  clientId,
  me,
}: {
  workspaceId: Id;
  clientId: Id | null;
  me: Id | null;
}) {
  const channel = channelOfClient(clientId);
  const conv = useConversation(workspaceId, channel);
  const runTyping = useTypingAgents(workspaceId, clientId);
  const replies = usePersonReplyActivity(workspaceId, channel, conv.messages, me);
  const typing = useMemo(
    () => [...runTyping, ...replies.typing.filter((a) => !runTyping.some((r) => r.slug === a.slug))],
    [runTyping, replies.typing],
  );
  const clients = useQuery(workspaceId, ['clients'], (d) => d.listClients(workspaceId), [workspaceId]);
  const label = clientId
    ? `#${clients.data?.find((c) => c.client.id === clientId)?.client.slug ?? 'cliente'}`
    : '#squadra';
  const last = useMemo(() => conv.messages.slice(-SHOWN), [conv.messages]);

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2">
      <div className="flex items-start justify-between gap-2">
        {/* il nome del canale può essere lungo (#palestra-demo-pilota): va a capo invece di tagliarsi */}
        <h2 className="min-w-0 text-sm font-semibold leading-snug">
          Chat della squadra{' '}
          <span className="font-normal text-text-dim [overflow-wrap:anywhere]">{label}</span>
        </h2>
        <Link
          href={`/chat?canale=${encodeURIComponent(channel)}`}
          className="group inline-flex shrink-0 items-center gap-1 text-xs max-md:min-h-11 font-semibold text-signal underline-offset-4 hover:underline"
        >
          Apri la chat
          <ArrowRight
            size={12}
            weight="bold"
            aria-hidden
            className="transition-transform group-hover:translate-x-0.5"
          />
        </Link>
      </div>
      {conv.error && last.length === 0 ? (
        <ErrorState title="La chat non risponde" description={conv.error.message} onRetry={conv.reload} />
      ) : conv.loading && last.length === 0 ? (
        <div
          role="status"
          aria-busy="true"
          aria-label="Caricamento della chat"
          className="flex flex-col gap-2"
        >
          <Skeleton className="h-12" />
          <Skeleton className="h-12" />
          <Skeleton className="h-12" />
        </div>
      ) : last.length === 0 ? (
        <EmptyState
          className="px-3 py-6"
          title="Nessun messaggio"
          description="Quando un agente lavora racconta qui cosa fa."
        />
      ) : (
        <ol
          // biome-ignore lint/a11y/noNoninteractiveTabindex: l'area scorre: serve il focus da tastiera
          tabIndex={0}
          aria-label={`Ultimi messaggi di ${label}`}
          className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto pr-1"
        >
          {last.map((m) => {
            const sp = speakerOf(m);
            const alert = m.kind === 'alert';
            return (
              <li key={m.id} className="flex gap-2 text-[13px] leading-snug" data-kind={m.kind}>
                {sp.type === 'agent' ? (
                  <AgentAvatar name={agentOf(sp.slug ?? '')?.name ?? sp.name} color={sp.color} size={28} />
                ) : sp.type === 'person' ? (
                  <PersonAvatar name={sp.name} size={28} />
                ) : (
                  <span
                    aria-hidden
                    className="grid h-7 w-7 shrink-0 place-items-center rounded-ink border-2 border-ink bg-surface-2 font-display text-[10px] text-text-dim"
                  >
                    HQ
                  </span>
                )}
                <div
                  className={`min-w-0 flex-1 rounded-ink border-2 border-ink px-2 py-1 ${
                    alert
                      ? 'bg-bad/15 shadow-[2px_2px_0_var(--color-bad)]'
                      : m.kind === 'result'
                        ? 'bg-paper text-paper-ink'
                        : m.kind === 'human'
                          ? 'bg-signal text-signal-ink'
                          : 'bg-surface-2 text-text-dim'
                  }`}
                >
                  <p className="flex items-baseline gap-1.5 text-[11px]">
                    <span
                      className="font-display"
                      style={{ color: m.kind === 'result' || m.kind === 'human' ? undefined : sp.color }}
                    >
                      {alert ? (
                        <Warning size={11} weight="fill" aria-hidden className="mr-0.5 inline text-bad" />
                      ) : null}
                      {sp.name}
                    </span>
                    <time dateTime={m.createdAt} className="num opacity-70">
                      {clockTime(m.createdAt)}
                    </time>
                  </p>
                  <ReplyHint m={m} target={m.replyTo ? last.find((x) => x.id === m.replyTo) : null} />
                  <p className="line-clamp-3 break-words [overflow-wrap:anywhere]">
                    <RichText text={m.text} mentions={m.mentions} me={me} onLight={m.kind === 'result'} />
                  </p>
                  {replies.noComputer.has(m.id) ? (
                    <NoComputerNote compact />
                  ) : replies.waiting.has(m.id) ? (
                    <WaitingNote compact />
                  ) : null}
                </div>
              </li>
            );
          })}
        </ol>
      )}
      {typing.length > 0 ? <Typing agents={typing} compact /> : null}
    </div>
  );
}
