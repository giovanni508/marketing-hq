import { z } from 'zod';
import { ChatMessage } from './chat.ts';
import { Actor, ConnectorLight, Eur, Id, IsoDateTime, MemoryScope, Slug } from './common.ts';
import { DraftStatus } from './draft.ts';
import { DriveLink } from './drive.ts';
import { JobKind } from './job.ts';
import { RunStatus } from './run.ts';

const base = {
  /** Id univoco dell'evento (idempotenza dei sottoscrittori). */
  id: Id,
  workspaceId: Id,
  occurredAt: IsoDateTime,
  actor: Actor,
};

function event<T extends string, P extends z.ZodType>(type: T, payload: P) {
  return z.object({ ...base, type: z.literal(type), payload });
}

const runRef = { runId: Id, agentSlug: Slug, clientId: Id.nullable() };
const draftRef = { draftId: Id, runId: Id.nullable(), agentSlug: Slug, clientId: Id.nullable() };

export const RunStartedEvent = event(
  'run.started',
  z.object({ ...runRef, automationId: z.string().nullable(), deviceId: Id.nullable() }),
);
export const RunProgressEvent = event(
  'run.progress',
  z.object({
    ...runRef,
    phase: z.string(),
    message: z.string(),
    percent: z.number().min(0).max(100).nullable(),
  }),
);
export const RunFinishedEvent = event(
  'run.finished',
  z.object({ ...runRef, status: RunStatus, durationMs: z.number().int().nonnegative(), costEur: Eur }),
);
export const RunFailedEvent = event('run.failed', z.object({ ...runRef, error: z.string() }));
export const RunCancelledEvent = event('run.cancelled', z.object({ ...runRef, cancelledBy: Id.nullable() }));

export const DraftCreatedEvent = event(
  'draft.created',
  z.object({
    ...draftRef,
    title: z.string(),
    requiresCapo: z.boolean(),
    /** Altre bozze nate insieme a questa: i post di un mese danno una notizia sola (decisione 564). */
    more: z.number().int().positive().optional(),
  }),
);
export const DraftUpdatedEvent = event('draft.updated', z.object({ ...draftRef, status: DraftStatus }));
export const DraftApprovedEvent = event(
  'draft.approved',
  z.object({ ...draftRef, decidedBy: Id, edited: z.boolean() }),
);
export const DraftRejectedEvent = event(
  'draft.rejected',
  z.object({ ...draftRef, decidedBy: Id, reason: z.string() }),
);
export const DraftExecutedEvent = event(
  'draft.executed',
  z.object({ ...draftRef, ok: z.boolean(), driveLinks: z.array(DriveLink).default([]) }),
);

export const JobClaimedEvent = event(
  'job.claimed',
  z.object({
    jobId: Id,
    kind: JobKind,
    deviceId: Id,
    leaseUntil: IsoDateTime,
    attempt: z.number().int().positive(),
  }),
);
export const JobCompletedEvent = event('job.completed', z.object({ jobId: Id, kind: JobKind, deviceId: Id }));
export const JobFailedEvent = event(
  'job.failed',
  z.object({ jobId: Id, kind: JobKind, deviceId: Id.nullable(), error: z.string(), willRetry: z.boolean() }),
);

export const ConnectorStatusChangedEvent = event(
  'connector.status_changed',
  z.object({
    connectorId: Slug,
    userId: Id,
    deviceId: Id.nullable(),
    from: ConnectorLight.nullable(),
    to: ConnectorLight,
    detail: z.string().nullable(),
  }),
);

export const DriveFolderCreatedEvent = event(
  'drive.folder_created',
  z.object({ clientId: Id, driveFolderId: z.string(), logicalPath: z.string(), url: z.url() }),
);
export const DriveNewFileEvent = event(
  'drive.new_file',
  z.object({ clientId: Id, file: DriveLink, uploadedByName: z.string().nullable() }),
);

export const LessonProposedEvent = event(
  'lesson.proposed',
  z.object({
    lessonId: Id,
    scope: MemoryScope,
    agentSlug: Slug.nullable(),
    clientId: Id.nullable(),
    text: z.string(),
  }),
);

export const ClientCreatedEvent = event('client.created', z.object({ clientId: Id, name: z.string() }));
export const ClientClassifiedEvent = event(
  'client.classified',
  z.object({
    clientId: Id,
    sectors: z.array(
      z.object({ sectorId: Id, slug: Slug, confidence: z.number().min(0).max(1), isPrimary: z.boolean() }),
    ),
    /** False se la confidenza è sotto la soglia: la proposta va in Approvazioni. */
    autoApplied: z.boolean(),
  }),
);
export const ClientAgentToggledEvent = event(
  'client_agent.toggled',
  z.object({ clientId: Id, agentSlug: Slug, enabled: z.boolean() }),
);

/** Messaggio pubblicato nella chat della squadra (contratti 1.2). Il testo è già ripulito. */
export const ChatMessagePostedEvent = event('chat.message_posted', z.object({ message: ChatMessage }));

/** Tutti gli eventi tipizzati dell'event bus. */
export const HqEvent = z.discriminatedUnion('type', [
  RunStartedEvent,
  RunProgressEvent,
  RunFinishedEvent,
  RunFailedEvent,
  RunCancelledEvent,
  DraftCreatedEvent,
  DraftUpdatedEvent,
  DraftApprovedEvent,
  DraftRejectedEvent,
  DraftExecutedEvent,
  JobClaimedEvent,
  JobCompletedEvent,
  JobFailedEvent,
  ConnectorStatusChangedEvent,
  DriveFolderCreatedEvent,
  DriveNewFileEvent,
  LessonProposedEvent,
  ClientCreatedEvent,
  ClientClassifiedEvent,
  ClientAgentToggledEvent,
  ChatMessagePostedEvent,
]);
export type HqEvent = z.infer<typeof HqEvent>;
export type HqEventType = HqEvent['type'];
export type HqEventOf<T extends HqEventType> = Extract<HqEvent, { type: T }>;

export const HQ_EVENT_TYPES = HqEvent.options.map((o) => o.shape.type.value) as HqEventType[];
