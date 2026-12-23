'use client';

import { Button, cn, Details, Sheet } from '@hq/ui';
import {
  Check,
  ClockCounterClockwise,
  Folder,
  type Icon,
  Info,
  PaperPlaneTilt,
  Sparkle,
  User,
  Warning,
  X,
} from '@phosphor-icons/react';
import Link from 'next/link';
import { useState } from 'react';
import { useDataSource, useQuery } from '@/data/provider';
import { useApp } from '@/lib/app-context';
import { byDay, type HistoryItem, type HistoryKind, type HistoryPage, hourOf } from '@/lib/cronologia';
import { useNow } from '@/lib/hooks';
import { useToast } from './toast';
import { WorkOrb } from './work-orb';

const ICON: Record<HistoryKind, { icon: Icon; className: string }> = {
  fatto: { icon: Sparkle, className: 'text-live' },
  ok: { icon: Check, className: 'text-ok' },
  no: { icon: X, className: 'text-text-faint' },
  uscito: { icon: PaperPlaneTilt, className: 'text-live' },
  errore: { icon: Warning, className: 'text-bad' },
  cliente: { icon: User, className: 'text-text-dim' },
  file: { icon: Folder, className: 'text-text-dim' },
  altro: { icon: Info, className: 'text-text-dim' },
};

/** Computer: l'orologio nella barra in alto apre le cose fatte, dalla più recente (decisione 581). */
export function HistoryMenu() {
  const [open, setOpen] = useState(false);
  return (
    <Details
      align="end"
      label="Cronologia delle cose fatte"
      open={open}
      onOpenChange={setOpen}
      className="flex w-[350px] flex-col p-0"
      trigger={
        <button
          type="button"
          className="grid h-10 w-10 shrink-0 place-items-center rounded-ctl text-text-dim transition-colors hover:bg-surface-3/60 hover:text-text aria-expanded:text-text"
        >
          <ClockCounterClockwise size={20} aria-hidden />
        </button>
      }
    >
      <History onGo={() => setOpen(false)} className="max-h-[min(62dvh,560px)] px-2 pb-2" />
    </Details>
  );
}

/** Telefono: una riga nel foglio «Altro», che apre la cronologia in un foglio suo. */
export function HistorySheetRow({ onOpen }: { onOpen: () => void }) {
  return (
    <button
      type="button"
      onClick={onOpen}
      className="flex w-full shrink-0 items-center gap-3 rounded-ctl border border-line bg-surface-2/70 px-3.5 py-3 text-left"
    >
      <ClockCounterClockwise size={22} aria-hidden className="shrink-0 text-text-dim" />
      <span className="min-w-0 flex-1 leading-tight">
        <span className="block text-sm font-semibold">Cronologia</span>
        <span className="block text-xs text-text-dim">Le cose fatte, dalla più recente</span>
      </span>
    </button>
  );
}

export function HistorySheet({ open, onOpenChange }: { open: boolean; onOpenChange: (v: boolean) => void }) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange} title="Cronologia" side="bottom">
      <History onGo={() => onOpenChange(false)} inSheet />
    </Sheet>
  );
}

