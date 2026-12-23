import { Readable } from 'node:stream';
import type { drive_v3 } from '@googleapis/drive';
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
  XLSX_MIME,
} from './text.ts';
import { FOLDER_MIME, type ShareableDriveClient } from './types.ts';

const FILE_FIELDS =
  'id, name, mimeType, webViewLink, size, modifiedTime, driveId, lastModifyingUser(displayName)';
const SHARED = { supportsAllDrives: true } as const;

/** Escape di un valore dentro una query `q` di Drive (apici e backslash). */
export function escapeQueryValue(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

function statusOf(err: unknown): number | null {
  const e = err as { code?: number | string; status?: number; response?: { status?: number } };
  const raw = e.response?.status ?? e.status ?? e.code;
  const n = typeof raw === 'string' ? Number.parseInt(raw, 10) : raw;
  return typeof n === 'number' && Number.isFinite(n) ? n : null;
}

function wrap(err: unknown, what: string): DriveError {
  if (err instanceof DriveError) return err;
  const s = statusOf(err);
  if (s === 404) return new DriveError('not_found', `${what}: non trovato o non accessibile`, { cause: err });
  if (s === 401)
    return new DriveError('auth', `${what}: accesso a Google scaduto, collega di nuovo Drive`, {
      cause: err,
    });
  if (s === 403) return new DriveError('forbidden', `${what}: permessi insufficienti`, { cause: err });
  return new DriveError('invalid_input', `${what}: ${(err as Error).message ?? String(err)}`, { cause: err });
}

export interface GoogleDriveClientOptions {
  /** Istanza di `drive_v3.Drive` già autenticata con l'account della persona (vedi `oauth.ts`). */
  drive: drive_v3.Drive;
  extractors?: TextExtractors;
  limits?: TextLimits;
}

/**
 * Client Google Drive v3 con supporto ai Drive condivisi (`supportsAllDrives`).
 * L'autenticazione sta fuori (OAuth desktop con PKCE, token nel portachiavi): qui arriva un client pronto.
 */
export class GoogleDriveClient implements ShareableDriveClient {
  private readonly api: drive_v3.Drive;
  private readonly extractors: TextExtractors;
  private readonly limits: TextLimits;

  constructor(options: GoogleDriveClientOptions) {
    this.api = options.drive;
    this.extractors = options.extractors ?? defaultExtractors;
    this.limits = options.limits ?? DEFAULT_TEXT_LIMITS;
  }

  private folderRef(f: drive_v3.Schema$File): DriveFolderRef {
    return {
      id: f.id ?? '',
      name: f.name ?? '',
      url: f.webViewLink ?? `https://drive.google.com/drive/folders/${f.id}`,
      sharedDriveId: f.driveId ?? null,
    };
  }

  private fileRef(f: drive_v3.Schema$File): DriveFileRef {
    const isFolder = f.mimeType === FOLDER_MIME;
    return {
      id: f.id ?? '',
      name: f.name ?? '',
      mimeType: f.mimeType ?? 'application/octet-stream',
      url:
        f.webViewLink ??
        (isFolder
          ? `https://drive.google.com/drive/folders/${f.id}`
          : `https://drive.google.com/file/d/${f.id}/view`),
      sizeBytes: f.size != null ? Number(f.size) : null,
      modifiedAt: f.modifiedTime ?? new Date(0).toISOString(),
      lastModifiedByName: f.lastModifyingUser?.displayName ?? null,
      isFolder,
    };
  }

  async getFolder(folderId: string): Promise<DriveFolderRef | null> {
    try {
      const res = await this.api.files.get({ fileId: folderId, fields: FILE_FIELDS, ...SHARED });
      if (res.data.mimeType !== FOLDER_MIME) return null;
      return this.folderRef(res.data);
    } catch (err) {
      if (statusOf(err) === 404) return null;
      throw wrap(err, 'lettura della cartella');
    }
  }

  async listChildren(
    folderId: string,
    options?: { foldersOnly?: boolean; modifiedAfter?: string },
  ): Promise<DriveFileRef[]> {
    const clauses = [`'${escapeQueryValue(folderId)}' in parents`, 'trashed = false'];
    if (options?.foldersOnly) clauses.push(`mimeType = '${FOLDER_MIME}'`);
    if (options?.modifiedAfter)
      clauses.push(`modifiedTime > '${new Date(options.modifiedAfter).toISOString()}'`);
    const out: DriveFileRef[] = [];
    let pageToken: string | undefined;
    try {
      do {
        const res = await this.api.files.list({
          q: clauses.join(' and '),
          fields: `nextPageToken, files(${FILE_FIELDS})`,
          pageSize: 200,
          orderBy: 'name',
          includeItemsFromAllDrives: true,
          corpora: 'allDrives',
          ...SHARED,
          ...(pageToken ? { pageToken } : {}),
        });
        for (const f of res.data.files ?? []) out.push(this.fileRef(f));
        pageToken = res.data.nextPageToken ?? undefined;
      } while (pageToken);
    } catch (err) {
      throw wrap(err, 'elenco della cartella');
    }
    return out;
  }

  async ensureFolder(parentId: string, name: string): Promise<{ folder: DriveFolderRef; created: boolean }> {
    if (!name.trim()) throw new DriveError('invalid_input', 'nome cartella vuoto');
    const siblings = await this.listChildren(parentId, { foldersOnly: true });
    // confronto robusto sui nomi; con duplicati preesistenti si usa il più vecchio (id più stabile) senza crearne altri
    const matches = siblings
      .filter((s) => sameFolderName(s.name, name))
      .sort((a, b) => a.modifiedAt.localeCompare(b.modifiedAt));
    const match = matches[0];
    if (match) {
      const folder = await this.getFolder(match.id);
      if (folder) return { folder, created: false };
    }
    try {
      const res = await this.api.files.create({
        requestBody: { name, mimeType: FOLDER_MIME, parents: [parentId] },
        fields: FILE_FIELDS,
        ...SHARED,
      });
      return { folder: this.folderRef(res.data), created: true };
    } catch (err) {
      throw wrap(err, `creazione della cartella "${name}"`);
    }
  }

  ensureTemplate(rootFolderId: string, template: FolderTemplate): Promise<EnsureTemplateResult> {
    return ensureTemplateWith(this, rootFolderId, template);
  }

  async readText(fileId: string): Promise<string | null> {
    let meta: drive_v3.Schema$File;
    try {
      meta = (await this.api.files.get({ fileId, fields: 'id, name, mimeType, size', ...SHARED })).data;
    } catch (err) {
      throw wrap(err, 'lettura del file');
    }
    const mime = meta.mimeType ?? '';
    const name = meta.name ?? '';
    try {
      // file nativi di Google: si esportano
      if (
        mime === 'application/vnd.google-apps.document' ||
        mime === 'application/vnd.google-apps.presentation'
      ) {
        const res = await this.api.files.export(
          { fileId, mimeType: 'text/plain' },
          { responseType: 'arraybuffer' },
        );
        return await extractText(
          { name: `${name}.txt`, mimeType: 'text/plain', bytes: new Uint8Array(res.data as ArrayBuffer) },
          this.extractors,
          this.limits,
        );
      }
      if (mime === 'application/vnd.google-apps.spreadsheet') {
        // in Excel e non in CSV: il CSV di Google porta solo il primo foglio, e un listino spesso ne ha più d'uno
        const res = await this.api.files.export(
          { fileId, mimeType: XLSX_MIME },
          { responseType: 'arraybuffer' },
        );
        return await extractText(
          { name: `${name}.xlsx`, mimeType: XLSX_MIME, bytes: new Uint8Array(res.data as ArrayBuffer) },
          this.extractors,
          this.limits,
        );
      }
      if (mime.startsWith('application/vnd.google-apps.')) return null;
      if (detectTextKind(name, mime) === 'unsupported') return null;
      // prima di scaricare: un file enorme non si legge (il limite vale di nuovo sui byte ricevuti)
      assertSourceSize(name, meta.size != null ? Number(meta.size) : null, this.limits);
      const res = await this.api.files.get(
        { fileId, alt: 'media', ...SHARED },
        { responseType: 'arraybuffer' },
      );
      return await extractText(
        { name, mimeType: mime, bytes: new Uint8Array(res.data as unknown as ArrayBuffer) },
        this.extractors,
        this.limits,
      );
    } catch (err) {
      throw wrap(err, `lettura del contenuto di "${name}"`);
    }
  }

  async readBytes(
    fileId: string,
    options: { maxBytes: number },
  ): Promise<{ name: string; mimeType: string; bytes: Uint8Array }> {
    try {
      const { data } = await this.api.files.get({ fileId, fields: 'id, name, mimeType, size', ...SHARED });
      const name = data.name ?? fileId;
      const mimeType = data.mimeType ?? '';
      if (mimeType.startsWith('application/vnd.google-apps.'))
        throw new DriveError('unsupported', `"${name}" è un documento Google, non un file`);
      assertSourceSize(name, data.size != null ? Number(data.size) : null, {
        maxSourceBytes: options.maxBytes,
      });
      const res = await this.api.files.get(
        { fileId, alt: 'media', ...SHARED },
        { responseType: 'arraybuffer' },
      );
      const bytes = new Uint8Array(res.data as unknown as ArrayBuffer);
      assertSourceSize(name, bytes.byteLength, { maxSourceBytes: options.maxBytes });
      return { name, mimeType, bytes };
    } catch (err) {
      throw wrap(err, 'lettura del file');
    }
  }

  async upload(input: {
    parentId: string;
    name: string;
    mimeType: string;
    content: Uint8Array | string;
    logicalPath: string;
  }): Promise<DriveLink> {
    const body = Readable.from([
      typeof input.content === 'string' ? Buffer.from(input.content, 'utf8') : Buffer.from(input.content),
    ]);
    try {
      const res = await this.api.files.create({
        requestBody: { name: input.name, parents: [input.parentId] },
        media: { mimeType: input.mimeType, body },
        fields: FILE_FIELDS,
        ...SHARED,
      });
      const ref = this.fileRef(res.data);
      return {
        fileId: ref.id,
        name: ref.name,
        url: ref.url,
        mimeType: ref.mimeType,
        logicalPath: input.logicalPath,
        createdAt: new Date().toISOString(),
      };
    } catch (err) {
      throw wrap(err, `caricamento di "${input.name}"`);
    }
  }

  async checkAccess(
    folderId: string,
    emails: string[],
  ): Promise<Array<{ email: string; hasAccess: boolean }>> {
    const perms: drive_v3.Schema$Permission[] = [];
    let pageToken: string | undefined;
    try {
      do {
        const res = await this.api.permissions.list({
          fileId: folderId,
          fields: 'nextPageToken, permissions(type, role, emailAddress, domain)',
          pageSize: 100,
          ...SHARED,
          ...(pageToken ? { pageToken } : {}),
        });
        perms.push(...(res.data.permissions ?? []));
        pageToken = res.data.nextPageToken ?? undefined;
      } while (pageToken);
    } catch (err) {
      throw wrap(err, 'lettura dei permessi');
    }
    const users = new Set(
      perms.filter((p) => p.type === 'user' || p.type === 'group').map((p) => p.emailAddress?.toLowerCase()),
    );
    const domains = new Set(perms.filter((p) => p.type === 'domain').map((p) => p.domain?.toLowerCase()));
    const anyone = perms.some((p) => p.type === 'anyone');
    return emails.map((email) => {
      const e = email.toLowerCase();
      const domain = e.split('@')[1];
      return { email, hasAccess: anyone || users.has(e) || (domain !== undefined && domains.has(domain)) };
    });
  }

  async shareFolder(
    folderId: string,
    emails: string[],
    options: { role?: 'reader' | 'writer'; notify?: boolean } = {},
  ): Promise<void> {
    for (const emailAddress of emails) {
      try {
        await this.api.permissions.create({
          fileId: folderId,
          requestBody: { type: 'user', role: options.role ?? 'writer', emailAddress },
          sendNotificationEmail: options.notify ?? false,
          ...SHARED,
        });
      } catch (err) {
        throw wrap(err, `condivisione con ${emailAddress}`);
      }
    }
  }
}
