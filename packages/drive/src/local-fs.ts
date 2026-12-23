import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises';
import { join, posix, resolve, sep } from 'node:path';
import type { DriveFileRef, DriveFolderRef, DriveLink, EnsureTemplateResult, FolderTemplate } from '@hq/core';
import { DriveError } from './errors.ts';
import { sameFolderName } from './names.ts';
import { ensureTemplateWith } from './template.ts';
import {
  assertSourceSize,
  DEFAULT_TEXT_LIMITS,
  defaultExtractors,
  detectTextKind,
  extractText,
  type TextExtractors,
  type TextLimits,
} from './text.ts';
import { FOLDER_MIME, type ShareableDriveClient } from './types.ts';

const ID_PREFIX = 'simdrive_';
const BASE_URL = 'https://drive.sim.local';
const META_FILE = '.drive-sim-meta.json';

const MIME_BY_EXT: Record<string, string> = {
  txt: 'text/plain',
  md: 'text/markdown',
  csv: 'text/csv',
  json: 'application/json',
  html: 'text/html',
  pdf: 'application/pdf',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  mp4: 'video/mp4',
  mp3: 'audio/mpeg',
};

export function guessMimeType(name: string): string {
  const ext = name.split('.').pop()?.toLowerCase() ?? '';
  return MIME_BY_EXT[ext] ?? 'application/octet-stream';
}

interface Meta {
  /** Percorso relativo → nome di chi ha caricato il file. */
  uploaders: Record<string, string>;
  /** Percorso relativo di cartella → email con accesso esplicito. */
  shares: Record<string, string[]>;
}

export interface LocalFsDriveOptions {
  /** Cartella che simula Drive, di norma `workspace/drive-sim/`. */
  rootDir: string;
  /** Persona collegata (nome mostrato come autore dei file scritti dall'app). */
  userName?: string;
  /** Email della persona collegata: ha sempre accesso. */
  userEmail?: string;
  now?: () => Date;
  extractors?: TextExtractors;
  limits?: TextLimits;
}

/**
 * Simula Google Drive su disco. Gli id sono stabili (derivano dal percorso relativo, quindi uguali
 * tra un avvio e l'altro), gli url sono finti ma contengono `/folders/<id>` come quelli veri.
 */
export class LocalFsDrive implements ShareableDriveClient {
  readonly rootDir: string;
  private readonly userName: string;
  private readonly userEmail: string | null;
  private readonly now: () => Date;
  private readonly extractors: TextExtractors;
  private readonly limits: TextLimits;

  constructor(options: LocalFsDriveOptions) {
    this.rootDir = resolve(options.rootDir);
    this.userName = options.userName ?? 'HQ Lab (simulato)';
    this.userEmail = options.userEmail?.toLowerCase() ?? null;
    this.now = options.now ?? (() => new Date());
    this.extractors = options.extractors ?? defaultExtractors;
    this.limits = options.limits ?? DEFAULT_TEXT_LIMITS;
    mkdirSync(this.rootDir, { recursive: true });
  }

  // --- id e percorsi -------------------------------------------------------

  idForPath(rel: string): string {
    return ID_PREFIX + Buffer.from(`p:${rel}`, 'utf8').toString('base64url');
  }

  private relForId(id: string): string | null {
    if (!id.startsWith(ID_PREFIX)) return null;
    const decoded = Buffer.from(id.slice(ID_PREFIX.length), 'base64url').toString('utf8');
    if (!decoded.startsWith('p:')) return null;
    const rel = decoded.slice(2);
    if (rel.split('/').some((s) => s === '..' || s === '.')) return null;
    return rel;
  }

  private abs(rel: string): string {
    const full = resolve(this.rootDir, ...rel.split('/').filter(Boolean));
    if (full !== this.rootDir && !full.startsWith(this.rootDir + sep))
      throw new DriveError('invalid_input', 'percorso fuori dalla cartella simulata');
    return full;
  }

  private folderRef(rel: string): DriveFolderRef {
    const id = this.idForPath(rel);
    return {
      id,
      name: rel === '' ? 'Il mio Drive' : (rel.split('/').pop() ?? rel),
      url: `${BASE_URL}/drive/folders/${id}`,
      sharedDriveId: 'simulated-shared-drive',
    };
  }

