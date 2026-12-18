import type { Actor, MemoryEntry, MemoryLink } from '@hq/core';

/** Riga di `memory_entries` come la restituisce Postgres (`to_jsonb`) o PostgREST. */
export interface MemoryRow {
  id: string;
  workspace_id: string;
  scope: MemoryEntry['scope'];
  client_id: string | null;
  sector_id: string | null;
  agent_slug: string | null;
  title: string;
  body: string;
  author_type: 'person' | 'agent' | 'system';
  author_user_id: string | null;
  author_agent_slug: string | null;
  run_id: string | null;
  confidence: number | string | null;
  expires_at: string | Date | null;
  status: 'active' | 'archived';
  tags: string[] | null;
  created_at: string | Date;
  updated_at: string | Date;
}

export interface MemoryLinkRow {
  workspace_id: string;
  from_id: string;
  to_id: string;
  relation: MemoryLink['relation'];
  created_at: string | Date;
}

const iso = (v: string | Date): string => new Date(v).toISOString();

export function rowToEntry(r: MemoryRow): MemoryEntry {
  const author: Actor =
    r.author_type === 'person' && r.author_user_id
      ? { type: 'person', userId: r.author_user_id }
      : r.author_type === 'agent' && r.author_agent_slug
        ? { type: 'agent', agentSlug: r.author_agent_slug }
        : { type: 'system' };
  return {
    id: r.id,
    workspaceId: r.workspace_id,
    scope: r.scope,
    clientId: r.client_id,
    sectorId: r.sector_id,
    agentSlug: r.agent_slug,
    title: r.title,
    body: r.body,
    author,
    runId: r.run_id,
    confidence: r.confidence == null ? null : Number(r.confidence),
    expiresAt: r.expires_at == null ? null : iso(r.expires_at),
    status: r.status,
    tags: r.tags ?? [],
    createdAt: iso(r.created_at),
    updatedAt: iso(r.updated_at),
  };
}

export function authorColumns(author: Actor): {
  author_type: MemoryRow['author_type'];
  author_user_id: string | null;
  author_agent_slug: string | null;
} {
  if (author.type === 'person')
    return { author_type: 'person', author_user_id: author.userId, author_agent_slug: null };
  if (author.type === 'agent')
    return { author_type: 'agent', author_user_id: null, author_agent_slug: author.agentSlug };
  return { author_type: 'system', author_user_id: null, author_agent_slug: null };
}

export function rowToLink(r: MemoryLinkRow): MemoryLink {
  return {
    workspaceId: r.workspace_id,
    fromId: r.from_id,
    toId: r.to_id,
    relation: r.relation,
    createdAt: iso(r.created_at),
  };
}

/** Ordine di priorità dei livelli: cliente → settore → team → agente. */
export const SCOPE_PRIORITY = { client: 0, sector: 1, team: 2, agent: 3 } as const;
