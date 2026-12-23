'use client';

import { Button, cn, Details, LIGHT_LABEL, type Light, StatusLight } from '@hq/ui';
import { CaretDown } from '@phosphor-icons/react';
import Link from 'next/link';
import { useMemo, useState } from 'react';
import { STATUS_BAR } from '@/data/connectors-meta';
import { useDataSource, useQuery } from '@/data/provider';
import type { ConnectorView } from '@/data/types';
import { type MyClaudeChip, myClaudeChip } from '@/lib/account-claude';
import { useApp } from '@/lib/app-context';
import { relTime } from '@/lib/fmt';
import { useNow } from '@/lib/hooks';
import { WorkOrb } from '../work-orb';

const RANK: Record<Light, number> = { red: 3, yellow: 2, green: 1, grey: 0 };
function worst(list: { light: Light }[]): Light {
  const known = list.filter((c) => c.light !== 'grey');
  if (known.length === 0) return 'grey';
  return known.reduce<Light>((w, c) => (RANK[c.light] > RANK[w] ? c.light : w), 'green');
}

export interface ServiceRow {
  id: string;
  label: string;
  light: Light;
  items: ConnectorView[];
}

/** Lo stato di tutti i servizi collegati, e l'account Claude del mio computer. */
export function useServices(): {
  rows: ServiceRow[];
  light: Light;
  /** In poche parole: tutto a posto, o quanti servizi vanno controllati. */
  text: string;
  loading: boolean;
  reload: () => void;
  claude: MyClaudeChip;
} {
  const { workspaceId } = useApp();
  const q = useQuery(workspaceId, ['connectors'], (d) => d.listConnectors(workspaceId as string), [
    workspaceId,
  ]);
  return useMemo(() => {
    const loading = !q.data;
    const rows = STATUS_BAR.map((s) => {
      const items = (q.data ?? []).filter((c) => s.ids.includes(c.id));
      return { id: s.id, label: s.label, light: worst(items), items };
    });
    const bad = rows.filter((r) => r.light === 'red' || r.light === 'yellow').length;
    return {
      rows,
      light: worst(rows),
      text: loading ? 'Controllo i servizi…' : bad === 0 ? 'Servizi a posto' : `${bad} da controllare`,
      loading,
      reload: q.reload,
      claude: myClaudeChip(q.data),
    };
  }, [q.data, q.reload]);
}
export type Services = ReturnType<typeof useServices>;

/** Una spia sola per tutti i servizi; al tocco si apre l'elenco, e ogni servizio dice il suo account e si prova. */
export function ServicesMenu({ services, phone }: { services: Services; phone?: boolean }) {
  const { claude, light, text, rows, loading, reload } = services;
  return (
    <Details
      align="end"
      label={`${text}. Apri l'elenco dei servizi`}
      className="w-[min(340px,calc(100vw-24px))] p-2"
      trigger={
        <button
          type="button"
          data-guida={phone ? 'claude' : undefined}
          className="flex h-10 shrink-0 items-center gap-2 rounded-ctl px-3 text-xs font-medium text-text-dim transition-colors hover:bg-surface-3/60 hover:text-text max-md:h-11 max-md:min-w-11 max-md:justify-center"
        >
          <StatusLight light={light} size={phone ? 11 : 9} />
          {phone ? null : (
            <>
              <span className="whitespace-nowrap @max-[60rem]/bar:hidden">{text}</span>
              <CaretDown size={11} weight="bold" aria-hidden className="text-text-faint" />
            </>
          )}
        </button>
      }
    >
      {phone ? (
        <Link
          href="/collega-claude"
          className="mb-2 flex min-h-11 items-center gap-2.5 rounded-ctl border border-line px-3 text-sm"
          data-testid="barra-account-claude-telefono"
        >
          <StatusLight light={claude.light} size={9} />
          <span className="min-w-0 flex-1 truncate">
            {claude.email ? (
              <>
                Account Claude: <span className="font-semibold">{claude.email}</span>
              </>
            ) : (
              claude.text
            )}
          </span>
        </Link>
      ) : null}
      <h2 className="px-2.5 pb-1 pt-1.5 text-xs font-semibold text-text-faint">Servizi collegati</h2>
      <ul className="max-h-[min(60dvh,460px)] overflow-y-auto">
        {rows.map((r) => (
          <li key={r.id}>
            <Service row={r} loading={loading} onTested={reload} />
          </li>
        ))}
      </ul>
      <Link
        href="/connessioni"
        className="mt-1 flex min-h-10 items-center rounded-ctl px-2.5 text-sm font-semibold text-signal hover:bg-surface-3/60 max-md:min-h-11"
      >
        Apri Connessioni
      </Link>
    </Details>
  );
}

function Service({ row, loading, onTested }: { row: ServiceRow; loading: boolean; onTested: () => void }) {
  const ds = useDataSource();
  const { workspaceId } = useApp();
  const now = useNow();
  const [testing, setTesting] = useState(false);
  const { label, light, items } = row;
  const main = items.find((c) => c.light !== 'grey') ?? items[0];
  return (
    <details className="group rounded-ctl open:bg-cave-deep/40">
      <summary className="flex min-h-10 cursor-pointer list-none items-center gap-2.5 rounded-ctl px-2.5 text-sm transition-colors hover:bg-surface-3/60 max-md:min-h-11 [&::-webkit-details-marker]:hidden">
        <StatusLight light={loading ? 'grey' : light} size={9} />
        <span className="min-w-0 flex-1 truncate font-medium text-text">{label}</span>
        <span
          className={cn(
            'text-xs',
            light === 'red' ? 'text-bad' : light === 'yellow' ? 'text-warn' : 'text-text-faint',
          )}
        >
          {LIGHT_LABEL[light]}
        </span>
        <CaretDown
          size={11}
          weight="bold"
          aria-hidden
          className="text-text-faint transition-transform duration-200 group-open:rotate-180"
        />
      </summary>
      <div className="px-2.5 pb-3 pl-[30px]">
        {main ? (
          <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs">
            <dt className="text-text-faint">Account</dt>
            <dd className="text-text [overflow-wrap:anywhere]">{main.accountLabel ?? 'Nessuno'}</dd>
            <dt className="text-text-faint">Ultima prova</dt>
            <dd className="text-text">{main.lastCheckedAt ? relTime(main.lastCheckedAt, now) : 'Mai'}</dd>
            {main.latencyMs != null ? (
              <>
                <dt className="text-text-faint">Risposta</dt>
                <dd className="num text-text">{main.latencyMs} ms</dd>
              </>
            ) : null}
            {main.detail ? (
              <>
                <dt className="text-text-faint">Dettaglio</dt>
                <dd className="text-text [overflow-wrap:anywhere]">{main.detail}</dd>
              </>
            ) : null}
          </dl>
        ) : (
          <p className="text-xs text-text-dim">Non è collegato.</p>
        )}
        <Button
          size="sm"
          className="mt-2.5"
          disabled={testing || !main}
          onClick={async () => {
            if (!workspaceId || !main) return;
            setTesting(true);
            try {
              await ds.testConnector(workspaceId, main.id);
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
    </details>
  );
}
