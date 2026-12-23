'use client';

import type { SocialMonth } from '@hq/core/browser';
import { Button, cn, Field, Panel, PanelHeader, Select, Skeleton } from '@hq/ui';
import { useSearchParams } from 'next/navigation';
import { useState } from 'react';
import { Boundary } from '@/components/common';
import { ItemSheet } from '@/components/social/item-sheet';
import { type MonthActs, MonthView } from '@/components/social/month-view';
import { SocialAccounts } from '@/components/social-accounts';
import { useToast } from '@/components/toast';
import { useDataSource, useQuery } from '@/data/provider';
import type { ClientDetail, SocialMonthsView, SocialStepResult } from '@/data/types';
import { canDetectAccounts } from '@/lib/account-discovery';
import { useApp } from '@/lib/app-context';
import { useNow } from '@/lib/hooks';
import {
  approvedPostsText,
  freeMonths,
  type Mate,
  matesOff,
  monthName,
  openMonth,
  turnOnLabel,
} from '@/lib/social-mese';
import { Disclosure } from '../_ui';

/** Il social del cliente, un mese per volta (decisioni 564 e 566). */
export function Social({ d, refresh }: { d: ClientDetail; refresh: () => Promise<boolean> }) {
  const { workspaceId, role } = useApp();
  const q = useQuery(
    workspaceId,
    ['agents', 'drafts', 'runs', 'clients'],
    (ds) => ds.getSocialMonths(workspaceId as string, d.client.id),
    [workspaceId, d.client.id],
  );
  if (!workspaceId) return null;
  return (
    <Boundary q={q} errorTitle="Non riesco a leggere il social" skeleton={<SocialSkeleton />}>
      {(v) => (
        <div className="grid grid-cols-1 items-start gap-4 @4xl:grid-cols-[minmax(0,1fr)_20rem]">
          <Months d={d} v={v} workspaceId={workspaceId} refresh={refresh} reread={q.refresh} />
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
                  void q.refresh();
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

function Months({
  d,
  v,
  workspaceId,
  refresh,
  reread,
}: {
  d: ClientDetail;
  v: SocialMonthsView;
  workspaceId: string;
  refresh: () => Promise<boolean>;
  reread: () => Promise<boolean>;
}) {
  const ds = useDataSource();
  const toast = useToast();
  const now = useNow();
  const asked = useSearchParams().get('mese');
  const [busy, setBusy] = useState<string | null>(null);
  const [ref, setRef] = useState<string | null>(null);
  const can = { ...v, off: matesOff(d.agents), canTurnOn: d.canToggle };
  const month = openMonth(can, asked, now);
  const free = freeMonths(v.months, now);
  const show = (period: string) =>
    window.history.replaceState(null, '', `/clienti/${d.client.slug}?scheda=social&mese=${period}`);

  /** Una cosa per volta: si dice com'è andata, e la pagina si rilegge comunque. */
  async function run(key: string, act: () => Promise<SocialStepResult>): Promise<boolean> {
    setBusy(key);
    let ok = false;
    try {
      const r = await act();
      ok = r.ok;
      toast(r.message, r.ok ? 'ok' : 'error');
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Non è andata: riprova.', 'error');
    }
    await reread();
    setBusy(null);
    return ok;
  }
  /** Chi è spento si accende con lo stesso pulsante che lo fa lavorare. */
  const turnOn = async (mates: readonly Mate[]) => {
    for (const m of mates) await ds.setClientAgent(workspaceId, d.client.id, m.slug, true);
    if (mates.length > 0) await refresh();
  };
  // il piano lo scrive Sole: se chi guarda può accenderla, la accende da qui
  const soleOff = d.canToggle ? can.off.filter((m) => m.slug === 'wanda-maximoff') : [];
  const start = (period: string, mates: readonly Mate[] = soleOff) =>
    run('write', async () => {
      await turnOn(mates);
      const r = await ds.startSocialPlan(workspaceId, d.client.id, period);
      if (r.ok) show(period);
      return r;
    });
  /** Uno alla volta: se uno non passa gli altri vanno avanti, e il motivo si legge alla fine. */
  const approve = (key: string, ids: readonly string[]) =>
    run(key, async () => {
      const failed: string[] = [];
      for (const id of ids)
        await ds
          .decideDraft(workspaceId, id, { action: 'approve' })
          .catch((e: unknown) => failed.push(e instanceof Error ? e.message : 'decisione non riuscita.'));
      return approvedPostsText(ids.length - failed.length, failed);
    });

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
          {v.canPrepare ? (
            <NewMonth free={free} off={soleOff} busy={busy !== null} onStart={(p) => void start(p)} main />
          ) : (
            <p className="text-sm text-text-dim">Lo fa partire chi segue questo cliente.</p>
          )}
        </div>
      </Panel>
    );

  const planId = month.planId;
  const acts: MonthActs = {
    busy,
    write: (mates) => void start(month.period, mates),
    approvePlan: (id) =>
      void run('approve_plan', async () => {
        await ds.decideDraft(workspaceId, id, { action: 'approve' });
        return { ok: true, message: 'Piano approvato: adesso mostralo al cliente.' };
      }),
    answer: (a) => {
      if (planId) void run('client', () => ds.recordClientDecision(workspaceId, planId, a));
    },
    resume: (mates) => {
      if (!planId) return;
      void run('resume', async () => {
        await turnOn(mates);
        return ds.prepareSocialMonth(workspaceId, planId);
      });
    },
    approvePosts: (ids) => void approve('post_ok', ids),
    confirmOut: (ids) => {
      if (planId) void run('unchecked', () => ds.confirmSocialPosts(workspaceId, planId, ids, true));
    },
    openItem: setRef,
  };
  return (
    <div className="flex min-w-0 flex-col gap-4">
      {v.months.length > 1 ? <MonthPicker months={v.months} open={month.period} onPick={show} /> : null}
      <MonthView key={month.period} month={month} can={can} acts={acts} />
      {v.canPrepare && free.months.length > 0 ? (
        <Disclosure summary="Prepara un altro mese">
          <NewMonth free={free} off={soleOff} busy={busy !== null} onStart={(p) => void start(p)} />
        </Disclosure>
      ) : null}
      <ItemSheet
        item={month.items.find((i) => i.ref === ref) ?? null}
        month={month}
        can={v}
        busy={busy === 'item' ? 'approve' : busy === 'change' || busy === 'confirm' ? busy : null}
        onClose={() => setRef(null)}
        onApprove={(ids) => void approve('item', ids).then((ok) => ok && setRef(null))}
        onChange={(c) => {
          if (planId && ref) void run('change', () => ds.changeSocialPost(workspaceId, planId, ref, c));
        }}
        onConfirm={(ids, out) => {
          if (planId) void run('confirm', () => ds.confirmSocialPosts(workspaceId, planId, ids, out));
        }}
        loadFiles={() => ds.listSocialFiles(workspaceId, d.client.id)}
      />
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

function NewMonth({
  free,
  off,
  busy,
  onStart,
  main = false,
}: {
  free: ReturnType<typeof freeMonths>;
  /** Sole, se è spenta: si accende con lo stesso pulsante. */
  off: readonly Mate[];
  busy: boolean;
  onStart: (period: string) => void;
  /** È l'unica cosa da fare nella pagina. */
  main?: boolean;
}) {
  const [period, setPeriod] = useState('');
  const chosen = free.months.includes(period) ? period : free.suggested;
  return (
    <form
      className="flex w-full flex-wrap items-end gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        onStart(chosen);
      }}
    >
      <div className="w-52 max-md:w-full">
        <Field label="Mese">
          {({ id }) => (
            <Select
              id={id}
              value={chosen}
              onChange={(e) => setPeriod(e.target.value)}
              className="max-md:h-11 max-md:text-base"
            >
              {free.months.map((m) => (
                <option key={m} value={m}>
                  {monthName(m)}
                </option>
              ))}
            </Select>
          )}
        </Field>
      </div>
      <Button
        type="submit"
        variant={main ? 'primary' : 'secondary'}
        className="max-md:h-11 max-md:w-full"
        busy={busy}
      >
        {off.length > 0 ? turnOnLabel(off, 'falle scrivere il piano') : 'Fai scrivere il piano'}
      </Button>
    </form>
  );
}
