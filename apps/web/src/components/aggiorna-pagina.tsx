'use client';

import { Button } from '@hq/ui';
import { ArrowsClockwise } from '@phosphor-icons/react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useRefreshBus } from '@/data/provider';
import {
  REFRESH_FAILED_TEXT,
  REFRESH_ON_RETURN_MS,
  refreshedText,
  shouldAutoRefresh,
} from '@/lib/aggiorna-pagina';

/**
 * Pulsante "Aggiorna" di una pagina (decisione 439): rilegge insieme tutte le letture dentro `RefreshScope`, senza
 * ricaricare il browser. Si aggiorna anche da solo ogni 30 secondi con la scheda in primo piano, e subito quando si
 * torna sulla scheda dopo più di 10 secondi.
 */
export function PageRefresh() {
  const bus = useRefreshBus();
  const [lastAt, setLastAt] = useState<number>(() => Date.now());
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const busyRef = useRef(false);
  const lastRef = useRef(lastAt);

  const refresh = useCallback(async () => {
    if (!bus || busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    try {
      const failures = await bus.refreshAll();
      setFailed(failures > 0);
      const at = Date.now();
      lastRef.current = at;
      setLastAt(at);
      setNowMs(at);
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }, [bus]);

  useEffect(() => {
    const visible = () => document.visibilityState === 'visible';
    // ogni 5 secondi: si aggiorna la scritta "x s fa" e, passati 30 secondi, si rilegge tutto
    const t = setInterval(() => {
      const now = Date.now();
      setNowMs(now);
      if (
        shouldAutoRefresh({
          visible: visible(),
          busy: busyRef.current,
          lastAtMs: lastRef.current,
          nowMs: now,
        })
      )
        void refresh();
    }, 5000);
    const onReturn = () => {
      if (visible() && Date.now() - lastRef.current >= REFRESH_ON_RETURN_MS) void refresh();
    };
    document.addEventListener('visibilitychange', onReturn);
    window.addEventListener('focus', onReturn);
    return () => {
      clearInterval(t);
      document.removeEventListener('visibilitychange', onReturn);
      window.removeEventListener('focus', onReturn);
    };
  }, [refresh]);

  return (
    <PageRefreshView
      busy={busy}
      failed={failed}
      lastAtMs={lastAt}
      nowMs={nowMs}
      onRefresh={() => void refresh()}
    />
  );
}

export function PageRefreshView({
  busy,
  failed,
  lastAtMs,
  nowMs,
  onRefresh,
}: {
  busy: boolean;
  failed: boolean;
  lastAtMs: number | null;
  nowMs: number;
  onRefresh: () => void;
}) {
  return (
    <div className="flex flex-col items-end gap-1" data-testid="aggiorna-pagina">
      <div className="flex items-center gap-2">
        <p role="status" className="text-xs text-text-dim">
          {busy ? 'Aggiorno…' : refreshedText(lastAtMs, nowMs)}
        </p>
        <Button
          size="sm"
          className="max-sm:h-11"
          onClick={onRefresh}
          busy={busy}
          aria-label="Aggiorna la pagina"
        >
          {busy ? null : <ArrowsClockwise size={14} weight="bold" aria-hidden />}
          Aggiorna
        </Button>
      </div>
      {failed && !busy ? (
        <p role="alert" className="max-w-[40ch] text-right text-xs text-warn">
          {REFRESH_FAILED_TEXT}
        </p>
      ) : null}
    </div>
  );
}
