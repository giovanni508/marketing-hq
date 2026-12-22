'use client';

import { Button, Select } from '@hq/ui';
import { Lock, Stop, ThumbsUp, Trash } from '@phosphor-icons/react';
import { useEffect, useRef, useState } from 'react';
import { passFocus } from '@/components/pass-focus';
import { useToast } from '@/components/toast';
import { WorkOrb } from '@/components/work-orb';
import { useDataSource } from '@/data/provider';
import type { DraftView, Id } from '@/data/types';
import {
  chunk,
  confirmDeleteText,
  confirmStopAllText,
  DRAFT_DELETE_MAX,
  type DraftFilter,
  deleteOutcomeText,
  deleteTargets,
  filterOptions,
  RUN_REMOVE_MAX,
  stopOutcomeText,
} from '@/lib/elimina';

/**
 * Eliminare approvazioni e fermare processi (decisioni 470-476). Pulsanti «danger», sempre con una conferma chiara;
 * al telefono la barra della selezione resta in basso, sopra la navigazione, come in Approvazioni.
 */

/**
 * Conferma in riga: la domanda e due pulsanti. `tone` primary per confermare qualcosa che non cancella. Prende il posto
 * del pulsante premuto: il fuoco passa a «No», e alla fine torna a ciò che riprende quel posto.
 */
export function ConfirmDanger({
  text,
  yesLabel,
  busy,
  tone = 'danger',
  onYes,
  onNo,
}: {
  text: string;
  yesLabel: string;
  busy: boolean;
  tone?: 'danger' | 'primary';
  onYes: () => void;
  onNo: () => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const no = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const parent = box.current?.parentElement;
    const at = parent && box.current ? [...parent.children].indexOf(box.current) : -1;
    passFocus(() => no.current);
    return () =>
      passFocus(() => {
        const back = parent?.children[at];
        return back instanceof HTMLButtonElement ? back : back?.querySelector('button');
      });
  }, []);
  return (
    <div ref={box} role="alertdialog" aria-label={text} className="flex flex-wrap items-center gap-2">
      <p className="min-w-0 flex-1 basis-56 text-sm text-text">{text}</p>
      <span className="flex gap-2">
        <Button variant={tone} size="sm" className="max-md:h-11" onClick={onYes} disabled={busy}>
          {busy ? <WorkOrb /> : null}
          {yesLabel}
        </Button>
        <Button
          ref={no}
          variant="ghost"
          size="sm"
          className="max-md:h-11 max-md:min-w-11"
          onClick={onNo}
          disabled={busy}
        >
          No
        </Button>
      </span>
    </div>
  );
}

/** Approvare insieme le bozze scelte (decisione 521): quante si possono, che cosa succede, quali restano fuori. */
export interface BulkApprove {
  count: number;
  /** La domanda della conferma. */
  text: string;
  /** Perché alcune delle scelte non si approvano insieme alle altre. */
  note: string | null;
  confirming: boolean;
  /** «Approvo 2 di 5…» mentre lavora. */
  progress: string | null;
  onAsk: () => void;
  onConfirm: () => void;
  onCancel: () => void;
}

