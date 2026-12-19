'use client';

import { SpeedLines } from '@hq/ui';
import { ArrowBendUpRight, ArrowSquareOut, Play } from '@phosphor-icons/react';
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import type { TelegramSimButton, TelegramSimMessage } from '@/data/types';
import { classifyButton, clockTime, voiceClock } from '../format';

const BARS = [6, 12, 8, 16, 10, 18, 7, 14, 9, 17, 11, 6, 13, 8, 15, 10, 7, 12];

function Voice({ seconds }: { seconds: number }) {
  return (
    <div className="flex items-center gap-2.5 py-0.5">
      <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full border-2 border-ink bg-cave text-signal">
        <Play size={16} weight="fill" aria-hidden />
      </span>
      <span className="flex h-5 items-center gap-[2px]" aria-hidden>
        {BARS.map((h, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: barre decorative identiche e statiche
          <span key={i} className="w-[3px] rounded-full bg-current opacity-60" style={{ height: h }} />
        ))}
      </span>
      <span className="num text-xs font-semibold">{voiceClock(seconds)}</span>
      <span className="sr-only">Vocale di {seconds} secondi</span>
    </div>
  );
}

const BTN =
  'flex min-h-11 flex-1 items-center justify-center gap-1.5 rounded-ink border-2 border-ink bg-cave px-3 py-1.5 text-center text-[13px] font-semibold text-text shadow-ink-sm transition-[transform,box-shadow,background-color] duration-150 hover:bg-surface-3 active:translate-x-[2px] active:translate-y-[2px] active:shadow-none disabled:pointer-events-none disabled:opacity-50';

function InlineButton({
  b,
  busy,
  onPress,
}: {
  b: TelegramSimButton;
  busy: boolean;
  onPress: (callbackData: string) => void;
}) {
  const k = classifyButton(b);
  if (k.kind === 'action')
    return (
      <button type="button" className={BTN} disabled={busy} onClick={() => onPress(k.callbackData)}>
        {b.text}
      </button>
    );
  if (k.kind === 'app')
    return (
      <Link href={k.href} className={BTN}>
        {b.text} <ArrowSquareOut size={14} aria-hidden />
      </Link>
    );
  if (k.kind === 'tme')
    return (
      <a href={k.href} target="_blank" rel="noreferrer noopener" className={BTN}>
        {b.text} <ArrowSquareOut size={14} aria-hidden />
      </a>
    );
  // un link verso altrove non si apre mai: resta solo la scritta
  return (
    <span className={`${BTN} cursor-not-allowed opacity-50`} aria-disabled="true">
      {b.text}
    </span>
  );
}

export function Bubble({
  m,
  quoted,
  busy,
  onPress,
  onReply,
}: {
  m: TelegramSimMessage;
  quoted: TelegramSimMessage | null;
  busy: boolean;
  onPress: (callbackData: string) => void;
  onReply: () => void;
}) {
  const isBot = m.from.kind === 'bot';
  const mine = m.from.kind === 'person' && m.from.me;
  // un messaggio del bot che cambia (stato in diretta, bozza decisa) lampeggia un attimo
  const prev = useRef(m.editedAt);
  const [flash, setFlash] = useState(false);
  useEffect(() => {
    if (prev.current === m.editedAt) return;
    prev.current = m.editedAt;
    setFlash(true);
    const t = setTimeout(() => setFlash(false), 1400);
    return () => clearTimeout(t);
  }, [m.editedAt]);

  const who = m.from.kind === 'bot' ? 'HQ Lab' : m.from.name;
  const cls = isBot
    ? 'balloon balloon-tail'
    : mine
      ? 'balloon balloon-human balloon-tail-end'
      : 'balloon balloon-quiet';

  return (
    <li
      className={`flex animate-rise flex-col ${mine ? 'items-end' : 'items-start'}`}
      data-message-id={m.messageId}
    >
      <div
        className={`${cls} relative max-w-[88%] px-3 py-2 text-sm leading-snug transition-[outline-color] duration-500 outline outline-2 -outline-offset-2 ${flash ? 'outline-signal' : 'outline-transparent'}`}
      >
        {flash && isBot ? (
          <SpeedLines burst color="var(--color-ink)" className="rounded-[inherit] opacity-30" />
        ) : null}
        {!mine ? (
          <p className={`mb-0.5 text-[11px] font-bold ${isBot ? 'text-paper-dim' : 'text-text-dim'}`}>
            {who}
          </p>
        ) : null}
        {m.forwarded ? (
          <p className="mb-1 flex items-center gap-1 text-[11px] font-medium opacity-75">
            <ArrowBendUpRight size={12} aria-hidden /> Inoltrato
          </p>
        ) : null}
        {quoted ? (
          <p className="mb-1.5 line-clamp-2 border-l-4 border-current/40 bg-black/10 px-2 py-1 text-xs opacity-80">
            {quoted.voiceSeconds != null ? 'Vocale' : (quoted.text ?? '')}
          </p>
        ) : null}
        {m.voiceSeconds != null ? <Voice seconds={m.voiceSeconds} /> : null}
        {m.text ? <p className="whitespace-pre-wrap break-words [overflow-wrap:anywhere]">{m.text}</p> : null}
        <p className="mt-1 flex items-center justify-end gap-2 text-[11px] opacity-70">
          {m.editedAt ? <span>modificato</span> : null}
          <span className="num">{clockTime(m.sentAt)}</span>
        </p>
        {m.buttons.length ? (
          <div className="mt-2 flex flex-col gap-1.5">
            {m.buttons.map((row, i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: le righe di pulsanti non hanno un id
              <div key={i} className="flex gap-1.5">
                {row.map((b) => (
                  <InlineButton
                    key={`${b.text}:${b.callbackData ?? b.url}`}
                    b={b}
                    busy={busy}
                    onPress={onPress}
                  />
                ))}
              </div>
            ))}
          </div>
        ) : null}
      </div>
      <button
        type="button"
        onClick={onReply}
        className="mt-1.5 inline-flex min-h-8 items-center rounded-ink px-2 text-[11px] font-medium text-text-faint hover:bg-surface-2 hover:text-text"
        aria-label={`Rispondi al messaggio di ${who}`}
      >
        Rispondi
      </button>
    </li>
  );
}
