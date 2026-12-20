import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MemoryDriveClient } from '@hq/core';
import { afterEach, describe, expect, it } from 'vitest';
import {
  type BrowserEnvironment,
  browserCapabilities,
  browserGuide,
  browserMcpServer,
  browserProfileDir,
  browserShotsDir,
  createBrowserSupport,
  detectBrowser,
  findBrowser,
  openBrowserProfile,
} from '../src/computer/index.ts';

/** Computer di prova: tutto in un elenco di percorsi esistenti, nessun browser vero e nessuna rete. */
const env = (over: Partial<BrowserEnvironment> & { files?: string[] } = {}): BrowserEnvironment => {
  const files = new Set(over.files ?? []);
  return {
    platform: 'win32',
    env: {
      LOCALAPPDATA: 'C:\\Users\\x\\AppData\\Local',
      PROGRAMFILES: 'C:\\Program Files',
      'PROGRAMFILES(X86)': 'C:\\Program Files (x86)',
    },
    home: 'C:\\Users\\x',
    exists: (p) => files.has(p),
    playwrightCli: () => null,
    ...over,
  };
};
const EDGE = join('C:\\Program Files (x86)', 'Microsoft', 'Edge', 'Application', 'msedge.exe');
const PROFILE = browserProfileDir('ws_1', env());

const tmp: string[] = [];
afterEach(() => {
  for (const d of tmp.splice(0)) rmSync(d, { recursive: true, force: true });
});

