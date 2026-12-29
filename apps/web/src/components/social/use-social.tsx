'use client';

import type { SocialMonth, SocialMonthItem } from '@hq/core/browser';
import { useSearchParams } from 'next/navigation';
import { type ReactNode, useMemo, useState } from 'react';
import { useToast } from '@/components/toast';
import { type Query, useDataSource, useQuery } from '@/data/provider';
import type { ClientDetail, SocialMonthsView, SocialStepResult } from '@/data/types';
import { useApp } from '@/lib/app-context';
import { useNow } from '@/lib/hooks';
import { entriesOf, firstTodo, type PlanEntry, periodOf, startPeriod } from '@/lib/piano-cliente';
import { emptyPlan } from '@/lib/piano-clienti';
import { approvedPostsText, freeMonths, type Mate, matesOff } from '@/lib/social-mese';
import { ItemSheet } from './item-sheet';
import type { MonthActs } from './month-view';

export type Can = SocialMonthsView & { off: Mate[]; canTurnOn: boolean };

export interface ClientSocial extends SocialActs {
  q: Query<SocialMonthsView>;
  now: Date;
  /** Il mese che si sta guardando: lo stesso nella colonna del piano e nella sezione Social. */
  period: string;
  setPeriod: (period: string) => void;
  /** Quello che si sa, con chi guarda e chi è spento; null finché non si è letto. */
  can: Can | null;
  entries: PlanEntry[];
  free: ReturnType<typeof freeMonths>;
}

/** Nella colonna del piano c'è un pulsante per chi guarda: qualcosa da decidere, o un mese da far scrivere. */
export function planNeedsYou({ can, period, free }: Pick<ClientSocial, 'can' | 'period' | 'free'>): boolean {
  if (!can) return false;
  const month = can.months.find((m) => m.period === period);
  if (month) return firstTodo(month, can)?.act != null;
  if (can.next?.period === period)
    return (
      emptyPlan(can.next, {
        computerOn: can.computerOn,
        canPrepare: can.canPrepare,
        canEditClient: can.canTurnOn,
      })?.main === true
    );
  return can.canPrepare && free.months.includes(period);
}

const PERIOD = /^\d{4}-(0[1-9]|1[0-2])$/;

export interface SocialActs {
  /** Sole, se è spenta e chi guarda può accenderla. */
  soleOff: Mate[];
  busy: string | null;
  start: (period: string, mates?: readonly Mate[]) => Promise<boolean>;
  actsFor: (month: SocialMonth) => MonthActs;
  openItem: (month: SocialMonth, item: SocialMonthItem) => void;
  /** Il foglio dell'uscita aperta: si mette una volta sola nella pagina. */
  sheet: ReactNode;
}

