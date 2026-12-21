import type { Draft, DriveLink } from '@hq/core';
import type { Gateway, Row } from './gateway.ts';
import { mapDraft } from './mappers.ts';

/**
 * Esiti delle bozze su Drive (decisioni 447-452, migrazione `20261220002800`). Il computer di chi ha deciso legge le
 * bozze con l'esito ancora da scrivere, scrive il file su Drive e registra il link. Tutto passa da RPC
 * `security definer`: chi ha deciso (o il Capo, dopo un'ora), solo sui clienti su cui opera. Non è un repository dei
 * contratti: lo usa il computer con il suo `Gateway`, come la guida di stile.
 */
export interface DraftOutcomeRepository {
  /** Bozze decise con l'esito ancora da scrivere su Drive (al massimo 50, le più vecchie prima). */
  toFile(workspaceId: string, limit?: number): Promise<Draft[]>;
  /** Registra il file dell'esito: aggiunge il link a `driveLinks` (una volta sola) e segna `outcomeFileAt`. */
  record(draftId: string, link: DriveLink): Promise<Draft>;
}

export function createDraftOutcomeRepository(g: Gateway): DraftOutcomeRepository {
  return {
    async toFile(workspaceId, limit = 20) {
      const rows = (await g.rpc(
        'draft_outcomes_to_file',
        { p_workspace_id: workspaceId, p_limit: limit },
        'rows',
        { casts: { p_workspace_id: 'uuid', p_limit: 'integer' } },
      )) as Row[];
      return rows.map(mapDraft);
    },
    async record(draftId, link) {
      const row = await g.rpc(
        'record_draft_outcome_file',
        {
          p_draft_id: draftId,
          p_link: {
            fileId: link.fileId,
            name: link.name,
            url: link.url,
            mimeType: link.mimeType,
            logicalPath: link.logicalPath,
          },
        },
        'row',
        { casts: { p_draft_id: 'uuid', p_link: 'jsonb' }, json: ['p_link'] },
      );
      return mapDraft(row as Row);
    },
  };
}
