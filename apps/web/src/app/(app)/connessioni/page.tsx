'use client';

import { Badge, Button, LIGHT_LABEL, PageTitle, Panel, StatusLight } from '@hq/ui';
import { CaretDown, Warning } from '@phosphor-icons/react';
import { useState } from 'react';
import { Boundary, SkeletonRows } from '@/components/common';
import { useToast } from '@/components/toast';
import { WorkOrb } from '@/components/work-orb';
import { useDataSource, useQuery } from '@/data/provider';
import type { ConnectorView } from '@/data/types';
import { useApp } from '@/lib/app-context';
import { relTime } from '@/lib/fmt';
import { useNow } from '@/lib/hooks';

const GROUPS: { key: ConnectorView['ownership']; title: string; text: string }[] = [
  {
    key: 'personal',
    title: 'Personali',
    text: 'Ognuno entra con il proprio login: valgono i permessi che hai già in Claude, Drive, Meta Business Manager e GHL.',
  },
  {
    key: 'agency',
    title: 'Dell\u2019agenzia',
    text: 'Un unico account per workspace: crediti in un solo posto, tetto di spesa deciso dal Capo.',
  },
  { key: 'app', title: 'Dell\u2019app', text: 'Infrastruttura di HQ Lab: database condiviso e memoria.' },
];

export default function ConnessioniPage() {
  const { workspaceId } = useApp();
  const q = useQuery(workspaceId, ['connectors'], (d) => d.listConnectors(workspaceId as string), [
    workspaceId,
  ]);
  return (
    <>
      <PageTitle
        title="Connessioni"
        subtitle="Lo stato di ogni servizio, controllato all'avvio, ogni 15 minuti e prima di ogni run."
        color="#86eadb"
      />
      <Boundary
        q={q}
        errorTitle="Non riesco a controllare le connessioni"
        skeleton={<SkeletonRows n={6} h="h-16" />}
      >
        {(list) => (
          <div className="flex flex-col gap-6">
            {GROUPS.map((g) => (
              <section key={g.key} aria-labelledby={`g-${g.key}`}>
                <h2 id={`g-${g.key}`} className="font-display text-xl">
                  {g.title}
                </h2>
                <p className="mb-2.5 mt-1 max-w-[70ch] text-sm text-text-dim">{g.text}</p>
                <Panel>
                  <ul className="flex flex-col divide-y divide-line">
                    {list
                      .filter((c) => c.ownership === g.key)
                      .map((c) => (
                        <Row key={c.id} c={c} onDone={q.reload} />
                      ))}
                  </ul>
                </Panel>
              </section>
            ))}
          </div>
        )}
      </Boundary>
    </>
  );
}

function Row({ c, onDone }: { c: ConnectorView; onDone: () => void }) {
  const ds = useDataSource();
  const toast = useToast();
  const now = useNow();
  const { workspaceId } = useApp();
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);

  async function test() {
    if (!workspaceId) return;
    setBusy(true);
    try {
      const r = await ds.testConnector(workspaceId, c.id);
      toast(`${c.name}: ${LIGHT_LABEL[r.light].toLowerCase()}.`, r.light === 'green' ? 'ok' : 'info');
      onDone();
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Test non riuscito.', 'error');
    } finally {
      setBusy(false);
    }
  }
  const expandable = c.people.length > 0 || c.reach.length > 0;
  return (
    <li className="px-4 py-3">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <StatusLight light={c.light} size={12} />
        <div className="min-w-0 flex-1 basis-48">
          <p className="text-sm font-semibold">
            {c.name} <span className="font-normal text-text-faint">{c.service}</span>
          </p>
          <p className="text-xs text-text-dim">
            {LIGHT_LABEL[c.light]}
            {c.accountLabel ? ` · ${c.accountLabel}` : ''}
            {c.latencyMs != null ? ` · ${c.latencyMs} ms` : ''}
            {c.lastCheckedAt ? ` · testato ${relTime(c.lastCheckedAt, now)}` : ''}
          </p>
          {c.detail ? (
            <p className={`mt-0.5 text-xs ${c.accountMismatch ? 'text-warn' : 'text-text-faint'}`}>
              {c.accountMismatch ? <Warning size={12} className="mr-1 inline" aria-hidden /> : null}
              {c.detail}
            </p>
          ) : null}
        </div>
        {c.expectedAccount ? <Badge>Atteso: {c.expectedAccount}</Badge> : null}
        <Button size="sm" onClick={test} disabled={busy}>
          {busy ? <WorkOrb /> : null}
          {busy ? 'Controllo…' : 'Testa'}
        </Button>
        {expandable ? (
          <button
            type="button"
            aria-expanded={open}
            aria-label={`Dettagli di ${c.name}`}
            onClick={() => setOpen((o) => !o)}
            className="grid h-8 w-8 place-items-center rounded-ink text-text-dim hover:bg-surface-2 hover:text-text max-md:h-11 max-md:w-11"
          >
            <CaretDown size={14} className={`transition-transform ${open ? 'rotate-180' : ''}`} aria-hidden />
          </button>
        ) : null}
      </div>
      {open ? (
        <div className="mt-3 grid gap-4 rounded-ink border border-line bg-cave-deep p-3 text-sm sm:grid-cols-2">
          <div>
            <p className="mb-1.5 text-xs font-semibold text-text-dim">Persone</p>
            <ul className="flex flex-col gap-1.5">
              {c.people.map((p) => (
                <li key={p.name} className="flex items-center gap-2 text-xs">
                  <StatusLight light={p.light} size={9} />
                  {p.name}
                  <span className="text-text-faint">{p.accountLabel ?? 'non collegato'}</span>
                </li>
              ))}
            </ul>
          </div>
          {c.reach.length ? (
            <div>
              <p className="mb-1.5 text-xs font-semibold text-text-dim">Accesso</p>
              <ul className="flex flex-col gap-1 text-xs text-text-dim">
                {c.reach.map((r) => (
                  <li key={r}>{r}</li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>
      ) : null}
    </li>
  );
}
