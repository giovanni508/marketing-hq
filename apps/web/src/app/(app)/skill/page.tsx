'use client';

import { Badge, Button, buttonClass, EmptyState, PageTitle, Panel, PanelHeader } from '@hq/ui';
import { CaretDown, Warning } from '@phosphor-icons/react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Suspense, useRef, useState } from 'react';
import { Boundary, SkeletonRows } from '@/components/common';
import { MCP_STATUS_LABEL } from '@/components/history-import/skill-model';
import { computerName, SkillList } from '@/components/skill-list';
import { useQuery } from '@/data/provider';
import type { SkillComputerView, SkillsSnapshot } from '@/data/types';
import { useApp } from '@/lib/app-context';
import { relTime } from '@/lib/fmt';
import { useNow } from '@/lib/hooks';
import { EMPTY_QUERY, parseSkillQuery, type SkillQuery, skillQueryString } from '@/lib/skill-list';

/** Sezione "Skill" (docs/IMPORT-E-CONNETTORI.md §4): cosa c'è su ogni computer della squadra, solo metadati. */
export default function SkillPage() {
  const { workspaceId } = useApp();
  const q = useQuery(workspaceId, ['skills'], (d) => d.listSkills(workspaceId as string), [workspaceId]);
  return (
    <>
      <PageTitle
        title="Skill"
        subtitle="Cosa sanno fare i computer della squadra e dove manca qualcosa. Si vedono solo nomi e stati, mai i contenuti."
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
  const { role } = useApp();
  const count = useRef<HTMLParagraphElement>(null);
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
  /** Cerca la skill e porta all'elenco: sul telefono sta sotto allo schermo e sembrerebbe non succedere niente. */
  const find = (skill: string) => {
    onQuery({ ...EMPTY_QUERY, ordine: query.ordine, q: skill });
    requestAnimationFrame(() => {
      count.current?.focus({ preventScroll: true });
      count.current?.scrollIntoView({ block: 'start' });
    });
  };
  const reported = s.computers.filter((c) => c.inventory);
  const only = s.missing.length === 1 ? s.missing[0] : undefined;
  return (
    <div className="flex flex-col gap-4">
      {s.missing.length > 0 ? (
        <div
          role="alert"
          className="flex items-start gap-3 rounded-card border border-signal/45 bg-signal/[0.07] p-4 text-sm"
        >
          <Warning size={18} aria-hidden className="mt-0.5 shrink-0 text-signal" />
          {only ? (
            <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-4 gap-y-2">
              <p className="min-w-0 flex-1 basis-60 [overflow-wrap:anywhere]">
                La skill <strong>{only.skill}</strong> serve a {only.agents.join(', ')}, ma nessun computer
                acceso dell&apos;agenzia l&apos;ha attiva.
              </p>
              <Button size="sm" variant="primary" className="max-md:h-11" onClick={() => find(only.skill)}>
                Mostrala
              </Button>
            </div>
          ) : (
            <div className="min-w-0 flex-1">
              <p>
                {s.missing.length} skill servono agli agenti, ma nessun computer acceso dell&apos;agenzia le
                ha attive.
              </p>
              <ul className="mt-2 divide-y divide-signal/20">
                {s.missing.map((m) => (
                  <li key={m.skill} className="flex items-center justify-between gap-3 py-1.5">
                    <p className="min-w-0 [overflow-wrap:anywhere]">
                      <strong>{m.skill}</strong>, per {m.agents.join(', ')}
                    </p>
                    <Button
                      size="sm"
                      className="shrink-0 max-md:h-11"
                      aria-label={`Mostrala: ${m.skill}`}
                      onClick={() => find(m.skill)}
                    >
                      Mostrala
                    </Button>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      ) : null}
      {s.computers.length === 0 || reported.length === 0 ? (
        <EmptyState
          title="Nessun computer ha ancora risposto"
          description="Appena un computer della squadra è collegato e acceso, qui compare cosa sa fare. Poi si aggiorna da solo ogni 30 minuti."
          action={
            role === 'viewer' ? undefined : (
              <Link href="/collega-claude" className={buttonClass('secondary', 'md', 'max-md:h-11')}>
                Vai a Collega Claude
              </Link>
            )
          }
        />
      ) : (
        <>
          <SkillList snap={s} query={query} onQuery={onQuery} countRef={count} />
          <details className="group">
            <summary className="flex min-h-11 cursor-pointer select-none items-center gap-2 text-sm text-text-dim hover:text-text">
              <CaretDown
                size={14}
                aria-hidden
                className="transition-transform group-open:rotate-180 motion-reduce:transition-none"
              />
              Cosa c&apos;è su ogni computer ({s.computers.length})
            </summary>
            <div className="mt-2 grid grid-cols-1 items-start gap-3 @3xl:grid-cols-2">
              {s.computers.map((c) => (
                <ComputerCard key={c.deviceId} c={c} />
              ))}
            </div>
          </details>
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
        title={computerName(c.deviceName, c.userName)}
        aside={
          <Badge color={c.online ? 'var(--color-ok)' : undefined}>{c.online ? 'Acceso' : 'Spento'}</Badge>
        }
      />
      <div className="flex flex-col gap-3 p-4 text-sm">
        {!inv ? (
          <p className="text-text-dim">Questo computer non ha ancora riportato il suo inventario.</p>
        ) : (
          <>
            <p className="text-xs text-text-dim">
              {c.hidden ? 'Claude Code' : `Claude Code ${inv.claudeVersion ?? 'versione sconosciuta'}`},
              aggiornato {relTime(inv.reportedAt, now)}
            </p>
            {c.hidden ? (
              <p className="text-xs text-text-dim" data-testid="inventario-nascosto">
                {hiddenText(c.hidden)} Il computer lo vede per intero solo chi lo usa e il Capo.
              </p>
            ) : null}
            {c.hidden ? null : (
              <div>
                <h3 className="mb-1 text-xs font-semibold text-text-faint">Plugin</h3>
                {inv.plugins.length === 0 ? (
                  <p className="text-xs text-text-dim">Nessun plugin.</p>
                ) : (
                  <ul className="flex flex-wrap gap-1.5">
                    {inv.plugins.map((p) => (
                      <li key={p.name} className="max-w-full">
                        <Badge
                          className="max-w-full leading-snug [overflow-wrap:anywhere]"
                          color={p.enabled ? undefined : 'var(--color-off)'}
                        >
                          {p.name}
                          {p.version ? ` ${p.version}` : ''}
                          {p.enabled ? '' : ' (spento)'}
                        </Badge>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
            <div>
              <h3 className="mb-1 text-xs font-semibold text-text-faint">Connettori (server MCP)</h3>
              {inv.mcpServers.length === 0 ? (
                <p className="text-xs text-text-dim">Nessun connettore.</p>
              ) : (
                <ul className="flex flex-col gap-1">
                  {inv.mcpServers.map((m) => (
                    <li key={m.name} className="flex items-center justify-between gap-3 text-xs">
                      <span className="min-w-0 [overflow-wrap:anywhere]">{m.name}</span>
                      <Badge
                        className="shrink-0 whitespace-nowrap"
                        color={
                          m.status === 'connected'
                            ? 'var(--color-ok)'
                            : m.status === 'needs_auth'
                              ? 'var(--color-signal)'
                              : 'var(--color-bad)'
                        }
                      >
                        {MCP_STATUS_LABEL[m.status]}
                      </Badge>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </>
        )}
      </div>
    </Panel>
  );
}
