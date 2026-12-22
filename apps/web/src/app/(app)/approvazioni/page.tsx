'use client';

import type { Draft, JsonValue } from '@hq/core/browser';
import {
  AgentAvatar,
  Badge,
  Balloon,
  Button,
  EmptyState,
  PageTitle,
  Panel,
  SpeedLines,
  Tabs,
  Textarea,
} from '@hq/ui';
import {
  ArrowLeft,
  CheckSquare,
  Lock,
  Pencil,
  Star,
  ThumbsDown,
  ThumbsUp,
  Trash,
} from '@phosphor-icons/react';
import { diffWords } from 'diff';
import { useEffect, useMemo, useState } from 'react';
import { BrowserPlanSection } from '@/components/browser-plan';
import { Boundary, LevelBadge, SkeletonRows } from '@/components/common';
import { DraftDriveSection } from '@/components/drive-trace';
import { BulkDeleteBar, DeleteAllPanel, DraftDeleteRow, useDeleteDrafts } from '@/components/elimina';
import { useToast } from '@/components/toast';
import { WorkOrb } from '@/components/work-orb';
import { ZenoPlan } from '@/components/zeno-plan';
import { useDataSource, useQuery } from '@/data/provider';
import { DataError, type DraftView } from '@/data/types';
import { useApp } from '@/lib/app-context';
import { clearDecidedSaved, readSaved, writeSaved } from '@/lib/draft-saved';
import type { DraftFilter } from '@/lib/elimina';
import { dateTime, eur, relTime } from '@/lib/fmt';
import { useMediaQuery, useNow } from '@/lib/hooks';
import { isZenoPlan } from '@/lib/zeno-plan';

const STATUS: Record<Draft['status'], { label: string; color: string }> = {
  pending: { label: 'In attesa', color: '#f1b855' },
  approved: { label: 'Approvata', color: '#5fd38d' },
  edited: { label: 'Modificata e approvata', color: '#86bbea' },
  rejected: { label: 'Rifiutata', color: '#f2706f' },
  executed: { label: 'Eseguita', color: '#5fd38d' },
  failed: { label: 'Esecuzione fallita', color: '#f2706f' },
};

/** Telefono: Modifica e Rifiuta diventano quadrati con icona sopra e parola sotto, così "Approva" ha lo spazio che serve. */
const SIDE_BTN =
  'max-md:h-12 max-md:w-[4.5rem] max-md:flex-col max-md:gap-0.5 max-md:px-1 max-md:text-[11px]';

