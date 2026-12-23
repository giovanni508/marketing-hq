'use client';

import { type AccountDiscovery, isDiscoveryActive } from '@hq/core/browser';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useDataSource } from '@/data/provider';
import { DISCOVERY_MAX_POLL_ERRORS, DISCOVERY_POLL_MS, explainStartError } from '@/lib/account-discovery';

/**
 * Una ricerca di account sul computer di chi chiede: la avvia, la segue con un polling leggero e la annulla. `onDone`
 * arriva quando finisce bene (la ricerca social può aver agganciato qualcosa da sola).
 */
export function useDiscovery(workspaceId: string, onDone?: () => void) {
  const ds = useDataSource();
  const [discovery, setDiscovery] = useState<AccountDiscovery | null>(null);
  const [busy, setBusy] = useState<'starting' | 'cancelling' | null>(null);
  const [startError, setStartError] = useState<string | null>(null);
  const [startedAt, setStartedAt] = useState(0);
  const [, setTick] = useState(0);
  const alive = useRef(true);
  const runId = useRef(0);
  const done = useRef(onDone);
  useEffect(() => {
    done.current = onDone;
  });

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      runId.current++;
    };
  }, []);

  // il tempo che passa, per "da 12 secondi" e per l'avviso del computer spento
  const active = discovery !== null && isDiscoveryActive(discovery.phase);
  useEffect(() => {
    if (!active) return;
    const t = setInterval(() => setTick((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, [active]);

  const poll = useCallback(
    async (id: string, my: number) => {
      let errors = 0;
      for (;;) {
        await new Promise((r) => setTimeout(r, DISCOVERY_POLL_MS));
        if (!alive.current || runId.current !== my) return;
        try {
          const d = await ds.getAccountDiscovery(workspaceId, id);
          if (!alive.current || runId.current !== my) return;
          errors = 0;
          setDiscovery(d);
          if (isDiscoveryActive(d.phase)) continue;
          if (d.phase === 'fatto') done.current?.();
          return;
        } catch {
          if (++errors >= DISCOVERY_MAX_POLL_ERRORS) {
            if (alive.current && runId.current === my)
              setDiscovery((cur) =>
                cur
                  ? {
                      ...cur,
                      phase: 'errore',
                      error: 'Non riesco più a controllare la ricerca: controlla la connessione e riprova.',
                    }
                  : cur,
              );
            return;
          }
        }
      }
    },
    [ds, workspaceId],
  );

  /** Mostra una ricerca già fatta o, se è ancora in corso (pagina riaperta), la segue. */
  const resume = useCallback(
    (d: AccountDiscovery) => {
      const my = ++runId.current;
      setDiscovery(d);
      setStartedAt(Date.parse(d.createdAt));
      if (isDiscoveryActive(d.phase)) void poll(d.id, my);
    },
    [poll],
  );

  async function run(start: () => Promise<AccountDiscovery>) {
    if (busy) return;
    setBusy('starting');
    setStartError(null);
    const my = ++runId.current;
    try {
      const d = await start();
      if (!alive.current || runId.current !== my) return;
      setDiscovery(d);
      setStartedAt(Date.now());
      void poll(d.id, my);
    } catch (e) {
      if (alive.current) setStartError(explainStartError(e instanceof Error ? e.message : ''));
    } finally {
      if (alive.current) setBusy(null);
    }
  }

  async function cancel() {
    if (!discovery || busy) return;
    setBusy('cancelling');
    runId.current++;
    try {
      const d = await ds.cancelAccountDiscovery(workspaceId, discovery.id);
      if (alive.current) setDiscovery(d);
    } catch {
      if (alive.current) setDiscovery({ ...discovery, phase: 'annullato' });
    } finally {
      if (alive.current) setBusy(null);
    }
  }

  return {
    discovery,
    elapsedMs: active ? Date.now() - startedAt : 0,
    busy,
    startError,
    run,
    resume,
    cancel,
  };
}
