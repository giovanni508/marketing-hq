import { randomUUID } from 'node:crypto';
import {
  type Actor,
  type ClientRepository,
  type EventBus,
  type LearningRepository,
  type Lesson,
  type MemoryEntry,
  type MemoryLink,
  type MemoryRepository,
  MemoryScope,
} from '@hq/core';
import { z } from 'zod';
import { MemoryError } from './errors.ts';
import { assertSectorSafe, type ClientIdentity } from './privacy.ts';
import { SCOPE_PRIORITY } from './rows.ts';
import type { ExpirableMemoryRepository } from './types.ts';

/** Chi chiama e in quale contesto (per l'MCP: deciso dal runner con le variabili d'ambiente). */
export interface MemoryContext {
  workspaceId: string;
  actor: Actor;
  runId?: string | null;
  /** Cliente attivo della run: valore predefinito per ricerche e scritture. */
  clientId?: string | null;
  /** Agente che sta lavorando (predefinito per il livello agente). */
  agentSlug?: string | null;
  /** Settori del cliente attivo (predefiniti per il livello settore). */
  sectorIds?: string[];
  /** Livelli leggibili (dal manifest dell'agente). Se assente: tutti. */
  allowedReadScopes?: MemoryScope[];
  /** Livelli scrivibili (dal manifest dell'agente). Se assente: tutti. */
  allowedWriteScopes?: MemoryScope[];
}

export interface MemoryServiceDeps {
  memory: MemoryRepository | ExpirableMemoryRepository;
  learning?: Pick<LearningRepository, 'proposeLesson'>;
  /** Serve al controllo di privacy del livello settore. */
  clients?: Pick<ClientRepository, 'list'>;
  bus?: Pick<EventBus, 'publish'>;
  now?: () => Date;
}

const Uuid = z.uuid();
const MAX_BODY = 10_000;

export const MemoryWriteInput = z.object({
  scope: MemoryScope,
  title: z.string().trim().min(1).max(200),
  body: z.string().trim().min(1).max(MAX_BODY),
  clientId: Uuid.nullish(),
  sectorId: Uuid.nullish(),
  agentSlug: z.string().nullish(),
  confidence: z.number().min(0).max(1).nullish(),
  expiresAt: z.iso.datetime({ offset: true }).nullish(),
  tags: z.array(z.string().min(1).max(40)).max(20).optional(),
});
export type MemoryWriteInput = z.input<typeof MemoryWriteInput>;

export const MemorySearchInput = z.object({
  text: z.string().trim().min(1),
  scopes: z.array(MemoryScope).optional(),
  clientId: Uuid.nullish(),
  sectorId: Uuid.nullish(),
  agentSlug: z.string().nullish(),
  includeArchived: z.boolean().optional(),
  limit: z.number().int().min(1).max(100).optional(),
});
export type MemorySearchInput = z.input<typeof MemorySearchInput>;

export const LessonProposeInput = z.object({
  scope: MemoryScope,
  text: z.string().trim().min(1).max(MAX_BODY),
  clientId: Uuid.nullish(),
  sectorId: Uuid.nullish(),
  agentSlug: z.string().nullish(),
  evidence: z
    .array(
      z.object({
        kind: z.enum(['run', 'kpi', 'feedback', 'note']),
        ref: z.string().optional(),
        summary: z.string().min(1),
      }),
    )
    .optional(),
});
export type LessonProposeInput = z.input<typeof LessonProposeInput>;

export const LinkRelation = z.enum(['related', 'supports', 'contradicts', 'supersedes']);

function parse<T extends z.ZodType>(schema: T, input: unknown): z.output<T> {
  const r = schema.safeParse(input);
  if (!r.success)
    throw new MemoryError(
      'invalid_input',
      r.error.issues.map((i) => `${i.path.join('.') || 'input'}: ${i.message}`).join('; '),
    );
  return r.data;
}

function actorAgent(ctx: MemoryContext): string | null {
  return ctx.actor.type === 'agent' ? ctx.actor.agentSlug : (ctx.agentSlug ?? null);
}

