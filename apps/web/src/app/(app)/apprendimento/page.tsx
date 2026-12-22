'use client';

import type { Lesson } from '@hq/core/browser';
import { Badge, EmptyState, PageTitle } from '@hq/ui';
import { CaretRight } from '@phosphor-icons/react';
import { useRef, useState } from 'react';
import { Boundary, SkeletonRows } from '@/components/common';
import { useToast } from '@/components/toast';
import { useDataSource, useQuery } from '@/data/provider';
import type { LearningSnapshot } from '@/data/types';
import { useApp } from '@/lib/app-context';
import { num } from '@/lib/fmt';
import { namesOf } from '../memoria/logic';
import { Proposals } from './proposals';
import { Rule } from './rule';

export default function ApprendimentoPage() {
  const ds = useDataSource();
  const toast = useToast();
  const { workspaceId, role } = useApp();
  const [busy, setBusy] = useState<{ id: string; status: Lesson['status'] } | null>(null);
  const top = useRef<HTMLDivElement>(null);
  const inUse = useRef<HTMLElement>(null);
  const q = useQuery(workspaceId, ['memory', 'drafts'], (d) => d.getLearning(workspaceId as string), [
    workspaceId,
  ]);
  // solo per dare un nome a clienti e settori: è la stessa lettura della barra in alto
  const clients = useQuery(workspaceId, ['clients'], (d) => d.listClients(workspaceId as string), [
    workspaceId,
  ]);
  const names = namesOf(clients.data ?? []);
  // come nel database: le regole valgono per tutta l’agenzia, quindi le decide solo il Capo
  const can = role === 'capo';

  async function decide(x: Lesson, status: Lesson['status']) {
    if (!workspaceId) return;
    setBusy({ id: x.id, status });
    try {
      await ds.decideLesson(workspaceId, x.id, status);
      toast(
        status === 'active'
          ? 'Regola attivata: gli agenti la leggeranno.'
          : x.status === 'proposed'
            ? 'Regola scartata: la ritrovi fra le ritirate.'
            : 'Regola ritirata: gli agenti non la leggeranno più.',
        'ok',
      );
      // si rilegge subito: la prossima proposta prende il posto di questa senza aspettare l'aggiornamento dal vivo
      await q.refresh();
      // il pulsante premuto non c'è più: il fuoco resta vicino, sulle regole in uso o sulla proposta che segue
      const others = q.data?.lessons.some((l) => l.status === 'active' && l.id !== x.id);
      (x.status === 'active' && others ? inUse : top).current?.focus({ preventScroll: true });
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Decisione non riuscita: riprova.', 'error');
    } finally {
      setBusy(null);
    }
  }

  return (
    <>
      <PageTitle
        title="Apprendimento"
        subtitle={
          can
            ? 'Le regole che gli agenti ricavano dalle tue correzioni. Nessuna entra in uso senza il tuo ok.'
            : 'Le regole che gli agenti ricavano dalle correzioni. Nessuna entra in uso da sola.'
        }
      />
      <Boundary
        q={q}
        errorTitle="Non riesco a caricare l’apprendimento"
        skeleton={<SkeletonRows n={3} h="h-32" />}
      >
        {(l) => {
          const proposed = l.lessons.filter((x) => x.status === 'proposed');
          const active = l.lessons.filter((x) => x.status === 'active');
          const retired = l.lessons.filter((x) => x.status === 'retired');
          return (
            <div className="flex flex-col gap-8">
              <div ref={top} tabIndex={-1} className="outline-none">
                {proposed.length > 0 ? (
                  <Proposals
                    lessons={proposed}
                    names={names}
                    can={can}
                    busy={busy}
                    onDecide={(x, status) => void decide(x, status)}
                  />
                ) : l.lessons.length === 0 ? (
                  <EmptyState
                    title="Ancora nessuna regola"
                    description="Quando rifiuti o modifichi una bozza, Alfred cerca il motivo e ti propone qui una regola."
                  />
                ) : (
                  <p className="rounded-card border border-line bg-surface-3/20 p-4 text-sm text-text-dim">
                    Nessuna proposta da decidere.
                  </p>
                )}
              </div>

              {active.length > 0 ? (
                <section ref={inUse} tabIndex={-1} aria-labelledby="in-uso" className="outline-none">
                  <h2 id="in-uso" className="font-display text-xl">
                    Regole in uso
                  </h2>
                  <ul className="panel-flat mt-2 divide-y divide-line px-2">
                    {active.map((x) => (
                      <li key={x.id}>
                        <Rule
                          x={x}
                          names={names}
                          busy={busy?.id === x.id}
                          onRetire={can ? () => void decide(x, 'retired') : undefined}
                        />
                      </li>
                    ))}
                  </ul>
                </section>
              ) : null}

              {l.feedback.total > 0 ? <Corrections f={l.feedback} /> : null}

              {l.experiments.length > 0 ? (
                <section aria-labelledby="prove">
                  <h2 id="prove" className="font-display text-xl">
                    Prove sul modo di lavorare
                  </h2>
                  <ul className="mt-2 flex flex-col divide-y divide-line">
                    {l.experiments.map((e) => (
                      <li key={e.id} className="py-3.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-semibold">{e.agentName}</span>
                          <Badge>{e.status}</Badge>
                        </div>
                        <p className="mt-1 text-sm">{e.label}</p>
                        <p className="mt-0.5 max-w-[68ch] text-xs text-text-dim">{e.detail}</p>
                      </li>
                    ))}
                  </ul>
                </section>
              ) : null}

              {retired.length > 0 ? (
                <details className="group border-t border-line pt-2">
                  <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 text-sm font-semibold [&::-webkit-details-marker]:hidden">
                    <CaretRight
                      size={14}
                      weight="bold"
                      aria-hidden
                      className="transition-transform duration-200 ease-out-quart group-open:rotate-90 motion-reduce:transition-none"
                    />
                    Regole ritirate
                    <span className="num font-normal text-text-dim">{retired.length}</span>
                  </summary>
                  <ul className="mt-1 divide-y divide-line text-text-dim">
                    {retired.map((x) => (
                      <li key={x.id}>
                        <Rule x={x} names={names} />
                      </li>
                    ))}
                  </ul>
                </details>
              ) : null}
            </div>
          );
        }}
      </Boundary>
    </>
  );
}

/** Da cosa imparano: come sono andate le bozze. Il totale conta anche voti e risultati, perciò non è la somma. */
function Corrections({ f }: { f: LearningSnapshot['feedback'] }) {
  const items = [
    { label: 'bozze approvate subito', value: num(f.approvedFirstTry) },
    { label: 'modificate', value: num(f.edited) },
    { label: 'rifiutate', value: num(f.rejected) },
    ...(f.averageVote != null ? [{ label: 'voto medio su 5', value: num(f.averageVote, 1) }] : []),
  ];
  return (
    <section aria-labelledby="correzioni" className="border-t border-line pt-5">
      <h2 id="correzioni" className="text-sm font-medium text-text-dim">
        Da cosa imparano: <span className="num">{num(f.total)}</span>{' '}
        {f.total === 1 ? 'segnale raccolto' : 'segnali raccolti'}
      </h2>
      <dl className="mt-3 grid grid-cols-2 gap-x-6 gap-y-4 @md:flex @md:flex-wrap @md:gap-x-10">
        {items.map((t) => (
          <div key={t.label} className="flex flex-col-reverse">
            <dt className="text-xs text-text-dim">{t.label}</dt>
            <dd className="num font-display text-2xl">{t.value}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
