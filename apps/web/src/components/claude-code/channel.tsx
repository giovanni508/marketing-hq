'use client';

import { type ClaudeCodeAgent, heroNameOf, isClaudeCodeOpen } from '@hq/core/browser';
import { AgentAvatar, Button, cn, ErrorState, PersonAvatar, Skeleton, StatusLight } from '@hq/ui';
import { ArrowDown, HandPalm, Info, TerminalWindow } from '@phosphor-icons/react';
import Link from 'next/link';
import {
  type CSSProperties,
  Fragment,
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { ConfirmDanger } from '@/components/elimina';
import { Markdown } from '@/components/markdown';
import { WorkOrb } from '@/components/work-orb';
import type { ClaudeCodeSessionView } from '@/data/types';
import { useApp } from '@/lib/app-context';
import { agentOf, clockTime, dayLabel } from '@/lib/chat';
import {
  AGENT_STATE_LABEL,
  CLAUDE_CODE_BUTTON,
  CLAUDE_CODE_CLOSE_BUTTON,
  CLAUDE_CODE_FIRST_TIME_NOTE,
  CLAUDE_CODE_PRIVACY_NOTE,
  CLAUDE_CODE_REOPEN_BUTTON,
  claudeCodeAgentsSummary,
} from '@/lib/claude-code';
import { useNow } from '@/lib/hooks';
import { inkOf } from '@/lib/ink';
import {
  type ClaudeCodeRow,
  claudeCodeDoing,
  claudeCodeInPlay,
  claudeCodeRows,
  claudeCodeSquad,
} from './logic';
import { useClaudeCode, useClaudeCodeEvents } from './provider';

const NEAR_BOTTOM = 90;
/** Una risposta più lunga si apre a richiesta: nella chat a destra coprirebbe tutto il resto. */
const LONG = 700;

/**
 * Il canale «Claude Code»: ciò che si scrive agli agenti nella finestra sul computer arriva qui in tempo reale, con le
 * loro risposte. Da qui si apre, si riapre e si chiude; si scrive nella finestra, non qui.
 */
export function ClaudeCodeChannel({
  dense = false,
  header,
  className,
}: {
  dense?: boolean;
  header?: ReactNode;
  className?: string;
}) {
  const { workspaceId, session } = useApp();
  const cc = useClaudeCode();
  const [whose, setWhose] = useState<string | null>(null);
  const [only, setOnly] = useState<string | null>(null);
  const other = cc.others.find((s) => s.id === whose) ?? null;
  const shown = other ?? cc.mine;
  const { events, loading, error } = useClaudeCodeEvents(workspaceId, shown);
  const me = session?.displayName ?? 'Tu';
  const open = shown != null && isClaudeCodeOpen(shown.phase);
  const agents = shown?.agents ?? [];
  const inPlay = useMemo(() => claudeCodeInPlay(agents, events), [agents, events]);
  const filter = only && inPlay.some((a) => a.slug === only) ? only : null;
  const rows = useMemo(() => claudeCodeRows(events, filter), [events, filter]);

  return (
    <section aria-label="Claude Code" className={cn('flex min-h-0 min-w-0 flex-col', className)}>
      {header}
      {cc.others.length > 0 ? (
        <Whose
          mine={cc.mine}
          others={cc.others}
          shown={other?.id ?? null}
          onChoose={(id) => {
            setWhose(id);
            setOnly(null);
          }}
        />
      ) : null}
      {shown ? <State session={shown} own={!other} dense={dense} /> : null}
      <div className="flex min-h-0 flex-1">
        <div className="flex min-w-0 flex-1 flex-col">
          {inPlay.length > 1 ? (
            <Filter agents={inPlay} only={filter} onOnly={setOnly} className={dense ? '' : '@5xl:hidden'} />
          ) : null}
          {cc.loading || (loading && open) ? (
            <div
              role="status"
              aria-label="Carico la conversazione"
              className="flex flex-1 flex-col gap-4 px-3.5 pt-5"
            >
              <Skeleton className="ml-auto h-12 w-3/4" />
              <Skeleton className="h-20 w-11/12" />
            </div>
          ) : error && events.length === 0 ? (
            <ErrorState className="m-3" title="Non riesco a leggere la conversazione" description={error} />
          ) : rows.length === 0 ? (
            <Empty session={shown} own={!other} />
          ) : (
            <Lines
              rows={rows}
              me={shown?.mine ? me : (shown?.requestedByName ?? me)}
              dense={dense}
              working={
                open ? agents.filter((a) => a.state === 'al_lavoro' && (!filter || a.slug === filter)) : []
              }
              waiting={
                open ? agents.filter((a) => a.state === 'aspetta_te' && (!filter || a.slug === filter)) : []
              }
              doing={(slug) => claudeCodeDoing(events, slug)}
            />
          )}
        </div>
        {!dense && agents.length > 0 ? (
          <Squad agents={agents} open={open} only={filter} canPick={inPlay} onOnly={setOnly} />
        ) : null}
      </div>
      {other ? null : <Foot dense={dense} bare={rows.length === 0 && !open} />}
    </section>
  );
}

/** Il Capo può leggere anche le sessioni aperte oggi dagli altri. */
function Whose({
  mine,
  others,
  shown,
  onChoose,
}: {
  mine: ClaudeCodeSessionView | null;
  others: ClaudeCodeSessionView[];
  shown: string | null;
  onChoose: (id: string | null) => void;
}) {
  const items = [
    { id: null as string | null, name: 'La mia', live: mine?.phase === 'aperta' },
    ...others.map((o) => ({
      id: o.id as string | null,
      name: o.requestedByName,
      live: o.phase === 'aperta',
    })),
  ];
  return (
    <div className="flex gap-1 overflow-x-auto px-2.5 py-1.5 [scrollbar-width:none]">
      {items.map((i) => (
        <button
          key={i.id ?? 'mia'}
          type="button"
          aria-pressed={i.id === shown}
          onClick={() => onChoose(i.id)}
          className="flex h-8 shrink-0 items-center gap-1.5 rounded-chip px-2.5 text-[13px] text-text-dim transition-colors hover:text-text aria-pressed:bg-surface-3/70 aria-pressed:text-text max-md:h-11"
        >
          {i.live ? <span aria-hidden className="h-1.5 w-1.5 rounded-full bg-live" /> : null}
          {i.name}
        </button>
      ))}
    </div>
  );
}

/** Com'è la sessione adesso, in due righe. */
function State({ session, own, dense }: { session: ClaudeCodeSessionView; own: boolean; dense: boolean }) {
  const { status, opening } = useClaudeCode();
  const open = session.phase === 'aperta';
  const sum = claudeCodeAgentsSummary(session.agents);
  const title = own ? status.title : open ? `Claude Code di ${session.requestedByName}` : 'Sessione chiusa';
  // a finestra aperta contano gli agenti di adesso; la frase del computer serve se qualcuno non si è aperto
  const detail = open
    ? sum.notOpened && session.message
      ? session.message
      : sum.text
    : own
      ? status.detail
      : null;
  return (
    <div
      role="status"
      data-testid="claude-code-stato"
      className={cn(
        'flex items-start gap-2.5 border-b border-line px-3.5 pb-3 pt-1',
        !dense && 'sm:px-4 sm:pt-3',
      )}
    >
      <span className="grid h-5 w-5 shrink-0 place-items-center">
        {own && opening && status.tone === 'attesa' ? (
          <WorkOrb state="connecting" />
        ) : (
          <StatusLight light={open ? 'green' : own && status.tone === 'errore' ? 'red' : 'grey'} size={9} />
        )}
      </span>
      <div className="min-w-0 flex-1 text-[13px] leading-snug">
        <p className="font-semibold text-text">{title}</p>
        {detail ? <p className="mt-0.5 text-text-dim">{detail}</p> : null}
        {own && opening ? <p className="mt-1.5 text-text-dim">{CLAUDE_CODE_FIRST_TIME_NOTE}</p> : null}
      </div>
    </div>
  );
}

const DOT: Partial<Record<ClaudeCodeAgent['state'], string>> = {
  aspetta_te: 'bg-signal',
  al_lavoro: 'bg-live',
};

/** Con chi si è parlato: un tocco e si legge solo quell'agente. */
function Filter({
  agents,
  only,
  onOnly,
  className,
}: {
  agents: ClaudeCodeAgent[];
  only: string | null;
  onOnly: (slug: string | null) => void;
  className?: string;
}) {
  const chip =
    'flex h-9 shrink-0 items-center gap-1.5 rounded-full border border-transparent pl-1 pr-3 text-[13px] text-text-dim transition-colors hover:text-text aria-pressed:border-line-strong aria-pressed:bg-surface-3/70 aria-pressed:text-text max-md:h-11';
  return (
    <fieldset
      aria-label="Leggi un agente solo"
      className={cn('flex gap-1 overflow-x-auto px-2.5 pt-2 [scrollbar-width:none]', className)}
    >
      <button
        type="button"
        aria-pressed={only === null}
        onClick={() => onOnly(null)}
        className={cn(chip, 'pl-3')}
      >
        Tutti
      </button>
      {agents.map((a) => {
        const agent = agentOf(a.slug);
        return (
          <button
            key={a.slug}
            type="button"
            aria-pressed={only === a.slug}
            onClick={() => onOnly(only === a.slug ? null : a.slug)}
            className={chip}
          >
            {agent ? <AgentAvatar name={agent.name} color={agent.color} size={26} /> : null}
            {heroNameOf(a.slug)}
            {DOT[a.state] ? (
              <span className={cn('h-2 w-2 rounded-full', DOT[a.state])}>
                <span className="sr-only">{AGENT_STATE_LABEL[a.state]}</span>
              </span>
            ) : null}
          </button>
        );
      })}
    </fieldset>
  );
}

/** A tutto schermo c'è posto per la squadra intera, con lo stato di ognuno. */
function Squad({
  agents,
  open,
  only,
  canPick,
  onOnly,
}: {
  agents: ClaudeCodeAgent[];
  open: boolean;
  only: string | null;
  canPick: ClaudeCodeAgent[];
  onOnly: (slug: string | null) => void;
}) {
  const pick = new Set(canPick.map((a) => a.slug));
  const squad = claudeCodeSquad(agents);
  return (
    <aside
      aria-label="La squadra in Claude Code"
      className="hidden w-60 shrink-0 overflow-y-auto border-l border-line p-2 [scrollbar-width:thin] @5xl:block"
    >
      <ul className="flex flex-col gap-0.5">
        {squad.map((a) => {
          const agent = agentOf(a.slug);
          if (!agent) return null;
          const off = !open || a.state === 'da_aprire' || a.state === 'non_aperto' || a.state === 'chiuso';
          return (
            <li key={a.slug}>
              <button
                type="button"
                disabled={!pick.has(a.slug)}
                aria-pressed={only === a.slug}
                onClick={() => onOnly(only === a.slug ? null : a.slug)}
                className="flex min-h-11 w-full items-center gap-2.5 rounded-ctl px-2 py-1 text-left text-sm transition-colors enabled:hover:bg-surface-3/50 aria-pressed:bg-surface-3/80"
              >
                <AgentAvatar
                  name={agent.name}
                  color={agent.color}
                  size={30}
                  dim={off}
                  live={open && a.state === 'al_lavoro'}
                />
                <span className={cn('min-w-0 flex-1 truncate font-medium', off && 'text-text-dim')}>
                  {agent.hero.name}
                </span>
                <span
                  className={cn(
                    'text-xs',
                    open && a.state === 'aspetta_te'
                      ? 'font-semibold text-signal'
                      : open && a.state === 'al_lavoro'
                        ? 'text-live'
                        : 'text-text-faint',
                  )}
                >
                  {AGENT_STATE_LABEL[a.state]}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </aside>
  );
}

/** Prima di aprire, o appena aperto: cosa succede e cosa fare. */
function Empty({ session, own }: { session: ClaudeCodeSessionView | null; own: boolean }) {
  const { opening } = useClaudeCode();
  const ready = session?.phase === 'aperta';
  if (!own)
    return (
      <p className="m-auto max-w-[30ch] px-6 py-10 text-center text-sm text-text-dim">
        {session?.requestedByName} non ha ancora scritto a nessun agente.
      </p>
    );
  if (opening)
    return (
      <div className="grid flex-1 place-items-center py-8">
        <WorkOrb size={64} state="connecting" />
      </div>
    );
  return (
    <div className="m-auto flex max-w-[34ch] flex-col items-center gap-2 px-6 py-10 text-center">
      <TerminalWindow size={38} weight="duotone" aria-hidden className="text-text-dim" />
      <h3 className="mt-1 font-display text-lg leading-snug">
        {ready ? 'La squadra ti aspetta nella finestra' : 'Lavora con la squadra in Claude Code'}
      </h3>
      <p className="text-sm text-text-dim">
        {ready
          ? 'Scegli un agente e scrivigli lì. La conversazione compare qui mentre la fai.'
          : 'Sul tuo computer si apre una finestra con 19 sessioni, una per ogni agente. Quello che scrivi lì lo ritrovi qui, in tempo reale.'}
      </p>
    </div>
  );
}

function Lines({
  rows,
  me,
  dense,
  working,
  waiting,
  doing,
}: {
  rows: ClaudeCodeRow[];
  me: string;
  dense: boolean;
  working: ClaudeCodeAgent[];
  waiting: ClaudeCodeAgent[];
  doing: (slug: string) => string;
}) {
  const now = useNow();
  const box = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  const [behind, setBehind] = useState(false);
  const last = rows.at(-1);
  const bottom = `${last?.id}|${working.map((a) => a.slug)}|${waiting.map((a) => a.slug)}`;
  // biome-ignore lint/correctness/useExhaustiveDependencies: conta ciò che compare in fondo
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    if (stick.current) el.scrollTop = el.scrollHeight;
    else setBehind(true);
  }, [bottom]);

  // chi ascolta sente solo le risposte nuove, non la conversazione intera a ogni apertura
  const [announce, setAnnounce] = useState('');
  const heard = useRef(last?.id);
  useEffect(() => {
    if (!last || heard.current === last.id) return;
    heard.current = last.id;
    if (last.kind === 'agente')
      setAnnounce(`${last.slug ? heroNameOf(last.slug) : 'Claude'}: ${last.text.slice(0, 200)}`);
  }, [last]);

  let day = '';
  return (
    <div className="relative min-h-0 flex-1">
      <div
        ref={box}
        role="log"
        aria-live="off"
        aria-label="Conversazione in Claude Code"
        // biome-ignore lint/a11y/noNoninteractiveTabindex: la conversazione scorre, va raggiunta anche da tastiera
        tabIndex={0}
        onScroll={(e) => {
          const el = e.currentTarget;
          stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < NEAR_BOTTOM;
          if (stick.current) setBehind(false);
        }}
        className={cn(
          'h-full overflow-y-auto overscroll-contain pb-4 pt-3 [scrollbar-width:thin]',
          dense ? 'px-3.5' : 'px-3 sm:px-4 [&>*]:mx-auto [&>*]:max-w-[50rem]',
        )}
      >
        <ol className="flex flex-col gap-4">
          {rows.map((r) => {
            const d = dayLabel(r.at, now);
            const newDay = d !== day;
            day = d;
            return (
              <Fragment key={r.id}>
                {newDay ? (
                  <li className="flex items-center gap-3 text-[11px] font-semibold text-text-faint">
                    <span aria-hidden className="h-px flex-1 bg-line" />
                    {d}
                    <span aria-hidden className="h-px flex-1 bg-line" />
                  </li>
                ) : null}
                <Line row={r} me={me} dense={dense} />
              </Fragment>
            );
          })}
          {working.map((a) => {
            const agent = agentOf(a.slug);
            return agent ? (
              <li key={a.slug} className="flex items-center gap-2.5" data-testid="claude-code-al-lavoro">
                <AgentAvatar name={agent.name} color={agent.color} size={dense ? 30 : 36} live />
                <p className="balloon balloon-quiet balloon-think flex items-center gap-2.5 px-3 py-1.5 text-[13px]">
                  <WorkOrb state="composing" color={agent.color} />
                  <span>
                    {agent.hero.name} {doing(a.slug)}…
                  </span>
                </p>
              </li>
            ) : null;
          })}
          {waiting.map((a) => (
            <li
              key={a.slug}
              className="flex items-start gap-2.5 rounded-card border border-signal/35 bg-signal/[0.07] px-3 py-2.5 text-[13px] leading-snug"
            >
              <HandPalm size={18} weight="fill" aria-hidden className="mt-px shrink-0 text-signal" />
              <p>
                <span className="font-semibold">{heroNameOf(a.slug)} ti aspetta.</span> Rispondi nella sua
                finestra di Claude Code.
              </p>
            </li>
          ))}
        </ol>
      </div>
      <p className="sr-only" role="status" aria-live="polite" aria-atomic="true">
        {announce}
      </p>
      {behind ? (
        <button
          type="button"
          onClick={() => box.current?.scrollTo({ top: box.current.scrollHeight, behavior: 'smooth' })}
          className="glass absolute bottom-3 left-1/2 inline-flex h-9 -translate-x-1/2 items-center gap-1.5 whitespace-nowrap rounded-full px-3.5 text-[13px] font-medium max-md:h-11"
        >
          <ArrowDown size={14} weight="bold" aria-hidden /> Vai all’ultimo
        </button>
      ) : null}
    </div>
  );
}

function Line({ row, me, dense }: { row: ClaudeCodeRow; me: string; dense: boolean }) {
  const face = dense ? 30 : 36;
  if (row.kind === 'avviso')
    return (
      <li className="flex items-start gap-2 pl-1 text-[13px] leading-snug text-text-dim">
        <Info size={16} aria-hidden className="mt-px shrink-0 text-text-faint" />
        <span className="min-w-0 [overflow-wrap:anywhere]">
          {row.slug ? `${heroNameOf(row.slug)}: ` : ''}
          {row.text}
        </span>
      </li>
    );
  if (row.kind === 'persona')
    return (
      <li className="flex flex-row-reverse gap-2.5">
        <PersonAvatar name={me} size={face} />
        <div className="flex min-w-0 flex-1 flex-col items-end gap-1">
          <p className="flex flex-wrap items-baseline justify-end gap-x-1.5 text-[13px]">
            <span className="font-display leading-none text-signal">{me}</span>
            {row.to ? <span className="text-text-dim">a {heroNameOf(row.to)}</span> : null}
            <time dateTime={row.at} className="num text-[11px] text-text-faint">
              {clockTime(row.at)}
            </time>
          </p>
          <div className="balloon balloon-human w-fit max-w-full px-3.5 py-2 text-sm leading-snug">
            <Long text={row.text}>
              <p className="whitespace-pre-wrap [overflow-wrap:anywhere]">{row.text}</p>
            </Long>
          </div>
        </div>
      </li>
    );
  const agent = row.slug ? agentOf(row.slug) : undefined;
  return (
    <li className="flex gap-2.5">
      {agent ? (
        <AgentAvatar name={agent.name} color={agent.color} size={face} />
      ) : (
        <PersonAvatar name="C" size={face} />
      )}
      <div className="flex min-w-0 flex-1 flex-col items-start gap-1">
        <p className="flex flex-wrap items-baseline gap-x-1.5 text-[13px]">
          <span
            className="font-display leading-none"
            style={agent ? { color: inkOf(agent.color) } : undefined}
          >
            {agent?.hero.name ?? 'Claude'}
          </span>
          <time dateTime={row.at} className="num text-[11px] text-text-faint">
            {clockTime(row.at)}
          </time>
        </p>
        {row.asked ? (
          <p className="line-clamp-1 text-[11.5px] text-text-faint">in risposta a «{row.asked}»</p>
        ) : null}
        <div
          className="balloon w-fit max-w-full px-3.5 py-2.5"
          style={
            agent
              ? ({ borderColor: `color-mix(in oklab, ${agent.color} 40%, transparent)` } as CSSProperties)
              : undefined
          }
        >
          <Long text={row.text}>
            <Markdown className="gap-2 text-sm leading-snug">{row.text}</Markdown>
          </Long>
        </div>
        {row.used.length > 0 ? (
          <p className="pl-1 text-[11.5px] leading-snug text-text-faint">Ha usato: {row.used.join(', ')}</p>
        ) : null}
      </div>
    </li>
  );
}

function Long({ text, children }: { text: string; children: ReactNode }) {
  const long = text.length > LONG || text.split('\n').length > 16;
  const [all, setAll] = useState(false);
  if (!long) return children;
  return (
    <>
      <div
        className={cn(
          !all && 'max-h-64 overflow-hidden [mask-image:linear-gradient(to_bottom,#000_70%,transparent)]',
        )}
      >
        {children}
      </div>
      <button
        type="button"
        aria-expanded={all}
        onClick={() => setAll((v) => !v)}
        className="mt-1.5 min-h-8 text-[13px] font-semibold underline underline-offset-2 max-md:min-h-11"
      >
        {all ? 'Mostra meno' : 'Leggi tutto'}
      </button>
    </>
  );
}

/** In fondo: dove si scrive, e i pulsanti per aprire, riportare davanti e chiudere. */
function Foot({ dense, bare }: { dense: boolean; bare: boolean }) {
  const cc = useClaudeCode();
  const { mine, status, error, busy, opening } = cc;
  const [closing, setClosing] = useState(false);
  const open = mine?.phase === 'aperta';
  const sum = claudeCodeAgentsSummary(mine?.agents ?? []);
  const wide = 'w-full';
  return (
    <footer
      className={cn(
        'flex flex-col gap-2.5 px-3 pb-3 pt-2.5',
        !bare && 'border-t border-line',
        !dense && 'sm:px-4',
      )}
    >
      {error ? (
        <p
          role="alert"
          className="rounded-ctl bg-bad-surface px-3 py-2.5 text-[13px] leading-snug text-bad-text"
        >
          {sentence(error)}{' '}
          {error.includes('Collega Claude') ? (
            <Link href="/collega-claude" className="font-semibold underline underline-offset-2">
              Apri Collega Claude
            </Link>
          ) : null}
        </p>
      ) : null}
      {closing && status.canClose ? (
        <ConfirmDanger
          text={
            opening
              ? 'Annullo l’apertura?'
              : sum.working > 0
                ? `Chiudo tutte le sessioni? ${sum.working === 1 ? 'Un agente sta ancora lavorando e si ferma' : `${sum.working} agenti stanno ancora lavorando e si fermano`}.`
                : 'Chiudo tutte le sessioni degli agenti sul computer?'
          }
          yesLabel={opening ? 'Annulla l’apertura' : 'Chiudi'}
          busy={busy}
          onYes={() => void cc.close().then(() => setClosing(false))}
          onNo={() => setClosing(false)}
        />
      ) : open ? (
        <div className={cn('flex flex-col gap-2.5', !dense && '@3xl:flex-row @3xl:items-center')}>
          <p className="min-w-0 flex-1 text-[13px] leading-snug text-text-dim">
            Si scrive nella finestra di Claude Code sul tuo computer. Qui leggi tutto mentre succede.
          </p>
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              className="flex-1 whitespace-nowrap max-md:h-11"
              disabled={busy}
              onClick={() => void cc.start()}
            >
              {busy ? <WorkOrb /> : <TerminalWindow size={16} aria-hidden />}
              {CLAUDE_CODE_REOPEN_BUTTON}
            </Button>
            <Button size="sm" variant="ghost" className="max-md:h-11" onClick={() => setClosing(true)}>
              {CLAUDE_CODE_CLOSE_BUTTON}
            </Button>
          </div>
        </div>
      ) : (
        <div className={cn('flex flex-wrap gap-2', !dense && 'mx-auto w-full max-w-sm')}>
          {status.canStart ? (
            <>
              <p className="text-[13px] leading-snug text-text-dim">{CLAUDE_CODE_PRIVACY_NOTE}</p>
              <Button variant="primary" className={wide} disabled={busy} onClick={() => void cc.start()}>
                {busy ? <WorkOrb color="#1b1206" /> : <TerminalWindow size={18} weight="bold" aria-hidden />}
                {CLAUDE_CODE_BUTTON}
              </Button>
            </>
          ) : null}
          {status.canClose && opening ? (
            <Button
              size="sm"
              variant="ghost"
              className={cn(wide, 'max-md:h-11')}
              onClick={() => setClosing(true)}
            >
              Annulla
            </Button>
          ) : null}
        </div>
      )}
    </footer>
  );
}

/** I messaggi del server cominciano in minuscolo: qui sono una frase. */
const sentence = (s: string) => `${s.charAt(0).toUpperCase()}${s.slice(1)}${/[.!?]$/.test(s) ? '' : '.'}`;
