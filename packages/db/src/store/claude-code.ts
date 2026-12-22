import {
  CLAUDE_CODE_ACTIVITY_PAGE,
  CLAUDE_CODE_EVENTS_PAGE,
  ClaudeCodeEvent,
  type ClaudeCodeEventInput,
  ClaudeCodePhase,
  type ClaudeCodeReport,
  ClaudeCodeSession,
  isClaudeCodeOpen,
  type Job,
} from '@hq/core';
import { type Filter, f, type Gateway, type Row } from './gateway.ts';
import { mapJob } from './mappers.ts';

/**
 * «Passa a Claude Code» (decisioni 510-514, migrazione `20261220003300`). Si scrive solo con le RPC `security definer`;
 * le letture passano dalle RLS (chi ha aperto la sessione e il Capo). Fuori da `HqStore`, come `claude-login.ts`: lo
 * usano il server web e il computer, ognuno con il gateway della persona.
 */
export interface ClaudeCodeRepository {
  /** Apre una sessione (o riapre la finestra di quella già aperta) sul computer della persona. */
  start(workspaceId: string, clientId: string | null): Promise<ClaudeCodeSession>;
  /** null = non esiste o non la si può leggere. */
  get(sessionId: string): Promise<ClaudeCodeSession | null>;
  /** L'ultima di una persona, in qualunque fase (null = nessuna, o non la si può leggere). */
  latestOf(workspaceId: string, userId: string): Promise<ClaudeCodeSession | null>;
  /** Per il Capo: quelle delle altre persone ancora in piedi o cambiate dopo `since`, dalla richiesta più nuova. */
  listOthers(workspaceId: string, userId: string, since: string): Promise<ClaudeCodeSession[]>;
  /** Computer: prende la richiesta di aprire la finestra diretta a lui, anche mentre fa un altro lavoro. */
  claim(deviceId: string): Promise<Job | null>;
  /** Computer: le sessioni ancora aperte su questo computer (dopo un riavvio). */
  listOpenOnDevice(workspaceId: string, deviceId: string): Promise<ClaudeCodeSession[]>;
  /** Computer: fase, cartella, agenti. Restituisce la riga (se la persona ha chiuso lo si vede dalla fase). */
  report(sessionId: string, input: ClaudeCodeReport): Promise<ClaudeCodeSession>;
  /** Computer: al massimo 100 eventi; i `seq` già presenti si ignorano. Su una sessione chiusa non scrive nulla. */
  appendEvents(sessionId: string, events: ClaudeCodeEventInput[]): Promise<ClaudeCodeSession>;
  close(sessionId: string): Promise<ClaudeCodeSession>;
  /**
   * In ordine di `seq`. Senza `afterSeq`: gli ultimi 300 messaggi e le ultime 100 righe `attivita`. Con `afterSeq`: i
   * primi 300 eventi dopo quello, così chi rilegge dall'ultimo che ha non ne salta nessuno, nemmeno dopo una pausa.
   */
  listEvents(sessionId: string, options?: { afterSeq?: number }): Promise<ClaudeCodeEvent[]>;
  /** Computer: l'ultimo `seq` scritto (-1 = nessuno), per continuare la numerazione dopo un riavvio. */
  lastSeq(sessionId: string): Promise<number>;
}

const iso = (v: unknown): string => (v instanceof Date ? v : new Date(String(v))).toISOString();
const isoOrNull = (v: unknown): string | null => (v == null ? null : iso(v));

export function mapClaudeCodeSession(r: Row): ClaudeCodeSession {
  return ClaudeCodeSession.parse({
    id: r.id,
    workspaceId: r.workspace_id,
    requestedBy: r.requested_by,
    clientId: r.client_id ?? null,
    deviceId: r.device_id ?? null,
    jobId: r.job_id ?? null,
    phase: r.phase,
    message: r.message ?? null,
    folder: r.folder ?? null,
    agents: r.agents ?? [],
    createdAt: iso(r.created_at),
    requestedAt: iso(r.requested_at),
    openedAt: isoOrNull(r.opened_at),
    lastEventAt: isoOrNull(r.last_event_at),
    closedAt: isoOrNull(r.closed_at),
    updatedAt: iso(r.updated_at),
  });
}

export function mapClaudeCodeEvent(r: Row): ClaudeCodeEvent {
  return ClaudeCodeEvent.parse({
    id: r.id,
    sessionId: r.session_id,
    seq: Number(r.seq),
    agentSlug: r.agent_slug ?? null,
    kind: r.kind,
    text: r.text,
    at: iso(r.at),
  });
}

