'use client';

import { Button, cn, EmptyState, Skeleton, Tabs } from '@hq/ui';
import { CheckSquare, Trash } from '@phosphor-icons/react';
import { useSearchParams } from 'next/navigation';
import { type KeyboardEvent, useEffect, useMemo, useRef, useState } from 'react';
import { Boundary, SkeletonRows } from '@/components/common';
import { BulkDeleteBar, DeleteAllPanel, useDeleteDrafts } from '@/components/elimina';
import { SocialReplies } from '@/components/social/replies';
import { useToast } from '@/components/toast';
import { useDataSource, useQuery } from '@/data/provider';
import type { DraftView, Id } from '@/data/types';
import { useApp } from '@/lib/app-context';
import { clearDecidedSaved } from '@/lib/draft-saved';
import type { DraftFilter } from '@/lib/elimina';
import { useRoomFor } from '@/lib/hooks';
import { usePaneAddress } from '@/lib/use-pane-address';
import { DraftDetail } from './detail';
import {
  approveOutcomeText,
  bulkBlock,
  confirmApproveText,
  type DraftTab,
  draftsOf,
  isInTab,
  nextAfter,
  tabOf,
  waitsForMe,
} from './logic';
import { DraftRow } from './row';

const PATH = '/approvazioni';
const EMPTY: Record<DraftTab, [title: string, description: string]> = {
  attesa: [
    'Niente in attesa',
    'Gli agenti non hanno consegne che aspettano te. Quando ne arriva una la trovi qui e nella Caverna: niente parte senza il tuo ok.',
  ],
  fare: [
    'Niente da fare',
    'Qui arrivano le consegne approvate che aspettano ancora te: da fare a mano, da riprovare o da controllare.',
  ],
  decise: ['Niente da mostrare', 'Non ci sono ancora decisioni in questa vista.'],
  tutte: ['Niente da mostrare', 'Non ci sono ancora consegne in questa vista.'],
};
const address = (id: Id | null) => (id ? `${PATH}?bozza=${encodeURIComponent(id)}` : PATH);

/**
 * Approvazioni. Con lo spazio per due colonne l'elenco e la bozza stanno affiancati e scorrono ognuno per conto suo;
 * se no prima l'elenco, poi la bozza. La bozza aperta è nell'indirizzo (`?bozza=`): i collegamenti dalla chat la
 * aprono anche se si è già qui, e sul telefono «indietro» torna all'elenco.
 */
