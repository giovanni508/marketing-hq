'use client';

import {
  type ChatMention,
  type ChatMessage,
  type ChatWorkProposal,
  PLAN_AGENT,
  planGoesElsewhere,
} from '@hq/core/browser';
import { AgentAvatar, Balloon, cn, PersonAvatar } from '@hq/ui';
import { ArrowRight, Broadcast, Play, Question, SealCheck, Warning } from '@phosphor-icons/react';
import Link from 'next/link';
import type { CSSProperties } from 'react';
import type { Id } from '@/data/types';
import { agentOf, clockTime, KIND_LABEL, mentionsMe, type Segment, segmentsOf, speakerOf } from '@/lib/chat';
import { inkOf } from '@/lib/ink';

/** Testo con le menzioni evidenziate e cliccabili (agente → postazione, persona → Team). */
export function RichText({
  text,
  mentions,
  me,
  onSignal,
}: {
  text: string;
  mentions: readonly ChatMention[];
  me: Id | null;
  /** Il fondo è ambra (messaggio di una persona): le menzioni stanno su una pastiglia scura per restare leggibili. */
  onSignal?: boolean;
}) {
  return (
    <>
      {segmentsOf(text, mentions).map((s: Segment) => {
        if (!('mention' in s)) return <span key={s.at}>{s.text}</span>;
        const m = s.mention;
        const mine = m.type === 'person' && m.userId === me;
        const color =
          m.type === 'agent'
            ? inkOf(agentOf(m.agentSlug)?.color ?? 'var(--color-info)')
            : 'var(--color-signal)';
        const cls = cn(
          'mention rounded-[6px] px-1 py-px font-semibold no-underline underline-offset-2 hover:underline',
          mine && 'ring-1 ring-signal',
        );
        const style = {
          color,
          background: onSignal ? 'var(--color-cave)' : `color-mix(in oklab, ${color} 15%, transparent)`,
        } as CSSProperties;
        const label =
          m.type === 'agent' ? `Vai alla postazione di ${m.label.slice(1)}` : `Vai al Team: ${m.label}`;
        return (
          <Link
            key={s.at}
            href={m.type === 'agent' ? `/agenti/${m.agentSlug}` : '/team'}
            className={cls}
            style={style}
            aria-label={label}
          >
            {s.text}
          </Link>
        );
      })}
    </>
  );
}

const KIND_ICON = {
  result: SealCheck,
  alert: Warning,
  question: Question,
} as const;

export interface MessageProps {
  m: ChatMessage;
  me: Id | null;
  /** Stesso autore del messaggio prima, a breve distanza: niente avatar e nome ripetuti. */
  grouped: boolean;
  /** Proposte già passate al flusso di lancio in questa sessione. */
  launched: ReadonlySet<string>;
  onLaunch: (m: ChatMessage, p: ChatWorkProposal) => void;
  /** `dense`: chat fissa a destra (avatar più piccoli, nome senza ruolo). */
  dense?: boolean;
  /** Il messaggio a cui questo risponde, se è tra quelli caricati (le risposte tra agenti portano `replyTo`). */
  replyTarget?: ChatMessage | null;
  /** Nota discreta sotto il messaggio (es. "nessun computer acceso"). */
  note?: React.ReactNode;
  /** Non ancora arrivato sul server: più tenue finché non è inviato. */
  pending?: boolean;
}

/**
 * "In risposta a Nilo: «…»": le risposte (chiave `reply:`) e ogni messaggio con `replyTo` dicono a chi parlano. Se il
 * messaggio originale non è tra quelli caricati resta la dicitura generica.
 */
export function ReplyHint({ m, target }: { m: ChatMessage; target?: ChatMessage | null | undefined }) {
  if (!m.replyTo && !m.dedupeKey?.startsWith('reply:')) return null;
  const who = target ? speakerOf(target).name : null;
  const snippet = target ? target.text.replace(/\s+/g, ' ').slice(0, 70) : null;
  return (
    <p className="mb-1 max-w-full truncate text-[11px] text-text-faint" data-reply>
      {who ? (
        <>
          in risposta a <strong className="font-semibold text-text-dim">{who}</strong>
          {snippet ? `: «${snippet}${target && target.text.length > 70 ? '…' : ''}»` : ''}
        </>
      ) : (
        'in risposta a un messaggio precedente'
      )}
    </p>
  );
}

