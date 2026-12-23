import { describe, expect, it } from 'vitest';
import {
  AgentManifest,
  AgentRunOutput,
  BROWSER_EFFECT_WORDS,
  BROWSER_SENSITIVE_FIELD,
  BrowserPlan,
  BrowserScope,
  buildWorkspaceCatalog,
  CLIENT_ACCOUNT_KINDS,
  ClientImportSource,
  CONTRACTS_VERSION,
  DropboxFolderPath,
  historyImportTag,
  hostAllowed,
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
    expect(CONTRACTS_VERSION).toMatch(/^1\.([8-9]|[1-9][0-9])\./); // 1.8 o successiva compatibile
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

  it('browser: domini, campi sensibili, pulsanti con effetti, piano e dichiarazione nella consegna', () => {
    expect(hostAllowed('business.facebook.com', ['business.facebook.com'])).toBe(true);
    expect(hostAllowed('evil-business.facebook.com.attacker.io', ['business.facebook.com'])).toBe(false);
    expect(hostAllowed('app.example.com', ['*.example.com'])).toBe(true);
    expect(hostAllowed('example.com', ['*.example.com'])).toBe(false);
    expect(hostAllowed('notexample.com', ['*.example.com'])).toBe(false);
    for (const f of [
      'Password',
      'Codice di verifica',
      'Numero della carta',
      'CVV',
      'IBAN',
      "Carta d'identità",
    ])
      expect(BROWSER_SENSITIVE_FIELD.test(f), f).toBe(true);
    for (const f of ['Titolo del post', 'Corso di aerobica'])
      expect(BROWSER_SENSITIVE_FIELD.test(f), f).toBe(false);
    expect(BROWSER_SENSITIVE_FIELD.test('BIC/SWIFT')).toBe(true);
    for (const b of ['Pubblica', 'Invia', 'Conferma acquisto', 'Elimina campagna', 'Accetto i termini'])
      expect(BROWSER_EFFECT_WORDS.test(b), b).toBe(true);
    expect(BROWSER_EFFECT_WORDS.test('Statistiche')).toBe(false);
    expect(BrowserScope.safeParse({ domains: ['https://x.com'], reason: 'r' }).success).toBe(false);
    expect(
      BrowserPlan.safeParse({
        domain: 'business.facebook.com',
        effect: 'cambia il budget',
        steps: [{ kind: 'open', url: 'https://business.facebook.com/adsmanager' }],
      }).success,
    ).toBe(true);
    const out = AgentRunOutput.parse({
      schema: 'hq-output/1',
      agent: 'tony-stark',
      automationId: null,
      status: 'ok',
      summary: 'fatto',
      browser: { reason: 'nessun MCP legge questo pannello', domains: ['business.facebook.com'] },
    });
    expect(out.browser?.domains).toEqual(['business.facebook.com']);
    expect(AgentManifest.shape.automations).toBeDefined();
  });

  it('account del cliente: dominio web ammesso, forme sbagliate no', () => {
    const ws = '00000000-0000-4000-8000-000000000002';
    const ok = (externalId: string) =>
      NewClientInput.safeParse({
        workspaceId: ws,
        name: 'x',
        accounts: [{ service: 'web', kind: 'domain', externalId }],
      }).success;
    expect(ok('pizzeria-ancora.it')).toBe(true);
    expect(ok('https://pizzeria-ancora.it')).toBe(false);
    expect(ok('Pizzeria.it')).toBe(false);
  });
});
