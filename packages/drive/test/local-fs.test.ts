import { DEFAULT_FOLDER_TEMPLATE, folderTemplatePaths, parseDriveFolderUrl } from '@hq/core';
import { describe, expect, it } from 'vitest';
import { DriveError, LocalFsDrive } from '../src/index.ts';
import { makeDrive } from './helpers.ts';

describe('LocalFsDrive', () => {
  it('id stabili tra istanze e url con /folders/<id> riconoscibile', async () => {
    const a = makeDrive();
    const root = await a.createSharedRoot('Palestra Demo');
    const b = new LocalFsDrive({ rootDir: a.rootDir });
    expect((await b.getFolder(root.id))?.name).toBe('Palestra Demo');
    expect(a.idForPath('Palestra Demo')).toBe(root.id);
    expect(parseDriveFolderUrl(root.url)).toBe(root.id);
  });

  it('getFolder restituisce null per id sconosciuti, file e tentativi di uscire dalla cartella', async () => {
    const d = makeDrive();
    expect(await d.getFolder('inventato')).toBeNull();
    expect(await d.getFolder(`simdrive_${Buffer.from('p:../fuori').toString('base64url')}`)).toBeNull();
    const root = await d.createSharedRoot('C');
    const f = await d.upload({
      parentId: root.id,
      name: 'a.txt',
      mimeType: 'text/plain',
      content: 'x',
      logicalPath: 'x',
    });
    expect(await d.getFolder(f.fileId)).toBeNull();
  });

  it('ensureTemplate crea tutto la prima volta e non duplica la seconda', async () => {
    const d = makeDrive();
    const root = await d.createSharedRoot('Cliente');
    const expected = folderTemplatePaths(DEFAULT_FOLDER_TEMPLATE);
    const first = await d.ensureTemplate(root.id, DEFAULT_FOLDER_TEMPLATE);
    expect(first.created.map((c) => c.logicalPath)).toEqual(expected);
    expect(first.existing).toEqual([]);
    const second = await d.ensureTemplate(root.id, DEFAULT_FOLDER_TEMPLATE);
    expect(second.created).toEqual([]);
    expect(second.existing.map((c) => c.logicalPath)).toEqual(expected);
    expect((await d.listChildren(root.id, { foldersOnly: true })).length).toBe(
      DEFAULT_FOLDER_TEMPLATE.folders.length,
    );
  });

  it('non tocca le cartelle già esistenti, anche con maiuscole e spazi diversi', async () => {
    const d = makeDrive();
    const root = await d.createSharedRoot('Cliente');
    const preesistente = await d.ensureFolder(root.id, '01_materiali  Cliente ');
    await d.simulateUpload({
      parentId: preesistente.folder.id,
      name: 'logo.png',
      content: 'png',
      uploadedBy: 'Cliente',
    });
    const res = await d.ensureTemplate(root.id, DEFAULT_FOLDER_TEMPLATE);
    expect(res.existing.map((e) => e.logicalPath)).toEqual(['01_Materiali cliente']);
    expect(res.existing[0]?.folder.id).toBe(preesistente.folder.id);
    expect((await d.listChildren(preesistente.folder.id)).map((f) => f.name)).toEqual(['logo.png']);
    expect(
      (await d.listChildren(root.id, { foldersOnly: true })).filter((f) => /materiali/i.test(f.name)),
    ).toHaveLength(1);
  });

  it('ensureTemplate su radice inesistente fallisce con not_found', async () => {
    const d = makeDrive();
    await expect(d.ensureTemplate('simdrive_xxxxxxxx', DEFAULT_FOLDER_TEMPLATE)).rejects.toMatchObject({
      code: 'not_found',
    });
  });

  it('listChildren filtra per cartelle e per data di modifica', async () => {
    const d = makeDrive();
    const root = await d.createSharedRoot('C');
    await d.ensureFolder(root.id, 'Sub');
    await d.simulateUpload({ parentId: root.id, name: 'a.txt', content: 'a', uploadedBy: 'Anna' });
    const all = await d.listChildren(root.id);
    expect(all.map((f) => f.name)).toEqual(['a.txt', 'Sub']);
    expect((await d.listChildren(root.id, { foldersOnly: true })).map((f) => f.name)).toEqual(['Sub']);
    expect(await d.listChildren(root.id, { modifiedAfter: '2999-01-01T00:00:00Z' })).toEqual([]);
    const file = all.find((f) => f.name === 'a.txt');
    expect(file).toMatchObject({
      isFolder: false,
      lastModifiedByName: 'Anna',
      mimeType: 'text/plain',
      sizeBytes: 1,
    });
  });

  it("upload non sovrascrive un file omonimo e registra chi l'ha scritto", async () => {
    const d = makeDrive();
    const root = await d.createSharedRoot('C');
    const one = await d.upload({
      parentId: root.id,
      name: 'r.md',
      mimeType: 'text/markdown',
      content: '# uno',
      logicalPath: '06_Report',
    });
    const two = await d.upload({
      parentId: root.id,
      name: 'r.md',
      mimeType: 'text/markdown',
      content: '# due',
      logicalPath: '06_Report',
    });
    expect(one.name).toBe('r.md');
    expect(two.name).toBe('r (2).md');
    expect(await d.readText(one.fileId)).toBe('# uno');
    expect(await d.readText(two.fileId)).toBe('# due');
    expect((await d.listChildren(root.id))[0]?.lastModifiedByName).toBe('Giovanni');
  });

  it('readText: txt e md leggibili, immagini null, id sconosciuto errore', async () => {
    const d = makeDrive();
    const root = await d.createSharedRoot('C');
    const png = await d.simulateUpload({
      parentId: root.id,
      name: 'foto.png',
      content: new Uint8Array([1, 2, 3]),
      uploadedBy: 'x',
    });
    const txt = await d.simulateUpload({
      parentId: root.id,
      name: 'note.txt',
      content: '\uFEFFCiao\r\nmondo',
      uploadedBy: 'x',
    });
    expect(await d.readText(png.id)).toBeNull();
    expect(await d.readText(txt.id)).toBe('Ciao\nmondo');
    await expect(d.readText('boh')).rejects.toBeInstanceOf(DriveError);
  });

  it('checkAccess: la persona collegata ha accesso, gli altri dopo la condivisione (anche nelle sottocartelle)', async () => {
    const d = makeDrive();
    const root = await d.createSharedRoot('C');
    const { folder: sub } = await d.ensureFolder(root.id, 'Sub');
    const emails = ['giovanni@example.com', 'Filippo@example.com', 'michele@example.com'];
    expect(await d.checkAccess(sub.id, emails)).toEqual([
      { email: 'giovanni@example.com', hasAccess: true },
      { email: 'Filippo@example.com', hasAccess: false },
      { email: 'michele@example.com', hasAccess: false },
    ]);
    await d.shareFolder(root.id, ['filippo@example.com']);
    const after = await d.checkAccess(sub.id, emails);
    expect(after.map((a) => a.hasAccess)).toEqual([true, true, false]);
  });

  it('rifiuta nomi pericolosi', async () => {
    const d = makeDrive();
    const root = await d.createSharedRoot('C');
    await expect(d.ensureFolder(root.id, '../fuori')).rejects.toMatchObject({ code: 'invalid_input' });
    await expect(d.ensureFolder(root.id, '')).rejects.toMatchObject({ code: 'invalid_input' });
    await expect(
      d.upload({ parentId: root.id, name: 'a/b.txt', mimeType: 'text/plain', content: '', logicalPath: 'x' }),
    ).rejects.toMatchObject({ code: 'invalid_input' });
  });

  it('readBytes dà il file com’è, entro il limite, e solo dentro la cartella (decisione 559)', async () => {
    const d = makeDrive();
    const root = await d.createSharedRoot('Cliente');
    const photo = await d.upload({
      parentId: root.id,
      name: 'sala.jpg',
      mimeType: 'image/jpeg',
      content: new Uint8Array([1, 2, 3, 4]),
      logicalPath: 'sala.jpg',
    });
    const read = await d.readBytes(photo.fileId, { maxBytes: 4 });
    expect([...read.bytes]).toEqual([1, 2, 3, 4]);
    expect(read).toMatchObject({ name: 'sala.jpg', mimeType: 'image/jpeg' });
    await expect(d.readBytes(photo.fileId, { maxBytes: 3 })).rejects.toThrow(/sala\.jpg/);
    const outside = `simdrive_${Buffer.from('p:../fuori').toString('base64url')}`;
    await expect(d.readBytes(outside, { maxBytes: 4 })).rejects.toThrow(DriveError);
  });
});
