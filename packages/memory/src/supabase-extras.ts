import type { Client, LearningRepository, Lesson } from '@hq/core';
import type { SupabaseClient } from '@supabase/supabase-js';
import { MemoryError } from './errors.ts';

interface LessonRow {
  id: string;
  workspace_id: string;
  scope: Lesson['scope'];
  client_id: string | null;
  sector_id: string | null;
  agent_slug: string | null;
  text: string;
  evidence: Lesson['evidence'];
  status: Lesson['status'];
  proposed_by: Lesson['proposedBy'];
  decided_by: string | null;
  decided_at: string | null;
  created_at: string;
}

/** Proposta di lezioni su Supabase (tabella `lessons`, stato iniziale `proposed`). */
export function supabaseLessonProposer(db: SupabaseClient): Pick<LearningRepository, 'proposeLesson'> {
  return {
    async proposeLesson(input) {
      const { data, error } = await db
        .from('lessons')
        .insert({
          workspace_id: input.workspaceId,
          scope: input.scope,
          client_id: input.clientId,
          sector_id: input.sectorId,
          agent_slug: input.agentSlug,
          text: input.text,
          evidence: input.evidence,
          proposed_by: input.proposedBy,
        })
        .select('*')
        .single();
      if (error || !data)
        throw new MemoryError('storage', `proposta di lezione: ${error?.message ?? 'nessun risultato'}`);
      const r = data as LessonRow;
      return {
        id: r.id,
        workspaceId: r.workspace_id,
        scope: r.scope,
        clientId: r.client_id,
        sectorId: r.sector_id,
        agentSlug: r.agent_slug,
        text: r.text,
        evidence: r.evidence ?? [],
        status: r.status,
        proposedBy: r.proposed_by,
        decidedBy: r.decided_by,
        decidedAt: r.decided_at ? new Date(r.decided_at).toISOString() : null,
        createdAt: new Date(r.created_at).toISOString(),
      };
    },
  };
}

/** Solo nome, slug e sito dei clienti: bastano al controllo di privacy del livello settore. */
export function supabaseClientDirectory(db: SupabaseClient): {
  list: (workspaceId: string) => Promise<Client[]>;
} {
  return {
    async list(workspaceId) {
      const { data, error } = await db
        .from('clients')
        .select('name, slug, website')
        .eq('workspace_id', workspaceId);
      if (error) throw new MemoryError('storage', `elenco clienti: ${error.message}`);
      return (data ?? []) as unknown as Client[];
    },
  };
}
