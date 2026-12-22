'use client';

import { Button } from '@hq/ui';
import { ArrowsClockwise } from '@phosphor-icons/react';
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { passFocus } from '@/components/pass-focus';
import { useDataSource } from '@/data/provider';
import type { ConnectionsPerson, Id } from '@/data/types';
import {
  lastCheckText,
  needsAutoRefresh,
  REFRESH_PENDING_TEXT,
  refreshPending,
} from '@/lib/aggiorna-connettori';
import { useApp } from '@/lib/app-context';

/**
 * "Aggiorna i connettori" (decisioni 377-378): un pulsante che fa ricontrollare i connettori del MIO computer, e il
 * controllo automatico all'apertura delle pagine Collega Claude e Connessioni se l'ultimo ha più di 10 minuti.
 * Le spie si aggiornano da sole (Realtime su `connector_status` + rilettura ogni 5 secondi mentre si aspetta).
 */

// ---- controllo in corso, condiviso tra pulsante e controllo automatico (stessa agenzia)
const started = new Map<Id, string>();
const listeners = new Set<() => void>();
function setStarted(ws: Id, at: string | null) {
  if (at) started.set(ws, at);
  else started.delete(ws);
  for (const l of listeners) l();
}
function useStarted(ws: Id | null): string | null {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => void listeners.delete(cb);
    },
    () => (ws ? (started.get(ws) ?? null) : null),
    () => null,
  );
}

export const GIVE_UP_TEXT =
  'Il computer non ha ancora risposto: controlla che HQ Lab sia acceso (icona in basso a destra) e riprova.';

export function useRefreshConnectors(me: ConnectionsPerson | null, reload: () => void) {
  const ds = useDataSource();
  const { workspaceId } = useApp();
  const startedAt = useStarted(workspaceId);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // il contatore serve solo a rifare il rendering (e rileggere l'orologio) ogni 5 secondi mentre si aspetta
  const [, setTick] = useState(0);
  const lastCheckedAt = me?.lastCheckedAt ?? null;
  const nowMs = ds.now().getTime();
  const pending = refreshPending(startedAt, lastCheckedAt, nowMs);

  // mentre si aspetta: si rilegge lo stato ogni 5 secondi (oltre al Realtime)
  useEffect(() => {
    if (!startedAt) return;
    const t = setInterval(() => {
      setTick((n) => n + 1);
      reload();
    }, 5000);
    return () => clearInterval(t);
  }, [startedAt, reload]);

  // finito, o scaduto il tempo: si smette di aspettare (se scaduto, lo si dice)
  useEffect(() => {
    if (!startedAt || !workspaceId || pending) return;
    setStarted(workspaceId, null);
    if (lastCheckedAt == null || new Date(lastCheckedAt).getTime() < new Date(startedAt).getTime())
      setError(GIVE_UP_TEXT);
  }, [startedAt, pending, workspaceId, lastCheckedAt]);

  const run = useCallback(
    async (silent = false) => {
      if (!workspaceId) return;
      if (!silent) setError(null);
      setBusy(true);
      try {
        const r = await ds.refreshMyConnectors(workspaceId);
        setStarted(workspaceId, r.startedAt);
        setTick((n) => n + 1);
        reload();
      } catch (e) {
        if (!silent)
          setError(e instanceof Error ? e.message : 'Non sono riuscito ad aggiornare i connettori.');
      } finally {
        setBusy(false);
      }
    },
    [ds, workspaceId, reload],
  );
  return { run, busy, pending, error, lastCheckedAt, nowMs };
}

/**
 * Controllo automatico: una volta per apertura della pagina, se il mio computer è acceso e l'ultimo controllo ha più
 * di 10 minuti (o non c'è). Gli errori restano zitti: è solo un aiuto, c'è il pulsante.
 */
export function useAutoRefreshConnectors(me: ConnectionsPerson | null, reload: () => void) {
  const ds = useDataSource();
  const { workspaceId, role } = useApp();
  const done = useRef(false);
  useEffect(() => {
    if (done.current || !me || !workspaceId || role === 'viewer') return;
    done.current = true;
    if (!me.devices.some((d) => d.online)) return;
    if (!needsAutoRefresh(me.lastCheckedAt, ds.now().getTime())) return;
    ds.refreshMyConnectors(workspaceId).then(
      (r) => {
        setStarted(workspaceId, r.startedAt);
        reload();
      },
      () => {},
    );
  }, [me, workspaceId, role, ds, reload]);
}

/** Per `/connessioni`: apre il controllo automatico a livello di pagina, qualunque scheda sia aperta. */
export function AutoRefreshOnOpen({ me, reload }: { me: ConnectionsPerson | null; reload: () => void }) {
  useAutoRefreshConnectors(me, reload);
  return null;
}

export function RefreshConnectorsView({
  pending,
  busy,
  lastCheckedAt,
  nowMs,
  error,
  onRefresh,
}: {
  pending: boolean;
  busy: boolean;
  lastCheckedAt: string | null;
  nowMs: number;
  error: string | null;
  onRefresh: () => void;
}) {
  const working = pending || busy;
  const status = useRef<HTMLParagraphElement>(null);
  return (
    <div className="flex flex-col gap-1.5" data-testid="aggiorna-connettori">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
        <Button
          size="sm"
          onClick={() => {
            onRefresh();
            // il pulsante si spegne per circa un minuto: il fuoco passa a ciò che dice come va
            passFocus(() => status.current);
          }}
          disabled={working}
          aria-busy={working}
        >
          <ArrowsClockwise size={14} weight="bold" aria-hidden className={working ? 'animate-spin' : ''} />
          Aggiorna i connettori
        </Button>
        <p ref={status} tabIndex={-1} role="status" className="text-xs text-text-dim">
          {working ? REFRESH_PENDING_TEXT : lastCheckText(lastCheckedAt, nowMs)}
        </p>
      </div>
      {error ? (
        <p role="alert" className="max-w-[60ch] text-xs text-warn">
          {error}
        </p>
      ) : null}
    </div>
  );
}

/** Il pulsante per la propria riga: Collega Claude e Connessioni (scheda "Persone e computer"). */
export function RefreshConnectors({ me, reload }: { me: ConnectionsPerson | null; reload: () => void }) {
  const { role } = useApp();
  const r = useRefreshConnectors(me, reload);
  if (role === 'viewer' || !me) return null;
  return (
    <RefreshConnectorsView
      pending={r.pending}
      busy={r.busy}
      lastCheckedAt={r.lastCheckedAt}
      nowMs={r.nowMs}
      error={r.error}
      onRefresh={() => void r.run()}
    />
  );
}