describe('browser del computer (decisioni 257-258)', () => {
  it('profilo per agenzia nella cartella dati della persona, mai condiviso', () => {
    expect(browserProfileDir('ws_1', env())).toBe(
      join('C:\\Users\\x\\AppData\\Local', 'hq-lab', 'browser', 'ws_1'),
    );
    expect(browserProfileDir('ws_1', env())).not.toBe(browserProfileDir('ws_2', env()));
    expect(browserProfileDir('ws_1', env({ platform: 'darwin', home: '/Users/x' }))).toBe(
      join('/Users/x', 'Library', 'Application Support', 'hq-lab', 'browser', 'ws_1'),
    );
    expect(browserProfileDir('ws_1', env({ platform: 'linux', env: {}, home: '/home/x' }))).toBe(
      join('/home/x', '.local', 'share', 'hq-lab', 'browser', 'ws_1'),
    );
    expect(browserProfileDir('../../etc', env())).not.toContain('..');
  });

  it('trova Edge su Windows (preferito) o Chrome, mai un download', () => {
    expect(findBrowser(env({ files: [EDGE] }))).toMatchObject({ channel: 'msedge' });
    const chrome = join('C:\\Program Files', 'Google', 'Chrome', 'Application', 'chrome.exe');
    expect(findBrowser(env({ files: [chrome] }))).toMatchObject({ channel: 'chrome', path: chrome });
    expect(findBrowser(env())).toBeNull();
  });

  it('senza pacchetto, browser o profilo la capacità non si dichiara e la guida dice cosa fare', () => {
    const none = detectBrowser('ws_1', env());
    expect(none.available).toBe(false);
    expect(browserCapabilities(none)).toEqual([]);
    expect(none.missing).toHaveLength(3);
    const guide = browserGuide(none);
    expect(guide).toMatch(/@playwright\/mcp/);
    expect(guide).toMatch(/Edge/);
    expect(guide).toMatch(/hq:computer browser apri/);
    expect(guide).toMatch(/non installa nulla/);

    const partial = detectBrowser('ws_1', env({ files: [EDGE], playwrightCli: () => 'C:\\pw\\cli.js' }));
    expect(partial.available).toBe(false); // manca il profilo: lo crea la persona
    expect(browserCapabilities(partial)).toEqual([]);

    const ready = detectBrowser(
      'ws_1',
      env({ files: [EDGE, PROFILE], playwrightCli: () => 'C:\\pw\\cli.js' }),
    );
    expect(ready.available).toBe(true);
    expect(browserCapabilities(ready)).toEqual(['browser']);
    expect(browserGuide(ready)).toMatch(/pronto/);
  });

  it('server per la run: Edge, profilo della persona, finestra visibile, screenshot nella cartella della run', () => {
    const root = mkdtempSync(join(tmpdir(), 'hq-shots-'));
    tmp.push(root);
    const d = detectBrowser('ws_1', env({ files: [EDGE, PROFILE], playwrightCli: () => 'C:\\pw\\cli.js' }));
    const s = browserMcpServer(d, 'run_1', root);
    expect(s?.args).toEqual(
      expect.arrayContaining([
        'C:\\pw\\cli.js',
        '--browser',
        'msedge',
        '--user-data-dir',
        PROFILE,
        '--output-dir',
        browserShotsDir('run_1', root),
      ]),
    );
    expect(s?.args).not.toContain('--headless');
    expect(s?.args).not.toContain('--extension');
    expect(browserMcpServer({ cli: null, browser: d.browser, profileDir: PROFILE }, 'r', root)).toBeNull();
  });

  it('apre il profilo per i login della persona solo con un dominio valido', () => {
    const d = detectBrowser('ws_1', env({ files: [EDGE] }));
    const calls: unknown[][] = [];
    const fake = ((...a: unknown[]) => {
      calls.push(a);
      return { unref() {} };
    }) as never;
    expect(openBrowserProfile(d, 'non un dominio', fake).ok).toBe(false);
    expect(openBrowserProfile({ browser: null, profileDir: PROFILE }, 'x.com', fake).ok).toBe(false);
    expect(calls).toHaveLength(0);
  });

  it("screenshot: letti una volta, cancellati dal computer e salvati nell'archivio del cliente (99_Archivio/Browser/AAAA-MM)", async () => {
    const root = mkdtempSync(join(tmpdir(), 'hq-shots-'));
    tmp.push(root);
    const dir = browserShotsDir('run_9', root);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'page-1.png'), Buffer.from([1, 2, 3]));
    writeFileSync(join(dir, 'note.txt'), 'non è uno screenshot');
    const drive = new MemoryDriveClient();
    const clientRoot = drive.createRoot('Cliente');
    const d = detectBrowser('ws_1', env({ files: [EDGE, PROFILE], playwrightCli: () => 'C:\\pw\\cli.js' }));
    const support = createBrowserSupport({ workspaceId: 'ws_1', drive, detection: d, shotsRoot: root });
    expect(support.available).toBe(true);
    const shots = await support.shots?.collect('run_9');
    expect(shots?.map((s) => s.name)).toEqual(['page-1.png']);
    expect(readdirSync(dir)).toEqual([]);
    expect(await support.shots?.collect('run_9')).toEqual([]);
    const saved = await support.shots?.save({
      workspaceId: 'ws_1',
      clientId: 'cl_1',
      rootFolderId: clientRoot.id,
      agentSlug: 'tony-stark',
      runId: 'run_9',
      name: 'page-1.png',
      data: shots?.[0]?.data as Uint8Array,
      date: new Date('2026-12-20T10:00:00Z'),
    });
    expect(saved?.name).toMatch(/^2026-12-20_tony-stark_.*\.png$/);
    const archive = (await drive.listChildren(clientRoot.id)).find((f) => f.name === '99_Archivio');
    expect(archive).toBeDefined();
  });

  it('senza Drive gli screenshot si cancellano comunque dal computer e non si consegnano', async () => {
    const root = mkdtempSync(join(tmpdir(), 'hq-shots-'));
    tmp.push(root);
    const dir = browserShotsDir('run_10', root);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'page-1.png'), Buffer.from([1, 2, 3]));
    writeFileSync(join(dir, 'altro.jpg'), Buffer.from([4]));
    const d = detectBrowser('ws_1', env({ files: [EDGE, PROFILE], playwrightCli: () => 'C:\\pw\\cli.js' }));
    const support = createBrowserSupport({ workspaceId: 'ws_1', drive: null, detection: d, shotsRoot: root });
    expect(await support.shots?.collect('run_10')).toEqual([]);
    expect(readdirSync(dir)).toEqual([]);
    await expect(
      support.shots?.save({
        workspaceId: 'ws_1',
        clientId: 'c',
        rootFolderId: 'r',
        agentSlug: 'a',
        runId: 'run_10',
        name: 'x.png',
        data: new Uint8Array(1),
        date: new Date(),
      }),
    ).rejects.toThrow(/Drive/);
  });

  it('senza browser pronto il supporto dice cosa manca e non salva nulla', () => {
    const s = createBrowserSupport({
      workspaceId: 'ws_1',
      drive: null,
      detection: detectBrowser('ws_1', env()),
    });
    expect(s.available).toBe(false);
    expect(s.missing).toMatch(/@playwright\/mcp/);
    expect(s.shots).toBeUndefined();
  });
});