/** Barra della selezione multipla (sticky in basso): quante, «Approva», «Elimina selezionate», conferma. */
export function BulkDeleteBar({
  count,
  confirming,
  busy,
  approve,
  onDelete,
  onConfirm,
  onCancelConfirm,
  onExit,
}: {
  count: number;
  confirming: boolean;
  busy: boolean;
  approve?: BulkApprove;
  /** Assente: chi guarda non può eliminare. */
  onDelete?: () => void;
  onConfirm: () => void;
  onCancelConfirm: () => void;
  onExit: () => void;
}) {
  return (
    <div
      data-testid="bulk-delete-bar"
      className="sticky bottom-[var(--nav-h)] z-20 mt-3 flex flex-col gap-2 border-t border-line bg-surface-2 px-3 py-2.5 shadow-[0_-14px_28px_-14px_rgb(2_3_14/0.9)] max-md:-mx-4 max-md:rounded-t-[20px] max-md:px-4 md:rounded-card md:border"
    >
      {approve?.progress ? (
        <p role="status" className="flex items-center gap-2 py-1.5 text-sm text-text">
          <WorkOrb /> {approve.progress}
        </p>
      ) : approve?.confirming ? (
        <ConfirmDanger
          text={approve.text}
          yesLabel="Sì, approva"
          tone="primary"
          busy={busy}
          onYes={approve.onConfirm}
          onNo={approve.onCancel}
        />
      ) : confirming ? (
        <ConfirmDanger
          text={confirmDeleteText(count)}
          yesLabel="Sì, elimina"
          busy={busy}
          onYes={onConfirm}
          onNo={onCancelConfirm}
        />
      ) : (
        <>
          <div className="flex items-center justify-between gap-2">
            <p className="min-w-0 text-sm text-text-dim" aria-live="polite">
              {count === 0
                ? approve
                  ? 'Scegli le bozze.'
                  : 'Scegli le bozze da eliminare.'
                : count === 1
                  ? '1 selezionata'
                  : `${count} selezionate`}
            </p>
            <Button variant="ghost" size="sm" className="max-md:h-11" onClick={onExit}>
              Fine
            </Button>
          </div>
          <div className="flex items-center gap-2">
            {approve ? (
              <Button
                variant="primary"
                className="flex-1 max-md:h-11"
                disabled={approve.count === 0}
                onClick={approve.onAsk}
              >
                <ThumbsUp size={16} weight="fill" aria-hidden />
                {approve.count > 1 ? `Approva ${approve.count}` : 'Approva'}
              </Button>
            ) : null}
            {onDelete ? (
              <Button variant="danger" className="max-md:h-11" disabled={count === 0} onClick={onDelete}>
                <Trash size={16} aria-hidden /> {approve ? 'Elimina' : 'Elimina selezionate'}
              </Button>
            ) : null}
          </div>
          {approve?.note ? <p className="text-xs text-text-dim">{approve.note}</p> : null}
        </>
      )}
    </div>
  );
}

