import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it } from 'vitest';
import { SupabaseMemoryRepository, supabaseLessonProposer } from '../src/index.ts';
import { WS } from './helpers.ts';

type Call = { op: string; args: unknown[] };

/** Client Supabase finto: registra la catena di chiamate e restituisce una risposta decisa dal test. */
function fakeSupabase(respond: (table: string | null, calls: Call[]) => { data: unknown; error: unknown }) {
  const log: Array<{ table: string | null; calls: Call[] }> = [];
  const builder = (table: string | null) => {
    const calls: Call[] = [];
    log.push({ table, calls });
    const proxy: unknown = new Proxy(
      {},
      {
        get(_t, prop: string) {
          if (prop === 'then') return (res: (v: unknown) => void) => res(respond(table, calls));
          return (...args: unknown[]) => {
            calls.push({ op: prop, args });
            return proxy;
          };
        },
      },
    );
    return proxy;
  };
  const client = {
    from: (t: string) => builder(t),
    rpc: (fn: string, args: unknown) => {
      const calls: Call[] = [{ op: 'rpc', args: [fn, args] }];
      log.push({ table: null, calls });
      return Promise.resolve(respond(null, calls));
    },
  };
  return { db: client as unknown as SupabaseClient, log };
}

const row = {
  id: '00000000-0000-4000-8000-0000000000e1',
  workspace_id: WS,
  scope: 'client',
  client_id: '00000000-0000-4000-8000-0000000000c1',
  sector_id: null,
  agent_slug: null,
  title: 'Tono',
  body: 'Diretto',
  author_type: 'agent',
  author_user_id: null,
  author_agent_slug: 'alfred',
  run_id: null,
  confidence: '0.900',
  expires_at: null,
  status: 'active',
  tags: ['a'],
  created_at: '2026-12-19T10:00:00+00:00',
  updated_at: '2026-12-19T10:00:00+00:00',
};

describe('SupabaseMemoryRepository (client simulato)', () => {
  it('search chiama la funzione search_memory con i parametri giusti e converte le righe', async () => {
    const { db, log } = fakeSupabase(() => ({ data: [{ entry: row, rank: 0.5 }], error: null }));
    const res = await new SupabaseMemoryRepository(db).search({
      workspaceId: WS,
      text: 'tono',
      scopes: ['client'],
      includeArchived: false,
      limit: 5,
    });
    expect(res[0]).toMatchObject({
      id: row.id,
      title: 'Tono',
      confidence: 0.9,
      rank: 0.5,
      createdAt: '2026-12-19T10:00:00.000Z',
      author: { type: 'agent', agentSlug: 'alfred' },
    });
    const rpc = log.flatMap((l) => l.calls).find((c) => c.op === 'rpc');
    expect(rpc?.args[0]).toBe('search_memory');
    expect(rpc?.args[1]).toMatchObject({
      p_workspace_id: WS,
      p_query: 'tono',
      p_scopes: ['client'],
      p_include_archived: false,
      p_limit: 5,
      p_client_id: null,
    });
  });

  it("write inserisce con le colonne dell'autore", async () => {
    const { db, log } = fakeSupabase(() => ({ data: row, error: null }));
    const e = await new SupabaseMemoryRepository(db).write({
      workspaceId: WS,
      scope: 'client',
      clientId: row.client_id,
      sectorId: null,
      agentSlug: null,
      title: 'Tono',
      body: 'Diretto',
      author: { type: 'agent', agentSlug: 'alfred' },
      runId: null,
      confidence: 0.9,
      expiresAt: null,
      tags: ['a'],
    });
    expect(e.id).toBe(row.id);
    const insert = log.flatMap((l) => l.calls).find((c) => c.op === 'insert');
    expect(insert?.args[0]).toMatchObject({
      author_type: 'agent',
      author_agent_slug: 'alfred',
      author_user_id: null,
      workspace_id: WS,
    });
  });

  it('errori del database diventano MemoryError (42501 = forbidden)', async () => {
    const { db } = fakeSupabase(() => ({
      data: null,
      error: { message: 'new row violates row-level security policy', code: '42501' },
    }));
    await expect(new SupabaseMemoryRepository(db).archive(row.id)).rejects.toMatchObject({
      code: 'forbidden',
    });
    await expect(new SupabaseMemoryRepository(db).read(row.id)).rejects.toMatchObject({ code: 'forbidden' });
  });

  it("read restituisce null se la voce non c'è; append rifiuta le archiviate", async () => {
    const empty = fakeSupabase(() => ({ data: null, error: null }));
    expect(await new SupabaseMemoryRepository(empty.db).read(row.id)).toBeNull();
    await expect(new SupabaseMemoryRepository(empty.db).append(row.id, 'x')).rejects.toMatchObject({
      code: 'not_found',
    });
    const archived = fakeSupabase(() => ({ data: { ...row, status: 'archived' }, error: null }));
    await expect(new SupabaseMemoryRepository(archived.db).append(row.id, 'x')).rejects.toMatchObject({
      code: 'archived',
    });
  });

  it('la proposta di lezione parte come "proposed" dalla persona o agente indicato', async () => {
    const lessonRow = {
      id: '00000000-0000-4000-8000-0000000000d1',
      workspace_id: WS,
      scope: 'agent',
      client_id: null,
      sector_id: null,
      agent_slug: 'alfred',
      text: 'x',
      evidence: [],
      status: 'proposed',
      proposed_by: { type: 'agent', agentSlug: 'alfred' },
      decided_by: null,
      decided_at: null,
      created_at: '2026-12-19T10:00:00+00:00',
    };
    const { db, log } = fakeSupabase(() => ({ data: lessonRow, error: null }));
    const l = await supabaseLessonProposer(db).proposeLesson({
      workspaceId: WS,
      scope: 'agent',
      clientId: null,
      sectorId: null,
      agentSlug: 'alfred',
      text: 'x',
      evidence: [],
      proposedBy: { type: 'agent', agentSlug: 'alfred' },
    });
    expect(l.status).toBe('proposed');
    expect(log[0]?.table).toBe('lessons');
  });
});
