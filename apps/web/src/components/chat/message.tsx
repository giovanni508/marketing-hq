'use client';

import type { ChatMention, ChatMessage, ChatWorkProposal } from '@hq/core/browser';
import { AgentAvatar, Balloon, cn, PersonAvatar } from '@hq/ui';
import { ArrowRight, Broadcast, Play, Question, SealCheck, Warning } from '@phosphor-icons/react';
import Link from 'next/link';
import type { CSSProperties } from 'react';
import type { Id } from '@/data/types';
import { agentOf, clockTime, KIND_LABEL, mentionsMe, type Segment, segmentsOf, speakerOf } from '@/lib/chat';

/** Testo con le menzioni evidenziate e cliccabili (agente → postazione, persona → Team). */
export function RichText({
  text,
  mentions,
  me,
  onLight,
}: {
  text: string;
  mentions: readonly ChatMention[];
  me: Id | null;
  /** Il fondo è la carta chiara dei balloon (le menzioni cambiano colore per restare leggibili). */
  onLight?: boolean;
}) {
  return (
    <>
      {segmentsOf(text, mentions).map((s: Segment) => {
        if (!('mention' in s)) return <span key={s.at}>{s.text}</span>;
        const m = s.mention;
        const mine = m.type === 'person' && m.userId === me;
        const color = m.type === 'agent' ? (agentOf(m.agentSlug)?.color ?? '#86bbea') : '#f1b855';
        const cls = cn(
          'mention rounded-[3px] border px-1 font-semibold no-underline underline-offset-2 hover:underline',
          onLight ? 'bg-cave text-text' : 'bg-cave-deep/60',
          mine && 'ring-2 ring-signal',
        );
        const style = { borderColor: color, color: onLight ? undefined : color } as CSSProperties;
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
            <span style={onLight ? { color } : undefined}>{s.text}</span>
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
  /** `compact`: pannello della Caverna (niente proposte, link ridotti). */
  compact?: boolean;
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

/** Un messaggio come una vignetta: avatar, nome dell'eroe, balloon col contorno a inchiostro. */
export function MessageRow({
  m,
  me,
  grouped,
  launched,
  onLaunch,
  compact,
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
      <RichText
        text={m.text}
        mentions={m.mentions}
        me={me}
        onLight={m.kind === 'result' || m.kind === 'question'}
      />
    </p>
  );

  const header = grouped ? null : (
    <div className={cn('mb-1 flex flex-wrap items-baseline gap-x-2 gap-y-0.5', human && 'justify-end')}>
      <span className="font-display text-[15px] leading-none" style={{ color: sp.color }}>
        {sp.name}
      </span>
      {sp.agent ? (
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

  const avatar = grouped ? (
    <span className="w-10 shrink-0" aria-hidden />
  ) : sp.type === 'agent' ? (
    <AgentAvatar name={agentOf(sp.slug ?? '')?.name ?? sp.name} color={sp.color} size={40} />
  ) : (
    <PersonAvatar name={sp.name} size={40} />
  );

  let balloon: React.ReactNode;
  if (human)
    balloon = (
      <div className="balloon balloon-human balloon-tail-end px-3.5 py-2.5 text-sm leading-snug">{body}</div>
    );
  else if (m.kind === 'status')
    balloon = <div className="balloon balloon-quiet px-3 py-1.5 text-[13px] leading-snug">{body}</div>;
  else if (m.kind === 'alert')
    balloon = (
      <div className="balloon balloon-alert balloon-tail px-3.5 py-2.5 text-sm leading-snug">
        <p className="mb-1 flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide text-bad">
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
          <p className="mt-1.5 flex items-center gap-2 border-t border-dashed border-line-strong pt-1.5 text-xs text-text">
            <ArrowRight size={16} weight="bold" aria-hidden style={{ color: targetEntry.color }} />
            <AgentAvatar name={targetEntry.name} color={targetEntry.color} size={22} />
            <span className="font-semibold" style={{ color: targetEntry.color }}>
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
        className={cn(
          'tone tone-dense [--tone-color:rgb(4_6_10/0.1)]',
          m.kind === 'result' && 'text-[15px] font-medium',
        )}
      >
        {Icon ? (
          <p className="mb-1 flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide text-paper-dim">
            <Icon
              size={14}
              weight="fill"
              aria-hidden
              style={{ color: m.kind === 'result' ? '#1a7f4b' : '#8a5a00' }}
            />
            {KIND_LABEL[m.kind]}
          </p>
        ) : null}
        {body}
      </Balloon>
    );

  const links =
    (m.runId || m.draftId) && !compact ? (
      <p className={cn('mt-1.5 flex flex-wrap gap-2 text-xs', human && 'justify-end')}>
        {m.runId ? (
          <Link
            href={`/live/${m.runId}`}
            className="inline-flex items-center gap-1 rounded-ink border border-line-strong bg-surface-2 px-2 py-1 font-medium text-text-dim hover:text-text"
          >
            <Broadcast size={13} aria-hidden />
            Vedi la run in Live
          </Link>
        ) : null}
        {m.draftId ? (
          <Link
            href={`/approvazioni?bozza=${m.draftId}`}
            className="inline-flex items-center gap-1 rounded-ink border border-line-strong bg-surface-2 px-2 py-1 font-medium text-text-dim hover:text-text"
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
            hot && 'rounded-[14px] ring-2 ring-signal ring-offset-2 ring-offset-cave',
          )}
        >
          {balloon}
        </div>
        {links}
        {note}
        {proposals.length > 0 && !compact ? (
          <div className={cn('mt-2 flex flex-col gap-1.5', human && 'items-end')}>
            {proposals.map((p) => {
              const e = agentOf(p.agentSlug);
              if (!e) return null;
              const done = launched.has(`${m.id}:${p.agentSlug}`);
              return (
                <button
                  key={p.agentSlug}
                  type="button"
                  disabled={done}
                  onClick={() => onLaunch(m, p)}
                  className="inline-flex min-h-9 items-center gap-2 rounded-ink border-2 border-ink px-3 text-xs font-bold text-cave shadow-ink-sm transition-transform hover:-translate-y-0.5 disabled:translate-y-0 disabled:opacity-60"
                  style={{ background: e.color }}
                >
                  <Play size={14} weight="fill" aria-hidden />
                  {done ? `Lancio di ${e.hero.name} avviato` : `Lancia ${e.hero.name}`}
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
      <span aria-hidden className="hatch h-px flex-1 bg-line" />
      <p className="max-w-[34rem] text-center [overflow-wrap:anywhere]">
        <span className="sr-only">HQ, {clockTime(m.createdAt)}: </span>
        <span className="mr-1.5 rounded-ink border border-line-strong bg-surface-2 px-1 font-display text-[10px] text-text">
          HQ
        </span>
        <RichText text={m.text} mentions={m.mentions} me={me} />
        <time dateTime={m.createdAt} className="num ml-1.5 text-text-faint">
          {clockTime(m.createdAt)}
        </time>
      </p>
      <span aria-hidden className="hatch h-px flex-1 bg-line" />
    </li>
  );
}
