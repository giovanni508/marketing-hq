import {
  type ClientImportSource,
  type DriveClient,
  type DriveFileRef,
  type Id,
  isInsideDropboxFolder,
  normalizeDropboxPath,
} from '@hq/core';

/**
 * Sorgenti dell'import (decisione 245): file caricati dall'app nel bucket privato `hq-import`, cartella Drive del
 * cliente, cartella Dropbox del cliente. Si leggono SUL COMPUTER di chi ha chiesto l'import, con i suoi token:
 * Drive con il token Google nel portachiavi, Dropbox con il connettore MCP del suo Claude Code, il bucket con la sua
 * sessione. Qui le porte (con adattatori finti per i test e per la simulazione) e l'elenco dei file.
 */

/** Un file da importare: nome, tipo, dimensione e come leggerne i byte. */
export interface SourceFile {
  source: 'upload' | 'drive' | 'dropbox';
  name: string;
  mimeType: string | null;
  size: number;
  /**
   * Byte del file, o `null` se non sono leggibili (es. un'immagine su Drive: il connettore dà solo il testo): in quel
   * caso conta solo il nome e `fingerprint` identifica la versione (`id:modifica:dimensione`).
   */
  read(): Promise<Uint8Array | null>;
  fingerprint: string;
}

/** Bucket privato dei file caricati dall'app (`<workspace>/<import>/<nome>`), letto con la sessione della persona. */
export interface ImportBucket {
  list(
    workspaceId: Id,
    importId: Id,
  ): Promise<Array<{ name: string; size: number; mimeType: string | null }>>;
  download(workspaceId: Id, importId: Id, name: string): Promise<Uint8Array>;
  /** Cancella un file; non fallisce se non c'è già più. */
  remove(workspaceId: Id, importId: Id, names: string[]): Promise<void>;
  /** Cancella TUTTA la cartella dell'import (anche file mai elencati o rimasti da un crash). Non fallisce se è vuota. */
  removeAll(workspaceId: Id, importId: Id): Promise<number>;
}

/** Voce di un elenco Dropbox (percorso `path_lower`). */
export interface DropboxEntry {
  path: string;
  name: string;
  size: number;
  mimeType: string | null;
  isFolder: boolean;
}

/**
 * Lettura di Dropbox sul computer, con il connettore del Claude Code della persona. SOLO letture. Il percorso passa
 * sempre dalla cartella agganciata al cliente: l'import ricontrolla ogni voce (`isInsideDropboxFolder`).
 */
export interface DropboxReader {
  /** Elenca una cartella (non ricorsivo: ci pensa l'import, con i suoi limiti). */
  listFolder(path: string, signal?: AbortSignal): Promise<DropboxEntry[]>;
  /** Contenuto di un file; `null` se non è leggibile (tipo non supportato dal connettore). */
  readFile(path: string, signal?: AbortSignal): Promise<Uint8Array | null>;
}

/** Una sorgente non è raggiungibile da questo computer: messaggio fisso, senza nomi di file, mostrabile a tutti. */
export class SourceUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SourceUnavailableError';
  }
}

/** Il connettore Dropbox non è usabile: nomi degli strumenti MCP non ancora verificati, o non collegato. */
export class DropboxUnavailableError extends Error {
  constructor(
    message = "La lettura dello storico da Dropbox non è ancora attiva su questo computer: carica i file dall'app o usa Drive",
  ) {
    super(message);
    this.name = 'DropboxUnavailableError';
  }
}

/**
 * Lettore Dropbox dello storico finché non c'è un lettore che passa dal Claude Code della persona (i nomi degli
 * strumenti sono verificati, decisione 341, ma il connettore vive dentro Claude Code e non ha una CLI): non legge
 * nulla e dice perché. Le run degli agenti invece leggono Dropbox con la guardia (`guard/dropbox-scope.ts`).
 */
export class UnverifiedDropboxReader implements DropboxReader {
  async listFolder(): Promise<DropboxEntry[]> {
    throw new DropboxUnavailableError();
  }
  async readFile(): Promise<Uint8Array | null> {
    throw new DropboxUnavailableError();
  }
}

/** Limiti dell'elenco (profondità e numero di voci visitate): una cartella enorme non blocca il computer. */
const MAX_DEPTH = 8;
const MAX_VISITED = 20_000;

