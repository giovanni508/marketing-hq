import type { HealthDeps } from '@hq/connectors/node';
import type {
  ClaudeExecutor,
  DriveClient,
  EventBus,
  HqStore,
  Id,
  JobHandler,
  JobKind,
  MemberRole,
} from '@hq/core';

/** Ciò che un gestore di job sul computer riceve: tutto già legato a UNA agenzia e alla persona del computer. */
import type { ClaudeAccountContext } from './claude-account.ts';

export interface ComputerHandlerContext {
  workspaceId: Id;
  userId: Id;
  deviceId: Id;
  role: MemberRole;
  /** Store della persona (sessione Supabase): valgono le RLS. */
  store: HqStore;
  bus: EventBus;
  /** Google Drive della persona (portachiavi); null se non è collegato su questo computer. */
  drive: DriveClient | null;
  /** Esecutore di Claude Code di questo computer (già isolato per run). */
  executor: ClaudeExecutor;
  now: () => Date;
  /** Controllo dei connettori (`claude mcp list`, Drive, ping a Supabase) con le dipendenze di questo computer. */
  healthDeps: HealthDeps;
  /** Cambio dell'account Claude di questo computer, dall'app (decisioni 401-408); assente = l'azione è rifiutata. */
  claudeAccount?: ClaudeAccountContext;
}

export type ComputerHandlerFactory = (ctx: ComputerHandlerContext) => Partial<Record<JobKind, JobHandler>>;