export default function ApprovazioniPage() {
  const { workspaceId, session, role } = useApp();
  const q = useQuery(workspaceId, ['drafts', 'presence'], (d) => d.listDrafts(workspaceId as string), [
    workspaceId,
  ]);
  const [filter, setFilter] = useState('attesa');
  const [sel, setSel] = useState<string | null>(null);
  const wide = useMediaQuery('(min-width: 1024px)');
  // Eliminare (decisioni 470-471): selezione multipla, «Elimina tutte» con filtro, sempre con conferma
  const canDeleteSome = role === 'capo' || role === 'manager';
  const [selecting, setSelecting] = useState(false);
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [confirmBulk, setConfirmBulk] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const [allFilter, setAllFilter] = useState<DraftFilter>({ clientId: '', agentSlug: '' });
  const [confirmAll, setConfirmAll] = useState(false);
  const del = useDeleteDrafts(workspaceId);
  const togglePick = (id: string) =>
    setPicked((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  const stopSelecting = () => {
    setSelecting(false);
    setPicked(new Set());
    setConfirmBulk(false);
  };

  // una bozza decisa (da me o da altri) non ha più bisogno della copia locale della modifica
  const userId = session?.userId ?? null;
  useEffect(() => {
    if (userId && q.data)
      clearDecidedSaved(
        userId,
        q.data.map((v) => v.draft),
      );
  }, [userId, q.data]);

  // collegamento dalla chat: `?bozza=<id>` apre quella bozza (nel filtro giusto)
  const [deep, setDeep] = useState<string | null>(null);
  useEffect(() => {
    setDeep(new URLSearchParams(window.location.search).get('bozza'));
  }, []);
  useEffect(() => {
    if (!deep || !q.data) return;
    const v = q.data.find((d) => d.draft.id === deep);
    if (v) {
      setFilter(v.draft.status === 'pending' ? 'attesa' : 'decise');
      setSel(deep);
    }
    setDeep(null);
  }, [deep, q.data]);

  const list = useMemo(() => {
    const all = q.data ?? [];
    return filter === 'attesa'
      ? all.filter((d) => d.draft.status === 'pending')
      : filter === 'decise'
        ? all.filter((d) => d.draft.status !== 'pending')
        : all;
  }, [q.data, filter]);
  // in selezione, al telefono, l'elenco resta a tutto schermo
  const current =
    selecting && !wide
      ? null
      : (list.find((d) => d.draft.id === sel) ?? (wide ? list[0] : undefined) ?? null);
  const pickedInList = list.filter((v) => picked.has(v.draft.id) && v.canDelete).map((v) => v.draft.id);
  async function deleteIds(ids: string[], after: () => void) {
    const ok = await del.run(ids);
    if (ok) {
      if (sel && ids.includes(sel)) setSel(null);
      after();
    }
  }
  const pendingCount = (q.data ?? []).filter((d) => d.draft.status === 'pending').length;

  return (
    <>
      {/* telefono: con una bozza aperta titolo e filtri lasciano lo spazio alla bozza (c'è "Tutte le bozze" per tornare) */}
      <div className={current && !wide ? 'max-md:hidden' : ''}>
        <PageTitle
          title="Approvazioni"
          subtitle="Niente di reale parte senza il tuo ok. Ogni decisione resta nello storico e insegna qualcosa agli agenti."
          color="#f1b855"
        />
      </div>
      <Boundary
        q={q}
        errorTitle="Non riesco a caricare le approvazioni"
        skeleton={<SkeletonRows n={4} h="h-24" />}
      >
        {() => (
          <div
            data-detail={current && !wide ? 'true' : 'false'}
            className="max-md:data-[detail=true]:[&_[role=tablist]]:hidden"
          >
            <Tabs
              label="Filtro approvazioni"
              value={filter}
              onValueChange={(v) => {
                setFilter(v);
                setSel(null);
                setPicked(new Set());
                setConfirmAll(false);
              }}
              tabs={[
                { value: 'attesa', label: 'In attesa', count: pendingCount },
                { value: 'decise', label: 'Decise' },
                { value: 'tutte', label: 'Tutte' },
              ]}
            >
              {canDeleteSome && list.length > 0 && !(current && !wide) ? (
                <div className="mb-3 flex flex-wrap items-center gap-2">
                  <Button
                    size="sm"
                    variant={selecting ? 'secondary' : 'ghost'}
                    className="max-md:h-11"
                    aria-pressed={selecting}
                    onClick={() => {
                      if (selecting) stopSelecting();
                      else {
                        setSelecting(true);
                        setShowAll(false);
                      }
                    }}
                  >
                    <CheckSquare size={15} aria-hidden /> {selecting ? 'Esci dalla selezione' : 'Seleziona'}
                  </Button>
                  <Button
                    size="sm"
                    variant="danger"
                    className="max-md:h-11"
                    aria-expanded={showAll}
                    onClick={() => {
                      setShowAll((x) => !x);
                      setConfirmAll(false);
                      stopSelecting();
                    }}
                  >
                    <Trash size={15} aria-hidden /> Elimina tutte…
                  </Button>
                </div>
              ) : null}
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
                <EmptyState
                  title={filter === 'attesa' ? 'Niente in attesa' : 'Niente da mostrare'}
                  description={
                    filter === 'attesa'
                      ? 'Gli agenti non hanno consegne che aspettano te. Quando ne arriverà una, la vedrai qui e nella consolle della Caverna.'
                      : 'Non ci sono ancora decisioni in questa vista.'
                  }
                />
              ) : (
                <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,360px)_minmax(0,1fr)]">
                  <ul
                    className={`flex flex-col gap-2 ${current && !wide ? 'hidden' : ''}`}
                    aria-label="Elenco delle bozze"
                  >
                    {list.map((v) => (
                      <li key={v.draft.id}>
                        {selecting ? (
                          <label
                            className={`ink-panel-flat flex w-full items-start gap-3 p-3 text-left transition-colors has-[:checked]:border-signal has-[:checked]:bg-surface-2 ${v.canDelete ? 'cursor-pointer hover:bg-surface-2' : 'opacity-70'}`}
                          >
                            <input
                              type="checkbox"
                              className="mt-2 h-5 w-5 shrink-0 accent-[#f2706f]"
                              checked={picked.has(v.draft.id)}
                              disabled={!v.canDelete}
                              onChange={() => togglePick(v.draft.id)}
                              aria-describedby={v.canDelete ? undefined : `no-del-${v.draft.id}`}
                            />
                            <DraftRow v={v} />
                            {!v.canDelete && v.cannotDeleteReason ? (
                              <span id={`no-del-${v.draft.id}`} className="sr-only">
                                {v.cannotDeleteReason}
                              </span>
                            ) : null}
                          </label>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setSel(v.draft.id)}
                            aria-current={current?.draft.id === v.draft.id}
                            className="ink-panel-flat flex w-full items-start gap-3 p-3 text-left transition-colors hover:bg-surface-2 aria-[current=true]:border-signal aria-[current=true]:bg-surface-2"
                          >
                            <DraftRow v={v} />
                          </button>
                        )}
                      </li>
                    ))}
                  </ul>
                  {current ? (
                    <Detail
                      key={current.draft.id}
                      v={current}
                      onBack={wide ? undefined : () => setSel(null)}
                      onDeleted={() => setSel(null)}
                      onPlanApproved={() => {
                        setFilter('decise');
                        setSel(current.draft.id);
                      }}
                      onOpenDraft={(id) => {
                        const target = q.data?.find((x) => x.draft.id === id);
                        if (!target) return;
                        setFilter(target.draft.status === 'pending' ? 'attesa' : 'decise');
                        setSel(id);
                      }}
                    />
                  ) : null}
                </div>
              )}
              {selecting && list.length > 0 ? (
                <BulkDeleteBar
                  count={pickedInList.length}
                  confirming={confirmBulk}
                  busy={del.busy}
                  onDelete={() => setConfirmBulk(true)}
                  onCancelConfirm={() => setConfirmBulk(false)}
                  onExit={stopSelecting}
                  onConfirm={() => void deleteIds(pickedInList, stopSelecting)}
                />
              ) : null}
            </Tabs>
          </div>
        )}
      </Boundary>
    </>
  );
}

