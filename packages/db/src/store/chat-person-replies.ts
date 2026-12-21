import type { PersonRepliesRepository, PersonReplyClaimStatus, PersonReplyState } from '@hq/core';
import { type Gateway, HqStoreError, type Row } from './gateway.ts';
import { mapChatMessage } from './mappers.ts';

/**
 * Prenotazioni delle risposte degli agenti alle persone (migrazione `20261220002100_chat_risposte_persone.sql`):
 * RPC come la persona della sessione (nessun service role). Sta fuori dal `DataStore` perché non fa parte dei contratti.
 */

const STATUSES: readonly PersonReplyClaimStatus[] = [
  'ok',
  'duplicate',
  'disabled',
  'not_found',
  'not_eligible',
  'agent_inactive',
  'hour_cap',
  'person_cap',
];

export function createPersonRepliesRepository(g: Gateway): PersonRepliesRepository {
  return {
    async claim(messageId, agents) {
      const raw = (await g.rpc(
        'claim_person_chat_replies',
        { p_message_id: messageId, p_agents: [...agents] },
        'scalar',
        { casts: { p_message_id: 'uuid', p_agents: 'text[]' } },
      )) as { status?: unknown; agents?: unknown } | null;
      const status = raw?.status;
      if (typeof status !== 'string' || !(STATUSES as readonly string[]).includes(status))
        throw new HqStoreError(`prenotazione della risposta: esito inatteso (${String(status)})`);
      const granted = Array.isArray(raw?.agents)
        ? raw.agents.filter((a): a is string => typeof a === 'string')
        : [];
      return { status: status as PersonReplyClaimStatus, agents: status === 'ok' ? granted : [] };
    },
    async state(workspaceId, channel) {
      const rows = (await g.rpc(
        'chat_person_reply_state',
        { p_workspace_id: workspaceId, p_channel: channel },
        'rows',
        { casts: { p_workspace_id: 'uuid' } },
      )) as Row[];
      return rows.map(
        (r): PersonReplyState => ({
          messageId: String(r.message_id),
          agentSlug: String(r.agent_slug),
          ageSeconds: Number(r.age_seconds),
          replied: r.replied === true,
        }),
      );
    },
    async unanswered(workspaceId, minutes = 30) {
      const rows = (await g.rpc(
        'chat_unanswered_person_messages',
        { p_workspace_id: workspaceId, p_minutes: minutes },
        'rows',
        { casts: { p_workspace_id: 'uuid', p_minutes: 'integer' } },
      )) as Row[];
      return rows.map(mapChatMessage);
    },
  };
}