export function ApprovalsView() {
  const { workspaceId, session, role, clientId } = useApp();
  const ds = useDataSource();
  const toast = useToast();
  const q = useQuery(workspaceId, ['drafts', 'presence'], (d) => d.listDrafts(workspaceId as string), [
    workspaceId,
  ]);
  // i piani dei social mostrati al cliente: non sono bozze, ma aspettano una persona (decisione 568)
  const replies = useQuery(
    workspaceId,
    ['agents', 'clients'],
    (d) => d.listSocialReplies(workspaceId as string),
    [workspaceId],
  );
  const sel = useSearchParams().get('bozza');
  const [tab, setTab] = useState<DraftTab>('attesa');
  // con un cliente scelto in alto si vedono le sue; le altre si aprono con un tocco
  const [everyone, setEveryone] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const wide = useRoomFor(box, 700);

  const [selecting, setSelecting] = useState(false);
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [ask, setAsk] = useState<null | 'approve' | 'delete'>(null);
  const [progress, setProgress] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);
  const [allFilter, setAllFilter] = useState<DraftFilter>({ clientId: '', agentSlug: '' });
  const [confirmAll, setConfirmAll] = useState(false);
  const del = useDeleteDrafts(workspaceId);

  const all = useMemo(() => q.data ?? [], [q.data]);
  const { list, elsewhere } = useMemo(
    () => draftsOf(all, tab, everyone ? null : clientId),
    [all, tab, everyone, clientId],
  );
  const asked = sel ? (all.find((v) => v.draft.id === sel) ?? null) : null;
  // in selezione, senza due colonne, resta l'elenco
  const current = wide ? (asked ?? list[0] ?? null) : selecting ? null : asked;
  const at = current ? list.findIndex((v) => v.draft.id === current.draft.id) : -1;
  const pendingCount = all.filter((v) => v.draft.status === 'pending').length;
  const toAnswer = (replies.data ?? []).filter((r) => everyone || !clientId || r.client.id === clientId);
  const handCount = all.filter(waitsForMe).length + (replies.data?.length ?? 0);

  // una bozza decisa (da me o da altri) non ha più bisogno della copia locale della modifica
  const userId = session?.userId ?? null;
  useEffect(() => {
    if (userId && q.data)
      clearDecidedSaved(
        userId,
        q.data.map((v) => v.draft),
      );
  }, [userId, q.data]);

  // la bozza chiesta dall'indirizzo si mostra nella scheda giusta. Solo quando cambia la richiesta: se poi viene
  // decisa resta dov'è, e la prossima la sceglie chi ha deciso
  const aligned = useRef<string | null>(null);
  useEffect(() => {
    if (!sel) {
      aligned.current = null;
      return;
    }
    if (!asked || aligned.current === sel) return;
    aligned.current = sel;
    if (!isInTab(asked, tab)) setTab(tabOf(asked));
    if (clientId && asked.draft.clientId !== clientId) setEveryone(true);
  }, [sel, asked, tab, clientId]);

  const open = usePaneAddress({ box, wide, opened: sel, address });
  const alone = wide === false && current != null;

  // due colonne: la riga aperta resta sempre visibile nell'elenco
  const rows = useRef<HTMLUListElement>(null);
  const currentId = current?.draft.id ?? null;
  useEffect(() => {
    if (!wide || !currentId) return;
    rows.current
      ?.querySelector(`[data-id="${CSS.escape(currentId)}"]`)
      ?.scrollIntoView({ block: 'nearest', behavior: 'instant' });
  }, [wide, currentId]);

  function move(step: 1 | -1, focus = false) {
    const next = list[at + step];
    if (at < 0 || !next) return;
    open(next.draft.id);
    if (focus)
      rows.current
        ?.querySelector<HTMLElement>(`[data-id="${CSS.escape(next.draft.id)}"]`)
        ?.focus({ preventScroll: true });
  }
  function onRowsKey(e: KeyboardEvent) {
    if (selecting || !wide || (e.key !== 'ArrowDown' && e.key !== 'ArrowUp')) return;
    e.preventDefault();
    move(e.key === 'ArrowDown' ? 1 : -1, true);
  }

  // ---- selezione: approvare o eliminare più bozze (decisioni 470-471 e 521) ----
  const canDeleteSome = role === 'capo' || role === 'manager';
  const canPick = (v: DraftView) => (canDeleteSome && v.canDelete) || bulkBlock(v) == null;
  const pickable = list.filter(canPick);
  const chosen = list.filter((v) => picked.has(v.draft.id) && canPick(v));
  const toApprove = chosen.filter((v) => bulkBlock(v) == null);
  const toDelete = chosen.filter((v) => v.canDelete);
  const blocked = chosen.map(bulkBlock).filter((r) => r != null);
  const togglePick = (id: string) => {
    setAsk(null);
    setPicked((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  };
  const stopSelecting = () => {
    setSelecting(false);
    setPicked(new Set());
    setAsk(null);
  };
  async function deleteIds(ids: string[], after: () => void) {
    const ok = await del.run(ids);
    if (ok) {
      if (sel && ids.includes(sel)) open(null);
      after();
    }
  }
  /** Una alla volta: se una non passa le altre vanno avanti e il motivo si legge alla fine. */
  async function approveChosen() {
    if (!workspaceId) return;
    const failed: string[] = [];
    let ok = 0;
    let hand = 0;
    for (const [i, v] of toApprove.entries()) {
      setProgress(toApprove.length === 1 ? 'Approvo…' : `Approvo ${i + 1} di ${toApprove.length}…`);
      try {
        await ds.decideDraft(workspaceId, v.draft.id, { action: 'approve' });
        ok++;
        if (v.executionMode === 'manual') hand++;
      } catch (e) {
        failed.push(`«${v.draft.title}», ${e instanceof Error ? e.message : 'decisione non riuscita.'}`);
      }
    }
    setProgress(null);
    toast(approveOutcomeText(ok, failed, hand), failed.length && !ok ? 'error' : 'ok');
    stopSelecting();
  }

  const clientName = clientId ? (all.find((v) => v.client?.id === clientId)?.client?.name ?? null) : null;
  const tools =
    list.length > 0 && (canDeleteSome || pickable.length > 0) ? (
      <div className="flex flex-wrap items-center gap-1">
        {selecting ? (
          <Button
            size="sm"
            variant="ghost"
            className="max-md:h-11"
            onClick={() => {
              setAsk(null);
              setPicked(
                chosen.length === pickable.length ? new Set() : new Set(pickable.map((v) => v.draft.id)),
              );
            }}
          >
            {chosen.length === pickable.length && pickable.length > 0
              ? 'Togli tutte'
              : `Scegli tutte (${pickable.length})`}
          </Button>
        ) : (
          <>
            <Button
              size="sm"
              variant="ghost"
              className="max-md:h-11"
              onClick={() => {
                setSelecting(true);
                setShowAll(false);
              }}
            >
              <CheckSquare size={16} aria-hidden /> Seleziona
            </Button>
            {canDeleteSome ? (
              <Button
                size="sm"
                variant="ghost"
                className="max-md:h-11"
                aria-expanded={showAll}
                onClick={() => {
                  setShowAll((x) => !x);
                  setConfirmAll(false);
                }}
              >
                <Trash size={16} aria-hidden /> Elimina tutte…
              </Button>
            ) : null}
          </>
        )}
      </div>
    ) : null;

  const others =
    elsewhere > 0 ? (
      <button
        type="button"
        onClick={() => setEveryone(true)}
        className="w-full rounded-ctl border border-dashed border-line-strong px-3 py-2.5 text-left text-[13px] text-text-dim transition-colors hover:border-signal/60 hover:text-text"
      >
        {elsewhere === 1 ? 'Un’altra è' : `Altre ${elsewhere} sono`} di altri clienti.{' '}
        <span className="font-semibold text-text">Mostra tutte</span>
      </button>
    ) : everyone && clientId ? (
      <button
        type="button"
        onClick={() => setEveryone(false)}
        className="w-full rounded-ctl px-3 py-2 text-left text-[13px] text-text-dim transition-colors hover:text-text"
      >
        Vedi solo {clientName ?? 'il cliente scelto in alto'}
      </button>
    ) : null;

  return (
    <div
      ref={box}
      data-piena={wide ? '' : undefined}
      data-detail={alone ? 'true' : 'false'}
      className={cn('min-w-0', wide && 'flex h-full min-h-0 flex-col')}
    >
      <Boundary
        q={wide == null ? { ...q, data: undefined } : q}
        errorTitle="Non riesco a caricare le approvazioni"
        skeleton={
          wide ? (
            <div className="grid grid-cols-[minmax(250px,34%)_minmax(0,1fr)] gap-5 pt-16">
              <SkeletonRows n={5} h="h-20" />
              <Skeleton className="h-96" />
            </div>
          ) : (
            <SkeletonRows n={4} h="h-24" />
          )
        }
      >
        {() => (
          <Tabs
            label="Filtro approvazioni"
            value={tab}
            bare={alone}
            className={wide ? 'flex min-h-0 flex-1 flex-col' : undefined}
            head={
              <h1 className="font-display text-[1.7rem] leading-[1.08] text-text sm:text-[2rem]">
                Approvazioni
              </h1>
            }
            onValueChange={(v) => {
              setTab(v as DraftTab);
              open(null);
              setPicked(new Set());
              setAsk(null);
              setConfirmAll(false);
            }}
            tabs={[
              { value: 'attesa', label: 'In attesa', count: pendingCount },
              // c'è solo quando serve: approvate, ma con un passo che nessuno strumento può fare
              ...(handCount > 0 || tab === 'fare'
                ? [{ value: 'fare', label: 'Da fare', count: handCount }]
                : []),
              { value: 'decise', label: 'Decise' },
              { value: 'tutte', label: 'Tutte' },
            ]}
          >
            <div
              className={cn(
                wide && 'min-h-0 flex-1',
                wide && current && 'grid grid-cols-[minmax(250px,34%)_minmax(0,1fr)] gap-5',
              )}
            >
              {alone ? null : (
                <section aria-label="Bozze" className={cn('flex min-w-0 flex-col', wide && 'min-h-0')}>
                  {tab === 'fare' ? <SocialReplies list={toAnswer} /> : null}
                  {tools ? <div className="mb-2 shrink-0">{tools}</div> : null}
                  {showAll && canDeleteSome && list.length > 0 ? (
                    <DeleteAllPanel
                      views={list}
                      filter={allFilter}
                      onFilter={(f) => {
                        setAllFilter(f);
                        setConfirmAll(false);
                      }}
                      confirming={confirmAll}
                      busy={del.busy}
                      onAsk={() => setConfirmAll(true)}
                      onCancelConfirm={() => setConfirmAll(false)}
                      onClose={() => {
                        setShowAll(false);
                        setConfirmAll(false);
                      }}
                      onConfirm={() =>
                        void deleteIds(
                          list
                            .filter(
                              (v) =>
                                v.canDelete &&
                                (!allFilter.clientId || v.draft.clientId === allFilter.clientId) &&
                                (!allFilter.agentSlug || v.draft.agentSlug === allFilter.agentSlug),
                            )
                            .map((v) => v.draft.id),
                          () => {
                            setConfirmAll(false);
                            setShowAll(false);
                          },
                        )
                      }
                    />
                  ) : null}
                  {list.length === 0 ? (
                    tab === 'fare' && toAnswer.length > 0 ? null : (
                      <EmptyState title={EMPTY[tab][0]} description={EMPTY[tab][1]} />
                    )
                  ) : (
                    <ul
                      ref={rows}
                      onKeyDown={onRowsKey}
                      aria-label="Elenco delle bozze"
                      className={cn(
                        'flex flex-col gap-1.5',
                        wide && '-mr-2 min-h-0 flex-1 overflow-y-auto pr-2 [scrollbar-width:thin]',
                      )}
                    >
                      {list.map((v) => (
                        <li key={v.draft.id}>
                          {selecting ? (
                            <PickRow
                              v={v}
                              showStatus={tab !== 'attesa'}
                              can={canPick(v)}
                              checked={picked.has(v.draft.id)}
                              onToggle={() => togglePick(v.draft.id)}
                            />
                          ) : (
                            <button
                              type="button"
                              data-id={v.draft.id}
                              onClick={() => open(v.draft.id, 'elenco')}
                              aria-current={currentId === v.draft.id}
                              className="flex w-full items-start gap-3 rounded-card border border-line/60 bg-surface-3/15 p-3 text-left transition-colors hover:bg-surface-3/45 aria-[current=true]:border-line-strong aria-[current=true]:bg-surface-3/80"
                            >
                              <DraftRow v={v} showStatus={tab !== 'attesa'} />
                            </button>
                          )}
                        </li>
                      ))}
                    </ul>
                  )}
                  {others ? <div className="mt-2 shrink-0">{others}</div> : null}
                  {selecting && list.length > 0 ? (
                    <BulkDeleteBar
                      count={chosen.length}
                      confirming={ask === 'delete'}
                      busy={del.busy || progress != null}
                      approve={{
                        count: toApprove.length,
                        text: confirmApproveText(toApprove),
                        note: blocked.length
                          ? `${blocked.length === 1 ? 'Una resta' : `${blocked.length} restano`} fuori dall’approvazione: ${blocked[0]}`
                          : null,
                        confirming: ask === 'approve',
                        progress,
                        onAsk: () => setAsk('approve'),
                        onConfirm: () => void approveChosen(),
                        onCancel: () => setAsk(null),
                      }}
                      onDelete={canDeleteSome ? () => setAsk('delete') : undefined}
                      onCancelConfirm={() => setAsk(null)}
                      onExit={stopSelecting}
                      onConfirm={() =>
                        void deleteIds(
                          toDelete.map((v) => v.draft.id),
                          stopSelecting,
                        )
                      }
                    />
                  ) : null}
                </section>
              )}
              {current ? (
                <DraftDetail
                  key={current.draft.id}
                  v={current}
                  wide={wide === true}
                  position={at >= 0 ? { n: at + 1, of: list.length } : null}
                  onBack={() => open(null)}
                  onMove={(step) => move(step)}
                  onDecided={() => open(nextAfter(list, current.draft.id))}
                  onDeleted={() => open(nextAfter(list, current.draft.id))}
                  onDone={() => {
                    // in «Da fare» una volta fatta esce dall'elenco: si passa alla prossima
                    if (tab === 'fare') open(nextAfter(list, current.draft.id));
                  }}
                  onPlanApproved={() => {
                    setTab('decise');
                    open(current.draft.id);
                  }}
                  onOpenDraft={(id) => open(id)}
                />
              ) : null}
            </div>
          </Tabs>
        )}
      </Boundary>
    </div>
  );
}

/** Riga con la casella, durante la selezione. */
function PickRow({
  v,
  showStatus,
  can,
  checked,
  onToggle,
}: {
  v: DraftView;
  showStatus: boolean;
  can: boolean;
  checked: boolean;
  onToggle: () => void;
}) {
  const why = can ? null : (bulkBlock(v) ?? v.cannotDeleteReason);
  return (
    <label
      className={cn(
        'flex w-full items-start gap-3 rounded-card border border-line/60 bg-surface-3/15 p-3 text-left transition-colors has-[:checked]:border-signal/60 has-[:checked]:bg-surface-3/60 has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-signal',
        can ? 'cursor-pointer hover:bg-surface-3/45' : 'opacity-60',
      )}
    >
      <input
        type="checkbox"
        className="mt-2.5"
        checked={checked && can}
        disabled={!can}
        onChange={onToggle}
        aria-describedby={why ? `no-${v.draft.id}` : undefined}
      />
      <DraftRow v={v} showStatus={showStatus} />
      {why ? (
        <span id={`no-${v.draft.id}`} className="sr-only">
          {why}
        </span>
      ) : null}
    </label>
  );
}
