import { spawnSync } from 'node:child_process';
import { rmSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import {
  ACTION_GUARD_SCRIPT,
  type ActionGuardPolicy,
  createActionGuard,
  DROPBOX_READ_TOOLS,
  DROPBOX_UNGRANTED_READ_TOOLS,
  DROPBOX_WRITE_TOOLS,
  type DropboxReadRule,
  decideToolUse,
  dropboxPathProblem,
  dropboxReadMismatch,
  isDropboxToolName,
  normalizeDropboxPath,
  normalizeDropboxScopePath,
  parsePolicy,
  renderDropboxReadsNote,
} from '../src/index.ts';

/**
 * Perimetro Dropbox (decisione 243). Nomi e argomenti degli strumenti verificati sugli schemi del connettore Dropbox
 * di claude.ai (decisione 341); le regole dipendono comunque dagli argomenti, non dai nomi.
 */
const ROOT = '/clienti/pizzeria ancora';
const rule = (over: Partial<DropboxReadRule> = {}): DropboxReadRule => ({
  tools: [
    'mcp__claude_ai_Dropbox__list_folder',
    'mcp__claude_ai_Dropbox__search',
    'mcp__claude_ai_Dropbox__fetch',
  ],
  folders: [ROOT],
  ...over,
});
const ok = (input: unknown, r = rule()) => dropboxReadMismatch(r, input);

describe('normalizzazione dei percorsi', () => {
  it('coincide con normalizeDropboxPath dei contratti (la copia della guardia non deve divergere)', () => {
    for (const p of [
      '/Clienti/Pizzeria Ancora/',
      'clienti\\Pizzeria Ancora',
      '  //Clienti//Foto ',
      '/Caffe\u0301/Ordini',
      '/A/B/',
      'solo',
    ])
      expect(normalizeDropboxScopePath(p)).toBe(normalizeDropboxPath(p));
  });
});

describe('letture dentro la cartella del cliente', () => {
  it('ammette la cartella, le sottocartelle, maiuscole e NFC diverse, percorsi come lista', () => {
    expect(ok({ path: ROOT })).toBeNull();
    expect(ok({ path: `${ROOT}/foto/2026` })).toBeNull();
    expect(ok({ path: '/Clienti/PIZZERIA ANCORA/Menu' })).toBeNull();
    expect(ok({ path: '/clienti\\pizzeria ancora\\menu' })).toBeNull();
    expect(ok({ path: `${ROOT}/`, limit: 20, recursive: true })).toBeNull();
    expect(ok({ query: 'menu estate', path: ROOT, max_results: 10 })).toBeNull();
    expect(ok({ paths: [`${ROOT}/a.txt`, `${ROOT}/b.txt`] })).toBeNull();
    expect(
      ok({ path: '/Clienti/Caffe\u0300 Sport' }, rule({ folders: ['/clienti/caffè sport'] })),
    ).toBeNull();
  });

  it('niente da fare fuori dalla cartella: altre cartelle, prefissi simili, radice, genitore', () => {
    expect(ok({ path: '/clienti/altro cliente' })).toMatch(/fuori dalla cartella/);
    expect(ok({ path: '/clienti/pizzeria ancora2' })).toMatch(/fuori dalla cartella/);
    expect(ok({ path: '/clienti/pizzeria' })).toMatch(/fuori dalla cartella/);
    expect(ok({ path: '/clienti' })).toMatch(/fuori dalla cartella/);
    expect(ok({ path: '' })).toMatch(/vuoto/);
    expect(ok({ path: '/' })).toMatch(/fuori|vuoto/);
    expect(ok({ paths: [`${ROOT}/a`, '/clienti/altro cliente/b'] })).toMatch(/fuori dalla cartella/);
  });

  it('nega .., ., codifiche, caratteri di controllo e varianti unicode che nascondono i punti', () => {
    for (const p of [
      `${ROOT}/../altro`,
      `${ROOT}/..`,
      `${ROOT}/./x`,
      `${ROOT}/%2e%2e/altro`,
      `${ROOT}/%2E%2E%2Faltro`,
      `${ROOT}/ .. /altro`,
      `${ROOT}/...`,
      `${ROOT}\\..\\altro`,
      `${ROOT}/x\u0000`,
      `${ROOT}/\uFF0E\uFF0E/altro`,
    ])
      expect(dropboxPathProblem([ROOT], p), p).not.toBeNull();
  });

  it('nega id, link condivisi, relativi e valori non testo', () => {
    expect(ok({ path: 'id:abc123' })).toMatch(/non assoluto/);
    expect(ok({ path: 'ns:123/altro' })).toMatch(/non assoluto/);
    expect(ok({ path: 'clienti/pizzeria ancora' })).toMatch(/non assoluto/);
    expect(ok({ path: 'https://www.dropbox.com/s/xyz/foto.jpg?dl=0' })).toMatch(/non assoluto/);
    expect(ok({ path: 42 })).toMatch(/non è un testo/);
    expect(ok({ path: null })).toMatch(/non è un testo/);
    expect(ok({ path: [] })).toMatch(/da 1 a 20/);
  });

  it('nega campi che portano id, link o cursori e testi liberi che li contengono', () => {
    expect(ok({ path: ROOT, file_id: 'id:abc' })).toMatch(/id, link condivisi e cursori/);
    expect(ok({ path: ROOT, cursor: 'AAAA' })).toMatch(/id, link condivisi e cursori/);
    expect(ok({ path: ROOT, shared_link: 'https://dropbox.com/s/x' })).toMatch(/id, link/);
    expect(ok({ path: ROOT, url: 'https://x' })).toMatch(/id, link/);
    expect(ok({ query: 'https://www.dropbox.com/scl/fi/x', path: ROOT })).toMatch(/link, id/);
    expect(ok({ query: 'id:abc', path: ROOT })).toMatch(/link, id/);
  });

  it('ricerca senza percorso, campi sconosciuti, input non oggetto, input enorme: negati', () => {
    expect(ok({ query: 'menu' })).toMatch(/senza percorso/);
    expect(ok({})).toMatch(/serve un percorso/);
    expect(ok({ path: ROOT, destination_dir: '/x' })).toMatch(/non riconosciuto/);
    expect(ok({ path: ROOT, limit: '10' })).toMatch(/numero o un booleano/);
    expect(ok('path')).toMatch(/non è un oggetto/);
    expect(ok([ROOT])).toMatch(/non è un oggetto/);
    expect(ok({ path: ROOT, query: 'x'.repeat(5000) })).toMatch(/troppo grande/);
    expect(ok({ path: ROOT, query: 'x'.repeat(600) })).toMatch(/testo breve/);
  });

  it('nessuna cartella agganciata: nessuno strumento Dropbox, qualunque argomento', () => {
    expect(ok({ path: ROOT }, rule({ folders: [] }))).toMatch(/nessuna cartella Dropbox agganciata/);
    expect(ok({}, rule({ folders: [] }))).toMatch(/nessuna cartella Dropbox agganciata/);
  });

  it('più cartelle agganciate: vale ognuna', () => {
    const r = rule({ folders: [ROOT, '/foto/pizzeria'] });
    expect(ok({ path: '/foto/pizzeria/estate' }, r)).toBeNull();
    expect(ok({ path: '/foto/altro' }, r)).toMatch(/fuori/);
  });

  it('la nota per l’agente dice il perimetro e che le scritture sono vietate', () => {
    const note = renderDropboxReadsNote(rule());
    expect(note).toContain(ROOT);
    expect(note).toMatch(/Non crei, sposti, copi né cancelli/);
  });
});

describe('nomi degli strumenti', () => {
  it('riconosce i server Dropbox per nome, anche come connettore claude.ai', () => {
    expect(isDropboxToolName('mcp__dropbox__search')).toBe(true);
    expect(isDropboxToolName('mcp__claude_ai_Dropbox__list_folder')).toBe(true);
    expect(isDropboxToolName('mcp__ghl__execute_operation')).toBe(false);
    expect(isDropboxToolName('Read')).toBe(false);
  });

  it('letture concesse, letture non concesse e scritture sono insiemi separati', () => {
    expect([...DROPBOX_READ_TOOLS].sort()).toEqual(['fetch', 'get_file_metadata', 'list_folder', 'search']);
    for (const t of [...DROPBOX_WRITE_TOOLS, ...DROPBOX_UNGRANTED_READ_TOOLS])
      expect(DROPBOX_READ_TOOLS, t).not.toContain(t);
    for (const w of DROPBOX_WRITE_TOOLS) expect(DROPBOX_UNGRANTED_READ_TOOLS).not.toContain(w);
  });
});

/** Le chiamate nella forma vera degli schemi del connettore (decisione 341). */
describe('Dropbox: argomenti veri del connettore', () => {
  const fetchTool = 'mcp__claude_ai_Dropbox__fetch';
  const meta = 'mcp__claude_ai_Dropbox__get_file_metadata';
  const call = (tool: string | undefined, input: unknown) => dropboxReadMismatch(rule(), input, tool);

  it('list_folder: path, recursive, object_types e max_results ammessi; cursore e radice negati', () => {
    expect(call('mcp__claude_ai_Dropbox__list_folder', { path: ROOT, recursive: false })).toBeNull();
    expect(
      call('mcp__claude_ai_Dropbox__list_folder', {
        path: `${ROOT}/foto`,
        recursive: false,
        object_types: ['file'],
        max_results: 300,
      }),
    ).toBeNull();
    expect(call('mcp__claude_ai_Dropbox__list_folder', { cursor: 'AAAbase64' })).toMatch(/cursori/);
    expect(call('mcp__claude_ai_Dropbox__list_folder', { path: '' })).toMatch(/vuoto/);
    expect(call('mcp__claude_ai_Dropbox__list_folder', { path: '/' })).toMatch(/fuori dalla cartella/);
  });

  it('search: serve path dentro la cartella; filtri e opzioni del connettore ammessi', () => {
    expect(
      call('mcp__claude_ai_Dropbox__search', {
        query: 'menu',
        path: ROOT,
        include_folders: true,
        search_mode: 'title_only',
        file_categories: ['PDF'],
        order_by: 'last_modified',
        reverse_order: false,
        filename_only: true,
        last_modified_after: '2026-01-01T00:00:00Z',
        max_results: 50,
      }),
    ).toBeNull();
    expect(call('mcp__claude_ai_Dropbox__search', { query: 'menu' })).toMatch(/serve un percorso/);
    expect(call('mcp__claude_ai_Dropbox__search', { query: 'menu', path: 'ns:123//clienti' })).toMatch(
      /non assoluto/,
    );
  });

  it('fetch: `id` vale come percorso solo per fetch, e solo se assoluto e dentro la cartella', () => {
    expect(call(fetchTool, { id: `${ROOT}/menu.pdf` })).toBeNull();
    expect(call(fetchTool, { id: '/clienti/altro/menu.pdf' })).toMatch(/fuori dalla cartella/);
    expect(call(fetchTool, { id: 'id:AbCd-_12' })).toMatch(/non assoluto/);
    expect(call(fetchTool, { id: 'ns:123//clienti/pizzeria ancora/menu.pdf' })).toMatch(/non assoluto/);
    expect(call(fetchTool, { id: `${ROOT}/../altro/menu.pdf` })).not.toBeNull();
    // per gli altri strumenti `id` resta un identificativo opaco
    expect(call('mcp__claude_ai_Dropbox__list_folder', { id: `${ROOT}/menu.pdf` })).toMatch(/cursori/);
    expect(call(undefined, { id: `${ROOT}/menu.pdf` })).toMatch(/cursori/);
  });

  it('get_file_metadata: path_or_file_id solo come percorso dentro la cartella', () => {
    expect(call(meta, { path_or_file_id: `${ROOT}/menu.pdf` })).toBeNull();
    expect(call(meta, { path_or_file_id: 'id:AbCd-_12' })).toMatch(/non assoluto/);
    expect(call(meta, { path_or_file_id: '/altro' })).toMatch(/fuori dalla cartella/);
  });

  it('la guardia passa il nome dello strumento: fetch dentro la cartella passa, fuori no', () => {
    const p: ActionGuardPolicy = {
      version: 1,
      draftId: null,
      mcpReadTools: [fetchTool, meta],
      write: null,
      nonMcpTools: null,
      dropboxReads: rule({ tools: [fetchTool, meta] }),
    };
    const ev = (tool: string, input: unknown) => ({ tool_name: tool, tool_input: input });
    expect(decideToolUse(p, ev(fetchTool, { id: `${ROOT}/menu.pdf` })).decision).toBe('pass');
    expect(decideToolUse(p, ev(fetchTool, { id: '/clienti/altro/a.pdf' })).decision).toBe('deny');
    expect(decideToolUse(p, ev(meta, { path_or_file_id: `${ROOT}/a.pdf` })).decision).toBe('pass');
  });
});

describe('guardia: decideToolUse con Dropbox', () => {
  const policy = (over: Partial<ActionGuardPolicy> = {}): ActionGuardPolicy => ({
    version: 1,
    draftId: null,
    mcpReadTools: ['mcp__claude_ai_Dropbox__list_folder', 'mcp__claude_ai_Dropbox__search'],
    write: null,
    nonMcpTools: null,
    dropboxReads: rule(),
    ...over,
  });
  const ev = (tool: string, input: unknown) => ({ tool_name: tool, tool_input: input });

  it('lettura concessa dentro la cartella, negata fuori', () => {
    const p = policy();
    expect(
      decideToolUse(p, ev('mcp__claude_ai_Dropbox__list_folder', { path: `${ROOT}/foto` })).decision,
    ).toBe('pass');
    const out = decideToolUse(p, ev('mcp__claude_ai_Dropbox__list_folder', { path: '/clienti/altro' }));
    expect(out.decision).toBe('deny');
    expect(out.reason).toMatch(/fuori dalla cartella/);
    expect(decideToolUse(p, ev('mcp__claude_ai_Dropbox__search', { query: 'menu' })).decision).toBe('deny');
  });

  it('le scritture Dropbox restano negate anche con un percorso dentro la cartella', () => {
    const p = policy();
    for (const t of DROPBOX_WRITE_TOOLS) {
      const d = decideToolUse(
        p,
        ev(`mcp__claude_ai_Dropbox__${t}`, { path: `${ROOT}/x`, to_path: `${ROOT}/y` }),
      );
      expect(d.decision, t).toBe('deny');
    }
  });

  it('lettura concessa dal registro ma senza regola (nessuna cartella): negata, fallisce chiusa', () => {
    const p = policy({ dropboxReads: null });
    expect(decideToolUse(p, ev('mcp__claude_ai_Dropbox__list_folder', { path: ROOT })).decision).toBe('deny');
    const q = policy();
    delete q.dropboxReads;
    expect(decideToolUse(q, ev('mcp__claude_ai_Dropbox__list_folder', { path: ROOT })).decision).toBe('deny');
  });

  it('una regola che elenca uno strumento non concesso dal registro non lo concede', () => {
    const p = policy({ mcpReadTools: [] });
    expect(decideToolUse(p, ev('mcp__claude_ai_Dropbox__fetch', { path: `${ROOT}/a.txt` })).decision).toBe(
      'deny',
    );
  });

  it('parsePolicy controlla la forma della regola Dropbox', () => {
    expect(() => parsePolicy(JSON.stringify(policy()))).not.toThrow();
    expect(() =>
      parsePolicy(JSON.stringify({ ...policy(), dropboxReads: { tools: 'x', folders: [] } })),
    ).toThrow(/Dropbox/);
    expect(() =>
      parsePolicy(JSON.stringify({ ...policy(), dropboxReads: { tools: [], folders: [3] } })),
    ).toThrow(/Dropbox/);
  });
});

describe('script dell’hook (processo vero)', () => {
  let dir: string | null = null;
  afterEach(() => {
    if (dir) rmSync(dir, { recursive: true, force: true });
    dir = null;
  });

  it('nega un percorso fuori cartella e ammette uno dentro, con il file delle regole', async () => {
    const files = await createActionGuard({
      version: 1,
      draftId: null,
      mcpReadTools: ['mcp__dropbox__list_folder'],
      write: null,
      nonMcpTools: null,
      dropboxReads: { tools: ['mcp__dropbox__list_folder'], folders: [ROOT] },
    });
    dir = files.dir;
    const run = (input: unknown) => {
      const r = spawnSync(process.execPath, [ACTION_GUARD_SCRIPT, 'pre', files.policyFile], {
        input: JSON.stringify({
          tool_name: 'mcp__dropbox__list_folder',
          tool_input: input,
          tool_use_id: 'tu1',
        }),
        encoding: 'utf8',
      });
      expect(r.status).toBe(0);
      return r.stdout ? (JSON.parse(r.stdout).hookSpecificOutput?.permissionDecision as string) : 'pass';
    };
    expect(run({ path: `${ROOT}/foto` })).not.toBe('deny');
    expect(run({ path: '/clienti/altro' })).toBe('deny');
    expect(run({ path: `${ROOT}/../altro` })).toBe('deny');
  });
});
