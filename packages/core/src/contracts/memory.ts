import { z } from 'zod';
import { Actor, Id, IsoDateTime, MemoryScope, Slug } from './common.ts';

const scopeRefs = {
  clientId: Id.nullable(),
  sectorId: Id.nullable(),
  agentSlug: Slug.nullable(),
};

type ScopeRefs = {
  scope: MemoryScope;
  clientId: string | null;
  sectorId: string | null;
  agentSlug: string | null;
};

/** Ogni livello richiede il suo riferimento (cliente, settore, agente); il livello team nessuno. */
function checkScopeRefs(v: ScopeRefs, ctx: z.RefinementCtx) {
  const need: Record<MemoryScope, keyof ScopeRefs | null> = {
    team: null,
    sector: 'sectorId',
    client: 'clientId',
    agent: 'agentSlug',
  };
  const key = need[v.scope];
  if (key && v[key] == null)
    ctx.addIssue({ code: 'custom', path: [key], message: `obbligatorio per il livello "${v.scope}"` });
}

/** Voce della memoria condivisa (tabella `memory_entries`, full-text in italiano). */
export const MemoryEntry = z
  .object({
    id: Id,
    workspaceId: Id,
    scope: MemoryScope,
    ...scopeRefs,
    title: z.string().min(1).max(200),
    /** Markdown. Solo fatti utili e verificabili, mai bozze intere. */
    body: z.string().min(1),
    author: Actor,
    runId: Id.nullable(),
    confidence: z.number().min(0).max(1).nullable(),
    expiresAt: IsoDateTime.nullable(),
    /** Le voci scadute o smentite si archiviano, non si cancellano. */
    status: z.enum(['active', 'archived']),
    tags: z.array(z.string()).default([]),
    createdAt: IsoDateTime,
    updatedAt: IsoDateTime,
  })
  .superRefine(checkScopeRefs);
export type MemoryEntry = z.infer<typeof MemoryEntry>;

/** Collegamento tra due voci (`memory_link`). */
export const MemoryLink = z.object({
  workspaceId: Id,
  fromId: Id,
  toId: Id,
  relation: z.enum(['related', 'supports', 'contradicts', 'supersedes']),
  createdAt: IsoDateTime,
});
export type MemoryLink = z.infer<typeof MemoryLink>;

/** Parametri di `memory_search`. */
export const MemorySearchQuery = z.object({
  workspaceId: Id,
  text: z.string().min(1),
  scopes: z.array(MemoryScope).optional(),
  clientId: Id.optional(),
  sectorId: Id.optional(),
  agentSlug: Slug.optional(),
  includeArchived: z.boolean().default(false),
  limit: z.number().int().min(1).max(100).default(20),
});
export type MemorySearchQuery = z.infer<typeof MemorySearchQuery>;

export const LessonStatus = z.enum(['proposed', 'active', 'retired']);
export type LessonStatus = z.infer<typeof LessonStatus>;

/**
 * Decisioni sulle lezioni (solo il Capo): una proposta diventa attiva o ritirata; un'attiva si ritira;
 * una ritirata non torna indietro (si propone di nuovo). Stesse regole del trigger `lessons_guard`.
 */
export const LESSON_TRANSITIONS: Readonly<Record<LessonStatus, readonly LessonStatus[]>> = {
  proposed: ['active', 'retired'],
  active: ['retired'],
  retired: [],
};

export function canTransitionLesson(from: LessonStatus, to: LessonStatus): boolean {
  return LESSON_TRANSITIONS[from].includes(to);
}

/** Lezione appresa da Alfred (o proposta da un agente con `lesson_propose`). */
export const Lesson = z
  .object({
    id: Id,
    workspaceId: Id,
    scope: MemoryScope,
    ...scopeRefs,
    text: z.string().min(1),
    evidence: z
      .array(
        z.object({
          kind: z.enum(['run', 'kpi', 'feedback', 'note']),
          ref: z.string().optional(),
          summary: z.string().min(1),
        }),
      )
      .default([]),
    status: LessonStatus,
    proposedBy: Actor,
    decidedBy: Id.nullable(),
    decidedAt: IsoDateTime.nullable(),
    createdAt: IsoDateTime,
  })
  .superRefine(checkScopeRefs);
export type Lesson = z.infer<typeof Lesson>;
