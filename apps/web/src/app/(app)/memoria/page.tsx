'use client';

import type { MemoryScope } from '@hq/core/browser';
import { PageTitle } from '@hq/ui';
import { useDeferredValue, useState } from 'react';
import { Boundary, SkeletonRows } from '@/components/common';
import { MemoryList } from '@/components/memory-list';
import { useQuery } from '@/data/provider';
import { useApp } from '@/lib/app-context';
import { SCOPE_LABEL } from '@/lib/fmt';

const SCOPES: (MemoryScope | '')[] = ['', 'client', 'sector', 'team', 'agent'];

export default function MemoriaPage() {
  const { workspaceId } = useApp();
  const [text, setText] = useState('');
  const [scope, setScope] = useState<MemoryScope | ''>('');
  const deferred = useDeferredValue(text);
  const q = useQuery(
    workspaceId,
    ['memory'],
    (d) => d.listMemory(workspaceId as string, { text: deferred, scope: scope || undefined }),
    [workspaceId, deferred, scope],
  );
  return (
    <>
      <PageTitle
        title="Archivio memoria"
        subtitle="Ciò che il team ha imparato, su quattro livelli: cliente, settore, team e agente. Gli agenti la leggono prima di ogni run."
        color="#cf86ea"
      />
      <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center">
        <div className="sm:w-80">
          <label htmlFor="cerca-memoria" className="sr-only">
            Cerca nella memoria
          </label>
          <input
            id="cerca-memoria"
            type="search"
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="Cerca: tono, hook, prezzo…"
            className="h-10 w-full rounded-ink border-2 border-ink bg-cave-deep px-3 text-sm shadow-[inset_0_0_0_1px_var(--color-line)] placeholder:text-text-faint"
          />
        </div>
        <div role="group" aria-label="Livello" className="flex flex-wrap gap-1.5">
          {SCOPES.map((s) => (
            <button
              key={s || 'tutti'}
              type="button"
              aria-pressed={scope === s}
              onClick={() => setScope(s)}
              className="h-9 rounded-ink border-2 border-ink bg-surface-2 px-3 text-sm text-text-dim transition-colors hover:text-text aria-pressed:bg-signal aria-pressed:text-signal-ink"
            >
              {s ? SCOPE_LABEL[s] : 'Tutti i livelli'}
            </button>
          ))}
        </div>
      </div>
      <Boundary q={q} errorTitle="Non riesco a leggere la memoria" skeleton={<SkeletonRows n={4} h="h-28" />}>
        {(list) => (
          <MemoryList
            entries={list}
            empty={
              text || scope
                ? 'Nessuna voce corrisponde alla ricerca. Prova con altre parole o un altro livello.'
                : undefined
            }
          />
        )}
      </Boundary>
    </>
  );
}
