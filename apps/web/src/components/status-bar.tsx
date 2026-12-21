'use client';

import { Button, Details, LIGHT_LABEL, type Light, StatusLight } from '@hq/ui';
import { CaretDown } from '@phosphor-icons/react';
import Link from 'next/link';
import { useState } from 'react';
import { STATUS_BAR } from '@/data/connectors-meta';
import { useDataSource, useQuery } from '@/data/provider';
import type { ConnectorView } from '@/data/types';
import { type MyClaudeChip, myClaudeChip } from '@/lib/account-claude';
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
  const claude = myClaudeChip(q.data);
  return (
    <nav
      aria-label="Stato dei servizi"
      className="glass z-30 flex h-10 items-center gap-1 border-ink px-2 max-md:sticky max-md:top-0 max-md:order-first max-md:h-[calc(2.75rem+env(safe-area-inset-top))] max-md:border-b-2 max-md:pt-[env(safe-area-inset-top)] md:fixed md:inset-x-0 md:bottom-0 md:h-9 md:border-t-2 md:px-4"
    >
      <span className="mr-2 hidden text-[11px] font-semibold text-text-faint lg:inline">Servizi</span>
      <PhoneSummary
        claude={claude}
        loading={!q.data}
        rows={STATUS_BAR.map((s) => {
          const items = (q.data ?? []).filter((c) => s.ids.includes(c.id));
          return { id: s.id, label: s.label, light: q.data ? combine(items) : ('grey' as Light) };
        })}
      />
      <ul className="flex-1 items-center justify-between gap-0.5 max-md:hidden md:flex md:justify-start md:gap-1">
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
      <ClaudeChip claude={claude} />
    </nav>
  );
}

/**
 * L'account Claude con cui lavorano gli agenti sul MIO computer, sempre visibile (richiesta di Giovanni: «è molto
 * importante per avere chiarezza»). Porta a Collega Claude, dove si cambia.
 */
export function ClaudeChip({ claude }: { claude: MyClaudeChip }) {
  return (
    <Link
      href="/collega-claude"
      title={
        claude.line
          ? `Account Claude di questo computer: ${claude.line}. Clic per cambiarlo`
          : 'Apri Collega Claude'
      }
      data-testid="barra-account-claude"
      className="ml-auto hidden h-7 min-w-0 max-w-[22rem] items-center gap-1.5 rounded-ink border border-line px-2 text-[11px] font-medium text-text-dim hover:bg-surface-2 hover:text-text md:flex"
    >
      <StatusLight light={claude.light} size={8} />
      <span className="min-w-0 truncate">
        {claude.email ? (
          <>
            Claude: <span className="font-semibold text-text">{claude.email}</span>
          </>
        ) : (
          claude.text
        )}
      </span>
    </Link>
  );
}

/** Telefono: i pallini da soli non dicono quale servizio sia. Un solo tasto con lo stato complessivo apre la legenda. */
function PhoneSummary({
  rows,
  loading,
  claude,
}: {
  rows: { id: string; label: string; light: Light }[];
  loading: boolean;
  claude: MyClaudeChip;
}) {
  const worst = loading ? 'grey' : combine(rows.map((r) => ({ light: r.light }) as ConnectorView));
  const bad = rows.filter((r) => r.light === 'red' || r.light === 'yellow').length;
  const summary = loading
    ? 'Controllo i servizi…'
    : bad === 0
      ? 'Servizi: tutto a posto'
      : `Servizi: ${bad} da controllare`;
  return (
    <div className="flex flex-1 md:hidden">
      <Details
        align="start"
        label={`${summary}. Apri l'elenco dei servizi`}
        trigger={
          <button
            type="button"
            data-compact
            className="flex h-11 min-w-11 flex-1 items-center gap-2 rounded-ink px-2 text-left text-xs font-medium text-text-dim hover:bg-surface-2 hover:text-text"
          >
            <StatusLight light={worst} size={10} />
            <span className="min-w-0 flex-1 truncate">{summary}</span>
            <span className="flex items-center gap-1" aria-hidden>
              {rows.map((r) => (
                <StatusLight key={r.id} light={loading ? 'grey' : r.light} size={7} />
              ))}
            </span>
            <CaretDown size={12} aria-hidden />
          </button>
        }
      >
        <Link
          href="/collega-claude"
          className="mb-3 flex min-h-11 items-center gap-2 rounded-ink border border-line px-2.5 text-sm"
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
        <p className="mb-2 font-semibold">Stato dei servizi</p>
        <ul className="flex flex-col">
          {rows.map((r) => (
            <li key={r.id} className="flex min-h-9 items-center gap-2.5 text-sm">
              <StatusLight light={r.light} size={9} />
              <span className="min-w-0 flex-1 truncate">{r.label}</span>
              <span className="text-xs text-text-dim">{LIGHT_LABEL[r.light]}</span>
            </li>
          ))}
        </ul>
        <Link
          href="/connessioni"
          className="mt-2 inline-flex min-h-11 items-center text-sm font-semibold text-signal underline underline-offset-4"
        >
          Apri Connessioni per i dettagli e i test
        </Link>
      </Details>
    </div>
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