const OPEN = ClaudeCodePhase.options.filter(isClaudeCodeOpen);

export function createClaudeCodeRepository(g: Gateway): ClaudeCodeRepository {
  const one = async (fn: string, args: Row, casts: Record<string, string>, json: string[] = []) =>
    mapClaudeCodeSession((await g.rpc(fn, args, 'row', { casts, json })) as Row);
  return {
    start: (workspaceId, clientId) =>
      one(
        'start_claude_code',
        { p_workspace_id: workspaceId, p_client_id: clientId },
        { p_workspace_id: 'uuid', p_client_id: 'uuid' },
      ),
    async get(sessionId) {
      const rows = await g.select('claude_code_sessions', { where: [f.eq('id', sessionId)], limit: 1 });
      return rows[0] ? mapClaudeCodeSession(rows[0]) : null;
    },
    async latestOf(workspaceId, userId) {
      const rows = await g.select('claude_code_sessions', {
        where: [f.eq('workspace_id', workspaceId), f.eq('requested_by', userId)],
        order: [{ column: 'requested_at', desc: true }],
        limit: 1,
      });
      return rows[0] ? mapClaudeCodeSession(rows[0]) : null;
    },
    async listOthers(workspaceId, userId, since) {
      const read = (filter: Filter) =>
        g.select('claude_code_sessions', {
          where: [f.eq('workspace_id', workspaceId), f.neq('requested_by', userId), filter],
          order: [{ column: 'requested_at', desc: true }],
          limit: 100,
        });
      const rows = await Promise.all([read(f.in('phase', OPEN)), read(f.gte('updated_at', since))]);
      return [...new Map(rows.flat().map((r) => [r.id, mapClaudeCodeSession(r)])).values()].sort((a, b) =>
        b.requestedAt.localeCompare(a.requestedAt),
      );
    },
    async claim(deviceId) {
      const rows = (await g.rpc('claim_claude_code', { p_device_id: deviceId }, 'rows')) as Row[];
      return rows[0] ? mapJob(rows[0]) : null;
    },
    async listOpenOnDevice(workspaceId, deviceId) {
      const rows = await g.select('claude_code_sessions', {
        where: [f.eq('workspace_id', workspaceId), f.eq('device_id', deviceId), f.in('phase', OPEN)],
        order: [{ column: 'requested_at', desc: true }],
        limit: 10,
      });
      return rows.map(mapClaudeCodeSession);
    },
    report: (sessionId, input) =>
      one(
        'report_claude_code',
        {
          p_id: sessionId,
          p_phase: input.phase,
          p_agents: input.agents ?? null,
          p_folder: input.folder ?? null,
          p_message: input.message ?? null,
        },
        { p_id: 'uuid', p_agents: 'jsonb', p_folder: 'text', p_message: 'text' },
        input.agents ? ['p_agents'] : [],
      ),
    appendEvents: (sessionId, events) =>
      one(
        'append_claude_code_events',
        { p_id: sessionId, p_events: events },
        { p_id: 'uuid', p_events: 'jsonb' },
        ['p_events'],
      ),
    close: (sessionId) => one('close_claude_code', { p_id: sessionId }, { p_id: 'uuid' }),
    async listEvents(sessionId, options = {}) {
      const read = (filter: Filter, limit: number, desc: boolean) =>
        g.select('claude_code_events', {
          where: [f.eq('session_id', sessionId), filter],
          order: [{ column: 'seq', desc }],
          limit,
        });
      if (options.afterSeq !== undefined)
        return (await read(f.gt('seq', options.afterSeq), CLAUDE_CODE_EVENTS_PAGE, false)).map(
          mapClaudeCodeEvent,
        );
      // una dopo l'altra, prima le attività: se nel frattempo arriva un messaggio lo prende la seconda. Al contrario,
      // un'attività più nuova farebbe ripartire la lettura successiva oltre un messaggio mai visto.
      const activity = await read(f.eq('kind', 'attivita'), CLAUDE_CODE_ACTIVITY_PAGE, true);
      const messages = await read(f.neq('kind', 'attivita'), CLAUDE_CODE_EVENTS_PAGE, true);
      return [...messages, ...activity].map(mapClaudeCodeEvent).sort((a, b) => a.seq - b.seq);
    },
    async lastSeq(sessionId) {
      const rows = await g.select('claude_code_events', {
        where: [f.eq('session_id', sessionId)],
        order: [{ column: 'seq', desc: true }],
        limit: 1,
      });
      return rows[0] ? Number(rows[0].seq) : -1;
    },
  };
}
