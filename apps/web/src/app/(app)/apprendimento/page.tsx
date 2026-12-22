'use client';

import type { Lesson } from '@hq/core/browser';
import { Badge, Button, EmptyState, PageTitle, Panel, PanelHeader } from '@hq/ui';
import { useState } from 'react';
import { Boundary, SkeletonRows } from '@/components/common';
import { useToast } from '@/components/toast';
import { useDataSource, useQuery } from '@/data/provider';
import { useApp } from '@/lib/app-context';
import { num, SCOPE_LABEL } from '@/lib/fmt';

const STATUS: Record<Lesson['status'], { label: string; color: string }> = {
  proposed: { label: 'Proposta', color: 'var(--color-signal)' },
  active: { label: 'Attiva', color: 'var(--color-ok)' },
  retired: { label: 'Ritirata', color: 'var(--color-text-dim)' },
};

export default function ApprendimentoPage() {
  const ds = useDataSource();
  const toast = useToast();
  const { workspaceId, role } = useApp();
  const [busy, setBusy] = useState<string | null>(null);
  const q = useQuery(workspaceId, ['memory', 'drafts'], (d) => d.getLearning(workspaceId as string), [
    workspaceId,
  ]);
  const can = role === 'capo' || role === 'manager';

  async function decide(id: string, status: Lesson['status']) {
    if (!workspaceId) return;
    setBusy(id);
    try {
      await ds.decideLesson(workspaceId, id, status);
      toast(status === 'active' ? 'Lezione attivata: gli agenti la leggeranno.' : 'Lezione ritirata.', 'ok');
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Decisione non riuscita.', 'error');
    } finally {
      setBusy(null);
    }
  }

  return (
    <>
      <PageTitle
        title="Laboratorio apprendimento"
        subtitle="Alfred legge approvazioni, modifiche, rifiuti e voti e propone lezioni. Nessuna entra in uso senza la tua decisione."
      />
      <Boundary
        q={q}
        errorTitle="Non riesco a caricare il laboratorio"
        skeleton={<SkeletonRows n={4} h="h-24" />}
      >
        {(l) => (
          <div className="flex flex-col gap-4">
            <section aria-label="Segnali di qualità" className="grid grid-cols-2 gap-2.5 lg:grid-cols-4">
              {[
                { label: 'Segnali raccolti', value: l.feedback.total },
                { label: 'Approvate al primo colpo', value: l.feedback.approvedFirstTry },
                { label: 'Modificate', value: l.feedback.edited },
                { label: 'Rifiutate', value: l.feedback.rejected },
              ].map((t) => (
                <div key={t.label} className="panel-flat px-3.5 py-3">
                  <p className="text-xs text-text-dim">{t.label}</p>
                  <p className="num text-2xl font-semibold">{t.value}</p>
                </div>
              ))}
            </section>
            {l.feedback.averageVote != null ? (
              <p className="text-sm text-text-dim">
                Voto medio dato alle consegne:{' '}
                <span className="num font-semibold text-text">{num(l.feedback.averageVote, 1)}</span> su 5.
              </p>
            ) : null}

            <Panel>
              <PanelHeader title="Lezioni" aside={<span className="num">{l.lessons.length}</span>} />
              {l.lessons.length === 0 ? (
                <div className="p-4">
                  <EmptyState
                    title="Nessuna lezione ancora"
                    description="Quando rifiuti o modifichi una bozza, Alfred cerca il motivo e propone qui una regola da ricordare."
                  />
                </div>
              ) : (
                <ul className="flex flex-col divide-y divide-line px-4">
                  {l.lessons.map((x) => (
                    <li key={x.id} className="flex flex-col gap-2 py-3.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge color={STATUS[x.status].color}>{STATUS[x.status].label}</Badge>
                        <Badge>{SCOPE_LABEL[x.scope]}</Badge>
                      </div>
                      <p className="max-w-[70ch] text-sm font-medium leading-relaxed">{x.text}</p>
                      {x.evidence.length ? (
                        <ul className="text-xs text-text-dim">
                          {x.evidence.map((e) => (
                            <li key={e.summary}>Prova: {e.summary}</li>
                          ))}
                        </ul>
                      ) : null}
                      {x.status === 'proposed' ? (
                        <div className="flex flex-wrap items-center gap-2">
                          <Button
                            size="sm"
                            variant="primary"
                            disabled={!can || busy === x.id}
                            onClick={() => void decide(x.id, 'active')}
                          >
                            Attiva
                          </Button>
                          <Button
                            size="sm"
                            disabled={!can || busy === x.id}
                            onClick={() => void decide(x.id, 'retired')}
                          >
                            Scarta
                          </Button>
                          {!can ? (
                            <span className="text-xs text-text-faint">Decidono Capo e Manager.</span>
                          ) : null}
                        </div>
                      ) : x.status === 'active' ? (
                        <div>
                          <Button
                            size="sm"
                            variant="ghost"
                            disabled={!can}
                            onClick={() => void decide(x.id, 'retired')}
                          >
                            Ritira
                          </Button>
                        </div>
                      ) : null}
                    </li>
                  ))}
                </ul>
              )}
            </Panel>

            <Panel>
              <PanelHeader title="Esperimenti sui prompt" />
              {l.experiments.length === 0 ? (
                <p className="p-4 text-sm text-text-dim">Nessun esperimento in corso.</p>
              ) : (
                <ul className="flex flex-col divide-y divide-line px-4">
                  {l.experiments.map((e) => (
                    <li key={e.id} className="py-3.5">
                      <p className="flex flex-wrap items-center gap-2 text-sm font-medium">
                        {e.agentName}{' '}
                        <Badge color={e.status === 'in corso' ? 'var(--color-info)' : 'var(--color-signal)'}>
                          {e.status}
                        </Badge>
                      </p>
                      <p className="mt-1 text-sm">{e.label}</p>
                      <p className="mt-0.5 max-w-[70ch] text-xs text-text-dim">{e.detail}</p>
                    </li>
                  ))}
                </ul>
              )}
            </Panel>
          </div>
        )}
      </Boundary>
    </>
  );
}
