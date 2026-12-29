'use client';

import { Button } from '@hq/ui';
import { useState } from 'react';
import { useToast } from '@/components/toast';
import { useDataSource } from '@/data/provider';
import type { ClientSummary } from '@/data/types';
import { useApp } from '@/lib/app-context';
import { plansToStart, startedText, startNotice } from '@/lib/piano-clienti';

/** I clienti a cui il piano non arriva da solo (decisione 585): si dice perché, e un pulsante li mette in coda tutti. */
export function PlansNotice({
  list,
  refresh,
}: {
  list: readonly ClientSummary[];
  refresh: () => Promise<boolean>;
}) {
  const ds = useDataSource();
  const toast = useToast();
  const { workspaceId } = useApp();
  const [busy, setBusy] = useState(false);
  const todo = plansToStart(list);
  const notice = startNotice(todo);
  if (!notice || !workspaceId) return null;

  /** Uno alla volta: se uno non parte gli altri vanno avanti, e il motivo si legge alla fine. */
  async function start(ws: string) {
    setBusy(true);
    let ok = 0;
    const failed: { name: string; why: string }[] = [];
    for (const { client, plan } of todo) {
      try {
        if (plan?.state === 'agent_off') await ds.setClientAgent(ws, client.id, 'wanda-maximoff', true);
        const r = await ds.startSocialPlan(ws, client.id, plan?.period as string);
        if (r.ok) ok++;
        else failed.push({ name: client.name, why: r.message });
      } catch (e) {
        failed.push({ name: client.name, why: e instanceof Error ? e.message : 'non è andata, riprova.' });
      }
    }
    const said = startedText(ok, failed);
    toast(said.message, said.ok ? 'ok' : 'error');
    await refresh();
    setBusy(false);
  }

  return (
    <div className="mb-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-3 rounded-card border border-signal/35 bg-warn-surface p-4">
      <p className="min-w-0 flex-1 basis-64 text-sm text-text-dim">
        <span className="font-semibold text-text">{notice.text}</span> {notice.why}
      </p>
      <Button
        className="max-md:h-11 max-md:w-full"
        busy={busy}
        disabled={busy}
        onClick={() => void start(workspaceId)}
      >
        {notice.label}
      </Button>
    </div>
  );
}
