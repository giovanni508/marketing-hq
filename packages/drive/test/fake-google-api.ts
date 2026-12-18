import type { drive_v3 } from '@googleapis/drive';
import { FOLDER_MIME } from '../src/index.ts';

interface FakeFile extends drive_v3.Schema$File {
  parents: string[];
  content?: Buffer;
}

function notFound(): never {
  throw Object.assign(new Error('File not found'), { code: 404 });
}

/** Mini Google Drive v3 in memoria: solo i metodi usati da `GoogleDriveClient`. Registra le chiamate. */
export class FakeGoogleApi {
  files: FakeFile[] = [];
  permissions: Record<string, drive_v3.Schema$Permission[]> = {};
  calls: Array<{ method: string; params: Record<string, unknown> }> = [];
  private seq = 0;
  pageSize = 1000;

  addFolder(name: string, parent: string | null, extra: Partial<FakeFile> = {}): FakeFile {
    return this.add({ name, mimeType: FOLDER_MIME, parents: parent ? [parent] : [], ...extra });
  }

  addFile(
    name: string,
    parent: string,
    mimeType: string,
    content: string | Buffer,
    extra: Partial<FakeFile> = {},
  ): FakeFile {
    return this.add({
      name,
      mimeType,
      parents: [parent],
      content: Buffer.from(content),
      size: String(Buffer.byteLength(content)),
      ...extra,
    });
  }

  private add(f: Partial<FakeFile> & { parents: string[] }): FakeFile {
    const id = f.id ?? `fake${String(++this.seq).padStart(6, '0')}`;
    const file: FakeFile = {
      id,
      webViewLink: `https://drive.google.com/${f.mimeType === FOLDER_MIME ? 'drive/folders' : 'file/d'}/${id}`,
      modifiedTime: new Date(Date.UTC(2026, 0, 1, 0, 0, this.seq)).toISOString(),
      driveId: 'shared-drive-1',
      lastModifyingUser: { displayName: 'Cliente Demo' },
      ...f,
    };
    this.files.push(file);
    return file;
  }

  private record(method: string, params: Record<string, unknown>) {
    this.calls.push({ method, params });
  }

  get api(): drive_v3.Drive {
    const self = this;
    const fake = {
      files: {
        async get(params: Record<string, unknown>) {
          self.record('files.get', params);
          const f = self.files.find((x) => x.id === params.fileId);
          if (!f) notFound();
          if (params.alt === 'media') return { data: f.content ?? Buffer.alloc(0) };
          const { content: _c, parents: _p, ...rest } = f;
          return { data: rest };
        },
        async list(params: Record<string, unknown>) {
          self.record('files.list', params);
          const q = String(params.q);
          const parent = /'((?:\\.|[^'\\])*)' in parents/.exec(q)?.[1]?.replace(/\\(.)/g, '$1');
          const onlyFolders = q.includes(`mimeType = '${FOLDER_MIME}'`);
          const after = /modifiedTime > '([^']+)'/.exec(q)?.[1];
          let rows = self.files.filter((f) => (parent ? f.parents.includes(parent) : true));
          if (onlyFolders) rows = rows.filter((f) => f.mimeType === FOLDER_MIME);
          if (after) rows = rows.filter((f) => String(f.modifiedTime) > after);
          rows = rows.sort((a, b) => String(a.name).localeCompare(String(b.name)));
          const start = params.pageToken ? Number(params.pageToken) : 0;
          const page = rows.slice(start, start + self.pageSize);
          const next = start + self.pageSize < rows.length ? String(start + self.pageSize) : undefined;
          return {
            data: { files: page.map(({ content: _c, parents: _p, ...r }) => r), nextPageToken: next },
          };
        },
        async create(params: {
          requestBody: drive_v3.Schema$File;
          media?: { mimeType: string; body: NodeJS.ReadableStream };
        }) {
          self.record('files.create', params as unknown as Record<string, unknown>);
          let content: Buffer | undefined;
          if (params.media) {
            const chunks: Buffer[] = [];
            for await (const c of params.media.body) chunks.push(Buffer.from(c as Buffer));
            content = Buffer.concat(chunks);
          }
          const f = self.add({
            name: params.requestBody.name ?? 'senza nome',
            mimeType: params.media?.mimeType ?? params.requestBody.mimeType ?? 'application/octet-stream',
            parents: params.requestBody.parents ?? [],
            ...(content ? { content, size: String(content.length) } : {}),
          });
          const { content: _c, parents: _p, ...rest } = f;
          return { data: rest };
        },
        async export(params: { fileId: string; mimeType: string }) {
          self.record('files.export', params);
          const f = self.files.find((x) => x.id === params.fileId);
          if (!f) notFound();
          return { data: new Uint8Array(f.content ?? Buffer.alloc(0)).buffer };
        },
      },
      permissions: {
        async list(params: { fileId: string }) {
          self.record('permissions.list', params);
          return { data: { permissions: self.permissions[params.fileId] ?? [] } };
        },
        async create(params: { fileId: string; requestBody: drive_v3.Schema$Permission }) {
          self.record('permissions.create', params as unknown as Record<string, unknown>);
          self.permissions[params.fileId] = [...(self.permissions[params.fileId] ?? []), params.requestBody];
          return { data: params.requestBody };
        },
      },
    };
    return fake as unknown as drive_v3.Drive;
  }
}