/** Riga dell'elenco: agente, titolo, cliente e stato. */
function DraftRow({ v }: { v: DraftView }) {
  return (
    <>
      <AgentAvatar name={v.agent.name} color={v.agent.color} size={36} />
      <span className="min-w-0 flex-1">
        <span className="line-clamp-2 text-sm font-semibold leading-snug">{v.draft.title}</span>
        <span className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-text-dim">
          {v.agent.name}
          {v.client ? ` · ${v.client.name}` : ''}
        </span>
        <span className="mt-1.5 flex flex-wrap items-center gap-1.5">
          <Badge color={STATUS[v.draft.status].color}>{STATUS[v.draft.status].label}</Badge>
          {v.draft.requiresCapo ? <Badge color="#f1b855">Solo Capo</Badge> : null}
          {v.draft.estimatedCostEur ? <Badge color="#f2706f">{eur(v.draft.estimatedCostEur)}</Badge> : null}
          {v.lockedByName ? <Badge color="#86bbea">{v.lockedByName} modifica</Badge> : null}
        </span>
      </span>
    </>
  );
}

// ------------------------------------------------------------ anteprima
const editableOf = (p: unknown): string => {
  if (p && typeof p === 'object' && 'testo' in p && typeof (p as { testo: unknown }).testo === 'string')
    return (p as { testo: string }).testo;
  return JSON.stringify(p, null, 2);
};
/** Se la bozza porta una chiamata SMS (`mcp.params.body.message`), il testo modificato va anche lì: devono coincidere. */
function withMcpMessage(payload: Record<string, unknown>, text: string): Record<string, unknown> {
  const mcp = payload.mcp as { params?: { body?: Record<string, unknown> } } | undefined;
  if (!mcp?.params?.body || typeof mcp.params.body.message !== 'string') return payload;
  return {
    ...payload,
    mcp: { ...mcp, params: { ...mcp.params, body: { ...mcp.params.body, message: text } } },
  };
}
const payloadFrom = (orig: unknown, text: string): unknown => {
  if (
    orig &&
    typeof orig === 'object' &&
    'testo' in orig &&
    typeof (orig as { testo: unknown }).testo === 'string'
  )
    return withMcpMessage({ ...(orig as object), testo: text }, text);
  return JSON.parse(text);
};

const str = (v: unknown): string | null => (typeof v === 'string' && v ? v : null);

