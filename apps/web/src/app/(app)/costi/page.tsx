'use client';

import { Badge, buttonClass, cn, EmptyState, Meter, PageTitle, TabPanel, Tabs, toneStyle } from '@hq/ui';
import { CaretRight } from '@phosphor-icons/react';
import Link from 'next/link';
import { useState } from 'react';
import { Boundary, SkeletonRows } from '@/components/common';
import { useQuery } from '@/data/provider';
import type { CostsSnapshot, CostView } from '@/data/types';
import { useApp } from '@/lib/app-context';
import { dateTime, eur, num, TIER_LABEL } from '@/lib/fmt';
import { useNow } from '@/lib/hooks';
import { Bars } from './bars';
import { type CostBy, leftEur, monthEntries, ranking } from './logic';
import { Savings } from './risparmio';

const UNIT: Record<string, string> = {
  image: 'immagini',
  character: 'caratteri',
  video_second: 'secondi di video',
  minute: 'minuti',
  request: 'richieste',
};

/** Quante spese in attesa stanno qui: le altre si guardano in Approvazioni, sotto c'è la risposta della pagina. */
const PENDING_SHOWN = 4;

const BY: { value: CostBy; label: string }[] = [
  { value: 'servizio', label: 'Servizio' },
  { value: 'cliente', label: 'Cliente' },
  { value: 'persona', label: 'Persona' },
];

export default function CostiPage() {
  const { workspaceId, role } = useApp();
  // il tetto lo cambia e le spese le approva solo il Capo: agli altri si dice chi aspettare, senza l'ambra
  const capo = role === 'capo';
  const q = useQuery(workspaceId, ['settings', 'drafts', 'runs'], (d) => d.getCosts(workspaceId as string), [
    workspaceId,
  ]);
  return (
    <>
      <PageTitle title="Costi" />
      <Boundary q={q} errorTitle="Non riesco a caricare i costi" skeleton={<SkeletonRows n={3} h="h-40" />}>
        {(c) => (
          <div className="flex flex-col gap-8">
            <Month c={c} capo={capo} />
            {c.pending.length > 0 ? <Pending pending={c.pending} capo={capo} /> : null}
            {capo ? <Savings /> : null}
            {c.entries.length === 0 && c.aiByModel.length === 0 ? (
              <EmptyState
                title="Ancora nessun consumo"
                description="Quando un agente usa un servizio a pagamento lo trovi qui, con il costo e chi l’ha lanciato."
              />
            ) : (
              <>
                <div className="grid grid-cols-1 gap-8 @3xl:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]">
                  <Consumers entries={c.entries} />
                  <ClaudeUse rows={c.aiByModel} />
                </div>
                {c.entries.length > 0 ? <Ledger entries={c.entries} /> : null}
              </>
            )}
          </div>
        )}
      </Boundary>
    </>
  );
}

/** La risposta alla domanda della pagina: quanto ho speso questo mese e quanto manca al tetto. */
function Month({ c, capo }: { c: CostsSnapshot; capo: boolean }) {
  const free = c.capEur === 0;
  const left = leftEur(c.capEur, c.spentMonthEur);
  const ratio = free ? 0 : c.spentMonthEur / c.capEur;
  return (
    <section
      aria-labelledby="mese"
      className="panel tone flex flex-col gap-4 p-5 @2xl:p-7"
      style={toneStyle(ratio > 0.8 ? 'var(--color-bad)' : 'var(--color-info)', 14)}
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <h2 id="mese" className="text-base font-semibold">
          Speso questo mese
        </h2>
        {capo ? (
          <Link href="/team#agenzia" className={buttonClass('secondary', 'sm', 'max-md:h-11')}>
            Cambia il tetto
          </Link>
        ) : null}
      </div>
      <p className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <span className="font-display text-[3rem] leading-none @2xl:text-[4.25rem]">
          {eur(c.spentMonthEur)}
        </span>
        <span className="text-base text-text-dim">
          su un tetto di <span className="num text-text">{eur(c.capEur)}</span>
        </span>
      </p>
      {!free && c.spentMonthEur > 0 ? (
        <Meter
          value={c.spentMonthEur}
          max={c.capEur}
          color={ratio > 0.8 ? 'var(--color-bad)' : 'var(--color-info)'}
          label="Spesa del mese sul tetto"
          className="h-2.5"
        />
      ) : null}
      <p className="max-w-[62ch] text-sm text-text-dim">
        {free ? (
          capo ? (
            'Con il tetto a zero ogni generazione a pagamento ti mostra il costo e aspetta il tuo ok. Se lo alzi, le immagini entro il tetto partono da sole; i video chiedono sempre conferma.'
          ) : (
            'Con il tetto a zero ogni generazione a pagamento mostra il costo e aspetta l’ok del Capo.'
          )
        ) : left > 0 ? (
          <>
            Restano <strong className="num text-text">{eur(left)}</strong>. Le immagini entro il tetto partono
            da sole, i video chiedono sempre conferma.
          </>
        ) : (
          <>
            <strong className="text-bad-text">
              {left < 0 ? `${eur(-left)} oltre il tetto` : 'Tetto raggiunto'}
            </strong>
            : ogni nuova spesa aspetta {capo ? 'il tuo ok' : 'l’ok del Capo'}.
          </>
        )}
      </p>
    </section>
  );
}