/** Pannello «Elimina tutte»: filtro per cliente e agente, quante se ne vanno e quante restano (e perché). */
export function DeleteAllPanel({
  views,
  filter,
  onFilter,
  confirming,
  busy,
  onAsk,
  onConfirm,
  onCancelConfirm,
  onClose,
}: {
  views: readonly DraftView[];
  filter: DraftFilter;
  onFilter: (f: DraftFilter) => void;
  confirming: boolean;
  busy: boolean;
  onAsk: () => void;
  onConfirm: () => void;
  onCancelConfirm: () => void;
  onClose: () => void;
}) {
  const options = filterOptions(views);
  const { targets, blocked } = deleteTargets(views, filter);
  const firstReason = blocked.find((v) => v.cannotDeleteReason)?.cannotDeleteReason ?? null;
  return (
    <section
      aria-label="Elimina tutte"
      data-testid="delete-all"
      className="mb-3 flex flex-col gap-3 rounded-ctl border border-line bg-bad-surface p-3"
    >
      <div className="grid gap-2 sm:grid-cols-2">
        <div>
          <label htmlFor="del-cliente" className="mb-1 block text-xs font-medium text-text-dim">
            Cliente
          </label>
          <Select
            id="del-cliente"
            value={filter.clientId}
            onChange={(e) => onFilter({ ...filter, clientId: e.target.value })}
          >
            <option value="">Tutti i clienti</option>
            {options.clients.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </Select>
        </div>
        <div>
          <label htmlFor="del-agente" className="mb-1 block text-xs font-medium text-text-dim">
            Agente
          </label>
          <Select
            id="del-agente"
            value={filter.agentSlug}
            onChange={(e) => onFilter({ ...filter, agentSlug: e.target.value })}
          >
            <option value="">Tutti gli agenti</option>
            {options.agents.map((a) => (
              <option key={a.slug} value={a.slug}>
                {a.name}
              </option>
            ))}
          </Select>
        </div>
      </div>
      <p className="text-sm">
        {targets.length === 0
          ? 'Nessuna bozza da eliminare con questo filtro.'
          : targets.length === 1
            ? 'Se ne va 1 bozza.'
            : `Se ne vanno ${targets.length} bozze.`}
        {blocked.length ? (
          <span className="block text-xs text-text-dim">
            {blocked.length === 1 ? '1 resta' : `${blocked.length} restano`}
            {firstReason ? `: ${firstReason}` : '.'}
          </span>
        ) : null}
      </p>
      {confirming ? (
        <ConfirmDanger
          text={confirmDeleteText(targets.length)}
          yesLabel="Sì, elimina"
          busy={busy}
          onYes={onConfirm}
          onNo={onCancelConfirm}
        />
      ) : (
        <div className="flex flex-wrap gap-2">
          <Button variant="danger" className="max-md:h-11" disabled={targets.length === 0} onClick={onAsk}>
            <Trash size={16} aria-hidden />
            {targets.length > 1 ? `Elimina ${targets.length} bozze` : 'Elimina'}
          </Button>
          <Button variant="ghost" className="max-md:h-11" onClick={onClose}>
            Chiudi
          </Button>
        </div>
      )}
    </section>
  );
}

/** Elimina bozze a pezzi (il DB ne accetta al massimo 200 per chiamata) e restituisce il testo dell'esito. */
export function useDeleteDrafts(workspaceId: Id | null) {
  const ds = useDataSource();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  async function run(ids: Id[]): Promise<boolean> {
    if (!workspaceId || ids.length === 0) return false;
    setBusy(true);
    try {
      const total = { deleted: 0, skipped: [] as { id: Id; label: string; reason: string }[] };
      for (const part of chunk(ids, DRAFT_DELETE_MAX)) {
        const r = await ds.deleteDrafts(workspaceId, part);
        total.deleted += r.deleted;
        total.skipped.push(...r.skipped);
      }
      toast(deleteOutcomeText(total), total.skipped.length && !total.deleted ? 'error' : 'ok');
      return total.deleted > 0;
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Non sono riuscito a eliminarle.', 'error');
      return false;
    } finally {
      setBusy(false);
    }
  }
  return { busy, run };
}

/** «Ferma tutto» (con conferma): tutte le run attive che posso fermare, o solo quelle di un cliente. */
export function StopAllControl({
  workspaceId,
  count,
  clientId,
  label = 'Ferma tutto',
}: {
  workspaceId: Id | null;
  count: number;
  clientId?: Id | null;
  label?: string;
}) {
  const ds = useDataSource();
  const toast = useToast();
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  if (count === 0) return null;
  async function stopAll() {
    if (!workspaceId) return;
    setBusy(true);
    try {
      const r = await ds.stopAllRuns(workspaceId, { clientId: clientId ?? null });
      toast(stopOutcomeText(r), r.skipped.length && !r.stopped ? 'error' : 'ok');
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Non sono riuscito a fermarle.', 'error');
    } finally {
      setBusy(false);
      setConfirming(false);
    }
  }
  return confirming ? (
    <ConfirmDanger
      text={confirmStopAllText(count)}
      yesLabel="Sì, ferma"
      busy={busy}
      onYes={() => void stopAll()}
      onNo={() => setConfirming(false)}
    />
  ) : (
    <Button
      variant="danger"
      size="sm"
      className="max-md:h-11"
      onClick={() => setConfirming(true)}
      data-testid="stop-all"
    >
      <Stop size={14} weight="fill" aria-hidden /> {label} ({count})
    </Button>
  );
}

/** «Ferma» di una sola run (Live, scheda cliente), con conferma. */
export function StopOneControl({
  workspaceId,
  runId,
  label = 'Ferma',
}: {
  workspaceId: Id | null;
  runId: Id;
  label?: string;
}) {
  const ds = useDataSource();
  const toast = useToast();
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  async function stop() {
    if (!workspaceId) return;
    setBusy(true);
    try {
      await ds.stopRun(workspaceId, runId);
      toast('Fermata. Il computer smette e il lavoro non riparte.', 'ok');
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Non sono riuscito a fermarla.', 'error');
    } finally {
      setBusy(false);
      setConfirming(false);
    }
  }
  return confirming ? (
    <ConfirmDanger
      text="Fermare questo lavoro?"
      yesLabel="Sì, ferma"
      busy={busy}
      onYes={() => void stop()}
      onNo={() => setConfirming(false)}
    />
  ) : (
    <Button variant="danger" size="sm" className="max-md:h-11" onClick={() => setConfirming(true)}>
      <Stop size={14} weight="fill" aria-hidden /> {label}
    </Button>
  );
}

/** "Elimina questa bozza" nel dettaglio (decisione 470): solo per Capo e Manager, con conferma e motivo se non si può. */
export function DraftDeleteRow({
  v,
  confirming,
  busy,
  onAsk,
  onConfirm,
  onCancel,
}: {
  v: DraftView;
  confirming: boolean;
  busy: boolean;
  onAsk: () => void;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  return (
    <section
      aria-label="Elimina"
      className="flex flex-col gap-2 border-t border-line pt-4"
      data-testid="draft-delete"
    >
      {!v.canDelete ? (
        <p className="flex items-center gap-2 text-sm text-text-dim">
          <Lock size={15} aria-hidden /> {v.cannotDeleteReason ?? 'Non puoi eliminare questa bozza.'}
        </p>
      ) : confirming ? (
        <ConfirmDanger
          text={confirmDeleteText(1)}
          yesLabel="Sì, elimina"
          busy={busy}
          onYes={onConfirm}
          onNo={onCancel}
        />
      ) : (
        <div>
          <Button variant="danger" size="sm" className="max-md:h-11" onClick={onAsk}>
            <Trash size={15} aria-hidden /> Elimina questa bozza
          </Button>
        </div>
      )}
    </section>
  );
}

/**
 * «Ferma ed elimina» / «Togli dalla lista» (decisione 472), con conferma: le run attive si fermano, poi tutte escono
 * dalla lista. Restano nel database: costi e storico non si perdono.
 */
export function RemoveRunsControl({
  workspaceId,
  runIds,
  label,
  confirmText,
  quiet = false,
  onDone,
}: {
  workspaceId: Id | null;
  runIds: Id[];
  label: string;
  confirmText: string;
  /** Pulsante discreto: la conferma resta. */
  quiet?: boolean;
  onDone?: () => void;
}) {
  const ds = useDataSource();
  const toast = useToast();
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  if (runIds.length === 0) return null;
  async function remove() {
    if (!workspaceId) return;
    setBusy(true);
    try {
      const total = { stopped: 0, removed: 0, skipped: [] as { id: Id; label: string; reason: string }[] };
      for (const part of chunk(runIds, RUN_REMOVE_MAX)) {
        const r = await ds.removeRuns(workspaceId, part);
        total.stopped += r.stopped;
        total.removed += r.removed;
        total.skipped.push(...r.skipped);
      }
      toast(stopOutcomeText(total), total.skipped.length && !total.removed ? 'error' : 'ok');
      if (total.removed) onDone?.();
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Non sono riuscito a toglierle.', 'error');
    } finally {
      setBusy(false);
      setConfirming(false);
    }
  }
  return confirming ? (
    <ConfirmDanger
      text={confirmText}
      yesLabel="Sì, elimina"
      busy={busy}
      onYes={() => void remove()}
      onNo={() => setConfirming(false)}
    />
  ) : (
    <Button
      variant={quiet ? 'ghost' : 'danger'}
      size="sm"
      className="max-md:h-11"
      onClick={() => setConfirming(true)}
    >
      <Trash size={14} aria-hidden /> {label}
    </Button>
  );
}
