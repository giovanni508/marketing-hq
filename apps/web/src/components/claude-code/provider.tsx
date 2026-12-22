'use client';

import { CLAUDE_CODE_EVENTS_PAGE, type ClaudeCodeEvent } from '@hq/core/browser';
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
  addClaudeCodeEvents,
  type ClaudeCodeStatus,
  canUseClaudeCode,
  claudeCodePollMs,
  claudeCodeStatus,
} from '@/lib/claude-code';
import { oneAtATime } from '@/lib/one-at-a-time';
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

/**
 * Rilegge ogni tanto finché serve (`claudeCodePollMs`), non con la scheda del browser nascosta. Restituisce l'ora
 * dell'ultimo giro: mentre si apre dopo un po' si suggerisce di guardare il computer, e dopo tre minuti si riprova.
 */
function usePolling(session: ClaudeCodeSessionView | null, refresh: () => unknown): Date {
  const ds = useDataSource();
  const [now, setNow] = useState(() => ds.now());
  const every = claudeCodePollMs(session, now);
  // biome-ignore lint/correctness/useExhaustiveDependencies: conta anche un'altra richiesta, o la fase che cambia
  useEffect(() => {
    setNow(ds.now());
    if (every === null) return;
    const t = setInterval(() => {
      setNow(ds.now());
      if (!document.hidden) refresh();
    }, every);
    return () => clearInterval(t);
  }, [ds, every, refresh, session?.phase, session?.requestedAt]);
  return now;
}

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
  const { refresh } = q;
  const now = usePolling(mine, refresh);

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
  const [inTurn] = useState(oneAtATime);
  const shown = useRef(id);
  shown.current = id;

  const load = useCallback(() => {
    if (!workspaceId || !id) return;
    void inTurn(id, async () => {
      let error: string | null = null;
      try {
        for (;;) {
          const last = read.get(id)?.at(-1)?.seq;
          const page = await ds.listClaudeCodeEvents(
            workspaceId,
            id,
            last === undefined ? {} : { afterSeq: last },
          );
          read.set(id, addClaudeCodeEvents(read.get(id) ?? [], page));
          // dopo una pausa lunga i nuovi possono essere più di una pagina
          if (last === undefined || page.length < CLAUDE_CODE_EVENTS_PAGE) break;
        }
      } catch (e) {
        error = e instanceof Error ? e.message : 'Non riesco a leggere la conversazione.';
      }
      // intanto si può essere passati alla sessione di un'altra persona
      if (shown.current !== id) return;
      const events = read.get(id) ?? null;
      setState((s) => (s.id === id && s.events === events && s.error === error ? s : { id, events, error }));
    });
  }, [ds, workspaceId, id, inTurn]);

  useEffect(() => {
    if (!workspaceId || !id) return;
    load();
    return ds.subscribe(workspaceId, 'claudeCode', load);
  }, [ds, workspaceId, id, load]);
  usePolling(session, load);

  const mine = state.id === id ? state : null;
  const events = mine?.events ?? (id ? read.get(id) : undefined);
  return { events: events ?? [], loading: id != null && !events && !mine?.error, error: mine?.error ?? null };
}
