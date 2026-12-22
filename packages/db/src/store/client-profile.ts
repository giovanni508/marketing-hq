import {
  type Client,
  ClientOffer,
  type ClientOffersReader,
  type ClientProfileFields,
  type ClientSectorAssignment,
  type Id,
  type JsonObject,
} from '@hq/core';
import { f, type Gateway, HqStoreError } from './gateway.ts';
import { toRow } from './mappers.ts';

/**
 * Profilo e offerte del cliente (`clients.offers`) e opzioni degli agenti per cliente (`client_agent_options`),
 * migrazione `20261220003500`. Si legge e si scrive come la persona: decidono le RLS.
 */
export interface ClientProfileRepository extends ClientOffersReader {
  /** Scrive le sole voci indicate, in una volta: o cambiano tutte o nessuna. */
  save(clientId: Id, fields: ClientProfileFields): Promise<void>;
  /** Nome, sito, note e stato (decisione 542): Capo o Manager del cliente. */
  saveDetails(
    clientId: Id,
    fields: Partial<Pick<Client, 'name' | 'website' | 'description' | 'status'>>,
  ): Promise<void>;
  /** I settori del cliente come si riscrivono, compresa la fonte: serve per cambiarne uno e tenere gli altri. */
  sectors(clientId: Id): Promise<ClientSectorAssignment[]>;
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
    async save(clientId, fields) {
      const rows = await g.update('clients', [f.eq('id', clientId)], toRow(fields));
      if (rows.length === 0)
        throw new HqStoreError(
          'il profilo di un cliente lo cambia il Capo o il Manager del cliente',
          '42501',
        );
    },
    async saveDetails(clientId, fields) {
      const rows = await g.update('clients', [f.eq('id', clientId)], toRow(fields));
      if (rows.length === 0)
        throw new HqStoreError('i dati di un cliente li cambia il Capo o il Manager del cliente', '42501');
    },
    async sectors(clientId) {
      const rows = await g.select('client_sectors', { where: [f.eq('client_id', clientId)] });
      return rows.map((r) => ({
        sectorId: r.sector_id as string,
        confidence: Number(r.confidence),
        isPrimary: r.is_primary === true,
        source: r.source as ClientSectorAssignment['source'],
        confirmed: r.confirmed === true,
      }));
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
