'use client';

import type { MemoryScope } from '@hq/core/browser';
import { Button, EmptyState, PageTitle } from '@hq/ui';
import { MagnifyingGlass } from '@phosphor-icons/react';
import { useDeferredValue, useRef, useState } from 'react';
import { Boundary, SkeletonRows } from '@/components/common';
import { useQuery } from '@/data/provider';
import { useApp } from '@/lib/app-context';
import { EntryRow } from './entry-row';
import { groupMemory, namesOf } from './logic';

/** Le stesse parole dei titoli dei gruppi qui sotto. */
const SCOPES: { value: MemoryScope | ''; label: string }[] = [
  { value: '', label: 'Tutto' },
  { value: 'client', label: 'Clienti' },
  { value: 'sector', label: 'Settori' },
  { value: 'team', label: 'Squadra' },
  { value: 'agent', label: 'Agenti' },
];

export default function MemoriaPage() {
  const { workspaceId } = useApp();
  const [text, setText] = useState('');
  const [scope, setScope] = useState<MemoryScope | ''>('');
  const search = useRef<HTMLInputElement>(null);
  const deferred = useDeferredValue(text);
  const q = useQuery(
    workspaceId,
    ['memory'],
    (d) => d.listMemory(workspaceId as string, { text: deferred, scope: scope || undefined }),
    [workspaceId, deferred, scope],
  );
  // solo per dare un nome a clienti e settori: è la stessa lettura della barra in alto
  const clients = useQuery(workspaceId, ['clients'], (d) => d.listClients(workspaceId as string), [
    workspaceId,
  ]);
  const names = namesOf(clients.data ?? []);
  const filtered = text !== '' || scope !== '';
  const found = q.data?.length;

  function showAll() {
    setText('');
    setScope('');
    // il pulsante sparisce con l'elenco che torna: il fuoco va alla ricerca
    search.current?.focus();
  }

  return (
    <>
      <PageTitle title="Memoria" subtitle="Quello che gli agenti sanno e leggono prima di lavorare." />
      <div className="mb-6 flex flex-col gap-3">
        <div className="relative">
          <label htmlFor="cerca-memoria" className="sr-only">
            Cerca nella memoria
          </label>
          <MagnifyingGlass
            size={18}
            aria-hidden
            className="pointer-events-none absolute top-1/2 left-4 -translate-y-1/2 text-text-faint"
          />
          <input
            ref={search}
            id="cerca-memoria"
            type="search"
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="Cerca: tono, hook, prezzo…"
            className="h-12 w-full rounded-ctl border border-line bg-cave-deep/60 pr-4 pl-11 text-base transition-colors placeholder:text-text-faint hover:border-line-strong"
          />
        </div>
        <div
          role="group"
          aria-label="Di chi parlano"
          className="flex flex-wrap gap-1.5 max-md:grid max-md:grid-cols-5"
        >
          {SCOPES.map((s) => (
            <button
              key={s.label}
              type="button"
              aria-pressed={scope === s.value}
              onClick={() => setScope(s.value)}
              className="h-9 rounded-ctl border border-line px-3.5 text-sm text-text-dim transition-colors hover:text-text max-md:h-11 max-md:px-1 aria-pressed:border-line-strong aria-pressed:bg-surface-3/80 aria-pressed:text-text"
            >
              {s.label}
            </button>
          ))}
        </div>
      </div>
      <p className="sr-only" aria-live="polite">
        {found == null ? '' : found === 0 ? 'Nessun ricordo' : found === 1 ? '1 ricordo' : `${found} ricordi`}
      </p>
      <Boundary q={q} errorTitle="Non riesco a leggere la memoria" skeleton={<SkeletonRows n={6} h="h-12" />}>
        {(list) =>
          list.length === 0 ? (
            <EmptyState
              title={filtered ? 'Nessun ricordo corrisponde' : 'La memoria è ancora vuota'}
              description={
                filtered
                  ? 'Prova con altre parole o torna a vedere tutto.'
                  : 'Si riempie mentre gli agenti lavorano: ci trovi i fatti utili su ogni cliente.'
              }
              action={filtered ? <Button onClick={showAll}>Mostra tutto</Button> : null}
            />
          ) : (
            <div className="flex flex-col gap-7">
              {groupMemory(list, names).map((g) => (
                <section key={g.key} aria-label={g.title}>
                  <h2 className="mb-2 flex items-baseline gap-2.5 font-display text-lg leading-tight [overflow-wrap:anywhere]">
                    {g.title}
                    <span className="num font-sans text-xs font-normal text-text-dim">
                      {g.entries.length}
                    </span>
                  </h2>
                  <ul className="panel-flat divide-y divide-line px-2">
                    {g.entries.map((m) => (
                      <li key={m.id}>
                        <EntryRow m={m} />
                      </li>
                    ))}
                  </ul>
                </section>
              ))}
            </div>
          )
        }
      </Boundary>
    </>
  );
}
