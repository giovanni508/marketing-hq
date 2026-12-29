'use client';

import { Button, buttonClass, cn, EmptyState, PageTitle, Skeleton } from '@hq/ui';
import { CaretLeft, CaretRight } from '@phosphor-icons/react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useState } from 'react';
import { Boundary } from '@/components/common';
import { TodoRow } from '@/components/social/month-view';
import { EmptyMonth, PlanCalendar, PlanCard } from '@/components/social/plan-column';
import { BoardCalendar, BoardLegend, ClientPlans } from '@/components/social/plans-board';
import { ConnectSheet, PhoneAccounts, PostPlaces } from '@/components/social/post-accounts';
import { useSocialActs } from '@/components/social/use-social';
import { useQuery } from '@/data/provider';
import type { ClientSocialPlans } from '@/data/types';
import { useApp } from '@/lib/app-context';
import { useNow } from '@/lib/hooks';
import {
  type AgendaEntry,
  agendaOf,
  agendaRange,
  agendaStart,
  canOf,
  postAccountsOf,
  rowOf,
  sortRows,
} from '@/lib/piani';
import { dayName, firstTodo, shiftPeriod, splitByTime, weeksOf } from '@/lib/piano-cliente';
import { freeMonths, localParts, monthName, stateText } from '@/lib/social-mese';
import { PlansNotice } from '../clienti/piani';

const PERIOD = /^\d{4}-(0[1-9]|1[0-2])$/;
/** Le uscite che si leggono sotto il calendario prima di «Vedi altre». */
const FIRST = 6;

/** I piani editoriali di tutti i clienti in una pagina sola (decisione 588). */
export default function PianiPage() {
  const { workspaceId, role } = useApp();
  // come nell'elenco dei clienti: non a ogni passo di una run, qui si leggono tutti
  const q = useQuery(
    workspaceId,
    ['clients', 'settings', 'drafts'],
    (d) => d.listSocialPlans(workspaceId as string),
    [workspaceId],
  );
  return (
    <Boundary
      q={q}
      errorTitle="Non riesco a leggere i piani"
      skeleton={
        <div className="@container/piani">
          <Skeleton className="mb-6 h-10 w-56" />
          <div className="grid grid-cols-1 gap-5 @min-[45rem]/piani:grid-cols-[clamp(13.5rem,25cqw,18rem)_minmax(0,1fr)]">
            <Skeleton className="h-11 @min-[45rem]/piani:h-[26rem]" />
            <Skeleton className="h-[34rem]" />
          </div>
        </div>
      }
    >
      {(rows) =>
        rows.length === 0 ? (
          <>
            <PageTitle title="Piani editoriali" />
            <EmptyState
              title="Nessun cliente, quindi nessun piano"
              description={
                role === 'capo' || role === 'manager'
                  ? 'Aggiungi il primo cliente: Sole gli scrive il piano del mese, e qui lo vedi con date e testi.'
                  : 'Quando il Capo aggiunge un cliente, qui trovi il suo piano con date e testi.'
              }
              action={
                role === 'capo' || role === 'manager' ? (
                  <Link href="/clienti/nuovo" className={buttonClass('primary', 'md', 'max-md:min-h-11')}>
                    Nuovo cliente
                  </Link>
                ) : undefined
              }
            />
          </>
        ) : (
          <Board rows={rows} refresh={q.refresh} />
        )
      }
    </Boundary>
  );
}