function Pending({ pending, capo }: { pending: CostsSnapshot['pending']; capo: boolean }) {
  const total = pending.reduce((s, p) => s + p.eur, 0);
  return (
    <section
      aria-labelledby="attesa"
      className={cn(
        'rounded-card border p-4',
        capo ? 'border-signal/45 bg-warn-surface' : 'border-line bg-surface-3/20',
      )}
    >
      <h2 id="attesa" className={cn('px-2 text-base font-semibold', capo && 'text-warn-text')}>
        {pending.length === 1 ? 'Una spesa aspetta' : `${pending.length} spese aspettano`}{' '}
        {capo ? 'il tuo ok' : 'l’ok del Capo'}, per <span className="num">{eur(total)}</span>
      </h2>
      <ul className="mt-2 flex flex-col">
        {pending.slice(0, PENDING_SHOWN).map((p) => (
          <li key={p.draftId}>
            <Link
              href={`/approvazioni?bozza=${encodeURIComponent(p.draftId)}`}
              className="flex min-h-11 items-center gap-3 rounded-ctl px-2 py-2 transition-colors hover:bg-surface-3/60"
            >
              <span className="min-w-0 flex-1">
                <span className="line-clamp-2 text-sm font-medium [overflow-wrap:anywhere]">{p.title}</span>
                <span className="text-xs text-text-dim">{p.agentName}</span>
              </span>
              <span className="num text-sm font-semibold">{eur(p.eur)}</span>
              <CaretRight size={16} aria-hidden className={capo ? 'text-signal' : 'text-text-faint'} />
            </Link>
          </li>
        ))}
      </ul>
      {pending.length > PENDING_SHOWN ? (
        <Link
          href="/approvazioni"
          className="mt-1 inline-flex min-h-11 items-center px-2 text-sm font-semibold underline underline-offset-4"
        >
          Vedi tutte in Approvazioni
        </Link>
      ) : null}
    </section>
  );
}

function Consumers({ entries }: { entries: CostView[] }) {
  const now = useNow();
  const [by, setBy] = useState<CostBy>('servizio');
  const { list, partial } = monthEntries(entries, now);
  const title = (
    <h2 id="chi" className="font-display text-xl">
      Chi consuma di più
    </h2>
  );
  if (list.length === 0)
    return (
      <section aria-labelledby="chi" className="min-w-0">
        {title}
        <p className="mt-1 max-w-[52ch] text-sm text-text-dim">
          {entries.length === 0
            ? 'Nessun servizio a pagamento usato finora. Ogni utilizzo comparirà qui, con chi l’ha lanciato.'
            : 'Questo mese non è stato usato nessun servizio. Quelli di prima sono nel registro qui sotto.'}
        </p>
      </section>
    );
  return (
    <section aria-labelledby="chi" className="min-w-0">
      <Tabs
        label="Raggruppa la spesa per"
        value={by}
        onValueChange={(v) => setBy(v as CostBy)}
        tabs={BY}
        head={title}
      >
        {BY.map((b) => (
          <TabPanel key={b.value} value={b.value}>
            <Bars
              label={`Spesa per ${b.label.toLowerCase()}`}
              rows={ranking(list, b.value).map((r) => ({
                key: r.name,
                name: r.name,
                value: r.eur,
                text: eur(r.eur),
                detail: r.count === 1 ? '1 utilizzo' : `${num(r.count)} utilizzi`,
              }))}
            />
          </TabPanel>
        ))}
      </Tabs>
      {partial ? (
        <p className="mt-3 text-xs text-text-dim">Contate solo le ultime {entries.length} voci del mese.</p>
      ) : null}
    </section>
  );
}