/** La chiamata `mcp` approvata, in forma leggibile; il JSON completo si apre sotto. */
function McpCall({ draft }: { draft: Draft }) {
  const p = draft.payload as Record<string, unknown> | null;
  const mcp = p?.mcp as Record<string, unknown> | undefined;
  if (!mcp || typeof mcp !== 'object') return null;
  const rows: [string, string][] = [];
  if (str(mcp.operationId)) {
    const body = ((mcp.params as Record<string, unknown> | undefined)?.body ?? {}) as Record<string, unknown>;
    rows.push(['Servizio', 'GoHighLevel (execute_operation)'], ['Operazione', String(mcp.operationId)]);
    if (str(body.type)) rows.push(['Tipo', String(body.type)]);
    const to = [str(p?.nome_contatto), str(body.contactId)].filter(Boolean).join(' · ');
    if (to) rows.push(['Destinatario', to]);
    if (str(body.message)) rows.push(['Testo che parte', String(body.message)]);
    if (str(mcp.locationId)) rows.push(['Location', String(mcp.locationId)]);
  } else if (str(mcp.card)) {
    rows.push(['Servizio', 'Meta Ads'], ['Operazione', `${mcp.card}.${mcp.action}`]);
    for (const [k, v] of Object.entries((mcp.args ?? {}) as Record<string, unknown>))
      rows.push([k, typeof v === 'object' ? JSON.stringify(v) : String(v)]);
  }
  const state =
    draft.status === 'executed'
      ? 'Eseguita'
      : draft.status === 'failed'
        ? 'Esecuzione fallita: si può ritentare'
        : draft.status === 'approved' || draft.status === 'edited'
          ? 'Approvata: parte alla prossima esecuzione'
          : draft.status === 'rejected'
            ? 'Non parte: bozza rifiutata'
            : 'Parte solo dopo l’approvazione, una volta sola';
  rows.push(['Stato', state]);
  return (
    <section
      aria-label="Chiamata che partirà"
      className="mt-4 rounded-ink border-2 border-ink bg-cave-deep p-3"
    >
      <h4 className="mb-2 text-sm font-semibold">Cosa partirà esattamente</h4>
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-sm">
        {rows.map(([k, v]) => (
          <div key={k} className="contents">
            <dt className="text-text-faint">{k}</dt>
            <dd className="break-words">{v}</dd>
          </div>
        ))}
      </dl>
      <details className="mt-2 text-xs">
        <summary className="cursor-pointer select-none font-semibold text-text-dim">
          Chiamata completa (JSON)
        </summary>
        <pre className="mt-1.5 max-h-60 overflow-auto whitespace-pre-wrap break-words rounded-ink border border-line bg-surface-2 p-2 font-mono text-[11px] text-text-dim">
          {JSON.stringify(mcp, null, 2)}
        </pre>
      </details>
    </section>
  );
}

/** Azione manuale (`mcpOperations: []`): istruzioni dal payload e, a bozza approvata, "Segna come fatto". */
function ManualSteps({ v, onDone, busy }: { v: DraftView; onDone: () => void; busy: boolean }) {
  const p = v.draft.payload as Record<string, unknown> | null;
  const steps = Array.isArray(p?.istruzioni_operatore)
    ? ((p?.istruzioni_operatore ?? []) as unknown[]).map(String)
    : [];
  const risks = Array.isArray(p?.rischi) ? ((p?.rischi ?? []) as unknown[]).map(String) : [];
  return (
    <section
      aria-label="Da eseguire a mano"
      className="mt-4 rounded-ink border-2 border-ink bg-[#1c1a10] p-3"
    >
      <h4 className="text-sm font-semibold text-signal">Da eseguire a mano</h4>
      <p className="mt-1 text-xs text-text-dim">
        Nessuno strumento può farlo da una run: dopo l&rsquo;approvazione va fatto a mano.
      </p>
      {steps.length ? (
        <ol className="mt-2 list-decimal pl-5 text-sm">
          {steps.map((x) => (
            <li key={x}>{x}</li>
          ))}
        </ol>
      ) : (
        <p className="mt-2 text-sm text-text-dim">Nessuna istruzione nel payload.</p>
      )}
      {risks.length ? (
        <ul className="mt-2 list-disc pl-5 text-xs text-[#ffb4b3]">
          {risks.map((x) => (
            <li key={x}>{x}</li>
          ))}
        </ul>
      ) : null}
      {v.draft.status === 'executed' ? (
        <p className="mt-2 text-xs text-ok">Segnata come fatta.</p>
      ) : v.canMarkDone ? (
        <button
          type="button"
          onClick={onDone}
          disabled={busy}
          className="mt-3 rounded-ink border-2 border-ink bg-signal px-3 py-1.5 text-sm font-bold text-signal-ink disabled:opacity-60"
        >
          {busy ? 'Salvo…' : 'Segna come fatto'}
        </button>
      ) : v.draft.status === 'approved' || v.draft.status === 'edited' ? (
        <p className="mt-2 text-xs text-text-faint">
          Solo chi può approvare questa bozza la segna come fatta.
        </p>
      ) : null}
    </section>
  );
}

