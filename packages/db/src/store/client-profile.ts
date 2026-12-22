import { ClientOffer, type ClientOffersReader, type Id, type JsonObject } from '@hq/core';
import { f, type Gateway } from './gateway.ts';

/**
 * Offerte del cliente (`clients.offers`) e opzioni degli agenti per cliente (`client_agent_options`), migrazione
 * `20261220003500`. Si legge e si scrive come la persona: decidono le RLS.
 */
export interface ClientProfileRepository extends ClientOffersReader {
  setOffers(clientId: Id, offers: ClientOffer[]): Promise<void>;
  agentOptions(clientId: Id, agentSlug: string): Promise<JsonObject | null>;
  setAgentOptions(workspaceId: Id, clientId: Id, agentSlug: string, options: JsonObject): Promise<void>;
}

export function createClientProfileRepository(g: Gateway): ClientProfileRepository {
  return {
    async offers(clientId) {
      const [row] = await g.select('clients', { where: [f.eq('id', clientId)], limit: 1 });
      const list = Array.isArray(row?.offers) ? row.offers : [];
      // voci scritte a mano nel database che non rispettano la forma si ignorano
      return list.flatMap((o) => {
        const parsed = ClientOffer.safeParse(o);
        return parsed.success ? [parsed.data] : [];
      });
    },
    async setOffers(clientId, offers) {
      const rows = await g.update('clients', [f.eq('id', clientId)], { offers });
      if (rows.length === 0) throw new Error('cliente non trovato o non modificabile');
    },
    async agentOptions(clientId, agentSlug) {
      const [row] = await g.select('client_agent_options', {
        where: [f.eq('client_id', clientId), f.eq('agent_slug', agentSlug)],
        limit: 1,
      });
      return row ? (row.options as JsonObject) : null;
    },
    async setAgentOptions(workspaceId, clientId, agentSlug, options) {
      await g.insert(
        'client_agent_options',
        { workspace_id: workspaceId, client_id: clientId, agent_slug: agentSlug, options },
        { onConflict: ['client_id', 'agent_slug'] },
      );
    },
  };
}