/** Servizio memoria: quattro livelli, regole di accesso, privacy del livello settore, archiviazione. */
export class MemoryService {
  private readonly deps: MemoryServiceDeps;
  private readonly now: () => Date;

  constructor(deps: MemoryServiceDeps) {
    this.deps = deps;
    this.now = deps.now ?? (() => new Date());
  }

  // --- lettura -------------------------------------------------------------

  /** Full-text in italiano. Ordine: cliente → settore → team → agente, poi pertinenza. */
  async search(
    ctx: MemoryContext,
    rawInput: MemorySearchInput,
  ): Promise<Array<MemoryEntry & { rank: number }>> {
    const input = parse(MemorySearchInput, rawInput);
    let scopes = input.scopes;
    if (ctx.allowedReadScopes) {
      scopes = (scopes ?? MemoryScope.options).filter((s) => ctx.allowedReadScopes?.includes(s));
      if (scopes.length === 0)
        throw new MemoryError('forbidden', 'questo agente non può leggere i livelli richiesti');
    }
    this.assertRunClient(ctx, input.clientId);
    const agentSlug = input.agentSlug ?? actorAgent(ctx);
    const sectorId = input.sectorId ?? (ctx.sectorIds?.length === 1 ? ctx.sectorIds[0] : undefined);
    const results = await this.deps.memory.search({
      workspaceId: ctx.workspaceId,
      text: input.text,
      ...(scopes ? { scopes } : {}),
      ...((input.clientId ?? ctx.clientId) ? { clientId: (input.clientId ?? ctx.clientId) as string } : {}),
      ...(sectorId ? { sectorId } : {}),
      ...(agentSlug ? { agentSlug } : {}),
      includeArchived: input.includeArchived ?? false,
      limit: input.limit ?? 20,
    });
    // l'ordine di priorità vale qualunque sia l'implementazione del repository (sort stabile)
    return results
      .filter((e) => e.workspaceId === ctx.workspaceId)
      .map((e, i) => ({ e, i }))
      .sort((a, b) => SCOPE_PRIORITY[a.e.scope] - SCOPE_PRIORITY[b.e.scope] || a.i - b.i)
      .map(({ e }) => e);
  }

  async read(ctx: MemoryContext, id: string): Promise<MemoryEntry> {
    const entry = await this.getEntry(ctx, id);
    this.assertCanRead(ctx, entry.scope);
    return entry;
  }

  // --- scrittura -----------------------------------------------------------

  async write(ctx: MemoryContext, rawInput: MemoryWriteInput): Promise<MemoryEntry> {
    const input = parse(MemoryWriteInput, rawInput);
    this.assertCanWrite(ctx, input.scope);
    const refs = this.resolveRefs(ctx, input);
    if (input.expiresAt && Date.parse(input.expiresAt) <= this.now().getTime())
      throw new MemoryError('invalid_input', 'la scadenza è già passata');
    if (input.scope === 'sector')
      await this.assertSectorSafe(
        ctx.workspaceId,
        [input.title, input.body, ...(input.tags ?? [])].join('\n'),
      );
    return this.deps.memory.write({
      workspaceId: ctx.workspaceId,
      scope: input.scope,
      ...refs,
      title: input.title,
      body: input.body,
      author: ctx.actor,
      runId: ctx.runId ?? null,
      confidence: input.confidence ?? null,
      expiresAt: input.expiresAt ?? null,
      tags: input.tags ?? [],
    });
  }

  async append(ctx: MemoryContext, id: string, markdown: string): Promise<MemoryEntry> {
    const text = markdown.trim();
    if (!text) throw new MemoryError('invalid_input', 'testo da aggiungere vuoto');
    if (text.length > MAX_BODY)
      throw new MemoryError('invalid_input', `testo troppo lungo (max ${MAX_BODY} caratteri)`);
    const entry = await this.getEntry(ctx, id);
    this.assertCanWrite(ctx, entry.scope);
    this.assertOwnAgentScope(ctx, entry);
    if (entry.scope === 'sector') await this.assertSectorSafe(ctx.workspaceId, text);
    const stamp = this.now().toISOString().slice(0, 10);
    const who =
      ctx.actor.type === 'agent' ? ctx.actor.agentSlug : ctx.actor.type === 'person' ? 'persona' : 'sistema';
    return this.deps.memory.append(id, `_Aggiunta del ${stamp} (${who})_\n\n${text}`);
  }

