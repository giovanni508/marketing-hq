import { DEMO_USER_IDS, PILOT_CLIENT_ID, WORKSPACE_IDS } from '@hq/core';
import type { Tx } from '../src/testing/index.ts';

export const U = DEMO_USER_IDS;
export const WS = WORKSPACE_IDS;
export const CLIENT = PILOT_CLIENT_ID;

export async function insertDraft(
  tx: Tx,
  input: {
    level: 'read' | 'draft' | 'action' | 'spend';
    isPublication?: boolean;
    clientId?: string | null;
    workspaceId?: string;
    actionId?: string;
  },
): Promise<string> {
  const r = await tx.query<{ id: string }>(
    `insert into public.drafts (workspace_id, client_id, agent_slug, action_id, level, is_publication, title, payload)
     values ($1, $2, 'tony-stark', $5, $3, $4, 'Bozza di prova', '{"testo":"ciao"}')
     returning id`,
    [
      input.workspaceId ?? WS.salesProcess,
      input.clientId === undefined ? CLIENT : input.clientId,
      input.level,
      input.isPublication ?? false,
      input.actionId ?? 'pacchetto-annunci',
    ],
  );
  return r.rows[0]!.id;
}

/** Restituisce il messaggio d'errore di una promessa che deve fallire. */
export async function errorOf(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (e) {
    return (e as Error).message;
  }
  throw new Error("attesa un'eccezione, nessun errore");
}
