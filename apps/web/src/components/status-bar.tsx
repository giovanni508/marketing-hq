'use client';

import { Button, Details, LIGHT_LABEL, type Light, StatusLight } from '@hq/ui';
import { useState } from 'react';
import { STATUS_BAR } from '@/data/connectors-meta';
import { useDataSource, useQuery } from '@/data/provider';
import type { ConnectorView } from '@/data/types';
import { useApp } from '@/lib/app-context';
import { relTime } from '@/lib/fmt';
import { useNow } from '@/lib/hooks';
import { WorkOrb } from './work-orb';

const RANK: Record<Light, number> = { red: 3, yellow: 2, green: 1, grey: 0 };
function combine(list: ConnectorView[]): Light {
  const known = list.filter((c) => c.light !== 'grey');
  if (known.length === 0) return 'grey';
  return known.reduce<Light>((w, c) => (RANK[c.light] > RANK[w] ? c.light : w), 'green');
}

/** Barra di stato sempre visibile: una spia per servizio, dettagli al tocco. */
export function StatusBar() {
  const { workspaceId } = useApp();
  const q = useQuery(workspaceId, ['connectors'], (d) => d.listConnectors(workspaceId as string), [
    workspaceId,
  ]);
  return (
    <nav
      aria-label="Stato dei servizi"
      className="glass z-30 flex h-10 items-center gap-1 border-ink px-2 max-md:sticky max-md:top-0 max-md:order-first max-md:h-[calc(2.75rem+env(safe-area-inset-top))] max-md:border-b-2 max-md:pt-[env(safe-area-inset-top)] md:fixed md:inset-x-0 md:bottom-0 md:h-9 md:border-t-2 md:px-4"
    >
      <span className="mr-2 hidden text-[11px] font-semibold text-text-faint lg:inline">Servizi</span>
      <ul className="flex flex-1 items-center justify-between gap-0.5 md:justify-start md:gap-1">
        {STATUS_BAR.map((s) => {
          const items = (q.data ?? []).filter((c) => s.ids.includes(c.id));
          const light: Light = q.data ? combine(items) : 'grey';
          return (
            <li key={s.id}>
              <Lamp label={s.label} light={light} items={items} loading={!q.data} onTested={q.reload} />
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

function Lamp({
  label,
  light,
  items,
  loading,
  onTested,
}: {
  label: string;
  light: Light;
  items: ConnectorView[];
  loading: boolean;
  onTested: () => void;
}) {
  const ds = useDataSource();
  const { workspaceId } = useApp();
  const now = useNow();
  const [testing, setTesting] = useState(false);
  const primary = items.find((c) => c.light !== 'grey') ?? items[0];
  return (
    <Details
      label={`${label}: ${LIGHT_LABEL[light]}. Apri i dettagli`}
      trigger={
        <button
          type="button"
          data-compact
          className="flex h-9 min-w-9 max-md:h-11 max-md:min-w-11 items-center justify-center gap-1.5 rounded-ink px-1.5 text-[11px] font-medium text-text-dim transition-colors hover:bg-surface-2 hover:text-text"
        >
          <StatusLight light={loading ? 'grey' : light} size={9} />
          <span className="hidden sm:inline">{label}</span>
        </button>
      }
    >
      <div className="flex items-center gap-2">
        <StatusLight light={light} />
        <p className="font-semibold">{label}</p>
        <span className="ml-auto text-xs text-text-dim">{LIGHT_LABEL[light]}</span>
      </div>
      {primary ? (
        <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1.5 text-xs">
          <dt className="text-text-faint">Account</dt>
          <dd className="text-text">{primary.accountLabel ?? 'Nessuno'}</dd>
          <dt className="text-text-faint">Ultimo test</dt>
          <dd className="text-text">{primary.lastCheckedAt ? relTime(primary.lastCheckedAt, now) : 'Mai'}</dd>
          <dt className="text-text-faint">Latenza</dt>
          <dd className="num text-text">{primary.latencyMs != null ? `${primary.latencyMs} ms` : 'n.d.'}</dd>
          {primary.detail ? (
            <>
              <dt className="text-text-faint">Dettaglio</dt>
              <dd className="text-text">{primary.detail}</dd>
            </>
          ) : null}
        </dl>
      ) : null}
      <div className="mt-3">
        <Button
          size="sm"
          disabled={testing || !primary}
          onClick={async () => {
            if (!workspaceId || !primary) return;
            setTesting(true);
            try {
              await ds.testConnector(workspaceId, primary.id);
              onTested();
            } finally {
              setTesting(false);
            }
          }}
        >
          {testing ? <WorkOrb /> : null}
          {testing ? 'Controllo…' : 'Testa ora'}
        </Button>
      </div>
    </Details>
  );
}
