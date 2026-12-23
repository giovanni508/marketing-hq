import type { InstalledAgent, PromptVersionRow } from '@hq/core';
import {
  AccountDiscovery,
  ActivityEvent,
  type Actor,
  ChatMention,
  ChatMessage,
  ChatRead,
  ChatUnread,
  ChatWorkProposal,
  Client,
  ClientAccount,
  ClientAgentToggle,
  ClientAutomationOverride,
  ClientImport,
  ClientImportItem,
  ClientResearch,
  ConnectorStatus,
  CostEntry,
  Device,
  DeviceInventory,
  Draft,
  DriveFileEntry,
  DriveFolder,
  Feedback,
  Job,
  Lesson,
  Member,
  MemoryEntry,
  MemoryLink,
  Presence,
  Run,
  RunEvent,
  SocialPlan,
  SocialPlanVersion,
  SocialPost,
  Workspace,
  WorkspaceInvite,
  WorkspaceSettings,
} from '@hq/core';
import type { z } from 'zod';
import type { Row } from './gateway.ts';

const ISO_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}(:?\d{2})?)$/;

export const camel = (s: string): string => s.replace(/_([a-z0-9])/g, (_m, c: string) => c.toUpperCase());
export const snake = (s: string): string => s.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);

/** Normalizza un valore proveniente dal DB: date in ISO, bigint in number. */
function norm(v: unknown): unknown {
  if (v instanceof Date) return v.toISOString();
  if (typeof v === 'bigint') return Number(v);
  if (typeof v === 'string' && ISO_RE.test(v)) {
    const d = new Date(v.includes('T') && /[+-]\d{2}$/.test(v) ? `${v}:00` : v);
    return Number.isNaN(d.getTime()) ? v : d.toISOString();
  }
  return v;
}

/** `snake_case` → `camelCase` sulle chiavi di primo livello (il contenuto di jsonb non si tocca). */
export function camelize(row: Row): Row {
  const out: Row = {};
  for (const [k, v] of Object.entries(row)) out[camel(k)] = norm(v);
  return out;
}

const toNum = (v: unknown): unknown => (v == null ? v : Number(v));

function numerics(r: Row, keys: string[]): Row {
  for (const k of keys) if (k in r) r[k] = toNum(r[k]);
  return r;
}

function parse<S extends z.ZodType>(
  schema: S,
  row: Row,
  numericKeys: string[] = [],
  fix?: (r: Row) => void,
): z.output<S> {
  const r = numerics(camelize(row), numericKeys);
  fix?.(r);
  return schema.parse(r);
}

/** `{ camelCase: v }` → `{ snake_case: v }`, saltando i valori `undefined`. */
export function toRow(obj: Record<string, unknown>): Row {
  const out: Row = {};
  for (const [k, v] of Object.entries(obj)) if (v !== undefined) out[snake(k)] = v;
  return out;
}

export function actorToColumns(actor: Actor): Row {
  return {
    actor_type: actor.type,
    actor_user_id: actor.type === 'person' ? actor.userId : null,
    actor_agent_slug: actor.type === 'agent' ? actor.agentSlug : null,
  };
}

export function authorToColumns(actor: Actor): Row {
  return {
    author_type: actor.type,
    author_user_id: actor.type === 'person' ? actor.userId : null,
    author_agent_slug: actor.type === 'agent' ? actor.agentSlug : null,
  };
}

function actorOf(type: unknown, userId: unknown, agentSlug: unknown): Actor {
  if (type === 'person' && typeof userId === 'string') return { type: 'person', userId };
  if (type === 'agent' && typeof agentSlug === 'string') return { type: 'agent', agentSlug };
  return { type: 'system' };
}

export const mapWorkspace = (r: Row) => parse(Workspace, r);

export const mapSettings = (r: Row) =>
  parse(WorkspaceSettings, r, ['monthlySpendCapEur', 'claudeMonthlyEur'], (x) => {
    if (typeof x.briefingTime === 'string') x.briefingTime = x.briefingTime.slice(0, 5);
  });

export const mapMember = (r: Row) => parse(Member, r);

export const mapClient = (r: Row) => parse(Client, r, ['monthlySpendCapEur']);
export const mapAccount = (r: Row) => parse(ClientAccount, r);
export const mapToggle = (r: Row) => parse(ClientAgentToggle, r);
export const mapOverride = (r: Row) => parse(ClientAutomationOverride, r);
export const mapDriveFolder = (r: Row) => parse(DriveFolder, r);
export const mapDriveFile = (r: Row) => parse(DriveFileEntry, r, ['sizeBytes']);