  /** `supersedes`: la voce di destinazione è superata e viene archiviata (non cancellata). */
  async link(
    ctx: MemoryContext,
    input: { fromId: string; toId: string; relation: z.infer<typeof LinkRelation> },
  ): Promise<{ link: MemoryLink; archivedId: string | null }> {
    const relation = parse(LinkRelation, input.relation);
    const from = await this.getEntry(ctx, input.fromId);
    const to = await this.getEntry(ctx, input.toId);
    this.assertCanWrite(ctx, from.scope);
    this.assertCanRead(ctx, to.scope);
    const link = await this.deps.memory.link({
      workspaceId: ctx.workspaceId,
      fromId: from.id,
      toId: to.id,
      relation,
    });
    let archivedId: string | null = null;
    if (relation === 'supersedes' && to.status === 'active') {
      this.assertCanWrite(ctx, to.scope);
      await this.deps.memory.archive(to.id);
      archivedId = to.id;
    }
    return { link, archivedId };
  }

  /** Archivia una voce smentita (con il motivo in coda al testo). Non cancella mai. */
  async archive(ctx: MemoryContext, id: string, reason?: string): Promise<MemoryEntry> {
    const entry = await this.getEntry(ctx, id);
    this.assertCanWrite(ctx, entry.scope);
    this.assertOwnAgentScope(ctx, entry);
    if (entry.status === 'archived') return entry;
    if (reason?.trim()) await this.deps.memory.append(id, `_Archiviata: ${reason.trim()}_`);
    return this.deps.memory.archive(id);
  }

  /** Archivia le voci scadute (job periodico). Richiede un repository con `listExpiredActive`. */
  async archiveExpired(workspaceId: string): Promise<number> {
    const repo = this.deps.memory as Partial<ExpirableMemoryRepository>;
    if (!repo.listExpiredActive)
      throw new MemoryError('storage', 'il repository non sa elencare le voci scadute');
    const expired = await repo.listExpiredActive(workspaceId, this.now());
    for (const e of expired) await this.deps.memory.archive(e.id);
    return expired.length;
  }

  /** Propone una lezione ad Alfred (resta "proposta" finché una persona non la decide). */
  async proposeLesson(ctx: MemoryContext, rawInput: LessonProposeInput): Promise<Lesson> {
    if (!this.deps.learning) throw new MemoryError('storage', 'proposta di lezioni non configurata');
    const input = parse(LessonProposeInput, rawInput);
    const refs = this.resolveRefs(ctx, input);
    if (input.scope === 'sector')
      await this.assertSectorSafe(
        ctx.workspaceId,
        [input.text, ...(input.evidence ?? []).flatMap((e) => [e.summary, e.ref ?? ''])].join('\n'),
      );
    const lesson = await this.deps.learning.proposeLesson({
      workspaceId: ctx.workspaceId,
      scope: input.scope,
      ...refs,
      text: input.text,
      evidence: input.evidence ?? [],
      proposedBy: ctx.actor,
    });
    await this.deps.bus?.publish({
      id: randomUUID(),
      type: 'lesson.proposed',
      workspaceId: ctx.workspaceId,
      occurredAt: this.now().toISOString(),
      actor: ctx.actor,
      payload: {
        lessonId: lesson.id,
        scope: lesson.scope,
        agentSlug: lesson.agentSlug,
        clientId: lesson.clientId,
        text: lesson.text,
      },
    });
    return lesson;
  }

  // --- interni ------------------------------------------------------------

