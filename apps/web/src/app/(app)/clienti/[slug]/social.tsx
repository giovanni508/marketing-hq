'use client';

import type { SocialMonth } from '@hq/core/browser';
import { cn, Panel, PanelHeader, Skeleton } from '@hq/ui';
import { Boundary } from '@/components/common';
import { MonthView } from '@/components/social/month-view';
import { NewMonth } from '@/components/social/new-month';
import type { ClientSocial } from '@/components/social/use-social';
import { SocialAccounts } from '@/components/social-accounts';
import type { ClientDetail } from '@/data/types';
import { canDetectAccounts } from '@/lib/account-discovery';
import { useApp } from '@/lib/app-context';
import { monthName, openMonth } from '@/lib/social-mese';
import { Disclosure } from '../_ui';

/** Il social del cliente, un mese per volta (decisioni 564 e 566). Il mese è lo stesso della colonna del piano. */
export function Social({
  d,
  s,
  refresh,
}: {
  d: ClientDetail;
  s: ClientSocial;
  refresh: () => Promise<boolean>;
}) {
  const { workspaceId, role } = useApp();
  if (!workspaceId) return null;
  return (
    <Boundary q={s.q} errorTitle="Non riesco a leggere il social" skeleton={<SocialSkeleton />}>
      {() => (
        <div className="grid grid-cols-1 items-start gap-4 @4xl:grid-cols-[minmax(0,1fr)_20rem]">
          <Months d={d} s={s} />
          <Panel>
            <PanelHeader title="Dove escono i post" />
            <div className="p-4">
              <SocialAccounts
                workspaceId={workspaceId}
                clientId={d.client.id}
                accounts={d.accounts}
                canManage={canDetectAccounts(role) && d.canToggle}
                onChange={() => {
                  void refresh();
                  void s.q.refresh();
                }}
              />
            </div>
          </Panel>
        </div>
      )}
    </Boundary>
  );
}

function SocialSkeleton() {
  return (
    <div className="grid grid-cols-1 gap-4 @4xl:grid-cols-[minmax(0,1fr)_20rem]">
      <div className="flex flex-col gap-4">
        <Skeleton className="h-44" />
        <Skeleton className="h-96" />
      </div>
      <Skeleton className="h-40" />
    </div>
  );
}

function Months({ d, s }: { d: ClientDetail; s: ClientSocial }) {
  const { can, free, soleOff } = s;
  if (!can) return null;
  const month = openMonth(can, s.period, s.now);
  const show = (period: string) => {
    s.setPeriod(period);
    window.history.replaceState(null, '', `/clienti/${d.client.slug}?scheda=social&mese=${period}`);
  };
  const start = (period: string) => void s.start(period).then((ok) => ok && show(period));

  if (!month)
    return (
      <Panel>
        <div className="flex flex-col items-start gap-4 p-4 @xl:p-6">
          <div>
            <h2 className="font-display text-xl leading-tight">Il primo mese di social</h2>
            <p className="mt-2 max-w-[62ch] text-sm leading-relaxed text-text-dim">
              Sole scrive il piano: date, temi e testi. Tu lo approvi e lo mostri al cliente. Con il suo sì
              nascono immagini, reel e post, e dopo il tuo ultimo ok escono da soli.
            </p>
          </div>
          {can.next?.state === 'unknown' ? (
            <p className="max-w-[62ch] text-sm leading-relaxed text-text">
              Di questo cliente HQ sa solo il nome: un piano scritto adesso andrebbe bene per chiunque. Prima
              aggiungi il sito, il settore o due righe su cosa fa, poi Sole lo scrive da sola.
            </p>
          ) : null}
          {can.canPrepare ? (
            <NewMonth
              free={free}
              off={soleOff}
              busy={s.busy !== null}
              onStart={start}
              main={can.next?.state !== 'unknown' && can.next?.state !== 'soon'}
            />
          ) : (
            <p className="text-sm text-text-dim">Lo fa partire chi segue questo cliente.</p>
          )}
        </div>
      </Panel>
    );

  return (
    <div className="flex min-w-0 flex-col gap-4">
      {can.months.length > 1 ? <MonthPicker months={can.months} open={month.period} onPick={show} /> : null}
      <MonthView key={month.period} month={month} can={can} acts={s.actsFor(month)} />
      {can.canPrepare && free.months.length > 0 ? (
        <Disclosure summary="Prepara un altro mese">
          <NewMonth free={free} off={soleOff} busy={s.busy !== null} onStart={start} />
        </Disclosure>
      ) : null}
    </div>
  );
}

function MonthPicker({
  months,
  open,
  onPick,
}: {
  months: readonly SocialMonth[];
  open: string;
  onPick: (period: string) => void;
}) {
  return (
    <fieldset className="flex flex-wrap gap-1.5">
      <legend className="sr-only">Mese</legend>
      {months.map((m) => (
        <button
          key={m.period}
          type="button"
          aria-pressed={m.period === open}
          onClick={() => onPick(m.period)}
          className={cn(
            'h-9 rounded-ctl border px-3.5 text-sm font-medium transition-colors first-letter:uppercase max-md:h-11',
            m.period === open
              ? 'border-line-strong bg-surface-3 text-text'
              : 'border-line text-text-dim hover:border-line-strong hover:text-text',
          )}
        >
          {monthName(m.period)}
        </button>
      ))}
    </fieldset>
  );
}
