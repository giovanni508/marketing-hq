'use client';

import { Button } from '@hq/ui';
import { useState } from 'react';
import { useDataSource } from '@/data/provider';
import { useApp } from '@/lib/app-context';

/**
 * «Riprova adesso» (decisione 553): toglie la pausa ai miei computer, per chi ha cambiato piano o vede che il limite è
 * già tornato. Se è ancora finito, il primo lavoro rimette la pausa da solo.
 */
export function ResumeNow({ reload }: { reload: () => void }) {
  const ds = useDataSource();
  const { workspaceId } = useApp();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async () => {
    if (!workspaceId) return;
    setBusy(true);
    setError(null);
    try {
      await ds.resumeMyComputers(workspaceId);
      reload();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Non sono riuscito a far ripartire i lavori: riprova.');
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="flex flex-col items-start gap-1.5">
      <Button size="sm" className="max-md:h-11" onClick={() => void run()} disabled={busy} aria-busy={busy}>
        Riprova adesso
      </Button>
      {error ? (
        <p role="alert" className="max-w-[60ch] text-xs text-warn">
          {error}
        </p>
      ) : null}
    </div>
  );
}