/** L'abbonamento Claude non si paga a consumo: il valore serve solo a vedere quale modello lavora di più. */
function ClaudeUse({ rows }: { rows: CostsSnapshot['aiByModel'] }) {
  const k = (n: number) => `${num(n / 1000, 1)} mila`;
  return (
    // accanto a «Chi consuma di più», che ha le schede nella riga del titolo: così i due titoli restano in fila
    <section aria-labelledby="claude" className="min-w-0 @3xl:pt-2">
      <h2 id="claude" className="font-display text-xl">
        Quanto lavora Claude
      </h2>
      <p className="mt-1 mb-5 max-w-[52ch] text-sm text-text-dim">
        Il valore a listino degli ultimi lavori. Non lo paghi: è compreso nell&rsquo;abbonamento di chi lancia
        l&rsquo;agente.
      </p>
      {rows.length === 0 ? (
        <p className="text-sm text-text-dim">Nessun lavoro con consumi registrati.</p>
      ) : (
        <Bars
          label="Valore a listino per modello"
          rows={[...rows]
            .sort((a, b) => b.eur - a.eur)
            .map((m) => ({
              key: m.tier,
              name: TIER_LABEL[m.tier],
              value: m.eur,
              text: eur(m.eur),
              detail: `${k(m.inputTokens)} token letti, ${k(m.outputTokens)} scritti`,
            }))}
        />
      )}
    </section>
  );
}

function Ledger({ entries }: { entries: CostView[] }) {
  return (
    <details className="group border-t border-line pt-2">
      <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 text-sm font-semibold [&::-webkit-details-marker]:hidden">
        <CaretRight
          size={14}
          weight="bold"
          aria-hidden
          className="transition-transform duration-200 ease-out-quart group-open:rotate-90 motion-reduce:transition-none"
        />
        Registro di ogni utilizzo
        <span className="num font-normal text-text-dim">{entries.length}</span>
      </summary>
      <ul className="mt-1 flex flex-col">
        {entries.map((e) => (
          <li
            key={e.entry.id}
            className={cn(
              'grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 gap-y-0.5 border-t border-line/60 py-2.5 text-sm',
              // ogni riga è una griglia a sé: misure uguali per tutte, così le colonne restano in fila
              '@2xl:grid-cols-[9.5rem_minmax(0,1fr)_minmax(0,1.6fr)_6.5rem] @2xl:items-baseline',
              '@4xl:grid-cols-[9.5rem_minmax(0,1fr)_minmax(0,1.2fr)_minmax(0,1fr)_minmax(0,1fr)_6.5rem]',
            )}
          >
            <span className="min-w-0 truncate font-medium @2xl:order-2">{e.serviceName}</span>
            <span className="num text-right @2xl:order-6">
              {e.entry.costActualEur != null ? (
                eur(e.entry.costActualEur)
              ) : (
                <Badge>stima {eur(e.entry.costEstimatedEur)}</Badge>
              )}
            </span>
            <span className="num col-span-2 text-xs text-text-dim @2xl:order-1 @2xl:col-span-1">
              {dateTime(e.entry.createdAt)}
            </span>
            <span className="col-span-2 flex min-w-0 flex-wrap gap-x-3 text-xs text-text-dim [overflow-wrap:anywhere] @2xl:order-3 @2xl:col-span-1 @4xl:contents">
              <span className="min-w-0 @4xl:order-3">{e.clientName ?? 'Senza cliente'}</span>
              <span className="min-w-0 @4xl:order-4">{e.userName ?? 'Sistema'}</span>
              <span className="num @4xl:order-5">
                {num(e.entry.units)} {UNIT[e.entry.unit] ?? e.entry.unit}
              </span>
            </span>
          </li>
        ))}
      </ul>
    </details>
  );
}
