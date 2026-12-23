'use client';

import { AGENT_CATALOG, type MonthSavings, monthSavings, SALARY_SOURCE } from '@hq/core/browser';
import { buttonClass } from '@hq/ui';
import { CaretRight } from '@phosphor-icons/react';
import Link from 'next/link';
import { Boundary, SkeletonRows } from '@/components/common';
import { useQuery } from '@/data/provider';
import type { SavingsSnapshot } from '@/data/types';
import { useApp } from '@/lib/app-context';
import { eur } from '@/lib/fmt';
import { monthName, monthYear, peopleText } from '@/lib/stipendi';
import { Bars } from './bars';

/** Quanti agenti si vedono senza aprire l'elenco intero. */
const SHOWN = 5;

/** Quanto sarebbe costata una squadra di persone (decisione 583). La vede solo il Capo. */
export function Savings() {
  const { workspaceId } = useApp();
  const q = useQuery(workspaceId, ['settings', 'runs'], (d) => d.getSavings(workspaceId as string), [
    workspaceId,
  ]);
  return (
    <Boundary
      q={q}
      errorTitle="Non riesco a calcolare il risparmio"
      skeleton={<SkeletonRows n={1} h="h-48" />}
    >
      {(s) => <SavingsView s={s} />}
    </Boundary>
  );
}

export function SavingsView({ s }: { s: SavingsSnapshot }) {
  const all = s.months.map((m) =>
    monthSavings(m, { salaries: s.salaries, claudeMonthlyEur: s.claudeMonthlyEur, today: s.today }),
  );
  const [now, ...past] = all;
  if (!now) return null;
  const before = past.filter((m) => m.people.length > 0);
  return (
    <section aria-labelledby="risparmio" className="border-t border-line pt-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <h2 id="risparmio" className="font-display text-xl">
          Quanto hai risparmiato a {monthName(now.month)}
        </h2>
        <Link href="/team#stipendi" className={buttonClass('secondary', 'sm', 'max-md:h-11')}>
          Cambia gli stipendi
        </Link>
      </div>
      {now.people.length === 0 ? (
        <p className="mt-2 max-w-[60ch] text-sm text-text-dim">
          Questo mese nessun agente ha ancora consegnato un lavoro. Dal primo, qui trovi quanto ti sarebbe
          costata una persona senior al suo posto.
        </p>
      ) : (
        <div className="mt-4 grid grid-cols-1 gap-8 @3xl:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
          <Sum m={now} />
          <People m={now} />
        </div>
      )}
      {before.length > 0 ? <Before months={before} /> : null}
      <p className="mt-5 max-w-[78ch] text-xs text-text-dim">
        È un confronto, non una spesa: conta lo stipendio di chi ha consegnato almeno un lavoro nel mese, e
        nel mese in corso matura giorno per giorno. Lordi senza contributi dell&rsquo;azienda, da{' '}
        <a
          href={SALARY_SOURCE.url}
          target="_blank"
          rel="noreferrer"
          className="font-medium text-text underline underline-offset-4"
        >
          {SALARY_SOURCE.label}
        </a>
        .
      </p>
    </section>
  );
}

/** Il conto, scritto come si fa a mano: stipendi, meno quello che si è speso davvero. */
function Sum({ m }: { m: MonthSavings }) {
  const good = m.savedEur >= 0;
  return (
    <div className="min-w-0">
      <p className="font-display text-[2.6rem] leading-none @2xl:text-[3.4rem]">
        <span className={good ? 'text-ok' : 'text-bad-text'}>{eur(m.savedEur)}</span>
      </p>
      <p className="mt-3 max-w-[46ch] text-sm text-text-dim">
        {peopleText(m)} <span className="num text-text">{eur(m.salariesEur)}</span>.
      </p>
      <dl className="mt-4 flex max-w-sm flex-col text-sm">
        <Line k="Stipendi" v={eur(m.salariesEur)} />
        <Line k="Servizi a consumo" v={eur(-m.spentEur)} />
        {m.claudeEur === null ? (
          <Line k="Abbonamenti Claude" v="non indicati" faint />
        ) : (
          <Line k="Abbonamenti Claude" v={eur(-m.claudeEur)} />
        )}
      </dl>
    </div>
  );
}

function Line({ k, v, faint = false }: { k: string; v: string; faint?: boolean }) {
  return (
    <div className="flex items-baseline justify-between gap-4 border-t border-line/60 py-2">
      <dt className="text-text-dim">{k}</dt>
      <dd className={faint ? 'text-text-dim' : 'num font-medium'}>{v}</dd>
    </div>
  );
}

function People({ m }: { m: MonthSavings }) {
  const rows = m.people.map((p) => ({
    key: p.slug,
    name: AGENT_CATALOG.find((a) => a.slug === p.slug)?.hero.name ?? p.slug,
    value: p.earnedEur,
    text: eur(p.earnedEur),
    detail: `${p.job}, ${p.runs === 1 ? '1 lavoro consegnato' : `${p.runs} lavori consegnati`}`,
  }));
  const rest = rows.slice(SHOWN);
  return (
    <div className="min-w-0">
      <Bars label="Stipendio risparmiato per agente" rows={rows.slice(0, SHOWN)} />
      {rest.length > 0 ? (
        <details className="group border-t border-line">
          <Summary text={rest.length === 1 ? 'Un altro agente' : `Altri ${rest.length} agenti`} />
          <Bars label="Gli altri agenti" rows={rest} />
        </details>
      ) : null}
    </div>
  );
}

function Before({ months }: { months: MonthSavings[] }) {
  return (
    <details className="group mt-4 border-t border-line">
      <Summary text="I mesi prima" />
      <ul className="flex max-w-xl flex-col pb-2">
        {months.map((m) => (
          <li
            key={m.month}
            className="flex items-baseline justify-between gap-4 border-t border-line/60 py-2.5 text-sm"
          >
            <span className="min-w-0">
              <span className="font-medium first-letter:uppercase inline-block">{monthYear(m.month)}</span>
              <span className="block text-xs text-text-dim">
                {m.people.length === 1 ? '1 agente al lavoro' : `${m.people.length} agenti al lavoro`}
              </span>
            </span>
            <span className="num font-semibold">{eur(m.savedEur)}</span>
          </li>
        ))}
      </ul>
    </details>
  );
}

function Summary({ text }: { text: string }) {
  return (
    <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 text-sm font-semibold [&::-webkit-details-marker]:hidden">
      <CaretRight
        size={14}
        weight="bold"
        aria-hidden
        className="transition-transform duration-200 ease-out-quart group-open:rotate-90 motion-reduce:transition-none"
      />
      {text}
    </summary>
  );
}
