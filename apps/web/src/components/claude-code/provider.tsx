'use client';

import { CLAUDE_CODE_EVENTS_PAGE, type ClaudeCodeEvent, isClaudeCodeOpen } from '@hq/core/browser';
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useDataSource, useQuery } from '@/data/provider';
import type { ClaudeCodeSessionView, Id } from '@/data/types';
import { useApp } from '@/lib/app-context';
import {
  CLAUDE_CODE_POLL_MS,
  type ClaudeCodeStatus,
  canUseClaudeCode,
  claudeCodeStatus,
} from '@/lib/claude-code';
import { useDock } from '../shell/dock-context';

interface ClaudeCode {
  /** Chi guarda soltanto non apre Claude Code: per lui bottone e canale non esistono. */
  can: boolean;
  mine: ClaudeCodeSessionView | null;
  /** Per il Capo: le sessioni degli altri usate oggi o ancora aperte. */
  others: ClaudeCodeSessionView[];
  status: ClaudeCodeStatus;
  /** Si sta aprendo: il computer è stato chiamato e la finestra non c'è ancora. */
  opening: boolean;
  loading: boolean;
  /** Perché l'ultimo clic non ha aperto niente (frase pronta da leggere). */
  error: string | null;
  busy: boolean;
  /** Apre una finestra sul computer (gli agenti già aperti non si raddoppiano) e mostra il canale. */
  start: () => Promise<void>;
  /**
   * Il clic su «Passa a Claude Code»: la prima volta porta al canale, dove c'è scritto chi legge la conversazione prima
   * del bottone che apre davvero; dalle volte dopo apre subito.
   */
  enter: () => void;
  close: () => Promise<void>;
}

const Ctx = createContext<ClaudeCode | null>(null);

export function useClaudeCode(): ClaudeCode {
  const v = useContext(Ctx);
  if (!v) throw new Error('useClaudeCode fuori da ClaudeCodeProvider');
  return v;
}

/** Ogni quanto rileggere a finestra aperta: avvisa già il tempo reale, questo serve se si interrompe. */
const OPEN_POLL_MS = 10_000;

/** Lo stato di «Passa a Claude Code», uno per tutta l'app: bottone, chat, pagina Chat e Officina lo leggono da qui. */
export function ClaudeCodeProvider({ children }: { children: ReactNode }) {
  const { workspaceId, clientId, role } = useApp();
  const ds = useDataSource();
  const { showClaudeCode } = useDock();
  const can = role != null && canUseClaudeCode(role);
  const q = useQuery(
    can ? workspaceId : null,
    ['claudeCode'],
    async (d) => (can && workspaceId ? d.getClaudeCode(workspaceId) : { mine: null, others: [] }),
    [workspaceId, can],
  );
  const mine = q.data?.mine ?? null;
  const others = q.data?.others;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const phase = mine?.phase;
  const opening = phase === 'in_coda' || phase === 'apertura';
  // mentre si apre il tempo conta: dopo un po' si suggerisce di guardare il computer, dopo tre minuti si riprova
  const [now, setNow] = useState(() => ds.now());
  const { refresh } = q;
  useEffect(() => {
    setNow(ds.now());
    if (!phase || !isClaudeCodeOpen(phase)) return;
    const t = setInterval(
      () => {
        setNow(ds.now());
        if (!document.hidden) void refresh();
      },
      opening ? CLAUDE_CODE_POLL_MS : OPEN_POLL_MS,
    );
    return () => clearInterval(t);
  }, [ds, phase, opening, refresh]);

  // cambiando agenzia l'errore di prima non riguarda più niente
  // biome-ignore lint/correctness/useExhaustiveDependencies: conta il cambio di agenzia
  useEffect(() => setError(null), [workspaceId]);

  const start = useCallback(async () => {
    showClaudeCode();
    if (!workspaceId) return;
    setBusy(true);
    setError(null);
    try {
      await ds.startClaudeCode(workspaceId, { clientId });
      await refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Claude Code non si è aperto. Riprova.');
    } finally {
      setBusy(false);
    }
  }, [ds, workspaceId, clientId, refresh, showClaudeCode]);

  const first = !mine && !q.error;
  const enter = useCallback(() => {
    if (first) showClaudeCode();
    else void start();
  }, [first, showClaudeCode, start]);

  const id = mine?.id;
  const close = useCallback(async () => {
    if (!workspaceId || !id) return;
    setBusy(true);
    setError(null);
    try {
      await ds.closeClaudeCode(workspaceId, id);
      await refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Non sono riuscito a chiudere la sessione. Riprova.');
    } finally {
      setBusy(false);
    }
  }, [ds, workspaceId, id, refresh]);

  const value = useMemo<ClaudeCode>(
    () => ({
      can,
      mine,
      others: others ?? [],
      status: claudeCodeStatus(mine, now),
      opening,
      loading: q.loading && !q.data,
      error,
      busy,
      start,
      enter,
      close,
    }),
    [can, mine, others, now, opening, q.loading, q.data, error, busy, start, enter, close],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

/** Ciò che si è già letto di una sessione: riaprendo il canale la conversazione c'è subito. */
const read = new Map<Id, ClaudeCodeEvent[]>();

/** La conversazione di una sessione, che cresce in tempo reale: si chiedono solo gli eventi nuovi. */
export function useClaudeCodeEvents(
  workspaceId: Id | null,
  session: ClaudeCodeSessionView | null,
): { events: ClaudeCodeEvent[]; loading: boolean; error: string | null } {
  const ds = useDataSource();
  const id = session?.id ?? null;
  const [state, setState] = useState<{
    id: Id | null;
    events: ClaudeCodeEvent[] | null;
    error: string | null;
  }>({
    id: null,
    events: null,
    error: null,
  });
  const asking = useRef(false);
  const again = useRef(false);

  const load = useCallback(async () => {
    if (!workspaceId || !id) return;
    // un avviso arrivato durante la lettura ne fa partire un'altra subito dopo: niente eventi persi, niente code
    if (asking.current) {
      again.current = true;
      return;
    }
    asking.current = true;
    try {
      do {
        again.current = false;
        const had = read.get(id) ?? [];
        const last = had.at(-1)?.seq;
        const fresh = await ds.listClaudeCodeEvents(
          workspaceId,
          id,
          last === undefined ? {} : { afterSeq: last },
        );
        const all = fresh.length
          ? [...had, ...fresh.filter((e) => last === undefined || e.seq > last)].slice(
              -4 * CLAUDE_CODE_EVENTS_PAGE,
            )
          : had;
        read.set(id, all);
        setState((s) => (s.id === id && s.events === all && !s.error ? s : { id, events: all, error: null }));
      } while (again.current);
    } catch (e) {
      setState({
        id,
        events: read.get(id) ?? null,
        error: e instanceof Error ? e.message : 'Non riesco a leggere la conversazione.',
      });
    } finally {
      asking.current = false;
    }
  }, [ds, workspaceId, id]);

  const open = session != null && isClaudeCodeOpen(session.phase);
  useEffect(() => {
    if (!workspaceId || !id) return;
    void load();
    const off = ds.subscribe(workspaceId, 'claudeCode', () => void load());
    const t = open ? setInterval(() => !document.hidden && void load(), OPEN_POLL_MS) : undefined;
    return () => {
      off();
      clearInterval(t);
    };
  }, [ds, workspaceId, id, open, load]);

  const mine = state.id === id ? state : null;
  const events = mine?.events ?? (id ? read.get(id) : undefined);
  return { events: events ?? [], loading: id != null && !events && !mine?.error, error: mine?.error ?? null };
}
