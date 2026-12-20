import type { HqStore, Id } from '@hq/core';
import type { ImportBucket } from './sources.ts';

/** Un import `running` fermo da più di così è considerato abbandonato (un crash senza ripresa). */
export const STALE_IMPORT_HOURS = 48;

export interface CleanupDeps {
  store: Pick<HqStore, 'imports'>;
  bucket: ImportBucket;
  workspaceId: Id;
  /** Solo gli import chiesti da questa persona: sono gli unici che il suo computer può (e deve) ripulire. */
  userId: Id;
  now?: () => Date;
  log?: (line: string) => void;
}

/**
 * Pulizia all'avvio, dopo un crash o uno spegnimento: per gli import di questa persona già chiusi (finiti, falliti,
 * annullati, cancellati) o rimasti `running` da troppo tempo si cancella la cartella nel bucket `hq-import`. Gli import
 * ancora in coda non si toccano (il computer potrebbe essere stato spento per giorni: i file servono). Non lancia mai.
 */
export async function cleanupStaleImports(d: CleanupDeps): Promise<number> {
  const now = (d.now ?? (() => new Date()))().getTime();
  let cleaned = 0;
  try {
    const imports = await d.store.imports.list(d.workspaceId, { limit: 200 });
    for (const imp of imports) {
      if (imp.createdBy !== d.userId) continue;
      const closed = ['done', 'failed', 'cancelled', 'purged'].includes(imp.status);
      const abandoned =
        imp.status === 'running' && now - Date.parse(imp.updatedAt) > STALE_IMPORT_HOURS * 3_600_000;
      if (!closed && !abandoned) continue;
      try {
        if ((await d.bucket.removeAll(imp.workspaceId, imp.id)) > 0) cleaned++;
      } catch (e) {
        d.log?.(`pulizia del bucket non riuscita: ${(e as Error).message}`);
      }
    }
  } catch (e) {
    d.log?.(`pulizia degli import non riuscita: ${(e as Error).message}`);
  }
  return cleaned;
}
