import type { MemoryEntry } from '@hq/core/browser';
import { CaretRight } from '@phosphor-icons/react';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { Markdown } from '@/components/markdown';
import { dateShort } from '@/lib/fmt';
import { agentName, preview } from './logic';

/** Un ricordo: in una riga cosa è e di quando; aperto, il testo intero e da dove viene. */
export function EntryRow({ m }: { m: MemoryEntry }) {
  const author =
    m.author.type === 'agent'
      ? agentName(m.author.agentSlug)
      : m.author.type === 'person'
        ? 'Una persona'
        : 'Il sistema';
  const written = dateShort(m.createdAt);
  const updated = dateShort(m.updatedAt);
  return (
    <details className="group">
      <summary className="flex min-h-12 cursor-pointer list-none items-center gap-3 rounded-ctl px-2 py-2.5 transition-colors hover:bg-surface-3/40 [&::-webkit-details-marker]:hidden">
        <CaretRight
          size={14}
          weight="bold"
          aria-hidden
          className="shrink-0 text-text-faint transition-transform duration-200 ease-out-quart group-open:rotate-90 motion-reduce:transition-none"
        />
        {/* aperto si legge tutto il titolo, anche quello che chiuso non ci sta */}
        <h3 className="min-w-0 truncate text-sm font-semibold group-open:max-w-none group-open:flex-1 group-open:whitespace-normal group-open:[overflow-wrap:anywhere] max-md:flex-1 md:max-w-[60%]">
          {m.title}
        </h3>
        <span className="min-w-0 flex-1 truncate text-sm text-text-dim group-open:hidden max-md:hidden">
          {preview(m.body)}
        </span>
        <span className="num shrink-0 text-xs text-text-dim">{updated}</span>
      </summary>
      <div className="pt-1 pr-2 pb-4 pl-[2.125rem]">
        <Markdown>{m.body}</Markdown>
        <dl className="mt-4 flex flex-wrap gap-x-6 gap-y-2 text-xs text-text-dim">
          <Fact label="Scritto da">{author}</Fact>
          <Fact label="Scritto il">{written}</Fact>
          {updated !== written ? <Fact label="Aggiornato il">{updated}</Fact> : null}
          {m.confidence != null ? <Fact label="Affidabilità">{Math.round(m.confidence * 100)}%</Fact> : null}
          {m.expiresAt ? <Fact label="Scade il">{dateShort(m.expiresAt)}</Fact> : null}
        </dl>
        {m.tags.length > 0 || m.runId ? (
          <div className="mt-3 flex flex-wrap items-center gap-2 text-xs">
            {m.tags.map((t) => (
              <span
                key={t}
                className="rounded-chip bg-surface-3/60 px-2 py-1 text-text-dim [overflow-wrap:anywhere]"
              >
                {t}
              </span>
            ))}
            {m.runId ? (
              <Link
                href={`/live/${m.runId}`}
                className="inline-flex min-h-8 items-center font-semibold underline underline-offset-4 max-md:min-h-11"
              >
                Guarda il lavoro da cui viene
              </Link>
            ) : null}
          </div>
        ) : null}
      </div>
    </details>
  );
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex gap-1.5">
      <dt>{label}</dt>
      <dd className="num text-text">{children}</dd>
    </div>
  );
}