  private async fileRef(rel: string): Promise<DriveFileRef> {
    const st = await stat(this.abs(rel));
    const meta = this.readMeta();
    const id = this.idForPath(rel);
    const name = rel.split('/').pop() ?? rel;
    const isDir = st.isDirectory();
    return {
      id,
      name,
      mimeType: isDir ? FOLDER_MIME : guessMimeType(name),
      url: isDir ? `${BASE_URL}/drive/folders/${id}` : `${BASE_URL}/file/d/${id}/view`,
      sizeBytes: isDir ? null : st.size,
      modifiedAt: st.mtime.toISOString(),
      lastModifiedByName: meta.uploaders[rel] ?? this.userName,
      isFolder: isDir,
    };
  }

  // --- metadati simulati (chi ha caricato, condivisioni) --------------------

  private readMeta(): Meta {
    const p = join(this.rootDir, META_FILE);
    if (!existsSync(p)) return { uploaders: {}, shares: {} };
    return JSON.parse(readFileSync(p, 'utf8')) as Meta;
  }

  private writeMeta(meta: Meta): void {
    writeFileSync(join(this.rootDir, META_FILE), JSON.stringify(meta, null, 2));
  }

  // --- DriveClient ----------------------------------------------------------

  /** Crea (o riusa) una cartella "condivisa" in cima al Drive simulato: simula la cartella incollata nella scheda cliente. */
  async createSharedRoot(name: string): Promise<DriveFolderRef> {
    this.assertName(name);
    await mkdir(this.abs(name), { recursive: true });
    return this.folderRef(name);
  }

  async getFolder(folderId: string): Promise<DriveFolderRef | null> {
    const rel = this.relForId(folderId);
    if (rel === null) return null;
    try {
      const st = await stat(this.abs(rel));
      return st.isDirectory() ? this.folderRef(rel) : null;
    } catch {
      return null;
    }
  }

  async listChildren(
    folderId: string,
    options?: { foldersOnly?: boolean; modifiedAfter?: string },
  ): Promise<DriveFileRef[]> {
    const rel = this.requireFolderRel(folderId);
    const names = (await readdir(this.abs(rel))).filter((n) => !n.startsWith('.'));
    const refs = await Promise.all(names.map((n) => this.fileRef(posix.join(rel, n))));
    const after = options?.modifiedAfter ? Date.parse(options.modifiedAfter) : null;
    return refs
      .filter((r) => (options?.foldersOnly ? r.isFolder : true))
      .filter((r) => (after === null ? true : Date.parse(r.modifiedAt) > after))
      .sort((a, b) => a.name.localeCompare(b.name, 'it'));
  }

  async ensureFolder(parentId: string, name: string): Promise<{ folder: DriveFolderRef; created: boolean }> {
    this.assertName(name);
    const parentRel = this.requireFolderRel(parentId);
    const siblings = await this.listChildren(parentId, { foldersOnly: true });
    const match = siblings.find((s) => sameFolderName(s.name, name));
    if (match) return { folder: this.folderRef(posix.join(parentRel, match.name)), created: false };
    const rel = posix.join(parentRel, name);
    await mkdir(this.abs(rel), { recursive: true });
    return { folder: this.folderRef(rel), created: true };
  }

  ensureTemplate(rootFolderId: string, template: FolderTemplate): Promise<EnsureTemplateResult> {
    return ensureTemplateWith(this, rootFolderId, template);
  }

  async readText(fileId: string): Promise<string | null> {
    const rel = this.relForId(fileId);
    if (rel === null) throw new DriveError('not_found', `file ${fileId} non trovato`);
    const name = rel.split('/').pop() ?? rel;
    if (detectTextKind(name, guessMimeType(name)) === 'unsupported') return null;
    let bytes: Buffer;
    try {
      assertSourceSize(name, (await stat(this.abs(rel))).size, this.limits);
      bytes = await readFile(this.abs(rel));
    } catch (cause) {
      if (cause instanceof DriveError) throw cause;
      throw new DriveError('not_found', `file ${fileId} non trovato`, { cause });
    }
    return extractText({ name, mimeType: guessMimeType(name), bytes }, this.extractors, this.limits);
  }

  async readBytes(
    fileId: string,
    options: { maxBytes: number },
  ): Promise<{ name: string; mimeType: string; bytes: Uint8Array }> {
    const rel = this.relForId(fileId);
    if (rel === null) throw new DriveError('not_found', `file ${fileId} non trovato`);
    const name = rel.split('/').pop() ?? rel;
    try {
      assertSourceSize(name, (await stat(this.abs(rel))).size, { maxSourceBytes: options.maxBytes });
      return { name, mimeType: guessMimeType(name), bytes: await readFile(this.abs(rel)) };
    } catch (cause) {
      if (cause instanceof DriveError) throw cause;
      throw new DriveError('not_found', `file ${fileId} non trovato`, { cause });
    }
  }

