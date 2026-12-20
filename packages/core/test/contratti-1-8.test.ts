import { describe, expect, it } from 'vitest';
import {
  buildWorkspaceCatalog,
  CLIENT_ACCOUNT_KINDS,
  ClientImportSource,
  CONTRACTS_VERSION,
  DropboxFolderPath,
  historyImportTag,
  INVENTORY_FORBIDDEN,
  isInsideDropboxFolder,
  JobKind,
  NewClientInput,
  normalizeDropboxPath,
  sanitizeInventoryText,
  WorkspaceCatalog,
} from '../src/index.ts';

/** Contratti 1.8 (docs/PRODUZIONE.md, docs/IMPORT-E-CONNETTORI.md). */
describe('contratti 1.8', () => {
  it('versione e tipo di job nuovo', () => {
    expect(CONTRACTS_VERSION).toBe('1.8.0');
    expect(JobKind.options).toContain('history_import');
  });

  it('nuovo cliente: solo il nome è obbligatorio; account ammessi e id controllati', () => {
    const ws = '00000000-0000-4000-8000-000000000002';
    expect(NewClientInput.parse({ workspaceId: ws, name: '  Bar Sport ' })).toMatchObject({
      name: 'Bar Sport',
      accounts: [],
    });
    expect(CLIENT_ACCOUNT_KINDS.map((k) => `${k.service}/${k.kind}`)).toContain('dropbox/folder');
    const bad = (a: object) =>
      NewClientInput.safeParse({ workspaceId: ws, name: 'x', accounts: [a] }).success;
    expect(bad({ service: 'gmail', kind: 'inbox', externalId: 'x' })).toBe(false);
    expect(bad({ service: 'ghl', kind: 'location', externalId: 'a b' })).toBe(false);
    expect(bad({ service: 'ghl', kind: 'location', externalId: 'Loc123' })).toBe(true);
    expect(bad({ service: 'dropbox', kind: 'folder', externalId: '/Clienti/X' })).toBe(false);
    expect(bad({ service: 'dropbox', kind: 'folder', externalId: '/clienti/x' })).toBe(true);
    expect(
      NewClientInput.safeParse({ workspaceId: ws, name: 'x', website: 'javascript:alert(1)' }).success,
    ).toBe(false);
  });

  it('percorsi Dropbox: normalizzati e confinati nella cartella del cliente', () => {
    expect(normalizeDropboxPath(' Clienti\\Bar Sport/ ')).toBe('/clienti/bar sport');
    const root = '/clienti/bar sport';
    expect(isInsideDropboxFolder(root, '/clienti/bar sport/foto')).toBe(true);
    expect(isInsideDropboxFolder(root, root)).toBe(true);
    expect(isInsideDropboxFolder(root, '/clienti/bar sport 2')).toBe(false);
    expect(isInsideDropboxFolder(root, '/clienti')).toBe(false);
    for (const p of ['/clienti/../x', '/clienti/./x', '/a//b', '/a/', 'a/b'])
      expect(DropboxFolderPath.safeParse(p).success, p).toBe(false);
  });

  it('il catalogo del workspace è valido e senza dati demo', () => {
    const c = WorkspaceCatalog.parse(buildWorkspaceCatalog());
    expect(c.agents.length).toBeGreaterThanOrEqual(19);
    const slugs = new Set(c.sectors.map((s) => s.slug));
    for (const s of c.sectors) if (s.parentSlug) expect(slugs.has(s.parentSlug)).toBe(true);
    expect(JSON.stringify(c)).not.toMatch(/example\.com|Demo/);
  });

  it("sorgenti dell'import e tag della memoria", () => {
    expect(ClientImportSource.safeParse({ kind: 'dropbox', path: '/clienti/x/chat' }).success).toBe(true);
    expect(ClientImportSource.safeParse({ kind: 'drive', folderId: 'corto' }).success).toBe(false);
    expect(ClientImportSource.safeParse({ kind: 'web', url: 'https://x' }).success).toBe(false);
    expect(historyImportTag('abc')).toBe('storico:abc');
  });

  it('inventario: niente percorsi né email', () => {
    expect(INVENTORY_FORBIDDEN.test('C:\\Users\\g')).toBe(true);
    expect(INVENTORY_FORBIDDEN.test('superpowers@claude-plugins-official')).toBe(false);
    expect(sanitizeInventoryText('vedi ~/.claude/skills/x/SKILL.md')).toBe('vedi …');
  });
});
