import { DEFAULT_FOLDER_TEMPLATE, type JobHandler } from '@hq/core';
import { ensureClientFolderStructure, indexClientMaterials } from '@hq/drive';
import type { ComputerHandlerContext } from './handler-context.ts';

/**
 * Job `drive_sync` (decisione 222): `{ action: 'ensure_structure', clientId }` crea le sottocartelle del template sotto
 * la radice già salvata; `{ action: 'index', clientId }` aggiorna l'indice dei materiali. Il cliente deve essere
 * dell'agenzia del job (e quindi di questo computer): un payload che punta a un cliente di un'altra agenzia è rifiutato
 * anche se le RLS lo nasconderebbero comunque.
 */
export function createDriveSyncHandler(ctx: ComputerHandlerContext): JobHandler {
  return async (job): Promise<Record<string, string | number>> => {
    if (!ctx.drive) throw new Error('Google Drive non è collegato su questo computer');
    const payload = job.payload as { action?: unknown; clientId?: unknown };
    const clientId = typeof payload.clientId === 'string' ? payload.clientId : job.clientId;
    if (!clientId) throw new Error('drive_sync senza cliente');
    if (job.clientId && job.clientId !== clientId)
      throw new Error('drive_sync: cliente diverso da quello del job');
    const client = await ctx.store.clients.get(clientId);
    if (!client || client.workspaceId !== ctx.workspaceId)
      throw new Error('drive_sync: cliente non trovato in questa agenzia');
    const actor = { type: 'person', userId: ctx.userId } as const;
    const action = payload.action ?? 'index';
    if (action === 'ensure_structure') {
      const root = (await ctx.store.clients.listDriveFolders(clientId)).find((f) => f.isRoot);
      if (!root) throw new Error('drive_sync: il cliente non ha una cartella Drive radice');
      const res = await ensureClientFolderStructure(
        { drive: ctx.drive, store: ctx.store.clients, bus: ctx.bus },
        {
          workspaceId: ctx.workspaceId,
          clientId,
          rootFolderId: root.driveFolderId,
          template: DEFAULT_FOLDER_TEMPLATE,
          actor,
        },
      );
      return { action, created: res.createdPaths.length, existing: res.existingPaths.length };
    }
    if (action === 'index') {
      const res = await indexClientMaterials(
        { drive: ctx.drive, store: ctx.store.clients, bus: ctx.bus, activity: ctx.store.collaboration },
        { workspaceId: ctx.workspaceId, clientId, actor, now: ctx.now },
      );
      return {
        action,
        scanned: res.scanned,
        added: res.newFiles.length,
        updated: res.updated,
        deleted: res.deleted,
      };
    }
    throw new Error(`drive_sync: azione sconosciuta "${String(action)}"`);
  };
}