/** Elenca ricorsivamente i file di una cartella Dropbox del cliente, rifiutando ogni percorso fuori dalla radice. */
export async function* listDropboxFiles(
  reader: DropboxReader,
  root: string,
  signal?: AbortSignal,
): AsyncGenerator<SourceFile> {
  const rootPath = normalizeDropboxPath(root);
  const stack: Array<{ path: string; depth: number }> = [{ path: rootPath, depth: 0 }];
  let visited = 0;
  while (stack.length > 0) {
    if (signal?.aborted) return;
    const cur = stack.pop() as { path: string; depth: number };
    for (const e of await reader.listFolder(cur.path, signal)) {
      if (++visited > MAX_VISITED) return;
      const p = normalizeDropboxPath(e.path);
      // difesa in più: il connettore non deve mai restituire nulla fuori dalla cartella del cliente
      if (!isInsideDropboxFolder(rootPath, p)) continue;
      if (e.isFolder) {
        if (cur.depth + 1 <= MAX_DEPTH) stack.push({ path: p, depth: cur.depth + 1 });
        continue;
      }
      yield {
        source: 'dropbox',
        name: e.name,
        mimeType: e.mimeType,
        size: e.size,
        fingerprint: `dropbox:${p}:${e.size}`,
        read: () => reader.readFile(p, signal),
      };
    }
  }
}

/** Elenca ricorsivamente una cartella Drive del cliente (i file di riepilogo di HQ, `_riepilogo*`, si saltano). */
export async function* listDriveFiles(
  drive: Pick<DriveClient, 'listChildren' | 'readText'>,
  folderId: string,
  signal?: AbortSignal,
): AsyncGenerator<SourceFile> {
  const stack: Array<{ id: string; depth: number }> = [{ id: folderId, depth: 0 }];
  let visited = 0;
  while (stack.length > 0) {
    if (signal?.aborted) return;
    const cur = stack.pop() as { id: string; depth: number };
    const children: DriveFileRef[] = await drive.listChildren(cur.id);
    for (const c of children) {
      if (++visited > MAX_VISITED) return;
      if (c.isFolder) {
        if (cur.depth + 1 <= MAX_DEPTH) stack.push({ id: c.id, depth: cur.depth + 1 });
        continue;
      }
      if (/^_riepilogo/i.test(c.name)) continue;
      yield {
        source: 'drive',
        name: c.name,
        mimeType: c.mimeType,
        size: c.sizeBytes ?? 0,
        fingerprint: `drive:${c.id}:${c.modifiedAt}:${c.sizeBytes ?? 0}`,
        // il client Drive restituisce il testo estratto (documenti, PDF, testo); gli altri tipi restano solo nome e metadati
        read: async () => {
          const text = await drive.readText(c.id);
          return text === null ? null : new TextEncoder().encode(text);
        },
      };
    }
  }
}

/** File caricati dall'app: dal bucket, nell'ordine dell'elenco. */
export async function* listUploadedFiles(
  bucket: ImportBucket,
  workspaceId: Id,
  importId: Id,
): AsyncGenerator<SourceFile> {
  for (const f of await bucket.list(workspaceId, importId))
    yield {
      source: 'upload',
      name: f.name,
      mimeType: f.mimeType,
      size: f.size,
      fingerprint: `upload:${importId}:${f.name}:${f.size}`,
      read: () => bucket.download(workspaceId, importId, f.name),
    };
}

export interface SourceDeps {
  workspaceId: Id;
  importId: Id;
  bucket?: ImportBucket | null;
  drive?: Pick<DriveClient, 'listChildren' | 'readText'> | null;
  dropbox?: DropboxReader | null;
  signal?: AbortSignal;
}

/** Tutti i file delle sorgenti dell'import, in ordine. Una sorgente senza il suo adattatore è un errore chiaro. */
export async function* listSourceFiles(
  sources: readonly ClientImportSource[],
  deps: SourceDeps,
): AsyncGenerator<SourceFile> {
  for (const s of sources) {
    if (s.kind === 'upload') {
      if (!deps.bucket)
        throw new SourceUnavailableError(
          'i file caricati non si leggono da questo computer (nessun accesso allo Storage)',
        );
      yield* listUploadedFiles(deps.bucket, deps.workspaceId, deps.importId);
    } else if (s.kind === 'drive') {
      if (!deps.drive)
        throw new SourceUnavailableError(
          'Collega Google Drive sul tuo computer per leggere la cartella del cliente',
        );
      yield* listDriveFiles(deps.drive, s.folderId, deps.signal);
    } else {
      if (!deps.dropbox) throw new DropboxUnavailableError();
      yield* listDropboxFiles(deps.dropbox, s.path, deps.signal);
    }
  }
}

