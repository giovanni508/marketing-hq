'use client';

import { cn } from '@hq/ui';
import { Globe } from '@phosphor-icons/react';
import { useLayoutEffect, useRef } from 'react';
import { HtmlPreview } from '@/components/html-preview';
import { Markdown } from '@/components/markdown';
import { SourceList } from '@/components/source-list';
import type { Bench } from '@/lib/officina';
import { lastLines } from '@/lib/sealed-html';

/** Il punto in cui sta scrivendo. */
export const Caret = () => (
  <span
    aria-hidden
    className="ml-[3px] inline-block h-[1.05em] w-[2px] translate-y-[0.18em] rounded-full bg-live motion-safe:animate-breathe"
  />
);

/** Quello che prende forma sul banco: la pagina, il testo, i passi nel browser, oppure le pagine lette fin qui. */
export function Building({ bench, tall }: { bench: Bench; tall: boolean }) {
  const b = bench.building;
  // da computer il banco intero deve stare nella schermata, senza scorrere
  const size = tall ? 'h-[clamp(320px,calc(100vh-575px),900px)]' : 'h-[clamp(340px,56vh,560px)]';
  if (b?.kind === 'html')
    return (
      <div>
        <HtmlPreview html={b.content} name={b.name} live={!b.complete} className={size} />
        {b.complete ? null : (
          <pre
            aria-hidden
            className="mt-2 h-[3.9rem] overflow-hidden whitespace-pre px-1 font-mono text-[11.5px] leading-[1.3rem] text-text-faint"
          >
            {lastLines(b.content).map((l, i, all) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: tre righe che scorrono, senza identità
              <span key={i} className={cn('block truncate', i === all.length - 1 && 'text-live')}>
                {l}
                {i === all.length - 1 ? <Caret /> : null}
              </span>
            ))}
          </pre>
        )}
      </div>
    );
  if (b?.kind === 'testo') return <Growing name={b.name} text={b.content} live={!b.complete} />;
  if (b?.kind === 'browser')
    return (
      <p className="flex items-start gap-3 rounded-card border border-line bg-surface-3/25 px-4 py-3.5 text-sm">
        <Globe size={20} aria-hidden className="mt-px shrink-0 text-live" />
        <span>
          {b.content}
          <span className="mt-0.5 block text-[13px] text-text-dim">
            Lavora in una finestra del browser su questo computer: se la chiudi, il lavoro si ferma.
          </span>
        </span>
      </p>
    );
  if (bench.sources.length)
    return (
      <SourceList title="Pagine lette fin qui" sources={bench.sources} className="max-h-72 overflow-y-auto" />
    );
  return (
    <p className="rounded-card border border-dashed border-line px-4 py-8 text-center text-sm text-text-dim">
      Appena comincia a scrivere, lo vedi qui.
    </p>
  );
}

/** Un testo che cresce: si resta sull'ultima riga, a meno di essere tornati su a rileggere. */
function Growing({ name, text, live }: { name: string; text: string; live: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  // biome-ignore lint/correctness/useExhaustiveDependencies: si scorre quando il testo cresce
  useLayoutEffect(() => {
    const el = box.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [text]);
  return (
    <div className="overflow-hidden rounded-card border border-line">
      <p className="border-b border-line bg-cave-deep/60 px-4 py-2.5 text-[13px] text-text-dim">{name}</p>
      <div
        ref={box}
        // biome-ignore lint/a11y/noNoninteractiveTabindex: il riquadro scorre, va raggiunto anche da tastiera
        tabIndex={0}
        role="region"
        aria-label={`Testo in corso: ${name}`}
        onScroll={(e) => {
          const el = e.currentTarget;
          stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
        }}
        className="max-h-[clamp(220px,40vh,460px)] overflow-y-auto whitespace-pre-wrap px-4 py-3.5 text-[14.5px] leading-relaxed [overflow-wrap:anywhere] [scrollbar-width:thin]"
      >
        {/\.md$/i.test(name) ? (
          // il cursore sta dentro al testo, così resta accanto all'ultima parola scritta
          <Markdown className="max-w-none">{live ? `${text}▍` : text}</Markdown>
        ) : (
          <>
            {text}
            {live ? <Caret /> : null}
          </>
        )}
      </div>
    </div>
  );
}
