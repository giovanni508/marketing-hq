'use client';

import { heroNameOf } from '@hq/core/browser';
import { AgentAvatar, cn, PersonAvatar } from '@hq/ui';
import { ArrowDown, CheckCircle, Eyeglasses, HourglassMedium, Info, Warning } from '@phosphor-icons/react';
import { type CSSProperties, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { agentOf, clockTime } from '@/lib/chat';
import { inkOf } from '@/lib/ink';
import type { TalkLine } from '@/lib/officina';
import { Caret } from './building';
import { groupTalk, talkOf } from './logic';

/** La conversazione del lavoro: chi costruisce, il revisore che risponde, i passaggi di mano. Dal vivo. */
export function Talk({
  talk,
  only,
  onOnly,
  shown,
  className,
}: {
  talk: readonly TalkLine[];
  /** Si legge solo il lavoro sul banco. */
  only: boolean;
  onOnly: (v: boolean) => void;
  /** Il lavoro sul banco. */
  shown: { runId: string; agentSlug: string } | null;
  className?: string;
}) {
  const lines = useMemo(() => talkOf(talk, only && shown ? shown.runId : null), [talk, only, shown]);
  const groups = useMemo(() => groupTalk(lines), [lines]);
  const box = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  const [behind, setBehind] = useState(false);
  const last = lines.at(-1);

  // chi è in fondo segue la conversazione; chi è tornato su a leggere resta dov'è e trova il pulsante per scendere
  // biome-ignore lint/correctness/useExhaustiveDependencies: conta l'ultima riga e il suo testo che cresce
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    if (stick.current) el.scrollTop = el.scrollHeight;
    else setBehind(true);
  }, [last?.id, last?.text]);

  return (
    <section aria-label="Conversazione" className={cn('panel relative flex min-h-0 flex-col', className)}>
      <header className="flex min-h-[52px] flex-wrap items-center justify-between gap-x-3 gap-y-1 border-b border-line px-4 py-1.5">
        <h2 className="text-[15px] font-semibold tracking-tight">Cosa si dicono</h2>
        {shown ? (
          <div className="flex gap-0.5 text-[13px]">
            {[
              { on: false, label: 'Tutti' },
              { on: true, label: `Solo ${heroNameOf(shown.agentSlug)}` },
            ].map((x) => (
              <button
                key={x.label}
                type="button"
                aria-pressed={only === x.on}
                onClick={() => {
                  stick.current = true;
                  onOnly(x.on);
                }}
                className="h-8 rounded-chip px-2.5 text-text-dim transition-colors hover:text-text aria-pressed:bg-surface-3/70 aria-pressed:text-text max-md:h-11"
              >
                {x.label}
              </button>
            ))}
          </div>
        ) : null}
      </header>
      {lines.length === 0 ? (
        <p className="m-auto max-w-[34ch] px-6 py-12 text-center text-sm text-text-dim">
          Qui leggi cosa si dicono gli agenti e il revisore mentre lavorano.
        </p>
      ) : (
        <div
          ref={box}
          role="log"
          aria-label="Cosa si dicono gli agenti"
          // biome-ignore lint/a11y/noNoninteractiveTabindex: la conversazione scorre, va raggiunta anche da tastiera
          tabIndex={0}
          onScroll={(e) => {
            const el = e.currentTarget;
            stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 70;
            if (stick.current) setBehind(false);
          }}
          className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-4 [scrollbar-width:thin]"
        >
          <ol className="flex flex-col gap-4">
            {groups.map((g) => (
              <Group key={g.id} lines={g.lines} />
            ))}
          </ol>
        </div>
      )}
      {behind ? (
        <button
          type="button"
          onClick={() => {
            const el = box.current;
            if (el) el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
          }}
          className="glass absolute bottom-3 left-1/2 inline-flex h-9 -translate-x-1/2 items-center gap-1.5 rounded-full px-3.5 text-[13px] font-medium max-md:h-11"
        >
          <ArrowDown size={14} weight="bold" aria-hidden /> Vai all’ultimo
        </button>
      ) : null}
    </section>
  );
}

const SYSTEM = {
  normale: { icon: Info, color: 'text-text-faint' },
  bene: { icon: CheckCircle, color: 'text-ok' },
  attenzione: { icon: Warning, color: 'text-warn' },
  fatica: { icon: HourglassMedium, color: 'text-text-faint' },
} as const;

function Group({ lines }: { lines: TalkLine[] }) {
  const first = lines[0] as TalkLine;
  const { who } = first;
  if (who.kind === 'sistema')
    return (
      <li className="flex flex-col gap-1.5">
        {lines.map((l) => {
          const s = SYSTEM[l.tone];
          return (
            <p key={l.id} className="flex items-start gap-2 pl-1 text-[13px] leading-snug text-text-dim">
              <s.icon
                size={16}
                weight={l.tone === 'normale' || l.tone === 'fatica' ? 'regular' : 'fill'}
                aria-hidden
                className={cn('mt-px shrink-0', s.color)}
              />
              <span className="min-w-0 [overflow-wrap:anywhere]">{l.text}</span>
            </p>
          );
        })}
      </li>
    );
  const agent = who.kind === 'persona' ? undefined : agentOf(who.slug);
  const human = who.kind === 'persona';
  const reviewer = who.kind === 'revisore';
  const name = human ? who.name : reviewer ? 'Revisore' : heroNameOf(who.slug);
  const color = reviewer || human ? undefined : agent?.color;
  const ink = color ? inkOf(color) : undefined;
  return (
    <li className={cn('flex gap-2.5', human && 'flex-row-reverse')}>
      {human ? (
        <PersonAvatar name={name} size={34} />
      ) : reviewer ? (
        <span
          aria-hidden
          className="grid h-[34px] w-[34px] shrink-0 place-items-center rounded-full border border-line-strong bg-surface-3/60 text-text"
        >
          <Eyeglasses size={19} />
        </span>
      ) : agent ? (
        <AgentAvatar name={agent.name} color={agent.color} size={34} />
      ) : null}
      <div className={cn('flex min-w-0 flex-1 flex-col items-start gap-1', human && 'items-end')}>
        <p className="flex flex-wrap items-baseline gap-x-1.5 text-[13px]">
          <span className="font-display leading-none" style={ink ? { color: ink } : undefined}>
            {name}
          </span>
          {first.to ? <span className="text-text-dim">a {first.to}</span> : null}
          <time dateTime={first.at} className="num text-[11px] text-text-faint">
            {clockTime(first.at)}
          </time>
        </p>
        {lines.map((l) => (
          <p
            key={l.id}
            aria-live={l.live ? 'off' : undefined}
            className={cn(
              'balloon w-fit max-w-full whitespace-pre-line px-3.5 py-2 text-sm leading-snug [overflow-wrap:anywhere] motion-safe:animate-rise',
              human && 'balloon-human',
              reviewer && l.tone === 'attenzione' && 'border-warn/45',
              reviewer && l.tone === 'bene' && 'border-ok/45',
            )}
            style={
              color
                ? ({ borderColor: `color-mix(in oklab, ${color} 40%, transparent)` } as CSSProperties)
                : undefined
            }
          >
            {l.text}
            {l.live ? <Caret /> : null}
          </p>
        ))}
      </div>
    </li>
  );
}
