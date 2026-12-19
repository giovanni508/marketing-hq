import type { MemoryEntry, MemoryLink, MemorySearchQuery } from '@hq/core';
import type { SupabaseClient } from '@supabase/supabase-js';
import { MemoryError } from './errors.ts';
import { authorColumns, type MemoryLinkRow, type MemoryRow, rowToEntry, rowToLink } from './rows.ts';
import type { ExpirableMemoryRepository } from './types.ts';

function fail(what: string, error: { message: string; code?: string } | null): never {
  const code = error?.code === '42501' ? 'forbidden' : 'storage';
  throw new MemoryError(code, `${what}: ${error?.message ?? 'nessun risultato'}`, { cause: error });
}

/**
 * `MemoryRepository` su Supabase (supabase-js, sessione della persona → RLS del workspace).
 * Mai con la chiave service-role. Non testabile in live in questa fase: coperto con un client simulato.
 */
export class SupabaseMemoryRepository implements ExpirableMemoryRepository {
  private readonly db: SupabaseClient;

  constructor(db: SupabaseClient) {
    this.db = db;
  }

  async search(query: MemorySearchQuery): Promise<Array<MemoryEntry & { rank: number }>> {
    const { data, error } = await this.db.rpc('search_memory', {
      p_workspace_id: query.workspaceId,
      p_query: query.text,
      p_scopes: query.scopes ?? null,
      p_client_id: query.clientId ?? null,
      p_sector_id: query.sectorId ?? null,
      p_agent_slug: query.agentSlug ?? null,
      p_include_archived: query.includeArchived ?? false,
      p_limit: query.limit ?? 20,
    });
    if (error) fail('ricerca nella memoria', error);
    return ((data ?? []) as Array<{ entry: MemoryRow; rank: number }>).map((x) => ({
      ...rowToEntry(x.entry),
      rank: Number(x.rank),
    }));
  }

  async read(entryId: string): Promise<MemoryEntry | null> {
    const { data, error } = await this.db.from('memory_entries').select('*').eq('id', entryId).maybeSingle();
    if (error) fail('lettura della voce', error);
    return data ? rowToEntry(data as MemoryRow) : null;
  }

  async write(input: Omit<MemoryEntry, 'id' | 'createdAt' | 'updatedAt' | 'status'>): Promise<MemoryEntry> {
    const { data, error } = await this.db
      .from('memory_entries')
      .insert({
        workspace_id: input.workspaceId,
        scope: input.scope,
        client_id: input.clientId,
        sector_id: input.sectorId,
        agent_slug: input.agentSlug,
        title: input.title,
        body: input.body,
        ...authorColumns(input.author),
        run_id: input.runId,
        confidence: input.confidence,
        expires_at: input.expiresAt,
        tags: input.tags ?? [],
      })
      .select('*')
      .single();
    if (error || !data) fail('scrittura della voce', error);
    return rowToEntry(data as MemoryRow);
  }

  async append(entryId: string, markdown: string): Promise<MemoryEntry> {
    // lettura + scrittura: l'append testuale non è un'operazione PostgREST; la RLS protegge comunque la riga
    const current = await this.read(entryId);
    if (!current) throw new MemoryError('not_found', `voce ${entryId} non trovata`);
    if (current.status !== 'active')
      throw new MemoryError('archived', 'la voce è archiviata: non si può modificare');
    const { data, error } = await this.db
      .from('memory_entries')
      .update({ body: `${current.body}\n\n${markdown}` })
      .eq('id', entryId)
      .eq('status', 'active')
      .select('*')
      .single();
    if (error || !data) fail('aggiunta alla voce', error);
    return rowToEntry(data as MemoryRow);
  }

  async link(input: Omit<MemoryLink, 'createdAt'>): Promise<MemoryLink> {
    const { data, error } = await this.db
      .from('memory_links')
      .upsert(
        {
          workspace_id: input.workspaceId,
          from_id: input.fromId,
          to_id: input.toId,
          relation: input.relation,
        },
        { onConflict: 'from_id,to_id,relation' },
      )
      .select('*')
      .single();
    if (error || !data) fail('collegamento tra voci', error);
    return rowToLink(data as MemoryLinkRow);
  }

  async archive(entryId: string): Promise<MemoryEntry> {
    const { data, error } = await this.db
      .from('memory_entries')
      .update({ status: 'archived' })
      .eq('id', entryId)
      .select('*')
      .single();
    if (error || !data) fail('archiviazione della voce', error);
    return rowToEntry(data as MemoryRow);
  }

  async listExpiredActive(workspaceId: string, now: Date): Promise<MemoryEntry[]> {
    const { data, error } = await this.db
      .from('memory_entries')
      .select('*')
      .eq('workspace_id', workspaceId)
      .eq('status', 'active')
      .not('expires_at', 'is', null)
      .lte('expires_at', now.toISOString());
    if (error) fail('elenco delle voci scadute', error);
    return ((data ?? []) as MemoryRow[]).map(rowToEntry);
  }
}
