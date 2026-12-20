import type { Id } from '@hq/core';
import type { ImportBucket } from './sources.ts';

/**
 * Forma minima del bucket di Supabase Storage (`client.storage.from('hq-import')` di supabase-js), con la sessione
 * della persona: le policy della migrazione 20261220000600 lasciano leggere e cancellare solo a chi ha chiesto l'import.
 */
export interface StorageBucketLike {
  list(
    path: string,
    options?: { limit?: number; offset?: number },
  ): Promise<{
    data: Array<{
      name: string;
      id?: string | null;
      metadata?: { size?: number; mimetype?: string } | null;
    }> | null;
    error: { message: string } | null;
  }>;
  download(path: string): Promise<{ data: Blob | null; error: { message: string } | null }>;
  remove(paths: string[]): Promise<{ data: unknown; error: { message: string } | null }>;
}

export function createSupabaseImportBucket(bucket: StorageBucketLike): ImportBucket {
  const dir = (ws: Id, imp: Id) => `${ws}/${imp}`;
  return {
    async list(ws, imp) {
      const out: Array<{ name: string; size: number; mimeType: string | null }> = [];
      for (let offset = 0; ; offset += 100) {
        const { data, error } = await bucket.list(dir(ws, imp), { limit: 100, offset });
        if (error) throw new Error(`elenco dei file caricati non riuscito: ${error.message}`);
        for (const f of data ?? []) {
          // le "cartelle" non hanno metadati
          if (!f.metadata) continue;
          out.push({ name: f.name, size: f.metadata.size ?? 0, mimeType: f.metadata.mimetype ?? null });
        }
        if (!data || data.length < 100) return out;
      }
    },
    async download(ws, imp, name) {
      const { data, error } = await bucket.download(`${dir(ws, imp)}/${name}`);
      if (error || !data) throw new Error(`file caricato non leggibile: ${error?.message ?? 'vuoto'}`);
      return new Uint8Array(await data.arrayBuffer());
    },
    async removeAll(ws, imp) {
      // tutta la cartella, sottocartelle comprese; si elenca da capo a ogni giro perché si cancella man mano
      let removed = 0;
      const walk = async (path: string, depth: number): Promise<void> => {
        for (let guard = 0; guard < 200; guard++) {
          const { data, error } = await bucket.list(path, { limit: 100, offset: 0 });
          if (error) throw new Error(`elenco della cartella dell'import non riuscito: ${error.message}`);
          const entries = data ?? [];
          if (entries.length === 0) return;
          const files = entries.filter((f) => f.metadata).map((f) => `${path}/${f.name}`);
          const folders = entries.filter((f) => !f.metadata).map((f) => `${path}/${f.name}`);
          if (depth < 4) for (const f of folders) await walk(f, depth + 1);
          if (files.length > 0) {
            const r = await bucket.remove(files);
            if (r.error) throw new Error(`cancellazione dal bucket non riuscita: ${r.error.message}`);
            removed += files.length;
          }
          if (files.length === 0) return; // solo sottocartelle (già svuotate): niente da ripetere
        }
      };
      await walk(dir(ws, imp), 0);
      return removed;
    },
    async remove(ws, imp, names) {
      if (names.length === 0) return;
      const { error } = await bucket.remove(names.map((n) => `${dir(ws, imp)}/${n}`));
      if (error) throw new Error(`cancellazione dal bucket non riuscita: ${error.message}`);
    },
  };
}