/** Ciò che si può fare sul social di un cliente, qualunque pagina lo mostri: la sua scheda o «Piani» (588). */
export function useSocialActs({
  clientId,
  who,
  can,
  refresh,
  refreshAgents,
  onStarted,
}: {
  clientId: string | null;
  /** Il nome da mettere nel foglio dell'uscita, dove si vedono più clienti insieme. */
  who?: string | undefined;
  can: Can | null;
  /** Rilegge i mesi. */
  refresh: () => Promise<unknown>;
  /** Rilegge chi è acceso, se sta da un'altra parte. */
  refreshAgents?: () => Promise<unknown>;
  onStarted?: (period: string) => void;
}): SocialActs {
  const { workspaceId } = useApp();
  const ws = workspaceId as string;
  const client = clientId as string;
  const ds = useDataSource();
  const toast = useToast();
  const [busy, setBusy] = useState<string | null>(null);
  const [open, setOpen] = useState<{ period: string; ref: string } | null>(null);
  // il piano lo scrive Sole: se chi guarda può accenderla, la accende da qui
  const soleOff = can?.canTurnOn ? can.off.filter((m) => m.slug === 'wanda-maximoff') : [];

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
    await refresh();
    setBusy(null);
    return ok;
  }
  /** Chi è spento si accende con lo stesso pulsante che lo fa lavorare. */
  const turnOn = async (mates: readonly Mate[]) => {
    for (const m of mates) await ds.setClientAgent(ws, client, m.slug, true);
    if (mates.length > 0) await refreshAgents?.();
  };
  const start = (period: string, mates: readonly Mate[] = soleOff) =>
    run('write', async () => {
      await turnOn(mates);
      const r = await ds.startSocialPlan(ws, client, period);
      if (r.ok) onStarted?.(period);
      return r;
    });
  /** Uno alla volta: se uno non passa gli altri vanno avanti, e il motivo si legge alla fine. */
  const approve = (key: string, ids: readonly string[]) =>
    run(key, async () => {
      const failed: string[] = [];
      for (const id of ids)
        await ds
          .decideDraft(ws, id, { action: 'approve' })
          .catch((e: unknown) => failed.push(e instanceof Error ? e.message : 'decisione non riuscita.'));
      return approvedPostsText(ids.length - failed.length, failed);
    });
  const actsFor = (month: SocialMonth): MonthActs => {
    const planId = month.planId;
    return {
      busy,
      write: (mates) => void start(month.period, mates),
      approvePlan: (id) =>
        void run('approve_plan', async () => {
          await ds.decideDraft(ws, id, { action: 'approve' });
          return { ok: true, message: 'Piano approvato: adesso mostralo al cliente.' };
        }),
      answer: (a) => {
        if (planId) void run('client', () => ds.recordClientDecision(ws, planId, a));
      },
      resume: (mates) => {
        if (!planId) return;
        void run('resume', async () => {
          await turnOn(mates);
          return ds.prepareSocialMonth(ws, planId);
        });
      },
      approvePosts: (ids) => void approve('post_ok', ids),
      confirmOut: (ids) => {
        if (planId) void run('unchecked', () => ds.confirmSocialPosts(ws, planId, ids, true));
      },
      openItem: (ref) => setOpen({ period: month.period, ref }),
    };
  };

  const month = open ? can?.months.find((m) => m.period === open.period) : undefined;
  const planId = month?.planId ?? null;
  // il mese resta quello anche mentre il foglio si chiude: `ItemSheet` tiene l'ultima uscita
  const [last, setLast] = useState(month);
  if (month && month !== last) setLast(month);
  const shown = month ?? last;
  const sheet =
    can && shown ? (
      <ItemSheet
        // due clienti possono avere la stessa uscita alla stessa ora: ciò che si stava scrivendo non passa all'altro
        key={client}
        who={who}
        item={month?.items.find((i) => i.ref === open?.ref) ?? null}
        month={shown}
        can={can}
        accounts={can.accounts}
        busy={busy === 'item' ? 'approve' : busy === 'change' || busy === 'confirm' ? busy : null}
        onClose={() => setOpen(null)}
        onApprove={(ids) => void approve('item', ids).then((ok) => ok && setOpen(null))}
        onChange={(c) => {
          if (planId && open) void run('change', () => ds.changeSocialPost(ws, planId, open.ref, c));
        }}
        onConfirm={(ids, out) => {
          if (planId) void run('confirm', () => ds.confirmSocialPosts(ws, planId, ids, out));
        }}
        loadFiles={() => ds.listSocialFiles(ws, client)}
      />
    ) : null;

  return {
    soleOff,
    busy,
    start,
    actsFor,
    openItem: (m, i) => setOpen({ period: m.period, ref: i.ref }),
    sheet,
  };
}

/**
 * Il social di un cliente e tutto ciò che ci si può fare. La pagina lo legge una volta e lo dà sia alla colonna del
 * piano editoriale (decisione 584) sia alla sezione Social (564, 566): stesso mese, stessi pulsanti, stesso foglio.
 */
export function useSocial(d: ClientDetail, refresh: () => Promise<boolean>): ClientSocial {
  const { workspaceId } = useApp();
  const now = useNow();
  const asked = useSearchParams().get('mese');
  const clientId = d.client.id;
  const q = useQuery(
    workspaceId,
    ['agents', 'drafts', 'runs', 'clients'],
    (x) => x.getSocialMonths(workspaceId as string, clientId),
    [workspaceId, clientId],
  );
  const v = q.data;
  const [picked, setPicked] = useState<string | null>(asked && PERIOD.test(asked) ? asked : null);
  const entries = useMemo(() => entriesOf(v?.months ?? []), [v]);
  const can = v ? { ...v, off: matesOff(d.agents), canTurnOn: d.canToggle } : null;
  const acts = useSocialActs({
    clientId,
    can,
    refresh: q.refresh,
    refreshAgents: refresh,
    onStarted: setPicked,
  });
  return {
    q,
    now,
    period: picked ?? (can ? startPeriod(can, entries, now) : periodOf(now)),
    setPeriod: setPicked,
    can,
    entries,
    free: freeMonths(v?.months ?? [], now),
    ...acts,
  };
}