function Preview({ draft, color }: { draft: Draft; color: string }) {
  const p = draft.payload as Record<string, unknown> | null;
  // il piano nel browser ha la sua sezione (BrowserPlanSection): niente JSON grezzo qui
  if (p && typeof p.browser === 'object' && p.browser !== null) return null;
  if (p && Array.isArray(p.varianti))
    return (
      <ol className="grid gap-3 md:grid-cols-3" aria-label="Varianti">
        {(p.varianti as { hook: string; copy: string; cta: string }[]).map((v, i) => (
          <li key={v.hook} className="rounded-ink border-2 border-ink bg-surface-2 p-3.5">
            <p className="text-xs font-semibold text-text-faint">Variante {i + 1}</p>
            <p className="mt-1.5 font-display text-lg leading-snug" style={{ color }}>
              {v.hook}
            </p>
            <p className="mt-1.5 text-sm text-text-dim">{v.copy}</p>
            <span className="mt-3 inline-block rounded-ink border-2 border-ink bg-signal px-2.5 py-1 text-xs font-bold text-signal-ink">
              {v.cta}
            </span>
          </li>
        ))}
      </ol>
    );
  if (p && typeof p.testo === 'string')
    return (
      <div>
        <Balloon accent={color} className="max-w-xl text-[15px]">
          {p.testo}
        </Balloon>
        {typeof p.reviewId === 'string' ? (
          <p className="mt-3 text-xs text-text-faint">
            {(str(p.autore) ?? str(p.nome_contatto))
              ? `Risposta alla recensione di ${str(p.autore) ?? str(p.nome_contatto)}.`
              : 'Risposta a una recensione.'}{' '}
            Verrà pubblicata solo dopo l&rsquo;approvazione.
          </p>
        ) : null}
      </div>
    );
  return (
    <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 rounded-ink border border-line bg-cave-deep p-3 text-sm">
      {p && typeof p === 'object'
        ? Object.entries(p).map(([k, v]) => (
            <div key={k} className="contents">
              <dt className="text-text-faint">{k}</dt>
              <dd className="num break-words text-text">
                {typeof v === 'object' ? JSON.stringify(v) : String(v)}
              </dd>
            </div>
          ))
        : null}
    </dl>
  );
}

