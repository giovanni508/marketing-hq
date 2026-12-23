'use client';

import type { JsonValue } from '@hq/core/browser';
import { AgentAvatar, Badge, Button, cn, Kbd, Textarea } from '@hq/ui';
import {
  ArrowLeft,
  CaretDown,
  CaretUp,
  Lock,
  Pencil,
  Star,
  ThumbsDown,
  ThumbsUp,
} from '@phosphor-icons/react';
import Link from 'next/link';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BrowserPlanSection } from '@/components/browser-plan';
import { LevelBadge } from '@/components/common';
import { DraftDriveSection } from '@/components/drive-trace';
import { DraftDeleteRow, useDeleteDrafts } from '@/components/elimina';
import { SourceList } from '@/components/source-list';
import { useToast } from '@/components/toast';
import { WorkOrb } from '@/components/work-orb';
import { ZenoPlan } from '@/components/zeno-plan';
import { useDataSource, useQuery } from '@/data/provider';
import { DataError, type DraftView } from '@/data/types';
import { useApp } from '@/lib/app-context';
import { readSaved, writeSaved } from '@/lib/draft-saved';
import { dateTime, eur, relTime } from '@/lib/fmt';
import { useNow } from '@/lib/hooks';
import { fileTitle } from '@/lib/officina';
import { useRunSources } from '@/lib/use-run-sources';
import { isZenoPlan } from '@/lib/zeno-plan';
import { DraftEditor } from './editor';
import { type ExecutionAct, ExecutionPanel } from './execution';
import { DraftFiles } from './files';
import { decidedText, socialMonthHref, whatHappens } from './logic';
import { Part } from './payload';
import { editableOf, editedPayload, isReadable, ManualSteps, McpCall, Preview } from './preview';
import { statusOf } from './row';

/** Telefono: Modifica e Rifiuta diventano quadrati con icona sopra e parola sotto, così "Approva" ha lo spazio che serve. */
const SIDE_BTN =
  'max-md:h-12 max-md:w-[4.5rem] max-md:flex-col max-md:gap-0.5 max-md:px-1 max-md:text-[11px]';
const NOTE = 'mt-3 rounded-ctl border border-line bg-cave-deep/60 p-3 text-[13px] text-text-dim';

/**
 * Una consegna da decidere. `wide` (computer): la bozza scorre dentro al suo riquadro e i pulsanti restano sempre in
 * vista sotto. Sul telefono scorre la pagina, e i pulsanti restano appoggiati sopra alla barra di navigazione.
 */
