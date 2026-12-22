'use client';

import { AGENT_CATALOG, type AgentCatalogEntry } from '@hq/core/browser';
import { AgentAvatar, cn, PageTitle } from '@hq/ui';
import Link from 'next/link';
import { useQuery } from '@/data/provider';
import type { AgentStation } from '@/data/types';
import { useApp } from '@/lib/app-context';
import { inkOf } from '@/lib/ink';

/** I 19 agenti divisi per quello che fanno: si cerca il lavoro, non il nome. */
const TEAMS: { title: string; hint: string; slugs: string[] }[] = [
  {
    title: 'Guidano la squadra',
    hint: 'Dividono il lavoro, preparano i brief, controllano la qualità e i collegamenti.',
    slugs: ['nick-fury', 'charles-xavier', 'alfred', 'victor-stone'],
  },
  {
    title: 'Pubblicità',
    hint: 'Studiano i concorrenti, creano gli annunci e seguono budget e risultati.',
    slugs: ['bruce-wayne', 'tony-stark', 'oliver-queen', 'bruce-banner'],
  },
  {
    title: 'Social e contenuti',
    hint: 'Piani editoriali, post, reel, voce e traduzioni.',
    slugs: ['wanda-maximoff', 'kara-danvers', 'dinah-lance', 'diana-prince'],
  },
  {
    title: 'Sito, funnel e CRM',
    hint: 'Pagine che convertono, email e tutto quello che va costruito in GHL.',
    slugs: ['stephen-strange', 'giovanni', 'peter-parker'],
  },
  {
    title: 'Clienti e ufficio',
    hint: 'Recensioni, assistenza, preventivi e lavori di segreteria.',
    slugs: ['clark-kent', 'steve-rogers', 'natasha-romanoff', 'barry-allen'],
  },
];

const placed = new Set(TEAMS.flatMap((t) => t.slugs));
/** Un agente aggiunto al catalogo e non ancora messo in un gruppo si vede comunque. */
const others = AGENT_CATALOG.filter((a) => !placed.has(a.slug)).map((a) => a.slug);
const GROUPS = others.length > 0 ? [...TEAMS, { title: 'Altri', hint: '', slugs: others }] : TEAMS;

export default function AgentiPage() {
  const { workspaceId, clientId } = useApp();
  const cave = useQuery(
    workspaceId,
    ['agents', 'drafts'],
    (d) => d.getCave(workspaceId as string, clientId),
    [workspaceId, clientId],
  );
  const stations = new Map((cave.data?.stations ?? []).map((s) => [s.entry.slug, s]));
  const off = cave.data?.offForClient ?? [];
  return (
    <>
      <PageTitle title="Agenti" subtitle="Scegli chi ti serve: vedi cosa sa fare, lo lanci o gli scrivi." />
      <div className="flex flex-col gap-8">
        {GROUPS.map((g) => (
          <section
            key={g.title}
            aria-label={g.title}
            className="grid gap-x-8 gap-y-3 @4xl:grid-cols-[220px_minmax(0,1fr)]"
          >
            <div>
              <h2 className="font-display text-lg leading-tight text-text">{g.title}</h2>
              <p className="mt-1 max-w-[44ch] text-[13px] leading-snug text-text-dim">{g.hint}</p>
            </div>
            <ul className="grid gap-2 @xl:grid-cols-2">
              {g.slugs.map((slug) => {
                const a = AGENT_CATALOG.find((x) => x.slug === slug);
                return a ? (
                  <AgentTile key={slug} a={a} s={stations.get(slug)} off={off.includes(slug)} />
                ) : null;
              })}
            </ul>
          </section>
        ))}
      </div>
    </>
  );
}

function AgentTile({ a, s, off }: { a: AgentCatalogEntry; s: AgentStation | undefined; off: boolean }) {
  const soon = a.phase1 !== 'active';
  const working = s?.state === 'working' && !off;
  const note = soon
    ? { text: 'In arrivo', cls: 'text-text-faint' }
    : off
      ? { text: 'Spento per il cliente scelto', cls: 'text-text-faint' }
      : s?.state === 'error'
        ? { text: 'Si è fermato: apri per vedere perché', cls: 'text-bad' }
        : working
          ? { text: s?.message ?? 'Sta lavorando', cls: 'text-live' }
          : s && s.pendingApprovals > 0
            ? {
                text:
                  s.pendingApprovals === 1
                    ? '1 consegna aspetta il tuo ok'
                    : `${s.pendingApprovals} consegne aspettano il tuo ok`,
                cls: 'text-signal',
              }
            : null;
  return (
    <li>
      <Link
        href={`/agenti/${a.slug}`}
        className="group flex h-full items-center gap-3.5 rounded-card border border-line bg-surface-3/15 p-3 transition-colors hover:border-line-strong hover:bg-surface-3/45"
      >
        <AgentAvatar name={a.name} color={a.color} size={60} dim={soon || off} live={working} />
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-baseline gap-x-2">
            <span className="font-display text-[16px] leading-tight text-text">{a.name}</span>
            <span className="text-xs font-semibold" style={{ color: inkOf(a.color) }}>
              {a.hero.name}
            </span>
          </span>
          <span className="mt-0.5 block text-[13px] leading-snug text-text-dim">{a.role}</span>
          {note ? (
            <span className={cn('mt-1 line-clamp-1 block text-xs font-medium', note.cls)}>{note.text}</span>
          ) : null}
        </span>
      </Link>
    </li>
  );
}