function History({ onGo, className, inSheet }: { onGo: () => void; className?: string; inSheet?: boolean }) {
  const ds = useDataSource();
  const toast = useToast();
  const now = useNow();
  const { workspaceId, clientId } = useApp();
  const clients = useQuery(workspaceId, ['clients'], (d) => d.listClients(workspaceId as string), [
    workspaceId,
  ]);
  const clientName = clients.data?.find((c) => c.client.id === clientId)?.client.name ?? null;
  const q = useQuery(workspaceId, ['activity'], (d) => d.listHistory(workspaceId as string, { clientId }), [
    workspaceId,
    clientId,
  ]);
  // le pagine più vecchie si attaccano sotto; cambiando cliente si riparte da capo
  const scope = `${workspaceId}|${clientId}`;
  const [older, setOlder] = useState<{
    scope: string;
    items: HistoryItem[];
    next: HistoryPage['next'];
  } | null>(null);
  const [busy, setBusy] = useState(false);
  const mine = older?.scope === scope ? older : null;
  const first = q.data?.items ?? [];
  const ids = new Set(first.map((i) => i.id));
  const items = [...first, ...(mine?.items.filter((i) => !ids.has(i.id)) ?? [])];
  const next = mine ? mine.next : (q.data?.next ?? null);

  async function more() {
    if (!workspaceId || !next) return;
    setBusy(true);
    try {
      const page = await ds.listHistory(workspaceId, { clientId, before: next });
      // ciò che era in vista resta in vista, anche se nel frattempo la prima pagina è andata avanti
      setOlder({ scope, items: [...items, ...page.items], next: page.next });
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Non riesco a leggere la cronologia.', 'error');
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <div className={cn('shrink-0', inSheet ? 'pb-1' : 'px-4 pb-2 pt-3.5')}>
        {inSheet ? null : <h2 className="font-semibold">Cronologia</h2>}
        <p className="text-xs text-text-dim [overflow-wrap:anywhere]">
          {clientName ? `Le cose fatte per ${clientName}` : 'Le cose fatte in agenzia'}
        </p>
      </div>
      <div className={cn('min-h-0 overflow-y-auto overscroll-contain', className)}>
        {q.error && !q.data ? (
          <p role="alert" className="px-2 py-3 text-sm text-bad-text">
            Non riesco a leggere la cronologia.{' '}
            <button type="button" onClick={q.reload} className="font-semibold underline underline-offset-4">
              Riprova
            </button>
          </p>
        ) : !q.data ? (
          <p role="status" className="flex items-center gap-2 px-2 py-4 text-sm text-text-dim">
            <WorkOrb /> Leggo la cronologia…
          </p>
        ) : items.length === 0 ? (
          <p className="px-2 py-3 text-sm text-text-dim">
            {next
              ? 'Di recente niente di fatto: prova a guardare più indietro.'
              : 'Ancora niente. Quando un agente consegna o tu approvi qualcosa, lo trovi qui.'}
          </p>
        ) : (
          <HistoryDays items={items} now={now} showClient={!clientId} onGo={onGo} />
        )}
        {q.data && next ? (
          <Button
            size="sm"
            variant="ghost"
            disabled={busy}
            onClick={more}
            className="mt-1 w-full max-md:h-11"
          >
            {busy ? <WorkOrb /> : null}
            {busy ? 'Leggo…' : 'Vedi prima'}
          </Button>
        ) : null}
      </div>
    </>
  );
}

/** Il disegno delle righe (puro: si prova senza server). */
export function HistoryDays({
  items,
  now,
  showClient,
  onGo,
}: {
  items: readonly HistoryItem[];
  now: Date;
  showClient: boolean;
  onGo?: () => void;
}) {
  return byDay(items, now).map((d) => (
    <section key={d.day} aria-label={d.label}>
      <h3 className="sticky top-0 z-10 bg-surface-2 px-2 pb-1 pt-2 text-xs font-semibold text-text-dim">
        {d.label}
      </h3>
      <ol>
        {d.items.map((i) => {
          const { icon: RowIcon, className } = ICON[i.kind];
          const row = (
            <>
              <RowIcon size={15} weight="bold" aria-hidden className={cn('mt-0.5 shrink-0', className)} />
              <span className="min-w-0 flex-1">
                <span className="line-clamp-3 [overflow-wrap:anywhere]">{i.text}</span>
                {showClient && i.clientName && !i.text.includes(i.clientName) ? (
                  <span className="block truncate text-xs text-text-dim">{i.clientName}</span>
                ) : null}
              </span>
              <time dateTime={i.at} className="num shrink-0 text-xs text-text-dim">
                {hourOf(i.at)}
              </time>
            </>
          );
          const box =
            'flex gap-2.5 rounded-ctl px-2 py-2 text-[13px] leading-snug max-md:min-h-11 max-md:text-sm';
          return (
            <li key={i.id}>
              {i.href ? (
                <Link
                  href={i.href}
                  {...(onGo ? { onClick: onGo } : {})}
                  className={cn(box, 'transition-colors hover:bg-surface-3/70')}
                >
                  {row}
                </Link>
              ) : (
                <div className={box}>{row}</div>
              )}
            </li>
          );
        })}
      </ol>
    </section>
  ));
}
