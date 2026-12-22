import { AGENT_CATALOG, type MemoryEntry, type MemoryScope } from '@hq/core/browser';
import type { ClientSummary } from '@/data/types';
import { type Block, blocks, type Inline } from '@/lib/markdown';

export interface Names {
  clients: ReadonlyMap<string, string>;
  sectors: ReadonlyMap<string, string>;
}

export function namesOf(clients: ClientSummary[]): Names {
  return {
    clients: new Map(clients.map((c) => [c.client.id, c.client.name])),
    sectors: new Map(clients.flatMap((c) => c.sectors.map((s) => [s.id, s.name] as const))),
  };
}

export const agentName = (slug: string) => AGENT_CATALOG.find((a) => a.slug === slug)?.name ?? slug;

interface Scoped {
  scope: MemoryScope;
  clientId: string | null;
  sectorId: string | null;
  agentSlug: string | null;
}

/** Di chi parla un ricordo (o una lezione), con un nome leggibile. */
export function whereLabel(x: Scoped, names: Names): string {
  if (x.scope === 'client') return names.clients.get(x.clientId ?? '') ?? 'Un cliente';
  if (x.scope === 'sector') {
    const s = names.sectors.get(x.sectorId ?? '');
    return s ? `Settore ${s}` : 'Un settore';
  }
  if (x.scope === 'agent') return agentName(x.agentSlug ?? '');
  return 'Tutta la squadra';
}

const ORDER: Record<MemoryScope, number> = { client: 0, sector: 1, team: 2, agent: 3 };

export interface MemoryGroup {
  key: string;
  scope: MemoryScope;
  title: string;
  entries: MemoryEntry[];
}

/** Ricordi divisi per chi riguardano: prima i clienti, poi settori, squadra e agenti. L'ordine interno non cambia. */
export function groupMemory(list: MemoryEntry[], names: Names): MemoryGroup[] {
  const groups = new Map<string, MemoryGroup>();
  for (const m of list) {
    const key = `${m.scope}:${m.clientId ?? m.sectorId ?? m.agentSlug ?? ''}`;
    const g = groups.get(key) ?? { key, scope: m.scope, title: whereLabel(m, names), entries: [] };
    g.entries.push(m);
    groups.set(key, g);
  }
  return [...groups.values()].sort(
    (a, b) => ORDER[a.scope] - ORDER[b.scope] || a.title.localeCompare(b.title, 'it'),
  );
}

const flat = (parts: Inline[]) => parts.map((p) => p.text).join('');
function line(b: Block): string {
  if (b.t === 'elenco') return b.items.map((i) => flat(i.text)).join(', ');
  if (b.t === 'voci') return b.items.map((i) => `${i.label}: ${flat(i.text)}`).join(', ');
  if (b.t === 'tabella') return [b.head, ...b.rows].map((r) => r.map(flat).join(', ')).join('; ');
  if (b.t === 'linea') return '';
  return b.t === 'codice' ? b.text : flat(b.text);
}

/** L'inizio di un ricordo in una riga sola: gli agenti scrivono in markdown, qui i segni non servono. */
export function preview(body: string, max = 220): string {
  const text = blocks(body.slice(0, max * 3))
    .map(line)
    .filter(Boolean)
    .join(' ')
    .replace(/\s+/g, ' ');
  return text.length > max ? `${text.slice(0, max)}…` : text;
}
