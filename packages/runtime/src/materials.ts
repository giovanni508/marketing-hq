import type { Actor, DriveClient, EventBus, HqStore, Id, MaterialsReport } from '@hq/core';
import { indexClientMaterials } from '@hq/drive';

/** Com'è andata una lettura delle cartelle dei materiali di un cliente. */
export type MaterialsRefresh =
  | {
      state: 'read';
      scanned: number;
      added: number;
      updated: number;
      deleted: number;
      firstRead: boolean;
    }
  /** Letta da poco: l'elenco è buono. */
  | { state: 'fresh' }
  /** Il cliente non ha (ancora) le cartelle dei materiali su Drive. */
  | { state: 'no_folder' }
  /** Le cartelle ci sono, ma l'account Google di questo computer non le apre. */
  | { state: 'unreachable' }
  | { state: 'failed'; error: string };

export interface MaterialsRefresher {
  /** Rilegge «01_Materiali cliente» e «02_Brand» se l'ultima lettura non è recente. Non lancia mai. */
  refresh(input: { workspaceId: Id; clientId: Id }): Promise<MaterialsRefresh>;
}

export interface MaterialsRefresherOptions {
  /** Google Drive della persona di questo computer. */
  drive: DriveClient;
  store: Pick<HqStore, 'clients' | 'collaboration'>;
  bus?: Pick<EventBus, 'publish'>;
  actor?: Actor;
  /** Per quanto una lettura riuscita resta buona (default 10 minuti). */
  freshMs?: number;
  /** Dopo un errore si aspetta questo tempo prima di riprovare (default 5 minuti). */
  retryMs?: number;
  now?: () => Date;
}

/**
 * Materiali del cliente aggiornati (decisione 556): l'elenco dei file che gli agenti ricevono sta nel DB, e qualcuno lo
 * deve tenere uguale a Drive. Lo stesso oggetto serve al giro orario del computer e alla lettura prima di ogni run, così la
 * stessa cartella non si legge due volte in pochi minuti né due volte insieme.
 */
export function createMaterialsRefresher(o: MaterialsRefresherOptions): MaterialsRefresher {
  const now = o.now ?? (() => new Date());
  const freshMs = o.freshMs ?? 10 * 60_000;
  const retryMs = o.retryMs ?? 5 * 60_000;
  const last = new Map<Id, { at: number; result: MaterialsRefresh }>();
  const running = new Map<Id, Promise<MaterialsRefresh>>();

  const read = async (workspaceId: Id, clientId: Id): Promise<MaterialsRefresh> => {
    const r = await indexClientMaterials(
      { drive: o.drive, store: o.store.clients, bus: o.bus, activity: o.store.collaboration },
      { workspaceId, clientId, summarizeFirstRead: true, ...(o.actor ? { actor: o.actor } : {}), now },
    );
    if (r.folders === 0) return { state: r.unreachable.length > 0 ? 'unreachable' : 'no_folder' };
    return {
      state: 'read',
      scanned: r.scanned,
      added: r.newFiles.length,
      updated: r.updated,
      deleted: r.deleted,
      firstRead: r.firstRead,
    };
  };

  return {
    async refresh({ workspaceId, clientId }) {
      const busy = running.get(clientId);
      if (busy) return busy;
      const known = last.get(clientId);
      if (known) {
        const age = now().getTime() - known.at;
        // una cartella appena collegata non aspetta: finché non c'è niente da leggere si guarda ogni volta
        if (known.result.state === 'read' && age < freshMs) return { state: 'fresh' };
        if ((known.result.state === 'failed' || known.result.state === 'unreachable') && age < retryMs)
          return known.result;
      }
      const job = read(workspaceId, clientId)
        .catch((e: unknown): MaterialsRefresh => ({ state: 'failed', error: (e as Error).message }))
        .then((result) => {
          last.set(clientId, { at: now().getTime(), result });
          return result;
        })
        .finally(() => running.delete(clientId));
      running.set(clientId, job);
      return job;
    },
  };
}

/** Ciò che la run racconta della lettura: file nuovi trovati, o perché l'elenco può essere vecchio. */
export function materialsReport(r: MaterialsRefresh): MaterialsReport {
  switch (r.state) {
    case 'read':
      return { added: r.firstRead ? 0 : r.added };
    case 'unreachable':
      return { problem: 'l’account Google di questo computer non apre le cartelle dei materiali' };
    case 'failed':
      return { problem: r.error };
    default:
      return {};
  }
}
