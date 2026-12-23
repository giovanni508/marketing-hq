import {
  type DriveClient,
  type DriveFileRef,
  type DriveFolderRef,
  type DriveLink,
  type EnsureTemplateResult,
  type FolderTemplate,
  folderTemplatePaths,
} from '../contracts/index.ts';

interface Node {
  id: string;
  parentId: string | null;
  name: string;
  isFolder: boolean;
  mimeType: string;
  content: string | null;
  bytes?: Uint8Array;
  modifiedAt: string;
}

/**
 * Drive in memoria: basta a provare runner, test e demo senza toccare Google Drive.
 * (Il client su disco `LocalFsDrive` e quello reale stanno nel pacchetto `@hq/drive`.)
 */
export class MemoryDriveClient implements DriveClient {
  private readonly nodes = new Map<string, Node>();
  private seq = 0;

  /** Crea la cartella radice di un cliente e ne restituisce l'id. */
  createRoot(name: string, id?: string): DriveFolderRef {
    const nodeId = id ?? this.nextId();
    this.nodes.set(nodeId, {
      id: nodeId,
      parentId: null,
      name,
      isFolder: true,
      mimeType: 'application/vnd.google-apps.folder',
      content: null,
      modifiedAt: new Date().toISOString(),
    });
    return this.refOf(this.nodes.get(nodeId) as Node);
  }

  /** Aggiunge un file (materiale di esempio) in una cartella. */
  addFile(parentId: string, name: string, content: string, mimeType = 'text/plain'): DriveFileRef {
    const id = this.nextId();
    const node: Node = {
      id,
      parentId,
      name,
      isFolder: false,
      mimeType,
      content,
      modifiedAt: new Date().toISOString(),
    };
    this.nodes.set(id, node);
    return this.fileRef(node);
  }

  private nextId(): string {
    this.seq += 1;
    return `mem-${String(this.seq).padStart(6, '0')}-xxxxxxxx`;
  }

  private refOf(n: Node): DriveFolderRef {
    return {
      id: n.id,
      name: n.name,
      url: `https://drive.google.com/drive/folders/${n.id}`,
      sharedDriveId: null,
    };
  }

  private fileRef(n: Node): DriveFileRef {
    return {
      id: n.id,
      name: n.name,
      mimeType: n.mimeType,
      url: n.isFolder
        ? `https://drive.google.com/drive/folders/${n.id}`
        : `https://drive.google.com/file/d/${n.id}/view`,
      sizeBytes: n.content ? Buffer.byteLength(n.content) : null,
      modifiedAt: n.modifiedAt,
      lastModifiedByName: 'Simulato',
      isFolder: n.isFolder,
    };
  }

  async getFolder(folderId: string): Promise<DriveFolderRef | null> {
    const n = this.nodes.get(folderId);
    return n?.isFolder ? this.refOf(n) : null;
  }

  async listChildren(
    folderId: string,
    options: { foldersOnly?: boolean; modifiedAfter?: string } = {},
  ): Promise<DriveFileRef[]> {
    return [...this.nodes.values()]
      .filter((n) => n.parentId === folderId)
      .filter((n) => !options.foldersOnly || n.isFolder)
      .filter((n) => !options.modifiedAfter || n.modifiedAt > options.modifiedAfter)
      .map((n) => this.fileRef(n));
  }

  async ensureFolder(parentId: string, name: string): Promise<{ folder: DriveFolderRef; created: boolean }> {
    const existing = [...this.nodes.values()].find(
      (n) => n.parentId === parentId && n.isFolder && n.name === name,
    );
    if (existing) return { folder: this.refOf(existing), created: false };
    const id = this.nextId();
    const node: Node = {
      id,
      parentId,
      name,
      isFolder: true,
      mimeType: 'application/vnd.google-apps.folder',
      content: null,
      modifiedAt: new Date().toISOString(),
    };
    this.nodes.set(id, node);
    return { folder: this.refOf(node), created: true };
  }

  async ensureTemplate(rootFolderId: string, template: FolderTemplate): Promise<EnsureTemplateResult> {
    const result: EnsureTemplateResult = { created: [], existing: [] };
    const byPath = new Map<string, string>([['', rootFolderId]]);
    for (const path of folderTemplatePaths(template)) {
      const parts = path.split('/');
      const name = parts.pop() as string;
      const parent = byPath.get(parts.join('/')) as string;
      const { folder, created } = await this.ensureFolder(parent, name);
      byPath.set(path, folder.id);
      (created ? result.created : result.existing).push({ logicalPath: path, folder });
    }
    return result;
  }

  async readText(fileId: string): Promise<string | null> {
    const n = this.nodes.get(fileId);
    return n && !n.isFolder && n.mimeType.startsWith('text/') ? n.content : null;
  }

  async readBytes(fileId: string, { maxBytes }: { maxBytes: number }) {
    const n = this.nodes.get(fileId);
    if (!n || n.isFolder) throw new Error(`file ${fileId} non trovato`);
    const bytes = n.bytes ?? new Uint8Array(Buffer.from(n.content ?? '', 'utf8'));
    if (bytes.byteLength > maxBytes) throw new Error(`"${n.name}" è troppo grande`);
    return { name: n.name, mimeType: n.mimeType, bytes };
  }

  async upload(input: {
    parentId: string;
    name: string;
    mimeType: string;
    content: Uint8Array | string;
    logicalPath: string;
  }): Promise<DriveLink> {
    const id = this.nextId();
    const content =
      typeof input.content === 'string' ? input.content : Buffer.from(input.content).toString('utf8');
    const node: Node = {
      id,
      parentId: input.parentId,
      name: input.name,
      isFolder: false,
      mimeType: input.mimeType,
      content,
      ...(typeof input.content === 'string' ? {} : { bytes: input.content }),
      modifiedAt: new Date().toISOString(),
    };
    this.nodes.set(id, node);
    return {
      fileId: id,
      name: input.name,
      url: this.fileRef(node).url,
      mimeType: input.mimeType,
      logicalPath: input.logicalPath,
      createdAt: node.modifiedAt,
    };
  }

  async checkAccess(
    _folderId: string,
    emails: string[],
  ): Promise<Array<{ email: string; hasAccess: boolean }>> {
    return emails.map((email) => ({ email, hasAccess: true }));
  }

  /** Contenuto di un file caricato (per i test). */
  contentOf(fileId: string): string | null {
    return this.nodes.get(fileId)?.content ?? null;
  }
}
