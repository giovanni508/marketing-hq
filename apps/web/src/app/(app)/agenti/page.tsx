'use client';

import { AGENT_CATALOG } from '@hq/core/browser';
import { AgentAvatar, Badge, PageTitle } from '@hq/ui';
import Link from 'next/link';
import { TIER_LABEL } from '@/lib/fmt';

export default function AgentiPage() {
  const active = AGENT_CATALOG.filter((a) => a.phase1 === 'active');
  const soon = AGENT_CATALOG.filter((a) => a.phase1 !== 'active');
  const row = (a: (typeof AGENT_CATALOG)[number]) => (
    <li key={a.slug}>
      <Link
        href={`/agenti/${a.slug}`}
        className="ink-panel-flat group flex items-center gap-3 p-3 transition-colors hover:bg-surface-2"
      >
        <AgentAvatar name={a.name} color={a.color} size={42} dim={a.phase1 !== 'active'} />
        <span className="min-w-0 flex-1">
          <span
            className="block truncate text-sm font-semibold"
            style={a.phase1 === 'active' ? { color: a.color } : undefined}
          >
            {a.name}
          </span>
          <span className="block truncate text-xs text-text-dim">
            {a.role} · {a.station.label}
          </span>
        </span>
        <span className="hidden text-right text-[11px] text-text-faint sm:block">
          Bozza {TIER_LABEL[a.models.draft]}
          {a.models.critique ? ` · critica ${TIER_LABEL[a.models.critique]}` : ''}
        </span>
        {a.phase1 !== 'active' ? <Badge>In arrivo</Badge> : null}
      </Link>
    </li>
  );
  return (
    <>
      <PageTitle
        title="Agenti"
        subtitle="Le 19 postazioni della Caverna. Ogni agente ha il suo modello per fase: Opus dove la qualità decide, Sonnet per produrre, Haiku per i compiti leggeri."
        color="#cf86ea"
      />
      <h2 className="mb-2.5 text-sm font-semibold text-text-dim">Attivi in Fase 1</h2>
      <ul className="mb-6 grid gap-2.5 md:grid-cols-2">{active.map(row)}</ul>
      <h2 className="mb-2.5 text-sm font-semibold text-text-dim">In arrivo</h2>
      <ul className="grid gap-2.5 md:grid-cols-2">{soon.map(row)}</ul>
    </>
  );
}
