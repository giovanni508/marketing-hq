'use client';

import { Badge, EmptyState, PageTitle, Panel, PanelHeader } from '@hq/ui';
import { Warning } from '@phosphor-icons/react';
import { useSearchParams } from 'next/navigation';
import { Suspense, useState } from 'react';
import { Boundary, SkeletonRows } from '@/components/common';
import { MCP_STATUS_LABEL } from '@/components/history-import/skill-model';
import { SkillList } from '@/components/skill-list';
import { useQuery } from '@/data/provider';
import type { SkillComputerView, SkillsSnapshot } from '@/data/types';
import { useApp } from '@/lib/app-context';
import { relTime } from '@/lib/fmt';
import { useNow } from '@/lib/hooks';
import { parseSkillQuery, type SkillQuery, skillQueryString } from '@/lib/skill-list';

/** Sezione "Skill" (docs/IMPORT-E-CONNETTORI.md §4): cosa c'è su ogni computer della squadra, solo metadati. */
export default function SkillPage() {
  const { workspaceId } = useApp();
  const q = useQuery(workspaceId, ['skills'], (d) => d.listSkills(workspaceId as string), [workspaceId]);
  return (
    <>
      <PageTitle
        title="Skill"
        subtitle="Ogni skill dei computer della squadra: cos'è, da dove viene, chi la usa e dove manca. Solo nomi e stati, mai i contenuti."
        color="#cf86ea"
      />
      <Boundary q={q} errorTitle="Non riesco a leggere le skill" skeleton={<SkeletonRows n={3} h="h-32" />}>
        {(s) => (
          <Suspense fallback={<SkeletonRows n={3} h="h-32" />}>
            <SkillBody s={s} />
          </Suspense>
        )}
      </Boundary>
    </>
  );
}

function SkillBody({ s }: { s: SkillsSnapshot }) {
  const params = useSearchParams();
  const [query, setQuery] = useState<SkillQuery>(() => parseSkillQuery(params));
  // I filtri stanno nell'indirizzo, così si possono condividere: si aggiorna senza ricaricare né riempire la cronologia.
  const onQuery = (q: SkillQuery) => {
    setQuery(q);
    window.history.replaceState(
      window.history.state,
      '',
      `${window.location.pathname}${skillQueryString(q)}`,
    );
  };
  const reported = s.computers.filter((c) => c.inventory);
  return (
    <div className="flex flex-col gap-4">
      {s.missing.length > 0 ? (
        <div
          role="alert"
          className="flex items-start gap-3 rounded-ink border-2 border-warn bg-[#2a2210] p-3 text-sm text-[#f1d089]"
        >
          <Warning size={18} aria-hidden className="mt-0.5 shrink-0" />
          <div>
            {s.missing.map((m) => (
              <p key={m.skill}>
                La skill <strong>{m.skill}</strong> serve a {m.agents.join(', ')}, ma nessun computer acceso
                dell&apos;agenzia l&apos;ha attiva.
              </p>
            ))}
          </div>
        </div>
      ) : null}
      {s.computers.length === 0 || reported.length === 0 ? (
        <Panel flat>
          <div className="p-4">
            <EmptyState
              title="Nessun inventario ancora"
              description="Ogni computer riporta le sue skill all'avvio di pnpm hq:computer e poi ogni 30 minuti."
            />
          </div>
        </Panel>
      ) : (
        <>
          <Panel>
            <PanelHeader title="Elenco delle skill" />
            <div className="p-4">
              <SkillList snap={s} query={query} onQuery={onQuery} />
            </div>
          </Panel>
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            {s.computers.map((c) => (
              <ComputerCard key={c.deviceId} c={c} />
            ))}
          </div>
        </>
      )}
    </div>
  );
}

/** "Altri 7 skill, 2 plugin e 3 connettori non sono mostrati." (solo i conteggi: i nomi restano su quel computer). */
function hiddenText(h: NonNullable<SkillComputerView['hidden']>): string {
  const parts = [
    h.skills > 0 ? `${h.skills} ${h.skills === 1 ? 'altra skill' : 'altre skill'}` : null,
    h.plugins > 0 ? `${h.plugins} plugin` : null,
    h.mcpServers > 0
      ? `${h.mcpServers} ${h.mcpServers === 1 ? 'altro connettore' : 'altri connettori'}`
      : null,
  ].filter((x): x is string => x !== null);
  if (parts.length === 0) return 'Qui vedi solo ciò che serve agli agenti.';
  const last = parts.pop();
  const list = parts.length > 0 ? `${parts.join(', ')} e ${last}` : last;
  return `Altri elementi non mostrati: ${list}.`;
}

function ComputerCard({ c }: { c: SkillComputerView }) {
  const now = useNow();
  const inv = c.inventory;
  return (
    <Panel>
      <PanelHeader
        title={`${c.userName} · ${c.deviceName}`}
        aside={<Badge color={c.online ? '#5fd38d' : undefined}>{c.online ? 'Acceso' : 'Spento'}</Badge>}
      />
      <div className="flex flex-col gap-3 p-4 text-sm">
        {!inv ? (
          <p className="text-text-dim">Questo computer non ha ancora riportato il suo inventario.</p>
        ) : (
          <>
            <p className="text-xs text-text-dim">
              {c.hidden ? 'Claude Code' : `Claude Code ${inv.claudeVersion ?? 'versione sconosciuta'}`} ·
              aggiornato {relTime(inv.reportedAt, now)}
            </p>
            {c.hidden ? (
              <p className="text-xs text-text-dim" data-testid="inventario-nascosto">
                {hiddenText(c.hidden)} Il computer lo vede per intero solo chi lo usa e il Capo.
              </p>
            ) : null}
            {c.hidden ? null : (
              <div>
                <h3 className="mb-1 text-xs font-semibold uppercase tracking-wide text-text-faint">Plugin</h3>
                {inv.plugins.length === 0 ? (
                  <p className="text-xs text-text-dim">Nessun plugin.</p>
                ) : (
                  <ul className="flex flex-wrap gap-1.5">
                    {inv.plugins.map((p) => (
                      <li key={p.name}>
                        <Badge color={p.enabled ? undefined : '#7a8aa0'}>
                          {p.name}
                          {p.version ? ` ${p.version}` : ''}
                          {p.enabled ? '' : ' · spento'}
                        </Badge>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
            <div>
              <h3 className="mb-1 text-xs font-semibold uppercase tracking-wide text-text-faint">
                Connettori (server MCP)
              </h3>
              <ul className="flex flex-col gap-1">
                {inv.mcpServers.map((m) => (
                  <li key={m.name} className="flex items-center justify-between gap-3 text-xs">
                    <span className="truncate">{m.name}</span>
                    <Badge
                      color={
                        m.status === 'connected'
                          ? '#5fd38d'
                          : m.status === 'needs_auth'
                            ? '#f1b855'
                            : '#f2706f'
                      }
                    >
                      {MCP_STATUS_LABEL[m.status]}
                    </Badge>
                  </li>
                ))}
              </ul>
            </div>
          </>
        )}
      </div>
    </Panel>
  );
}