  private async getEntry(ctx: MemoryContext, id: string): Promise<MemoryEntry> {
    parse(Uuid, id);
    const entry = await this.deps.memory.read(id);
    // una voce di un altro workspace è come se non esistesse
    // e, se la run ha un cliente, lo è anche la memoria di un altro cliente
    if (
      !entry ||
      entry.workspaceId !== ctx.workspaceId ||
      (entry.scope === 'client' && ctx.clientId && entry.clientId !== ctx.clientId)
    )
      throw new MemoryError('not_found', `voce ${id} non trovata`);
    return entry;
  }

  /** Una run legata a un cliente non legge né scrive la memoria di un altro cliente. */
  private assertRunClient(ctx: MemoryContext, clientId: string | null | undefined): void {
    if (ctx.clientId && clientId && clientId !== ctx.clientId)
      throw new MemoryError(
        'forbidden',
        'questa run lavora per un altro cliente: la sua memoria non è accessibile',
      );
  }

  private assertCanRead(ctx: MemoryContext, scope: MemoryScope): void {
    if (ctx.allowedReadScopes && !ctx.allowedReadScopes.includes(scope))
      throw new MemoryError('forbidden', `questo agente non può leggere il livello "${scope}"`);
  }

  private assertCanWrite(ctx: MemoryContext, scope: MemoryScope): void {
    if (ctx.allowedWriteScopes && !ctx.allowedWriteScopes.includes(scope))
      throw new MemoryError('forbidden', `questo agente non può scrivere al livello "${scope}"`);
  }

  /** Un agente scrive solo nella propria memoria personale. */
  private assertOwnAgentScope(ctx: MemoryContext, entry: Pick<MemoryEntry, 'scope' | 'agentSlug'>): void {
    if (entry.scope === 'agent' && ctx.actor.type === 'agent' && entry.agentSlug !== ctx.actor.agentSlug)
      throw new MemoryError('forbidden', 'la memoria personale di un altro agente non si modifica');
  }

  private resolveRefs(
    ctx: MemoryContext,
    input: {
      scope: MemoryScope;
      clientId?: string | null | undefined;
      sectorId?: string | null | undefined;
      agentSlug?: string | null | undefined;
    },
  ): { clientId: string | null; sectorId: string | null; agentSlug: string | null } {
    switch (input.scope) {
      case 'team':
        return { clientId: null, sectorId: null, agentSlug: null };
      case 'client': {
        this.assertRunClient(ctx, input.clientId);
        const clientId = input.clientId ?? ctx.clientId ?? null;
        if (!clientId)
          throw new MemoryError('invalid_input', 'serve il cliente (clientId) per il livello cliente');
        return { clientId, sectorId: input.sectorId ?? null, agentSlug: null };
      }
      case 'sector': {
        const sectorId = input.sectorId ?? (ctx.sectorIds?.length === 1 ? ctx.sectorIds[0] : null) ?? null;
        if (!sectorId)
          throw new MemoryError('invalid_input', 'serve il settore (sectorId) per il livello settore');
        // mai il cliente: il livello settore è anonimo per costruzione
        return { clientId: null, sectorId, agentSlug: null };
      }
      case 'agent': {
        const agentSlug = input.agentSlug ?? actorAgent(ctx);
        if (!agentSlug)
          throw new MemoryError('invalid_input', "serve l'agente (agentSlug) per il livello agente");
        if (ctx.actor.type === 'agent' && agentSlug !== ctx.actor.agentSlug)
          throw new MemoryError('forbidden', 'un agente scrive solo nella propria memoria personale');
        return { clientId: null, sectorId: null, agentSlug };
      }
    }
  }

  private async assertSectorSafe(workspaceId: string, text: string): Promise<void> {
    if (!this.deps.clients)
      throw new MemoryError('privacy', 'controllo di privacy non configurato: il livello settore è bloccato');
    const clients = await this.deps.clients.list(workspaceId);
    const identities: ClientIdentity[] = clients.map((c) => ({
      name: c.name,
      slug: c.slug,
      website: c.website,
    }));
    assertSectorSafe(text, identities);
  }
}