/** Un messaggio: avatar, nome dell'eroe nel suo colore, fumetto. */
export function MessageRow({
  m,
  me,
  grouped,
  launched,
  onLaunch,
  dense,
  replyTarget,
  note,
  pending,
}: MessageProps) {
  const sp = speakerOf(m);
  if (sp.type === 'system') return <SystemLine m={m} me={me} />;
  const human = m.kind === 'human';
  const mine = human && sp.userId === me;
  const Icon = m.kind in KIND_ICON ? KIND_ICON[m.kind as keyof typeof KIND_ICON] : null;
  const target = m.kind === 'handoff' ? m.mentions.find((x) => x.type === 'agent') : undefined;
  const targetEntry = target?.type === 'agent' ? agentOf(target.agentSlug) : undefined;
  const hot = mentionsMe(m, me);
  const proposals = m.proposals.filter((p) => agentOf(p.agentSlug));

  const body = (
    <p className="whitespace-pre-wrap break-words [overflow-wrap:anywhere]">
      <RichText text={m.text} mentions={m.mentions} me={me} onSignal={m.kind === 'human'} />
    </p>
  );

  const header = grouped ? null : (
    <div className={cn('mb-1 flex flex-wrap items-baseline gap-x-2 gap-y-0.5', human && 'justify-end')}>
      <span
        className={cn('font-display leading-none', dense ? 'text-[13.5px]' : 'text-[15px]')}
        style={{ color: inkOf(sp.color) }}
      >
        {sp.name}
      </span>
      {sp.agent && !dense ? (
        <span className="text-[11px] text-text-faint">
          {sp.agent}
          {sp.role ? `, ${sp.role.toLowerCase()}` : ''}
        </span>
      ) : null}
      <time dateTime={m.createdAt} className="num text-[11px] text-text-faint">
        {clockTime(m.createdAt)}
      </time>
    </div>
  );

  const face = dense ? 30 : 40;
  const avatar = grouped ? (
    <span className="shrink-0" style={{ width: face }} aria-hidden />
  ) : sp.type === 'agent' ? (
    <AgentAvatar name={agentOf(sp.slug ?? '')?.name ?? sp.name} color={sp.color} size={face} />
  ) : (
    <PersonAvatar name={sp.name} size={face} />
  );

  let balloon: React.ReactNode;
  if (human) balloon = <div className="balloon balloon-human px-3.5 py-2.5 text-sm leading-snug">{body}</div>;
  else if (m.kind === 'status')
    balloon = <div className="balloon balloon-quiet px-3 py-1.5 text-[13px] leading-snug">{body}</div>;
  else if (m.kind === 'alert')
    balloon = (
      <div className="balloon balloon-alert px-3.5 py-2.5 text-sm leading-snug">
        <p className="mb-1 flex items-center gap-1.5 text-[11px] font-bold text-bad">
          {Icon ? <Icon size={14} weight="fill" aria-hidden /> : null}
          {KIND_LABEL.alert}
        </p>
        {body}
      </div>
    );
  else if (m.kind === 'handoff')
    balloon = (
      <div className="balloon balloon-quiet px-3 py-2 text-sm leading-snug">
        {body}
        {targetEntry ? (
          <p className="mt-2 flex items-center gap-2 border-t border-line pt-2 text-xs text-text">
            <ArrowRight size={16} weight="bold" aria-hidden style={{ color: targetEntry.color }} />
            <AgentAvatar name={targetEntry.name} color={targetEntry.color} size={22} />
            <span className="font-semibold" style={{ color: inkOf(targetEntry.color) }}>
              {targetEntry.hero.name}
            </span>
            <span className="text-text-faint">prende il testimone</span>
          </p>
        ) : null}
      </div>
    );
  else
    balloon = (
      <Balloon
        accent={sp.color}
        tail={false}
        className={cn(m.kind === 'result' && !dense && 'text-[15px] font-medium')}
      >
        {Icon ? (
          <p className="mb-1 flex items-center gap-1.5 text-[11px] font-bold text-text-dim">
            <Icon
              size={14}
              weight="fill"
              aria-hidden
              style={{ color: m.kind === 'result' ? 'var(--color-ok)' : 'var(--color-signal)' }}
            />
            {KIND_LABEL[m.kind]}
          </p>
        ) : null}
        {body}
      </Balloon>
    );

  const links =
    m.runId || m.draftId ? (
      <p className={cn('mt-1.5 flex flex-wrap gap-2 text-xs', human && 'justify-end')}>
        {m.runId ? (
          <Link
            href={`/live/${m.runId}`}
            className="inline-flex items-center gap-1 rounded-chip border border-line bg-surface-3/40 px-2 py-1 font-medium text-text-dim transition-colors hover:border-line-strong hover:text-text"
          >
            <Broadcast size={13} aria-hidden />
            Guarda il lavoro
          </Link>
        ) : null}
        {m.draftId ? (
          <Link
            href={`/approvazioni?bozza=${m.draftId}`}
            className="inline-flex items-center gap-1 rounded-chip border border-line bg-surface-3/40 px-2 py-1 font-medium text-text-dim transition-colors hover:border-line-strong hover:text-text"
          >
            <SealCheck size={13} aria-hidden />
            Apri la bozza
          </Link>
        ) : null}
      </p>
    ) : null;

  return (
    <li
      className={cn(
        'flex gap-2.5 motion-safe:animate-rise',
        mine || human ? 'flex-row-reverse' : '',
        grouped ? 'mt-1' : 'mt-4',
        pending && 'opacity-70',
      )}
      data-kind={m.kind}
      data-message-id={m.id}
    >
      {avatar}
      <div className={cn('min-w-0 max-w-[min(34rem,100%)] flex-1', human && 'flex flex-col items-end')}>
        <span className="sr-only">
          {sp.name}, {KIND_LABEL[m.kind].toLowerCase()}, {clockTime(m.createdAt)}:{' '}
        </span>
        {header}
        <ReplyHint m={m} target={replyTarget} />
        <div
          className={cn(
            'relative w-fit max-w-full',
            hot && 'rounded-[18px] ring-1 ring-signal ring-offset-2 ring-offset-cave',
          )}
        >
          {balloon}
        </div>
        {links}
        {note}
        {proposals.length > 0 ? (
          <div className={cn('mt-2 flex flex-col gap-1.5', human && 'items-end')}>
            {proposals.map((p) => {
              // il piano editoriale lo scrive sempre Sole: il pulsante lo dice già qui (decisione 586)
              const moved = planGoesElsewhere(p.agentSlug, p.text);
              const e = agentOf(moved ? PLAN_AGENT : p.agentSlug);
              if (!e) return null;
              const done = launched.has(`${m.id}:${p.agentSlug}`);
              return (
                <button
                  key={p.agentSlug}
                  type="button"
                  disabled={done}
                  onClick={() => onLaunch(m, p)}
                  className="inline-flex min-h-9 items-center gap-2 rounded-ctl px-3 text-xs font-bold text-cave transition-transform hover:-translate-y-0.5 disabled:translate-y-0 disabled:opacity-60"
                  style={{ background: e.color }}
                >
                  <Play size={14} weight="fill" aria-hidden />
                  {!done
                    ? `Lancia ${e.hero.name}`
                    : moved
                      ? 'Lancio avviato'
                      : `Lancio di ${e.hero.name} avviato`}
                </button>
              );
            })}
          </div>
        ) : null}
      </div>
    </li>
  );
}

/** Messaggio del sistema ("HQ"): una riga centrata, sobria. */
function SystemLine({ m, me }: { m: ChatMessage; me: Id | null }) {
  return (
    <li
      className="mt-3 flex items-center gap-3 text-xs text-text-dim"
      data-kind={m.kind}
      data-message-id={m.id}
    >
      <span aria-hidden className="h-px flex-1 bg-line" />
      <p className="max-w-[34rem] text-center [overflow-wrap:anywhere]">
        <span className="sr-only">HQ, {clockTime(m.createdAt)}: </span>
        <span className="mr-1.5 rounded-[6px] bg-surface-3 px-1.5 py-px text-[10px] font-semibold text-text">
          HQ
        </span>
        <RichText text={m.text} mentions={m.mentions} me={me} />
        <time dateTime={m.createdAt} className="num ml-1.5 text-text-faint">
          {clockTime(m.createdAt)}
        </time>
      </p>
      <span aria-hidden className="h-px flex-1 bg-line" />
    </li>
  );
}
