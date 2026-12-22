'use client';

import type { MemoryEntry } from '@hq/core/browser';
import { Badge, EmptyState } from '@hq/ui';
import { dateShort, SCOPE_LABEL } from '@/lib/fmt';

const SCOPE_COLOR = {
  team: 'var(--color-text-dim)',
  sector: 'var(--color-live)',
  client: 'var(--color-signal)',
  agent: 'var(--color-violet)',
} as const;

export function MemoryList({ entries, empty }: { entries: MemoryEntry[]; empty?: string }) {
  if (entries.length === 0)
    return (
      <EmptyState
        title="Nessuna voce in memoria"
        description={empty ?? 'Gli agenti scrivono qui fatti utili e verificabili man mano che lavorano.'}
      />
    );
  return (
    <ul className="flex flex-col gap-3">
      {entries.map((m) => (
        <li key={m.id} className="panel-flat p-3.5">
          <div className="flex flex-wrap items-center gap-2">
            <Badge color={SCOPE_COLOR[m.scope]}>{SCOPE_LABEL[m.scope]}</Badge>
            <h3 className="text-sm font-semibold">{m.title}</h3>
            <span className="ml-auto text-xs text-text-faint">{dateShort(m.updatedAt)}</span>
          </div>
          <p className="mt-2 max-w-[70ch] text-sm leading-relaxed text-text-dim">{m.body}</p>
          <p className="mt-2 flex flex-wrap items-center gap-1.5 text-xs text-text-faint">
            {m.author.type === 'agent'
              ? `Scritta da ${m.author.agentSlug}`
              : m.author.type === 'person'
                ? 'Scritta da una persona'
                : 'Di sistema'}
            {m.confidence != null ? <span>· affidabilità {Math.round(m.confidence * 100)}%</span> : null}
            {m.tags.map((t) => (
              <span key={t} className="rounded-[6px] bg-surface-2 px-1.5 py-0.5">
                #{t}
              </span>
            ))}
          </p>
        </li>
      ))}
    </ul>
  );
}
