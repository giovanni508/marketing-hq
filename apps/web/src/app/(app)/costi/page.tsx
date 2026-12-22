'use client';

import { Badge, EmptyState, Meter, PageTitle, Panel, PanelHeader } from '@hq/ui';
import Link from 'next/link';
import { Boundary, SkeletonRows } from '@/components/common';
import { useQuery } from '@/data/provider';
import { useApp } from '@/lib/app-context';
import { dateTime, eur, num, TIER_LABEL } from '@/lib/fmt';

const UNIT: Record<string, string> = {
  image: 'immagini',
  character: 'caratteri',
  video_second: 'secondi di video',
  minute: 'minuti',
  request: 'richieste',
};

export default function CostiPage() {
  const { workspaceId } = useApp();
  const q = useQuery(workspaceId, ['settings', 'drafts', 'runs'], (d) => d.getCosts(workspaceId as string), [
    workspaceId,
  ]);
  return (
    <>
      <PageTitle
        title="Costi"
        subtitle="La spesa a consumo (immagini, voce, video) con il tetto del workspace. L'infrastruttura costa zero."
      />
      <Boundary q={q} errorTitle="Non riesco a caricare i costi" skeleton={<SkeletonRows n={4} h="h-28" />}>
        {(c) => {
          const free = c.capEur === 0;
          const ratio = free ? 0 : c.spentMonthEur / c.capEur;
          return (
            <div className="flex flex-col gap-4">
              <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
                <Panel tone>
                  <PanelHeader
                    title="Tetto mensile"
                    aside={
                      <Link href="/team" className="underline underline-offset-4 hover:text-text">
                        Modifica
                      </Link>
                    }
                  />
                  <div className="flex flex-col gap-3 p-4">
                    <p className="flex items-baseline gap-2">
                      <span className="num font-display text-4xl">{eur(c.capEur)}</span>
                      <span className="text-sm text-text-dim">al mese</span>
                    </p>
                    {free ? (
                      <p className="max-w-[56ch] text-sm text-text-dim">
                        Con il tetto a 0 € ogni generazione a pagamento mostra il costo e aspetta il tuo ok.
                        Alzalo da Team per far partire in autonomia le immagini entro il limite; i video
                        chiedono sempre conferma.
                      </p>
                    ) : (
                      <>
                        <Meter
                          value={c.spentMonthEur}
                          max={c.capEur}
                          color={ratio > 0.8 ? 'var(--color-bad)' : 'var(--color-signal)'}
                          label="Spesa del mese sul tetto"
                        />
                        <p className="text-sm text-text-dim">
                          Speso <span className="num text-text">{eur(c.spentMonthEur)}</span> (
                          {Math.round(ratio * 100)}%)
                        </p>
                      </>
                    )}
                    <p className="text-sm">
                      Speso questo mese: <span className="num font-semibold">{eur(c.spentMonthEur)}</span>
                    </p>
                    <p className="max-w-[56ch] text-xs text-text-dim">
                      Contano solo i servizi a pagamento. L&rsquo;abbonamento Claude non è una spesa in più:
                      l&rsquo;equivalente API dei modelli (qui accanto) è solo un riferimento.
                    </p>
                  </div>
                </Panel>
                <Panel>
                  <PanelHeader title="Stime in attesa di approvazione" />
                  <div className="p-4">
                    {c.pending.length === 0 ? (
                      <p className="text-sm text-text-dim">Nessuna spesa stimata in attesa.</p>
                    ) : (
                      <ul className="flex flex-col gap-2.5">
                        {c.pending.map((p) => (
                          <li key={p.draftId} className="flex items-center gap-3 text-sm">
                            <span className="min-w-0 flex-1">
                              <span className="block truncate font-medium">{p.title}</span>
                              <span className="text-xs text-text-dim">{p.agentName}</span>
                            </span>
                            <span className="num font-semibold text-bad-text">{eur(p.eur)}</span>
                          </li>
                        ))}
                      </ul>
                    )}
                    <Link
                      href="/approvazioni"
                      className="mt-3 inline-block text-sm font-semibold text-signal underline underline-offset-4"
                    >
                      Vai alle approvazioni
                    </Link>
                  </div>
                </Panel>
              </div>

              <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
                <Panel>
                  <PanelHeader title="Per servizio" />
                  <div className="p-4">
                    {c.byService.length === 0 ? (
                      <p className="text-sm text-text-dim">Ancora nessuna spesa registrata.</p>
                    ) : (
                      <ul className="flex flex-col gap-3">
                        {c.byService.map((s) => (
                          <li key={s.service}>
                            <div className="mb-1 flex justify-between text-sm">
                              <span>{s.name}</span>
                              <span className="num">{eur(s.eur)}</span>
                            </div>
                            <Meter
                              value={s.eur}
                              max={c.byService[0]?.eur ?? 1}
                              label={`Spesa ${s.name}`}
                              color="var(--color-bad)"
                            />
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                </Panel>
                <Panel>
                  <PanelHeader title="Modelli Claude (equivalente API)" />
                  <div className="p-4">
                    {c.aiByModel.length === 0 ? (
                      <p className="text-sm text-text-dim">Nessuna run con consumi registrati.</p>
                    ) : (
                      <ul className="flex flex-col gap-3">
                        {c.aiByModel.map((m) => (
                          <li key={m.tier} className="flex items-center justify-between gap-3 text-sm">
                            <span className="font-medium">{TIER_LABEL[m.tier]}</span>
                            <span className="num text-xs text-text-dim">
                              {num(m.inputTokens / 1000, 1)}k in · {num(m.outputTokens / 1000, 1)}k out
                            </span>
                            <span className="num">{eur(m.eur)}</span>
                          </li>
                        ))}
                      </ul>
                    )}
                    <p className="mt-3 text-xs text-text-dim">
                      Non è una spesa: gli agenti usano l&rsquo;abbonamento Claude di chi li lancia. Serve a
                      confrontare i modelli.
                    </p>
                  </div>
                </Panel>
              </div>

              <Panel>
                <PanelHeader title="Registro" aside={<span className="num">{c.entries.length} voci</span>} />
                {c.entries.length === 0 ? (
                  <div className="p-4">
                    <EmptyState
                      title="Il registro è vuoto"
                      description="Ogni generazione a pagamento comparirà qui, con chi l'ha lanciata e chi l'ha confermata."
                    />
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full min-w-[640px] text-left text-sm">
                      <thead className="text-xs text-text-faint">
                        <tr className="border-b border-line">
                          <th scope="col" className="px-4 py-2 font-medium">
                            Quando
                          </th>
                          <th scope="col" className="px-2 py-2 font-medium">
                            Servizio
                          </th>
                          <th scope="col" className="px-2 py-2 font-medium">
                            Cliente
                          </th>
                          <th scope="col" className="px-2 py-2 font-medium">
                            Chi
                          </th>
                          <th scope="col" className="px-2 py-2 text-right font-medium">
                            Quantità
                          </th>
                          <th scope="col" className="px-4 py-2 text-right font-medium">
                            Importo
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {c.entries.map((e) => (
                          <tr key={e.entry.id} className="border-b border-line/60 last:border-0">
                            <td className="whitespace-nowrap px-4 py-2.5 text-text-dim">
                              {dateTime(e.entry.createdAt)}
                            </td>
                            <td className="px-2 py-2.5">{e.serviceName}</td>
                            <td className="px-2 py-2.5 text-text-dim">{e.clientName ?? 'Workspace'}</td>
                            <td className="px-2 py-2.5 text-text-dim">{e.userName ?? 'Sistema'}</td>
                            <td className="num px-2 py-2.5 text-right text-text-dim">
                              {num(e.entry.units)} {UNIT[e.entry.unit] ?? e.entry.unit}
                            </td>
                            <td className="num px-4 py-2.5 text-right">
                              {e.entry.costActualEur != null ? (
                                eur(e.entry.costActualEur)
                              ) : (
                                <Badge color="var(--color-signal)">
                                  stima {eur(e.entry.costEstimatedEur)}
                                </Badge>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </Panel>
            </div>
          );
        }}
      </Boundary>
    </>
  );
}