export function DraftDetail({
  v,
  wide,
  position,
  onBack,
  onMove,
  onPlanApproved,
  onDecided,
  onDeleted,
  onDone,
  onOpenDraft,
}: {
  v: DraftView;
  wide: boolean;
  /** «2 di 12»: a che punto si è dell'elenco. */
  position: { n: number; of: number } | null;
  onBack: () => void;
  onMove: (step: 1 | -1) => void;
  /** Un piano di Zeno approvato esce da "In attesa": si resta sul piano, tra le decise, per seguirne i passi. */
  onPlanApproved: () => void;
  /** Decisa: si passa alla prossima. */
  onDecided: () => void;
  /** La bozza è stata eliminata. */
  onDeleted: () => void;
  /** Non aspetta più chi guarda: fatta a mano, rimessa in coda o chiusa. */
  onDone: () => void;
  /** Apre una bozza prodotta da un passo del piano. */
  onOpenDraft: (draftId: string) => void;
}) {
  const ds = useDataSource();
  const toast = useToast();
  const now = useNow();
  const { workspaceId, role, session } = useApp();
  const userId = session?.userId ?? null;
  const canVote = role != null && role !== 'viewer';
  const d = v.draft;
  const [mode, setMode] = useState<'view' | 'edit' | 'reject'>('view');
  const [text, setText] = useState(() => editableOf(d.payload));
  // copia solo locale: esiste se il server non rispondeva al "Salva"
  const [hasLocal, setHasLocal] = useState(false);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState<null | 'approve' | 'edit' | 'reject' | 'save' | ExecutionAct>(null);
  const [err, setErr] = useState<string | null>(null);
  const pending = d.status === 'pending';
  const del = useDeleteDrafts(workspaceId);
  const [confirmDelete, setConfirmDelete] = useState(false);
  // `original` è ciò che ha scritto l'agente; `current` è la versione sulla bozza (con l'eventuale modifica già salvata)
  const original = editableOf(d.originalPayload ?? d.payload);
  const current = editableOf(d.payload);
  const files =
    useQuery(
      workspaceId,
      ['drafts'],
      async (x) => (workspaceId ? await x.getDraftFiles(workspaceId, d.id).catch(() => []) : []),
      [workspaceId, d.id],
    ).data ?? [];
  const sources = useRunSources(workspaceId, d.runId);
  // il piano e i post si leggono già dal contenuto: il documento dice le stesse cose, e sta sotto
  const readable = isReadable(d);
  const monthHref = socialMonthHref(v);
  const dirty = text !== current;
  const changed = text !== original;
  // ciò che si salverebbe adesso, con la parte che parte già riallineata ai testi cambiati
  const edited = useMemo(
    () => (mode === 'edit' ? editedPayload(d.payload, text) : null),
    [mode, d.payload, text],
  );
  const savedOnServer = pending && d.originalPayload != null && current !== original;

  // una copia locale (salvata quando il server non rispondeva) si riprende quando si riapre la bozza
  useEffect(() => {
    if (!userId) return;
    const saved = pending ? readSaved(userId, d.id) : null;
    if (saved != null && saved !== editableOf(d.payload)) {
      setText(saved);
      setHasLocal(true);
    } else if (!pending) writeSaved(userId, d.id, null);
  }, [userId, d.id, d.payload, pending]);

  useEffect(() => {
    return () => {
      if (workspaceId && mode === 'edit') void ds.lockDraft(workspaceId, d.id, false).catch(() => {});
    };
  }, [mode, workspaceId, ds, d.id]);

  // Il lock morbido dura 90 s (`DRAFT_LOCK_SECONDS`): finché si scrive lo si rinnova ogni 30 s.
  useEffect(() => {
    if (mode !== 'edit' || !workspaceId) return;
    const t = setInterval(() => {
      ds.lockDraft(workspaceId, d.id, true).catch((e) =>
        setErr(e instanceof Error ? e.message : 'Il blocco della bozza non si è rinnovato.'),
      );
    }, 30_000);
    return () => clearInterval(t);
  }, [mode, workspaceId, ds, d.id]);

  async function run(kind: 'approve' | 'edit' | 'reject') {
    if (!workspaceId) return;
    setBusy(kind);
    setErr(null);
    try {
      // SMS: il costo stimato è nel riquadro della spesa; approvando si conferma quello, e solo quello
      const confirmCost = v.messageCost ?? undefined;
      if (kind === 'approve') await ds.decideDraft(workspaceId, d.id, { action: 'approve', confirmCost });
      else if (kind === 'reject') await ds.decideDraft(workspaceId, d.id, { action: 'reject', reason });
      else {
        const next = editedPayload(d.payload, text);
        if (!next.ok) throw new Error(next.why);
        await ds.decideDraft(workspaceId, d.id, { action: 'edit', payload: next.payload, confirmCost });
      }
      if (userId) writeSaved(userId, d.id, null);
      setHasLocal(false);
      toast(decidedText(kind, v), 'ok');
      setMode('view');
      if (kind !== 'reject' && isZenoPlan(d)) onPlanApproved();
      else onDecided();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Decisione non riuscita.');
    } finally {
      setBusy(null);
    }
  }
  /** "Salva" senza approvare: la modifica va sulla bozza (la vedono tutti); poi si esce dalla modifica e il blocco si rilascia. */
  async function save() {
    if (!workspaceId) return;
    const next = editedPayload(d.payload, text);
    if (!next.ok) {
      setErr(next.why);
      return;
    }
    setBusy('save');
    setErr(null);
    try {
      await ds.updateDraftPayload(workspaceId, d.id, next.payload as JsonValue, d.updatedAt);
      // l'editor riparte da ciò che si è salvato, con la parte che parte già aggiornata
      setText(editableOf(next.payload));
      if (userId) writeSaved(userId, d.id, null);
      setHasLocal(false);
      toast('Modifica salvata sulla bozza: resta in attesa di approvazione.', 'ok');
      // salvata: si esce dalla modifica e tornano Approva, Modifica e Rifiuta (il blocco si rilascia da solo)
      setMode('view');
    } catch (e) {
      if (e instanceof DataError && e.code === 'offline' && userId) {
        // il server non risponde: la modifica non si perde, resta su questo browser finché si riesce a salvare
        writeSaved(userId, d.id, text);
        setHasLocal(true);
        toast('Il server non risponde: modifica tenuta solo sul tuo browser. Riprova a salvare.', 'error');
      } else if (e instanceof DataError && e.code === 'conflict')
        setErr(
          `Non salvato: ${e.message} La tua modifica resta qui nel campo: copiala se ti serve, poi ricarica la bozza.`,
        );
      else setErr(e instanceof Error ? e.message : 'Salvataggio non riuscito.');
    } finally {
      setBusy(null);
    }
  }
  /** Dopo l'ok: segnarla come fatta, farla ripartire, o dire com'è andata quando non si sa. */
  async function act(a: ExecutionAct) {
    if (!workspaceId) return;
    setBusy(a);
    setErr(null);
    try {
      if (a === 'retry') {
        await ds.retryDraft(workspaceId, d.id, v.messageCost ?? undefined);
        toast('Rimessa in coda.', 'ok');
      } else if (a === 'done') {
        await ds.markDraftDone(workspaceId, d.id);
        toast('Segnata come fatta.', 'ok');
      } else {
        await ds.confirmDraftOutcome(workspaceId, d.id, a === 'happened' ? 'executed' : 'not_executed');
        toast(a === 'happened' ? 'Chiusa: è andata a buon fine.' : 'Segnato: ora si può riprovare.', 'ok');
      }
      // «non è avvenuta» resta aperta: adesso ha «Riprova»
      if (a !== 'not-happened') onDone();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Non è riuscito: riprova tra poco.');
    } finally {
      setBusy(null);
    }
  }
  async function startEdit() {
    if (!workspaceId) return;
    try {
      await ds.lockDraft(workspaceId, d.id, true);
      // nel frattempo un collega può averla modificata: si parte da com'è adesso, non da com'era all'apertura
      if (!hasLocal) setText(current);
      setMode('edit');
      setErr(null);
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Non posso modificarla ora.');
    }
  }
  async function vote(n: number) {
    if (!workspaceId) return;
    try {
      await ds.voteDraft(workspaceId, d.id, n);
      toast(`Voto ${n} su 5 registrato.`, 'ok');
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Voto non registrato.', 'error');
    }
  }

  const actBusy =
    busy === 'retry' || busy === 'done' || busy === 'happened' || busy === 'not-happened' ? busy : null;
  const locked = v.lockedByOther;
  const disabledAll = !v.canDecide || locked || busy != null;

  // Ctrl+Invio approva: due tasti insieme, così non parte niente per sbaglio
  const approveNow = useRef<() => void>(() => {});
  approveNow.current = () => {
    if (pending && mode === 'view' && !disabledAll) void run('approve');
  };
  const onKey = useCallback((e: KeyboardEvent) => {
    if (e.key !== 'Enter' || !(e.ctrlKey || e.metaKey) || e.repeat) return;
    if (document.querySelector('[role="dialog"]')) return;
    const at = e.target as HTMLElement | null;
    if (at?.closest('input, textarea, select, [contenteditable="true"]')) return;
    e.preventDefault();
    approveNow.current();
  }, []);
  useEffect(() => {
    if (!wide) return;
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [wide, onKey]);

  return (
    <article
      aria-label={d.title}
      className={cn(
        'panel @container min-w-0 motion-safe:animate-[pagina-dentro_240ms_var(--ease-out-quart)_backwards]',
        wide ? 'flex min-h-0 flex-col overflow-hidden' : 'px-4 pb-4 sm:px-5',
      )}
    >
      <div className={cn('border-b border-line', wide ? 'px-5 py-4' : '-mx-4 px-4 py-3 sm:-mx-5 sm:px-5')}>
        {wide ? null : (
          <div className="mb-2 flex items-center justify-between gap-3">
            <button
              type="button"
              onClick={onBack}
              className="-ml-1 inline-flex h-11 items-center gap-1.5 px-1 text-sm text-text-dim hover:text-text"
            >
              <ArrowLeft size={15} aria-hidden /> Tutte le bozze
            </button>
            <Mover position={position} onMove={onMove} />
          </div>
        )}
        <div className="flex items-start gap-3.5">
          <AgentAvatar name={v.agent.name} color={v.agent.color} size={46} />
          <div className="min-w-0 flex-1">
            <h2 className="break-words font-display text-[1.15rem] leading-snug text-text @2xl:text-[1.35rem]">
              {d.title}
            </h2>
            <p className="mt-0.5 text-[13px] text-text-dim">
              {v.agent.name}
              {v.client ? ` per ${v.client.name}` : ''}, {relTime(d.createdAt, now)}
            </p>
            <p className="mt-2 flex flex-wrap items-center gap-1.5">
              {pending ? null : <Badge color={statusOf(v).color}>{statusOf(v).label}</Badge>}
              <LevelBadge level={d.level} />
              {d.isPublication ? <Badge>Pubblica all&rsquo;esterno</Badge> : null}
              {d.requiresCapo ? <Badge>La decide il Capo</Badge> : null}
              {monthHref ? (
                <Link
                  href={monthHref}
                  className="ml-1 inline-flex items-center text-[13px] text-text-dim underline decoration-line-strong underline-offset-4 hover:text-text max-md:min-h-11"
                >
                  Vedi tutto il mese
                </Link>
              ) : null}
            </p>
          </div>
          {wide ? <Mover position={position} onMove={onMove} /> : null}
        </div>
        {d.estimatedCostEur ? (
          <p className="mt-3 flex items-baseline justify-between gap-3 rounded-ctl bg-bad-surface px-3.5 py-2 text-bad-text">
            <span className="text-[13px]">Spesa stimata</span>
            <span className="num font-display text-xl">{eur(d.estimatedCostEur)}</span>
          </p>
        ) : null}
      </div>

      <div
        className={cn('flex flex-col gap-5', wide ? 'min-h-0 flex-1 overflow-y-auto px-5 py-4' : 'pb-5 pt-4')}
      >
        {locked ? (
          <p
            role="status"
            className="flex items-center gap-2 rounded-ctl border border-info/50 bg-info-surface px-3 py-2 text-sm text-info-text"
          >
            <Lock size={16} aria-hidden /> {v.lockedByName} sta modificando questa bozza: decidi quando ha
            finito.
          </p>
        ) : null}

        {/* dopo l'ok è la prima cosa che si vuole sapere: sta sopra al contenuto */}
        <ExecutionPanel v={v} busy={actBusy} error={pending ? null : err} onAct={(a) => void act(a)} />

        {pending && v.spend ? <SpendRule v={v} /> : null}

        <section aria-label="Anteprima">
          {mode === 'edit' ? (
            <div className="flex flex-col gap-3">
              <DraftEditor
                original={d.originalPayload ?? d.payload}
                current={d.payload}
                text={text}
                onText={(next) => {
                  setText(next);
                  setErr(null);
                }}
                files={files.map((f) => fileTitle(f.name))}
              />
              {edited?.ok ? (
                <>
                  <McpCall draft={{ ...d, payload: edited.payload as JsonValue }} />
                  <BrowserPlanSection draft={{ ...d, payload: edited.payload as JsonValue }} />
                </>
              ) : edited && dirty && !edited.unreadable ? (
                <p role="status" className="text-sm text-signal">
                  {edited.why}
                </p>
              ) : null}
              <div className="flex flex-wrap gap-2">
                <Button
                  variant="primary"
                  className="max-md:h-11"
                  disabled={!changed || busy != null}
                  onClick={() => void run('edit')}
                >
                  {busy === 'edit' ? <WorkOrb /> : null}
                  {busy === 'edit' ? 'Salvo…' : 'Salva e approva'}
                </Button>
                <Button
                  variant="secondary"
                  className="max-md:h-11"
                  disabled={!dirty || busy != null}
                  onClick={() => void save()}
                >
                  {busy === 'save' ? <WorkOrb /> : null}
                  {busy === 'save' ? 'Salvo…' : 'Salva'}
                </Button>
                <Button
                  variant="ghost"
                  className="max-md:h-11"
                  disabled={busy != null}
                  onClick={() => {
                    setMode('view');
                    setText(current);
                    if (userId) writeSaved(userId, d.id, null);
                    setHasLocal(false);
                  }}
                >
                  Annulla
                </Button>
              </div>
              <p className="text-xs text-text-faint">
                «Salva» tiene la modifica sulla bozza senza approvarla: la vedono tutti. «Salva e approva» la
                rende definitiva.
              </p>
              {err ? (
                <p role="alert" className="text-sm text-bad">
                  {err}
                </p>
              ) : null}
            </div>
          ) : (
            <>
              {isZenoPlan(d) && workspaceId ? (
                <ZenoPlan
                  draft={d}
                  workspaceId={workspaceId}
                  clientName={v.client?.name ?? null}
                  role={role}
                  onOpenDraft={onOpenDraft}
                />
              ) : (
                <div className="flex flex-col gap-5">
                  {readable ? null : <DraftFiles files={files} />}
                  <Preview draft={d} color={v.agent.color} below={files.length > 0} />
                  {readable && files.length > 0 ? (
                    <Part label="Il documento completo">
                      <DraftFiles files={files} />
                    </Part>
                  ) : null}
                </div>
              )}
              <McpCall draft={d} />
              <BrowserPlanSection draft={d} />
              {v.executionMode === 'manual' ? (
                <ManualSteps
                  v={v}
                  busy={busy === 'done'}
                  error={pending ? null : err}
                  onDone={() => void act('done')}
                />
              ) : null}
            </>
          )}
          <Outcome v={v} />
        </section>

        <section className="grid gap-x-6 gap-y-4 @2xl:grid-cols-2" aria-label="Contesto">
          <div>
            <h3 className="mb-1 text-sm font-semibold text-text-dim">Perché lo propone</h3>
            <p className="max-w-[60ch] text-sm leading-relaxed">
              {d.rationale || 'Nessuna motivazione indicata.'}
            </p>
            {d.estimatedImpact ? (
              <p className="mt-2 text-sm text-text-dim">
                Cosa dovrebbe cambiare: <span className="text-text">{d.estimatedImpact}</span>
              </p>
            ) : null}
          </div>
          <div>
            <h3 className="mb-1 text-sm font-semibold text-text-dim">Chi ha fatto cosa</h3>
            <ol className="flex flex-col gap-1.5 text-sm">
              <li>
                Prodotta da <strong>{v.producedBy}</strong> con {v.agent.name}, {dateTime(d.createdAt)}
              </li>
              <li>
                {v.decidedByName && d.decidedAt ? (
                  <>
                    {d.status === 'rejected' ? 'Rifiutata' : 'Approvata'} da{' '}
                    <strong>{v.decidedByName}</strong>, {dateTime(d.decidedAt)}
                  </>
                ) : (
                  <span className="text-text-dim">
                    Ancora da decidere{d.requiresCapo ? ': la approva solo il Capo' : ''}.
                  </span>
                )}
              </li>
              {d.decisionReason ? (
                <li className="text-bad-text">Motivo del rifiuto: {d.decisionReason}</li>
              ) : null}
            </ol>
          </div>
        </section>

        <SourceList sources={sources} title="Le fonti che ha usato" />

        <DraftDriveSection draft={d} deciderName={v.decidedByName} />

        <section
          aria-label="Voto"
          className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-line pt-3"
        >
          <p className="text-sm text-text-dim">Quanto è buona questa consegna?</p>
          <div role="radiogroup" aria-label="Voto da 1 a 5" className="flex">
            {[1, 2, 3, 4, 5].map((n) => (
              <button
                key={n}
                type="button"
                role="radio"
                aria-checked={v.vote === n}
                aria-label={`${n} su 5`}
                disabled={!canVote}
                onClick={() => void vote(n)}
                className="grid h-11 w-11 place-items-center rounded-ctl text-text-faint transition-colors hover:text-signal disabled:cursor-not-allowed disabled:hover:text-text-faint aria-checked:text-signal"
              >
                <Star size={22} weight={v.vote != null && n <= v.vote ? 'fill' : 'regular'} aria-hidden />
              </button>
            ))}
          </div>
          {v.vote ? <span className="text-xs text-text-faint">Il tuo voto: {v.vote} su 5</span> : null}
        </section>

        {(role === 'capo' || role === 'manager') && mode === 'view' ? (
          <DraftDeleteRow
            v={v}
            confirming={confirmDelete}
            busy={del.busy}
            onAsk={() => setConfirmDelete(true)}
            onCancel={() => setConfirmDelete(false)}
            onConfirm={() =>
              void del.run([d.id]).then((ok) => {
                setConfirmDelete(false);
                if (ok) onDeleted();
              })
            }
          />
        ) : null}
      </div>

      {pending && mode !== 'edit' ? (
        <section
          aria-label="Decisione"
          // telefono: tutta la zona di decisione (anche il perché i pulsanti sono spenti) resta in basso sopra la navigazione
          className={cn(
            'z-20 flex flex-col gap-2.5 border-t border-line',
            wide
              ? 'bg-surface-2/70 px-5 py-3.5'
              : 'sticky bottom-[var(--nav-h)] -mx-4 max-h-[55dvh] overflow-y-auto rounded-t-[20px] bg-surface-2 px-4 py-3 shadow-[0_-14px_28px_-14px_rgb(2_3_14/0.9)] sm:-mx-5 sm:px-5',
          )}
        >
          {mode === 'reject' ? (
            <div className="flex flex-col gap-2.5">
              <label htmlFor="motivo" className="text-sm font-medium">
                Perché la rifiuti? <span className="text-text-dim">Alfred lo userà per imparare.</span>
              </label>
              <Textarea
                id="motivo"
                value={reason}
                autoFocus
                onChange={(e) => setReason(e.target.value)}
                placeholder="Es.: troppo commerciale per una risposta pubblica"
              />
              <div className="flex flex-wrap gap-2">
                <Button
                  variant="danger"
                  className="max-md:h-11"
                  disabled={!reason.trim() || disabledAll}
                  onClick={() => void run('reject')}
                >
                  {busy === 'reject' ? <WorkOrb /> : null}
                  Conferma il rifiuto
                </Button>
                <Button variant="ghost" className="max-md:h-11" onClick={() => setMode('view')}>
                  Annulla
                </Button>
              </div>
            </div>
          ) : (
            <>
              <p id="cosa-succede" className="text-[13px] leading-snug text-text-dim">
                {v.canDecide ? (
                  whatHappens(v)
                ) : (
                  <span id="perche-no" className="flex items-center gap-2">
                    <Lock size={15} aria-hidden className="shrink-0" /> {v.cannotDecideReason}
                  </span>
                )}
              </p>
              <div className="flex items-center gap-2 max-md:flex-nowrap">
                <Button
                  variant="primary"
                  size="lg"
                  className="max-md:min-w-0 max-md:flex-1 max-md:px-3"
                  disabled={disabledAll}
                  aria-describedby="cosa-succede"
                  aria-keyshortcuts="Control+Enter"
                  onClick={() => void run('approve')}
                >
                  {busy === 'approve' ? (
                    <WorkOrb />
                  ) : (
                    // sul telefono il posto serve al prezzo, che si deve leggere per intero
                    <ThumbsUp
                      size={18}
                      weight="fill"
                      aria-hidden
                      className={d.estimatedCostEur ? 'max-md:hidden' : undefined}
                    />
                  )}
                  {busy === 'approve' ? (
                    'Approvo…'
                  ) : d.estimatedCostEur ? (
                    // stretto: «la spesa di» resta per chi ascolta, così i tre pulsanti stanno in fila
                    <span className="truncate">
                      Approva <span className="@max-2xl:sr-only">la spesa di </span>
                      {eur(d.estimatedCostEur)}
                    </span>
                  ) : (
                    'Approva'
                  )}
                </Button>
                <Button
                  size="lg"
                  className={SIDE_BTN}
                  disabled={disabledAll}
                  onClick={() => void startEdit()}
                >
                  <Pencil size={18} aria-hidden /> Modifica
                </Button>
                <Button
                  size="lg"
                  className={SIDE_BTN}
                  disabled={disabledAll}
                  onClick={() => setMode('reject')}
                >
                  <ThumbsDown size={18} aria-hidden /> Rifiuta
                </Button>
                {wide && v.canDecide ? (
                  <span className="ml-auto hidden items-center gap-1 text-xs text-text-faint @2xl:flex">
                    <Kbd>Ctrl</Kbd>
                    <Kbd>Invio</Kbd>
                    approva
                  </span>
                ) : null}
              </div>
            </>
          )}
          {savedOnServer && mode === 'view' ? (
            <p className="text-[13px] text-text-dim" role="status">
              C&rsquo;è una modifica salvata e non ancora approvata: «Approva» approva la versione salvata,
              «Modifica» la riprende.
            </p>
          ) : null}
          {hasLocal && mode === 'view' ? (
            <p className="text-[13px] text-warn" role="status">
              Hai una modifica tenuta solo su questo browser (il server non rispondeva): premi «Modifica» e
              poi «Salva» per metterla sulla bozza.
            </p>
          ) : null}
          {err ? (
            <p role="alert" className="text-sm text-bad">
              {err}
            </p>
          ) : null}
        </section>
      ) : null}
    </article>
  );
}

/** «2 di 12» e le frecce per passare alla bozza prima o dopo. */
function Mover({
  position,
  onMove,
}: {
  position: { n: number; of: number } | null;
  onMove: (step: 1 | -1) => void;
}) {
  if (!position || position.of < 2) return null;
  const cls =
    'grid h-9 w-9 place-items-center rounded-[11px] text-text-dim transition-colors hover:bg-surface-3/70 hover:text-text disabled:opacity-35 disabled:hover:bg-transparent max-md:h-11 max-md:w-11';
  return (
    <div className="flex shrink-0 items-center gap-0.5">
      <span className="num mr-1 whitespace-nowrap text-xs text-text-faint">
        {position.n} di {position.of}
      </span>
      <button
        type="button"
        aria-label="Bozza precedente"
        disabled={position.n <= 1}
        onClick={() => onMove(-1)}
        className={cls}
      >
        <CaretUp size={16} weight="bold" aria-hidden />
      </button>
      <button
        type="button"
        aria-label="Bozza successiva"
        disabled={position.n >= position.of}
        onClick={() => onMove(1)}
        className={cls}
      >
        <CaretDown size={16} weight="bold" aria-hidden />
      </button>
    </div>
  );
}

function SpendRule({ v }: { v: DraftView }) {
  const s = v.spend;
  if (!s) return null;
  return (
    <section
      aria-label="Regola di spesa"
      className="rounded-card border border-line bg-surface-3/25 px-4 py-3 text-sm"
    >
      <p className="font-semibold">
        {s.mode === 'confirm' ? 'Serve la conferma del Capo' : 'Entro il tetto mensile: parte in autonomia'}
      </p>
      <dl className="mt-2 flex flex-wrap gap-x-6 gap-y-1.5 text-text-dim">
        <div>
          <dt className="text-xs">Tetto mensile</dt>
          <dd className="num font-semibold text-text">{eur(s.capEur)}</dd>
        </div>
        <div>
          <dt className="text-xs">Speso questo mese</dt>
          <dd className="num font-semibold text-text">{eur(s.spentMonthEur)}</dd>
        </div>
        {v.draft.estimatedCostEur ? (
          <div>
            <dt className="text-xs">Questa bozza</dt>
            <dd className="num font-semibold text-bad-text">{eur(v.draft.estimatedCostEur)}</dd>
          </div>
        ) : null}
      </dl>
      {s.reasons.length ? (
        <ul className="mt-2 list-disc pl-5 text-[13px] text-text-dim">
          {s.reasons.map((r) => (
            <li key={r}>{r}</li>
          ))}
        </ul>
      ) : null}
      {s.mode === 'confirm' ? (
        <p className="mt-2 text-[13px] text-text-dim">Approvando confermi la spesa.</p>
      ) : null}
    </section>
  );
}

/** Dopo la decisione: l'esito delle azioni simulate, e se la bozza è stata cambiata. */
function Outcome({ v }: { v: DraftView }) {
  const d = v.draft;
  const ended = d.status === 'executed' || d.status === 'failed';
  return (
    <>
      {ended && (v.executionMode === 'simulated' || v.executionMode === 'none') ? (
        <p className={NOTE}>
          {d.status === 'executed'
            ? `Azione eseguita (simulata)${d.executedAt ? ` il ${dateTime(d.executedAt)}` : ''}, una volta sola.`
            : 'L’esecuzione simulata non è riuscita.'}
        </p>
      ) : null}
      {d.diff && d.status === 'edited' ? (
        <p className={NOTE}>
          Questa versione è stata modificata dopo la proposta dell&rsquo;agente: la differenza è salvata e
          Alfred la usa per imparare.
        </p>
      ) : null}
    </>
  );
}