function Board({ rows, refresh }: { rows: ClientSocialPlans[]; refresh: () => Promise<boolean> }) {
  const { workspaceId, clientId, setClientId } = useApp();
  const router = useRouter();
  const now = useNow();
  const asked = useSearchParams().get('mese');
  const [day, setDay] = useState<string | null>(null);
  const [all, setAll] = useState(false);
  const [opened, setOpened] = useState<string | null>(null);
  const [connecting, setConnecting] = useState<string | null>(null);

  // il cliente è quello scelto in alto: cambiandolo qui cambia dappertutto, e la chat parla già di lui
  const picked = rows.find((r) => r.client.id === clientId) ?? null;
  const target = rows.find((r) => r.client.id === opened) ?? picked;
  const can = target ? canOf(target) : null;
  const shown = picked ? [picked] : rows;
  const period = asked && PERIOD.test(asked) ? asked : agendaStart(shown, now);
  // il mese sta nell'indirizzo: tornando indietro da una scheda si ritrova
  const setPeriod = (p: string) => {
    setDay(null);
    setAll(false);
    window.history.replaceState(null, '', `/piani?mese=${p}`);
  };
  const acts = useSocialActs({
    clientId: target?.client.id ?? null,
    who: target?.client.name,
    can,
    refresh,
    onStarted: setPeriod,
  });

  const today = localParts(now.toISOString()).day;
  const range = agendaRange(shown, now);
  const mine = agendaOf(shown).filter((e) => e.day.startsWith(period));
  const list = sortRows(rows.map((r) => rowOf(r, period)));
  const waiting = list.filter((r) => r.mine).length;
  const total = agendaOf(rows).filter((e) => e.day.startsWith(period)).length;
  // un giorno scelto e rimasto senza uscite non vale più
  const on = day && mine.some((e) => e.day === day) ? day : null;
  const { next, past } = splitByTime(mine, today);
  const listed = on ? mine.filter((e) => e.day === on) : next.length > 0 ? next : mine;
  const visible = on || all ? listed : listed.slice(0, FIRST);

  const s = picked
    ? {
        ...acts,
        now,
        period,
        setPeriod,
        can: canOf(picked),
        entries: mine,
        free: freeMonths(picked.social.months, now),
      }
    : null;
  const month = picked?.social.months.find((m) => m.period === period) ?? null;
  const todo = month && s ? firstTodo(month, s.can) : null;

  const pick = (id: string | null) => {
    setOpened(null);
    setDay(null);
    setAll(false);
    setClientId(id);
  };
  const open = (e: AgendaEntry) => {
    setOpened(e.client.id);
    acts.openItem(e.month, e.item);
  };
  const weeks = weeksOf(period, mine, today);
  const arrow =
    'grid h-9 w-9 place-items-center rounded-ctl text-text-dim hover:text-text disabled:opacity-35 max-md:h-11 max-md:w-11';

  return (
    <div className="@container/piani">
      <PageTitle
        title="Piani editoriali"
        subtitle={
          <>
            {total === 0
              ? `A ${monthName(period)} non esce ancora niente.`
              : `A ${monthName(period)} ${total === 1 ? 'c’è un’uscita' : `ci sono ${total} uscite`}.`}{' '}
            {waiting > 0 ? (
              <span className="font-semibold text-signal">
                {waiting === 1 ? '1 cliente aspetta te.' : `${waiting} clienti aspettano te.`}
              </span>
            ) : null}
          </>
        }
      />
      <div className="grid grid-cols-1 gap-x-5 gap-y-4 @min-[45rem]/piani:grid-cols-[clamp(13.5rem,25cqw,18rem)_minmax(0,1fr)]">
        <section
          aria-label="Clienti"
          className="min-w-0 @min-[45rem]/piani:rounded-card @min-[45rem]/piani:border @min-[45rem]/piani:border-line @min-[45rem]/piani:bg-[rgb(139_154_255/0.055)] @min-[45rem]/piani:sticky @min-[45rem]/piani:top-7 @min-[45rem]/piani:max-h-[calc(100dvh-8.75rem)] @min-[45rem]/piani:self-start @min-[45rem]/piani:overflow-y-auto @min-[45rem]/piani:[scrollbar-width:thin]"
        >
          <ClientPlans
            rows={list}
            total={total}
            picked={picked?.client.id ?? null}
            onPick={pick}
            onConnect={setConnecting}
          />
        </section>

        <div className="flex min-w-0 flex-col gap-4">
          {picked ? null : (
            <PlansNotice
              list={rows.map((r) => ({
                client: r.client,
                plan: r.social.next,
                canStartPlan: r.canTurnOn,
              }))}
              refresh={refresh}
            />
          )}
          <section aria-labelledby="mese-dei-piani" className="panel overflow-hidden">
            <div className="flex items-center justify-between gap-3 px-4 pb-2 pt-3">
              <div className="min-w-0">
                <h2
                  id="mese-dei-piani"
                  aria-live="polite"
                  className="font-display text-xl leading-tight first-letter:uppercase"
                >
                  {monthName(period)}
                </h2>
                {picked ? (
                  <Link
                    href={`/clienti/${picked.client.slug}`}
                    className="inline-flex min-h-6 items-center gap-1 text-[13px] text-text-dim hover:text-text max-md:min-h-11"
                  >
                    <span className="truncate">Scheda di {picked.client.name}</span>
                    <CaretRight size={11} weight="bold" aria-hidden className="shrink-0" />
                  </Link>
                ) : null}
              </div>
              <div className="-mr-2 flex shrink-0">
                <button
                  type="button"
                  aria-label={`Vai a ${monthName(shiftPeriod(period, -1))}`}
                  disabled={period <= range.from}
                  onClick={() => setPeriod(shiftPeriod(period, -1))}
                  className={arrow}
                >
                  <CaretLeft size={16} weight="bold" aria-hidden />
                </button>
                <button
                  type="button"
                  aria-label={`Vai a ${monthName(shiftPeriod(period, 1))}`}
                  disabled={period >= range.to}
                  onClick={() => setPeriod(shiftPeriod(period, 1))}
                  className={arrow}
                >
                  <CaretRight size={16} weight="bold" aria-hidden />
                </button>
              </div>
            </div>
            {picked ? (
              <PostPlaces a={postAccountsOf(picked)} onConnect={() => setConnecting(picked.client.id)} />
            ) : null}
            {todo && month ? (
              <ul className="border-t border-line p-4">
                <TodoRow t={todo} month={month} acts={acts.actsFor(month)} main compact />
              </ul>
            ) : null}
            <div className={cn('px-3 pb-3', picked && 'border-t border-line pt-3')}>
              <div className="@min-[45rem]/piani:hidden">
                <PlanCalendar period={period} weeks={weeks} picked={on} onPick={setDay} />
              </div>
              <div className="hidden @min-[45rem]/piani:block">
                <BoardCalendar
                  period={period}
                  weeks={weeks}
                  many={!picked}
                  picked={on}
                  onPick={setDay}
                  onOpen={open}
                />
              </div>
              {mine.length > 0 ? (
                <div className="px-1 pt-2">
                  <BoardLegend tones={new Set(mine.map((e) => stateText(e.item.state).tone))} />
                </div>
              ) : null}
            </div>
            {mine.length === 0 && s ? (
              <EmptyMonth
                s={s}
                month={month}
                manage={false}
                onTab={(t) => router.push(`/clienti/${picked?.client.slug}?scheda=${t}`)}
              />
            ) : null}
          </section>

          {picked ? null : (
            <div className="@min-[45rem]/piani:hidden">
              <PhoneAccounts rows={list} onConnect={setConnecting} />
            </div>
          )}

          {listed.length > 0 ? (
            <section aria-labelledby="uscite-dei-piani" className="panel overflow-hidden">
              <div className="flex items-center justify-between gap-3 px-4 py-2.5">
                <h2 id="uscite-dei-piani" className="text-sm font-semibold first-letter:uppercase">
                  {on ? dayName(on) : next.length > 0 ? 'Prossime uscite' : 'Uscite del mese'}
                </h2>
                {on ? (
                  <Button variant="ghost" size="sm" className="max-md:h-11" onClick={() => setDay(null)}>
                    Tutto il mese
                  </Button>
                ) : next.length > 0 && past.length > 0 ? (
                  <span className="text-xs text-text-dim">
                    {past.length === 1 ? 'Una già passata' : `${past.length} già passate`}
                  </span>
                ) : null}
              </div>
              <ul className="flex flex-col divide-y divide-line border-t border-line">
                {visible.map((e) => (
                  <PlanCard
                    key={e.key}
                    e={e}
                    onOpen={() => open(e)}
                    {...(picked ? {} : { who: e.client.name })}
                  />
                ))}
              </ul>
              {listed.length > visible.length ? (
                <div className="border-t border-line p-3">
                  <Button variant="ghost" className="w-full max-md:h-11" onClick={() => setAll(true)}>
                    {listed.length - visible.length === 1
                      ? 'Vedi un’altra uscita'
                      : `Vedi altre ${listed.length - visible.length} uscite`}
                  </Button>
                </div>
              ) : null}
            </section>
          ) : null}
        </div>
      </div>
      {acts.sheet}
      {workspaceId ? (
        <ConnectSheet
          row={rows.find((r) => r.client.id === connecting) ?? null}
          workspaceId={workspaceId}
          refresh={refresh}
          onClose={() => setConnecting(null)}
        />
      ) : null}
    </div>
  );
}
