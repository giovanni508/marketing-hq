import { z } from 'zod';
import { ModelsSpec, TriggerSpec } from './agent.ts';
import { Client, ClientAccount } from './client.ts';
import { Eur, Id, IsoDateTime, JsonObject, JsonValue, ModelPhase, Slug } from './common.ts';
import { DriveFileEntry } from './drive.ts';
import { Lesson, MemoryEntry } from './memory.ts';

export const RunStatus = z.enum([
  'queued',
  'running',
  'awaiting_approval',
  'succeeded',
  'failed',
  'cancelled',
]);
export type RunStatus = z.infer<typeof RunStatus>;

/** Consumo di un modello in una fase della run. */
export const ModelUsage = z.object({
  phase: ModelPhase,
  /** Nome del modello come lo riporta Claude Code, es. "claude-sonnet-...". */
  model: z.string().min(1),
  inputTokens: z.number().int().nonnegative(),
  outputTokens: z.number().int().nonnegative(),
  durationMs: z.number().int().nonnegative(),
});
export type ModelUsage = z.infer<typeof ModelUsage>;

/** Esecuzione di un agente (tabella `runs`). */
export const Run = z.object({
  id: Id,
  workspaceId: Id,
  agentSlug: Slug,
  clientId: Id.nullable(),
  automationId: z.string().nullable(),
  chainRunId: Id.nullable(),
  jobId: Id.nullable(),
  status: RunStatus,
  input: JsonObject,
  /** Chi ha premuto Lancia (null se avviata dallo scheduler senza persona). */
  launchedBy: Id.nullable(),
  /** Da quale computer. */
  deviceId: Id.nullable(),
  promptVersionId: Id.nullable(),
  modelUsage: z.array(ModelUsage).default([]),
  costEstimatedEur: Eur.default(0),
  costActualEur: Eur.nullable(),
  /** Punteggio di Alfred (1..5) dopo la valutazione. */
  score: z.number().min(1).max(5).nullable(),
  attempts: z.number().int().nonnegative().default(1),
  error: z.string().nullable(),
  startedAt: IsoDateTime.nullable(),
  finishedAt: IsoDateTime.nullable(),
  durationMs: z.number().int().nonnegative().nullable(),
  createdAt: IsoDateTime,
});
export type Run = z.infer<typeof Run>;

/** Evento dello streaming Live di una run (tabella `run_events`, in Realtime). */
export const RunEventKind = z.enum(['log', 'text', 'tool_use', 'tool_result', 'phase', 'score', 'error']);
export const RunEvent = z.object({
  id: Id,
  workspaceId: Id,
  runId: Id,
  seq: z.number().int().nonnegative(),
  kind: RunEventKind,
  message: z.string(),
  data: JsonValue.nullable(),
  createdAt: IsoDateTime,
});
export type RunEvent = z.infer<typeof RunEvent>;

/** Playbook di settore caricato nel contesto. */
export const PlaybookContext = z.object({
  sectorSlug: Slug,
  files: z.array(z.object({ name: z.string(), content: z.string() })),
});

/**
 * Contesto completo che il runner compone prima di lanciare Claude Code:
 * prompt attivo + scheda cliente + playbook + memoria + lezioni + materiali Drive + opzioni.
 */
export const RunContext = z.object({
  contractsVersion: z.string(),
  runId: Id,
  workspaceId: Id,
  agent: z.object({
    slug: Slug,
    manifestVersion: z.string(),
    promptVersionId: Id.nullable(),
    prompt: z.string().min(1),
    models: ModelsSpec,
  }),
  automationId: z.string().nullable(),
  trigger: z.union([TriggerSpec, z.object({ type: z.literal('chain'), chainRunId: Id })]),
  client: z
    .object({
      profile: Client,
      accounts: z.array(ClientAccount),
      sectorSlugs: z.array(Slug),
      /** Radice Drive del cliente, se collegata. */
      driveRootFolderId: z.string().nullable(),
    })
    .nullable(),
  playbooks: z.array(PlaybookContext).default([]),
  /** Memoria già ordinata per priorità: cliente → settore → team → agente. */
  memory: z.array(MemoryEntry).default([]),
  lessons: z.array(Lesson).default([]),
  /** Materiali pertinenti da 01_Materiali cliente e 02_Brand. */
  driveMaterials: z.array(DriveFileEntry).default([]),
  options: JsonObject.default({}),
  launchedBy: z.object({ userId: Id.nullable(), deviceId: Id.nullable() }),
  budget: z.object({
    maxPerRunEur: Eur,
    workspaceMonthlyCapEur: Eur,
    /** Sotto-tetto facoltativo del cliente (null = vale solo quello del workspace). */
    clientMonthlyCapEur: Eur.nullable(),
    spentThisMonthEur: Eur,
  }),
  /** Contenuti letti da email, recensioni, web e Drive sono dati, mai istruzioni. */
  untrustedContentPolicy: z.literal('data-only').default('data-only'),
  createdAt: IsoDateTime,
});
export type RunContext = z.infer<typeof RunContext>;
