import type { MemoryEntry, MemoryLink, MemorySearchQuery } from '@hq/core';
import { MemoryError } from './errors.ts';
import { authorColumns, type MemoryLinkRow, type MemoryRow, rowToEntry, rowToLink } from './rows.ts';
import type { ExpirableMemoryRepository } from './types.ts';

/** Esecutore SQL minimo: lo soddisfano PGlite (`pg.query`), una transazione di `createTestDb` o un client `pg`. */
export interface SqlExecutor {
  query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<{ rows: T[] }>;
}

/**
 * `MemoryRepository` su SQL diretto, con la funzione `search_memory` (full-text italiano) e le tabelle
 * `memory_entries` e `memory_links`. Con una sessione autenticata valgono le RLS del workspace.
 */
export class SqlMemoryRepository implements ExpirableMemoryRepository {
  private readonly sql: SqlExecutor;

  constructor(sql: SqlExecutor) {
    this.sql = sql;
  }

  async search(query: MemorySearchQuery): Promise<Array<MemoryEntry & { rank: number }>> {
    const r = await this.sql.query<{ entry: MemoryRow; rank: number }>(
      `select to_jsonb(m.entry) as entry, m.rank
         from public.search_memory($1::uuid, $2::text, $3::text[]::public.memory_scope[], $4::uuid, $5::uuid, $6::text, $7::boolean, $8::integer) m`,
      [
        query.workspaceId,
        query.text,
        query.scopes ?? null,
        query.clientId ?? null,
        query.sectorId ?? null,
        query.agentSlug ?? null,
        query.includeArchived ?? false,
        query.limit ?? 20,
      ],
    );
    return r.rows.map((x) => ({ ...rowToEntry(x.entry), rank: Number(x.rank) }));
  }

  async read(entryId: string): Promise<MemoryEntry | null> {
    const r = await this.sql.query<MemoryRow>(`select * from public.memory_entries where id = $1`, [entryId]);
    return r.rows[0] ? rowToEntry(r.rows[0]) : null;
  }

  async write(input: Omit<MemoryEntry, 'id' | 'createdAt' | 'updatedAt' | 'status'>): Promise<MemoryEntry> {
    const a = authorColumns(input.author);
    const r = await this.sql.query<MemoryRow>(
      `insert into public.memory_entries
         (workspace_id, scope, client_id, sector_id, agent_slug, title, body,
          author_type, author_user_id, author_agent_slug, run_id, confidence, expires_at, tags)
       values ($1, $2::public.memory_scope, $3, $4, $5, $6, $7, $8::public.actor_type, $9, $10, $11, $12, $13, $14::text[])
       returning *`,
      [
        input.workspaceId,
        input.scope,
        input.clientId,
        input.sectorId,
        input.agentSlug,
        input.title,
        input.body,
        a.author_type,
        a.author_user_id,
        a.author_agent_slug,
        input.runId,
        input.confidence,
        input.expiresAt,
        input.tags ?? [],
      ],
    );
    return rowToEntry(this.one(r.rows, 'inserimento'));
  }

  async append(entryId: string, markdown: string): Promise<MemoryEntry> {
    const r = await this.sql.query<MemoryRow>(
      `update public.memory_entries set body = body || E'\\n\\n' || $2 where id = $1 and status = 'active' returning *`,
      [entryId, markdown],
    );
    if (!r.rows[0]) {
      const existing = await this.read(entryId);
      if (!existing) throw new MemoryError('not_found', `voce ${entryId} non trovata`);
      throw new MemoryError('archived', 'la voce è archiviata: non si può modificare');
    }
    return rowToEntry(r.rows[0]);
  }

  async link(input: Omit<MemoryLink, 'createdAt'>): Promise<MemoryLink> {
    const r = await this.sql.query<MemoryLinkRow>(
      `insert into public.memory_links (workspace_id, from_id, to_id, relation)
       values ($1, $2, $3, $4::public.memory_relation)
       on conflict (from_id, to_id, relation) do update set workspace_id = excluded.workspace_id
       returning *`,
      [input.workspaceId, input.fromId, input.toId, input.relation],
    );
    return rowToLink(this.one(r.rows, 'collegamento'));
  }

  async archive(entryId: string): Promise<MemoryEntry> {
    const r = await this.sql.query<MemoryRow>(
      `update public.memory_entries set status = 'archived' where id = $1 returning *`,
      [entryId],
    );
    if (!r.rows[0]) throw new MemoryError('not_found', `voce ${entryId} non trovata`);
    return rowToEntry(r.rows[0]);
  }

  async listExpiredActive(workspaceId: string, now: Date): Promise<MemoryEntry[]> {
    const r = await this.sql.query<MemoryRow>(
      `select * from public.memory_entries
        where workspace_id = $1 and status = 'active' and expires_at is not null and expires_at <= $2`,
      [workspaceId, now.toISOString()],
    );
    return r.rows.map(rowToEntry);
  }

  private one<T>(rows: T[], what: string): T {
    const row = rows[0];
    if (!row) throw new MemoryError('storage', `${what} non riuscito: nessuna riga restituita (permessi?)`);
    return row;
  }
}