  async upload(input: {
    parentId: string;
    name: string;
    mimeType: string;
    content: Uint8Array | string;
    logicalPath: string;
  }): Promise<DriveLink> {
    return this.writeFile(
      input.parentId,
      input.name,
      input.content,
      input.logicalPath,
      this.userName,
      input.mimeType,
    );
  }

  async checkAccess(
    folderId: string,
    emails: string[],
  ): Promise<Array<{ email: string; hasAccess: boolean }>> {
    const rel = this.requireFolderRel(folderId);
    const meta = this.readMeta();
    const granted = new Set<string>();
    if (this.userEmail) granted.add(this.userEmail);
    // un permesso su una cartella vale per tutte le sottocartelle
    const parts = rel.split('/').filter(Boolean);
    for (let i = 0; i <= parts.length; i++) {
      for (const e of meta.shares[parts.slice(0, i).join('/')] ?? []) granted.add(e.toLowerCase());
    }
    return emails.map((email) => ({ email, hasAccess: granted.has(email.toLowerCase()) }));
  }

  async shareFolder(folderId: string, emails: string[]): Promise<void> {
    const rel = this.requireFolderRel(folderId);
    const meta = this.readMeta();
    const current = new Set((meta.shares[rel] ?? []).map((e) => e.toLowerCase()));
    for (const e of emails) current.add(e.toLowerCase());
    meta.shares[rel] = [...current];
    this.writeMeta(meta);
  }

  // --- strumenti per i test e per la simulazione ------------------------------

  /** Simula un caricamento fatto da un'altra persona (cliente o collega) dal browser. */
  async simulateUpload(input: {
    parentId: string;
    name: string;
    content: Uint8Array | string;
    uploadedBy: string;
  }): Promise<DriveFileRef> {
    const link = await this.writeFile(input.parentId, input.name, input.content, '', input.uploadedBy);
    const rel = this.relForId(link.fileId);
    if (rel === null) throw new DriveError('not_found', 'file appena scritto non trovato');
    return this.fileRef(rel);
  }

  /** Simula la cancellazione di un file fatta da qualcuno su Drive (per i test dell'indice). */
  async simulateDelete(fileId: string): Promise<void> {
    const rel = this.relForId(fileId);
    if (rel === null || !existsSync(this.abs(rel)))
      throw new DriveError('not_found', `file ${fileId} non trovato`);
    rmSync(this.abs(rel), { force: true });
  }

  // --- interni -----------------------------------------------------------------

  private requireFolderRel(folderId: string): string {
    const rel = this.relForId(folderId);
    if (rel === null) throw new DriveError('not_found', `cartella ${folderId} non trovata`);
    if (!existsSync(this.abs(rel))) throw new DriveError('not_found', `cartella ${folderId} non trovata`);
    return rel;
  }

  private assertName(name: string): void {
    if (!name.trim() || /[\\/]/.test(name) || name === '.' || name === '..' || name.startsWith('.'))
      throw new DriveError('invalid_input', `nome non valido: "${name}"`);
  }

  private async writeFile(
    parentId: string,
    name: string,
    content: Uint8Array | string,
    logicalPath: string,
    uploader: string,
    mimeType?: string,
  ): Promise<DriveLink> {
    this.assertName(name);
    const parentRel = this.requireFolderRel(parentId);
    // come Drive, un secondo file con lo stesso nome non sovrascrive: lo affianca
    let finalName = name;
    for (let n = 2; existsSync(this.abs(posix.join(parentRel, finalName))); n++) {
      const dot = name.lastIndexOf('.');
      finalName = dot > 0 ? `${name.slice(0, dot)} (${n})${name.slice(dot)}` : `${name} (${n})`;
    }
    const rel = posix.join(parentRel, finalName);
    await writeFile(this.abs(rel), content);
    const meta = this.readMeta();
    meta.uploaders[rel] = uploader;
    this.writeMeta(meta);
    const id = this.idForPath(rel);
    return {
      fileId: id,
      name: finalName,
      url: `${BASE_URL}/file/d/${id}/view`,
      mimeType: mimeType ?? guessMimeType(finalName),
      logicalPath: logicalPath || parentRel || 'radice',
      createdAt: this.now().toISOString(),
    };
  }
}