export const mapRun = (r: Row) =>
  parse(Run, r, ['costEstimatedEur', 'costActualEur', 'score', 'attempts', 'durationMs']);
export const mapRunEvent = (r: Row) => parse(RunEvent, r);

export const mapDraft = (r: Row) => parse(Draft, r, ['estimatedCostEur', 'executionAttempts']);
export const mapJob = (r: Row) => parse(Job, r);

export const mapMemory = (r: Row) =>
  parse(MemoryEntry, r, ['confidence'], (x) => {
    x.author = actorOf(r.author_type, r.author_user_id, r.author_agent_slug);
  });
export const mapMemoryLink = (r: Row) => parse(MemoryLink, r);

export const mapLesson = (r: Row) =>
  parse(Lesson, r, [], (x) => {
    x.proposedBy = r.proposed_by;
  });
export const mapFeedback = (r: Row) => parse(Feedback, r, ['value']);
export const mapCost = (r: Row) =>
  parse(CostEntry, r, ['units', 'costEstimatedEur', 'costActualEur', 'virtualCostUsd']);

export const mapPresence = (r: Row) => parse(Presence, r);
export const mapActivity = (r: Row) =>
  parse(ActivityEvent, r, [], (x) => {
    x.actor = actorOf(r.actor_type, r.actor_user_id, r.actor_agent_slug);
    x.subject = r.subject_type && r.subject_id ? { type: r.subject_type, id: r.subject_id } : null;
  });
export const mapDevice = (r: Row) => parse(Device, r);

// contratti 1.8
export const mapInvite = (r: Row) => parse(WorkspaceInvite, r);
export const mapImport = (r: Row) =>
  parse(ClientImport, r, [
    'filesTotal',
    'filesDone',
    'filesSkipped',
    'filesFailed',
    'bytesTotal',
    'chunksTotal',
    'chunksDone',
    'memoryWritten',
  ]);
export const mapImportItem = (r: Row) => parse(ClientImportItem, r, ['bytes', 'chunks', 'memoryWritten']);
export const mapDiscovery = (r: Row) => parse(AccountDiscovery, r);
export const mapResearch = (r: Row) => parse(ClientResearch, r);
export const mapInventory = (r: Row) => parse(DeviceInventory, r);

export const mapChatMessage = (r: Row) =>
  parse(ChatMessage, r, [], (x) => {
    x.author = actorOf(r.author_type, r.author_user_id, r.author_agent_slug);
    // una menzione o una proposta malformata si scarta: non deve rendere illeggibile tutto il canale
    x.mentions = (Array.isArray(r.mentions) ? r.mentions : []).filter(
      (m: unknown) => ChatMention.safeParse(m).success,
    );
    x.proposals = (Array.isArray(r.proposals) ? r.proposals : []).filter(
      (p: unknown) => ChatWorkProposal.safeParse(p).success,
    );
  });
export const mapChatRead = (r: Row) => parse(ChatRead, r);
export const mapChatUnread = (r: Row) =>
  parse(ChatUnread, r, ['unread', 'mentions'], (x) => {
    x.lastMessageAt = x.lastMessageAt ?? null;
  });
export const mapConnectorStatus = (r: Row) => parse(ConnectorStatus, r, ['latencyMs']);

export const mapPlan = (r: Row) => parse(SocialPlan, r);
export const mapPlanVersion = (r: Row) => parse(SocialPlanVersion, r);
export const mapPost = (r: Row) => parse(SocialPost, r);

export function mapInstalledAgent(r: Row): InstalledAgent {
  const x = camelize(r);
  return {
    workspaceId: x.workspaceId as string,
    slug: x.slug as string,
    version: x.version as string,
    phase1: x.phase1 as 'active' | 'coming_soon',
    enabled: x.enabled as boolean,
    activePromptVersionId: (x.activePromptVersionId as string | null) ?? null,
  };
}

export function mapPromptVersion(r: Row): PromptVersionRow {
  const x = camelize(r);
  return {
    id: x.id as string,
    workspaceId: x.workspaceId as string,
    agentSlug: x.agentSlug as string,
    version: Number(x.version),
    body: x.body as string,
    origin: x.origin as 'manual' | 'proposed',
    createdAt: x.createdAt as string,
  };
}