// ------------------------------------------------------------ dettaglio e decisioni
function Detail({
  v,
  onBack,
  onPlanApproved,
  onDeleted,
  onOpenDraft,
}: {
  v: DraftView;
  onBack?: () => void;
  /** La bozza è stata eliminata: si torna all'elenco. */
  onDeleted?: () => void;
  /** Un piano di Zeno approvato esce da "In attesa": si resta sul piano, tra le decise, per seguirne i passi. */
  onPlanApproved?: () => void;
  /** Apre una bozza prodotta da un passo del piano. */
  onOpenDraft?: (draftId: string) => void;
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
  const [busy, setBusy] = useState<null | 'approve' | 'edit' | 'reject' | 'done' | 'save'>(null);
  const [err, setErr] = useState<string | null>(null);
  const pending = d.status === 'pending';
  const del = useDeleteDrafts(workspaceId);
  const [confirmDelete, setConfirmDelete] = useState(false);
  // `original` è ciò che ha scritto l'agente; `current` è la versione sulla bozza (con l'eventuale modifica già salvata)
  const original = editableOf(d.originalPayload ?? d.payload);
  const current = editableOf(d.payload);
  const parts = useMemo(() => diffWords(original, text), [original, text]);
  const dirty = text !== current;
  const changed = text !== original;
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
      // SMS: il costo stimato è nel riquadro «Regola di spesa»; approvando si conferma quello, e solo quello
      const confirmCost = v.messageCost ?? undefined;
      if (kind === 'approve') await ds.decideDraft(workspaceId, d.id, { action: 'approve', confirmCost });
      else if (kind === 'reject') await ds.decideDraft(workspaceId, d.id, { action: 'reject', reason });
      else {
        let payload: unknown;
        try {
          payload = payloadFrom(d.payload, text);
        } catch {
          throw new Error('Il testo non è un JSON valido: controlla virgole e virgolette.');
        }
        await ds.decideDraft(workspaceId, d.id, { action: 'edit', payload, confirmCost });
      }
      if (userId) writeSaved(userId, d.id, null);
      setHasLocal(false);
      toast(
        kind === 'approve'
          ? 'Approvata. Alfred ne prende nota.'
          : kind === 'edit'
            ? 'Modifica salvata e approvata.'
            : 'Rifiutata, con il tuo motivo.',
        'ok',
      );
      setMode('view');
      if (kind !== 'reject' && isZenoPlan(d)) onPlanApproved?.();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Decisione non riuscita.');
    } finally {
      setBusy(null);
    }
  }
  /** "Salva" senza approvare: la modifica va sulla bozza (la vedono tutti); poi si esce dalla modifica e il blocco si rilascia. */
  async function save() {
    if (!workspaceId) return;
    setBusy('save');
    setErr(null);
    let payload: unknown;
    try {
      payload = payloadFrom(d.payload, text);
    } catch {
      setBusy(null);
      setErr('Il testo non è un JSON valido: controlla virgole e virgolette.');
      return;
    }
    try {
      await ds.updateDraftPayload(workspaceId, d.id, payload as JsonValue, d.updatedAt);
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
  async function markDone() {
    if (!workspaceId) return;
    setBusy('done');
    setErr(null);
    try {
      await ds.markDraftDone(workspaceId, d.id);
      toast('Segnata come fatta.', 'ok');
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Non riesco a segnarla come fatta.');
    } finally {
      setBusy(null);
    }
  }
  async function startEdit() {
    if (!workspaceId) return;
    try {
      await ds.lockDraft(workspaceId, d.id, true);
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

  const locked = v.lockedByOther;
  const disabledAll = !v.canDecide || locked || busy != null;

  return (
    <Panel
      className="min-w-0 overflow-hidden max-md:flex max-md:flex-col max-md:gap-5 max-md:overflow-visible max-md:px-4 max-md:pb-4 sm:max-md:px-5 sm:max-md:pb-5"
      tone
    >
      {/* telefono: il corpo sta senza contenitore (contents), la barra fissa sale fin dove inizia la scheda */}
      <div className="relative border-b-2 border-ink p-4 sm:p-5 max-md:-mx-4 sm:max-md:-mx-5">
        {d.requiresCapo ? <SpeedLines color="#f1b855" x="96%" y="0%" /> : null}
        {onBack ? (
          <button
            type="button"
            onClick={onBack}
            className="relative mb-3 inline-flex h-11 items-center gap-1.5 text-sm text-text-dim hover:text-text"
          >
            <ArrowLeft size={15} aria-hidden /> Tutte le bozze
          </button>
        ) : null}
        <div className="relative flex flex-wrap items-start gap-3">
          <AgentAvatar name={v.agent.name} color={v.agent.color} size={48} />
          <div className="min-w-0 flex-1 basis-40">
            <h2 className="break-words font-display text-xl leading-snug sm:text-2xl">{d.title}</h2>
            <p className="mt-1 text-sm text-text-dim">
              {v.agent.name}
              {v.client ? ` · ${v.client.name}` : ''} · {relTime(d.createdAt, now)}
            </p>
            <p className="mt-2 flex flex-wrap items-center gap-1.5">
              <Badge color={STATUS[d.status].color}>{STATUS[d.status].label}</Badge>
              <LevelBadge level={d.level} />
              {d.isPublication ? <Badge color="#f1b855">Pubblica all&rsquo;esterno</Badge> : null}
              {d.requiresCapo ? <Badge color="#f1b855">Solo il Capo</Badge> : null}
            </p>
          </div>
          {d.estimatedCostEur ? (
            <div className="relative shrink-0 rounded-ink border-2 border-ink bg-[#2a1517] px-3 py-2 text-right max-md:flex max-md:w-full max-md:items-baseline max-md:justify-between">
              <p className="text-[11px] text-[#ffb4b3]">Spesa stimata</p>
              <p className="num text-2xl font-semibold text-[#ffd0cf]">{eur(d.estimatedCostEur)}</p>
            </div>
          ) : null}
        </div>
      </div>

      <div className="flex flex-col gap-5 p-4 sm:p-5 max-md:contents">
        {locked ? (
          <p
            role="status"
            className="flex items-center gap-2 rounded-ink border border-[#86bbea]/60 bg-[#10202e] px-3 py-2 text-sm text-[#bcdcf5]"
          >
            <Lock size={16} aria-hidden /> {v.lockedByName} sta modificando questa bozza: decidi quando ha
            finito.
          </p>
        ) : null}

        {v.spend ? (
          <section
            aria-label="Regola di spesa"
            className="rounded-ink border-2 border-ink bg-[#2a1517] px-4 py-3 text-sm"
          >
            <p className="font-semibold text-[#ffd0cf]">
              {v.spend.mode === 'confirm'
                ? 'Serve la conferma del Capo'
                : 'Entro il tetto mensile: parte in autonomia'}
            </p>
            <p className="mt-1 text-[#ffb4b3]">
              Tetto mensile del workspace <span className="num font-semibold">{eur(v.spend.capEur)}</span>
              {' · '}speso nel mese <span className="num font-semibold">{eur(v.spend.spentMonthEur)}</span>
              {d.estimatedCostEur ? (
                <>
                  {' · '}questa bozza <span className="num font-semibold">{eur(d.estimatedCostEur)}</span>
                </>
              ) : null}
              .
            </p>
            {v.spend.reasons.length ? (
              <ul className="mt-1.5 list-disc pl-5 text-[13px] text-[#ffb4b3]">
                {v.spend.reasons.map((r) => (
                  <li key={r}>{r}</li>
                ))}
              </ul>
            ) : null}
            {pending && v.spend.mode === 'confirm' && !v.messageCost ? (
              <p className="mt-1.5 text-[13px] text-[#ffd0cf]">
                Approvando confermi la spesa: nel Drive simulato finiranno le creatività e il costo entrerà
                nel registro.
              </p>
            ) : null}
          </section>
        ) : null}

        <section aria-label="Anteprima">
          <h3 className="mb-2 text-sm font-semibold text-text-dim">Anteprima</h3>
          {mode === 'edit' ? (
            <div className="flex flex-col gap-3">
              <label htmlFor="editor" className="text-xs font-medium text-text-dim">
                Modifica il contenuto
              </label>
              <Textarea
                id="editor"
                value={text}
                onChange={(e) => setText(e.target.value)}
                className="min-h-36 font-mono text-[13px]"
              />
              <div>
                <p className="mb-1.5 text-xs font-medium text-text-dim">
                  Differenze rispetto all&rsquo;originale
                </p>
                <p
                  className="max-h-52 overflow-auto whitespace-pre-wrap break-words rounded-ink border border-line bg-cave-deep p-3 font-mono text-[13px] leading-relaxed"
                  aria-live="polite"
                >
                  {changed ? (
                    parts.map((p, i) => (
                      <span
                        // biome-ignore lint/suspicious/noArrayIndexKey: i frammenti del diff non hanno un id e l'ordine è stabile
                        key={`${i}-${p.value.slice(0, 6)}`}
                        className={
                          p.added
                            ? 'rounded-[2px] bg-[#15301f] text-[#a8f0c4]'
                            : p.removed
                              ? 'rounded-[2px] bg-[#3a1a1d] text-[#ffb4b3] line-through'
                              : 'text-text-dim'
                        }
                      >
                        {p.value}
                      </span>
                    ))
                  ) : (
                    <span className="text-text-faint">Nessuna modifica ancora.</span>
                  )}
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button
                  variant="primary"
                  disabled={!changed || busy != null}
                  onClick={() => void run('edit')}
                >
                  {busy === 'edit' ? <WorkOrb /> : null}
                  {busy === 'edit' ? 'Salvo…' : 'Salva e approva'}
                </Button>
                <Button variant="secondary" disabled={!dirty || busy != null} onClick={() => void save()}>
                  {busy === 'save' ? <WorkOrb /> : null}
                  {busy === 'save' ? 'Salvo…' : 'Salva'}
                </Button>
                <Button
                  variant="ghost"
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
                «Salva» tiene la modifica sulla bozza senza approvarla (la vedono tutti; poi tornano Approva e
                Rifiuta); «Salva e approva» la rende definitiva.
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
                <Preview draft={d} color={v.agent.color} />
              )}
              <McpCall draft={d} />
              <BrowserPlanSection draft={d} />
              {v.executionMode === 'manual' ? (
                <ManualSteps v={v} busy={busy === 'done'} onDone={() => void markDone()} />
              ) : null}
            </>
          )}
          {(d.status === 'approved' || d.status === 'edited') &&
          (v.executionMode === 'mcp' || v.executionMode === 'browser') ? (
            <p className="mt-3 rounded-ink border border-line bg-cave-deep p-3 text-xs text-text-dim">
              Approvata. La esegue da sola il computer di chi l&rsquo;ha approvata, appena è acceso,{' '}
              {v.executionMode === 'browser' ? 'con il browser' : 'con il connettore'}. L&rsquo;esito arriva
              qui e nel feed.
            </p>
          ) : null}
          {(d.status === 'executed' || d.status === 'failed') && v.executionMode !== 'manual' ? (
            <p className="mt-3 rounded-ink border border-line bg-cave-deep p-3 text-xs text-text-dim">
              {v.executionMode === 'mcp' || v.executionMode === 'browser'
                ? d.status === 'executed'
                  ? `Azione eseguita${d.executedAt ? ` il ${dateTime(d.executedAt)}` : ''}, una volta sola.`
                  : 'L\u2019esecuzione non è riuscita. Il motivo è nel feed.'
                : d.status === 'executed'
                  ? `Azione eseguita (simulata)${d.executedAt ? ` il ${dateTime(d.executedAt)}` : ''}: una sola volta, con l'id della bozza come chiave di idempotenza.`
                  : 'L\u2019esecuzione simulata non è riuscita: si può ritentare (al massimo 3 tentativi in tutto).'}
            </p>
          ) : null}
          {d.diff && d.status === 'edited' ? (
            <p className="mt-3 rounded-ink border border-line bg-cave-deep p-3 text-xs text-text-dim">
              Questa versione è stata modificata dopo la proposta dell&rsquo;agente: la differenza è salvata
              come segnale di apprendimento.
            </p>
          ) : null}
        </section>

        <section className="grid gap-4 md:grid-cols-2" aria-label="Contesto">
          <div>
            <h3 className="mb-1.5 text-sm font-semibold text-text-dim">Perché l&rsquo;agente lo propone</h3>
            <p className="max-w-[60ch] text-sm leading-relaxed">
              {d.rationale || 'Nessuna motivazione indicata.'}
            </p>
            {d.estimatedImpact ? (
              <p className="mt-2 text-sm text-text-dim">
                Impatto stimato: <span className="text-text">{d.estimatedImpact}</span>
              </p>
            ) : null}
          </div>
          <div>
            <h3 className="mb-1.5 text-sm font-semibold text-text-dim">Chi ha fatto cosa</h3>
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
                <li className="text-[#ffb4b3]">Motivo del rifiuto: {d.decisionReason}</li>
              ) : null}
            </ol>
          </div>
        </section>

        <DraftDriveSection draft={d} deciderName={v.decidedByName} />

        {pending && mode !== 'edit' ? (
          <section
            aria-label="Decisione"
            // telefono: tutta la zona di decisione (anche il perché i pulsanti sono spenti) resta in basso sopra la navigazione
            className="flex flex-col gap-3 border-t-2 border-ink pt-4 max-md:sticky max-md:bottom-[var(--nav-h)] max-md:z-20 max-md:-mx-4 max-md:max-h-[55dvh] max-md:gap-2 max-md:overflow-y-auto max-md:bg-surface-1 max-md:px-4 max-md:py-2.5 max-md:shadow-[0_-8px_16px_-8px_rgb(0_0_0/0.6)] sm:max-md:-mx-5 sm:max-md:px-5"
          >
            {mode === 'reject' ? (
              <div className="flex flex-col gap-2.5">
                <label htmlFor="motivo" className="text-sm font-medium">
                  Perché la rifiuti? <span className="text-text-dim">Alfred lo userà per imparare.</span>
                </label>
                <Textarea
                  id="motivo"
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  placeholder="Es.: troppo commerciale per una risposta pubblica"
                />
                <div className="flex flex-wrap gap-2">
                  <Button
                    variant="danger"
                    disabled={!reason.trim() || disabledAll}
                    onClick={() => void run('reject')}
                  >
                    {busy === 'reject' ? <WorkOrb /> : null}
                    Conferma il rifiuto
                  </Button>
                  <Button variant="ghost" onClick={() => setMode('view')}>
                    Annulla
                  </Button>
                </div>
              </div>
            ) : (
              // telefono: la barra delle azioni resta in basso, sopra la barra di navigazione, raggiungibile col pollice
              <div className="flex flex-wrap items-center gap-2 max-md:flex-nowrap">
                <Button
                  variant="primary"
                  size="lg"
                  className="max-md:min-w-0 max-md:flex-1 max-md:px-3"
                  disabled={disabledAll}
                  aria-describedby={!v.canDecide ? 'perche-no' : undefined}
                  onClick={() => void run('approve')}
                >
                  {busy === 'approve' ? <WorkOrb /> : <ThumbsUp size={18} weight="fill" aria-hidden />}
                  {busy === 'approve' ? (
                    'Approvo…'
                  ) : d.estimatedCostEur ? (
                    <>
                      <span className="max-md:hidden">Approva la spesa di {eur(d.estimatedCostEur)}</span>
                      <span className="truncate md:hidden">Approva {eur(d.estimatedCostEur)}</span>
                    </>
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
                  variant="danger"
                  size="lg"
                  className={SIDE_BTN}
                  disabled={disabledAll}
                  onClick={() => setMode('reject')}
                >
                  <ThumbsDown size={18} aria-hidden /> Rifiuta
                </Button>
              </div>
            )}
            {savedOnServer && mode === 'view' ? (
              <p className="text-sm text-text-dim" role="status">
                Questa bozza ha una modifica salvata e non ancora approvata: «Approva» approva la versione
                salvata, «Modifica» la riprende.
              </p>
            ) : null}
            {hasLocal && mode === 'view' && pending ? (
              <p className="text-sm text-warn" role="status">
                Hai una modifica tenuta solo su questo browser (il server non rispondeva): premi «Modifica» e
                poi «Salva» per metterla sulla bozza.
              </p>
            ) : null}
            {!v.canDecide ? (
              <p id="perche-no" className="flex items-center gap-2 text-sm text-text-dim max-md:order-first">
                <Lock size={15} aria-hidden /> {v.cannotDecideReason}
              </p>
            ) : null}
            {err ? (
              <p role="alert" className="text-sm text-bad">
                {err}
              </p>
            ) : null}
          </section>
        ) : null}

        <section aria-label="Voto" className="flex flex-wrap items-center gap-3 border-t border-line pt-4">
          <p className="text-sm text-text-dim">Quanto è buona questa consegna?</p>
          <div role="radiogroup" aria-label="Voto da 1 a 5" className="flex gap-1">
            {[1, 2, 3, 4, 5].map((n) => (
              <button
                key={n}
                type="button"
                role="radio"
                aria-checked={v.vote === n}
                aria-label={`${n} su 5`}
                disabled={!canVote}
                onClick={() => void vote(n)}
                className="grid h-11 w-11 place-items-center rounded-ink text-text-faint transition-colors hover:text-signal disabled:cursor-not-allowed disabled:hover:text-text-faint aria-checked:text-signal"
              >
                <Star size={22} weight={v.vote != null && n <= v.vote ? 'fill' : 'regular'} aria-hidden />
              </button>
            ))}
          </div>
          {v.vote ? <span className="text-xs text-text-faint">Il tuo voto: {v.vote}/5</span> : null}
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
                if (ok) onDeleted?.();
              })
            }
          />
        ) : null}
      </div>
    </Panel>
  );
}
