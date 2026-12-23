import { DEFAULT_FOLDER_TEMPLATE, folderTemplatePaths } from '@hq/core';
import { describe, expect, it } from 'vitest';
import { escapeQueryValue, GoogleDriveClient } from '../src/index.ts';
import { FakeGoogleApi } from './fake-google-api.ts';

function setup() {
  const fake = new FakeGoogleApi();
  const root = fake.addFolder('Cliente Demo', null);
  const client = new GoogleDriveClient({ drive: fake.api });
  return { fake, root, client };
}

describe('GoogleDriveClient (con API simulata)', () => {
  it('usa sempre i parametri per i Drive condivisi', async () => {
    const { fake, root, client } = setup();
    await client.getFolder(root.id as string);
    await client.listChildren(root.id as string);
    await client.ensureFolder(root.id as string, 'Nuova');
    await client.checkAccess(root.id as string, ['a@b.it']);
    const withParam = fake.calls.filter((c) => c.method !== 'files.create' || true);
    for (const c of withParam) expect(c.params.supportsAllDrives, c.method).toBe(true);
    const list = fake.calls.find((c) => c.method === 'files.list');
    expect(list?.params.includeItemsFromAllDrives).toBe(true);
  });

  it('getFolder: null se non esiste o non è una cartella', async () => {
    const { fake, root, client } = setup();
    const file = fake.addFile('a.txt', root.id as string, 'text/plain', 'x');
    expect(await client.getFolder('nonesiste')).toBeNull();
    expect(await client.getFolder(file.id as string)).toBeNull();
    expect(await client.getFolder(root.id as string)).toMatchObject({
      name: 'Cliente Demo',
      sharedDriveId: 'shared-drive-1',
    });
  });

  it('ensureTemplate è idempotente e non duplica nemmeno con nomi scritti diversamente', async () => {
    const { fake, root, client } = setup();
    const pre = fake.addFolder('01_materiali CLIENTE', root.id as string);
    const before = fake.files.length;
    const first = await client.ensureTemplate(root.id as string, DEFAULT_FOLDER_TEMPLATE);
    const paths = folderTemplatePaths(DEFAULT_FOLDER_TEMPLATE);
    expect([...first.created, ...first.existing].map((c) => c.logicalPath).sort()).toEqual([...paths].sort());
    expect(first.existing.map((e) => e.folder.id)).toEqual([pre.id]);
    expect(fake.files.length).toBe(before + paths.length - 1);
    const second = await client.ensureTemplate(root.id as string, DEFAULT_FOLDER_TEMPLATE);
    expect(second.created).toEqual([]);
    expect(fake.files.length).toBe(before + paths.length - 1);
  });

  it('con cartelle duplicate già presenti ne usa una sola e non ne crea altre', async () => {
    const { fake, root, client } = setup();
    fake.addFolder('02_Brand', root.id as string);
    fake.addFolder('02_brand ', root.id as string);
    const before = fake.files.length;
    const res = await client.ensureFolder(root.id as string, '02_Brand');
    expect(res.created).toBe(false);
    expect(fake.files.length).toBe(before);
  });

  it('listChildren segue la paginazione e filtra', async () => {
    const { fake, root, client } = setup();
    fake.pageSize = 2;
    for (const n of ['a', 'b', 'c', 'd', 'e']) fake.addFile(`${n}.txt`, root.id as string, 'text/plain', n);
    fake.addFolder('Sub', root.id as string);
    expect((await client.listChildren(root.id as string)).map((f) => f.name)).toEqual([
      'a.txt',
      'b.txt',
      'c.txt',
      'd.txt',
      'e.txt',
      'Sub',
    ]);
    expect((await client.listChildren(root.id as string, { foldersOnly: true })).map((f) => f.name)).toEqual([
      'Sub',
    ]);
    const files = await client.listChildren(root.id as string);
    expect(files[0]).toMatchObject({ lastModifiedByName: 'Cliente Demo', isFolder: false, sizeBytes: 1 });
  });

  it('escape degli apici nella query', async () => {
    expect(escapeQueryValue("L'albero\\x")).toBe("L\\'albero\\\\x");
    const { fake, root, client } = setup();
    fake.addFolder("Dell'Orto", root.id as string);
    const res = await client.ensureFolder(root.id as string, "dell'orto");
    expect(res.created).toBe(false);
  });

  it('upload invia il contenuto e restituisce il link', async () => {
    const { fake, root, client } = setup();
    const link = await client.upload({
      parentId: root.id as string,
      name: 'r.md',
      mimeType: 'text/markdown',
      content: '# Ciao è',
      logicalPath: '06_Report',
    });
    expect(link).toMatchObject({ name: 'r.md', mimeType: 'text/markdown', logicalPath: '06_Report' });
    expect(link.url).toContain(link.fileId);
    expect(fake.files.find((f) => f.id === link.fileId)?.content?.toString('utf8')).toBe('# Ciao è');
  });

  it('readText: testo, Google Doc esportato, immagini null, file mancante errore not_found', async () => {
    const { fake, root, client } = setup();
    const txt = fake.addFile('n.txt', root.id as string, 'text/plain', 'Ciao');
    const doc = fake.addFile(
      'Brief',
      root.id as string,
      'application/vnd.google-apps.document',
      'Testo del doc',
    );
    const img = fake.addFile('f.png', root.id as string, 'image/png', 'png');
    const form = fake.addFile('Modulo', root.id as string, 'application/vnd.google-apps.form', '');
    expect(await client.readText(txt.id as string)).toBe('Ciao');
    expect(await client.readText(doc.id as string)).toBe('Testo del doc');
    expect(await client.readText(img.id as string)).toBeNull();
    expect(await client.readText(form.id as string)).toBeNull();
    await expect(client.readText('zzz')).rejects.toMatchObject({ code: 'not_found' });
  });

  it('checkAccess considera utenti, gruppi, dominio e "chiunque"', async () => {
    const { fake, root, client } = setup();
    fake.permissions[root.id as string] = [
      { type: 'user', role: 'writer', emailAddress: 'Filippo@salesprocess.it' },
      { type: 'domain', role: 'reader', domain: 'dominio.it' },
    ];
    const res = await client.checkAccess(root.id as string, [
      'filippo@salesprocess.it',
      'x@dominio.it',
      'michele@altro.it',
    ]);
    expect(res.map((r) => r.hasAccess)).toEqual([true, true, false]);
    fake.permissions[root.id as string]?.push({ type: 'anyone', role: 'reader' });
    expect((await client.checkAccess(root.id as string, ['michele@altro.it']))[0]?.hasAccess).toBe(true);
  });

  it('shareFolder crea un permesso per persona, senza email di notifica di default', async () => {
    const { fake, root, client } = setup();
    await client.shareFolder(root.id as string, ['a@x.it', 'b@x.it']);
    const created = fake.calls.filter((c) => c.method === 'permissions.create');
    expect(created).toHaveLength(2);
    expect(created[0]?.params).toMatchObject({
      sendNotificationEmail: false,
      supportsAllDrives: true,
      requestBody: { role: 'writer', type: 'user', emailAddress: 'a@x.it' },
    });
  });

  it('traduce gli errori HTTP in DriveError', async () => {
    const { client } = setup();
    const broken = new GoogleDriveClient({
      drive: {
        files: {
          list: async () => {
            throw Object.assign(new Error('x'), { code: 403 });
          },
        },
      } as never,
    });
    await expect(broken.listChildren('x')).rejects.toMatchObject({ code: 'forbidden' });
    expect(client).toBeDefined();
  });

  it('readBytes dà il file com’è, ma non un documento Google e non un file troppo grande (decisione 559)', async () => {
    const { fake, root, client } = setup();
    const photo = fake.addFile('sala.jpg', root.id as string, 'image/jpeg', 'byte della foto');
    const read = await client.readBytes(photo.id as string, { maxBytes: 100 });
    expect(read).toMatchObject({ name: 'sala.jpg', mimeType: 'image/jpeg' });
    expect(Buffer.from(read.bytes).toString()).toBe('byte della foto');
    await expect(client.readBytes(photo.id as string, { maxBytes: 5 })).rejects.toThrow(/sala\.jpg/);
    const doc = fake.addFile('Listino', root.id as string, 'application/vnd.google-apps.document', 'x');
    await expect(client.readBytes(doc.id as string, { maxBytes: 100 })).rejects.toThrow(/documento Google/);
  });
});