// ---------------------------------------------------------------------------
// Adattatori finti (test e simulazione): nessuna rete
// ---------------------------------------------------------------------------

/** Bucket in memoria: stesse regole di `hq-import` (un file per nome dentro l'import). */
export class FakeImportBucket implements ImportBucket {
  readonly files = new Map<string, { bytes: Uint8Array; mimeType: string | null }>();
  readonly removed: string[] = [];
  private key = (ws: Id, imp: Id, name: string) => `${ws}/${imp}/${name}`;

  put(ws: Id, imp: Id, name: string, content: Uint8Array | string, mimeType: string | null = null): void {
    this.files.set(this.key(ws, imp, name), {
      bytes: typeof content === 'string' ? new TextEncoder().encode(content) : content,
      mimeType,
    });
  }
  async list(ws: Id, imp: Id) {
    const prefix = `${ws}/${imp}/`;
    return [...this.files.entries()]
      .filter(([k]) => k.startsWith(prefix))
      .map(([k, v]) => ({ name: k.slice(prefix.length), size: v.bytes.length, mimeType: v.mimeType }));
  }
  async download(ws: Id, imp: Id, name: string): Promise<Uint8Array> {
    const f = this.files.get(this.key(ws, imp, name));
    if (!f) throw new Error(`file non trovato: ${name}`);
    return f.bytes;
  }
  async remove(ws: Id, imp: Id, names: string[]): Promise<void> {
    for (const n of names) {
      if (this.files.delete(this.key(ws, imp, n))) this.removed.push(n);
    }
  }
  async removeAll(ws: Id, imp: Id): Promise<number> {
    const prefix = `${ws}/${imp}/`;
    let n = 0;
    for (const k of [...this.files.keys()]) {
      if (!k.startsWith(prefix)) continue;
      this.files.delete(k);
      this.removed.push(k.slice(prefix.length));
      n++;
    }
    return n;
  }
  /** File ancora presenti per un import. */
  remaining(ws: Id, imp: Id): string[] {
    const prefix = `${ws}/${imp}/`;
    return [...this.files.keys()].filter((k) => k.startsWith(prefix)).map((k) => k.slice(prefix.length));
  }
}

/** Dropbox finto: un albero di percorsi `path_lower` → contenuto. Registra ogni lettura (per provare il perimetro). */
export class FakeDropboxReader implements DropboxReader {
  readonly calls: Array<{ op: 'list' | 'read'; path: string }> = [];
  private readonly files = new Map<string, { bytes: Uint8Array; mimeType: string | null }>();
  /** Voci "fuori cartella" che un connettore difettoso potrebbe restituire (per provare la difesa in più). */
  readonly leaked: DropboxEntry[] = [];

  add(path: string, content: Uint8Array | string, mimeType: string | null = null): this {
    this.files.set(normalizeDropboxPath(path), {
      bytes: typeof content === 'string' ? new TextEncoder().encode(content) : content,
      mimeType,
    });
    return this;
  }

  async listFolder(path: string): Promise<DropboxEntry[]> {
    const dir = normalizeDropboxPath(path);
    this.calls.push({ op: 'list', path: dir });
    const out = new Map<string, DropboxEntry>();
    for (const [p, f] of this.files) {
      if (!p.startsWith(`${dir}/`)) continue;
      const rest = p.slice(dir.length + 1);
      const slash = rest.indexOf('/');
      if (slash === -1)
        out.set(p, { path: p, name: rest, size: f.bytes.length, mimeType: f.mimeType, isFolder: false });
      else {
        const sub = `${dir}/${rest.slice(0, slash)}`;
        out.set(sub, { path: sub, name: rest.slice(0, slash), size: 0, mimeType: null, isFolder: true });
      }
    }
    return [...out.values(), ...this.leaked];
  }

  async readFile(path: string): Promise<Uint8Array | null> {
    const p = normalizeDropboxPath(path);
    this.calls.push({ op: 'read', path: p });
    return this.files.get(p)?.bytes ?? null;
  }
}
