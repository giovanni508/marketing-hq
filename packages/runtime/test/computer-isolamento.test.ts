import { existsSync, mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ClaudeRunRequest, ClaudeStreamEvent } from '@hq/core';
import { FakeExecutor } from '@hq/core';
import { describe, expect, it } from 'vitest';
import {
  claudeProjectDirName,
  createComputerExecutor,
  IsolatedExecutor,
  purgeClaudeRunHistory,
} from '../src/computer/index.ts';

const REPO_ROOT = resolve(fileURLToPath(new URL('../../..', import.meta.url)));

async function collect(it: AsyncIterable<ClaudeStreamEvent>): Promise<ClaudeStreamEvent[]> {
  const out: ClaudeStreamEvent[] = [];
  for await (const e of it) out.push(e);
  return out;
}

const request = (cwd: string): ClaudeRunRequest => ({
  prompt: 'ciao',
  systemPrompt: 'Sei un test.',
  model: 'haiku',
  allowedTools: [],
  cwd,
  meta: { runId: '00000000-0000-4000-8000-000000000001', agentSlug: 'clark-kent', phase: 'draft' },
});

/** Cartella `~/.claude` finta con la cronologia di altri progetti (compresa quella di sviluppo del repository). */
function fakeClaudeHome() {
  const home = mkdtempSync(join(tmpdir(), 'hq-claudehome-'));
  const projects = join(home, 'projects');
  const mk = (name: string, file = 'sessione.jsonl') => {
    const d = join(projects, name);
    mkdirSync(join(d, 'memory'), { recursive: true });
    writeFileSync(join(d, file), 'cronologia');
    writeFileSync(join(d, 'memory', 'MEMORY.md'), 'memoria');
    return d;
  };
  const repo = mk(claudeProjectDirName(REPO_ROOT));
  const other = mk('C--Users-persona-Desktop-altro-progetto');
  const lookalike = mk('C--Users-persona-AppData-Local-Temp-hq-run-ABCDEF'); // forma giusta, ma NON di questa run
  const lookalike2 = mk('hq-run-');
  return { home, projects, repo, other, lookalike, lookalike2 };
}

/** Il finto Claude Code: riferisce cwd e ambiente, e lascia la sua cronologia come fa quello vero. */
const FAKE_CLI = `
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
const args = process.argv.slice(2);
const cwd = process.cwd();
const dir = join(process.env.FAKE_CLAUDE_HOME, 'projects', cwd.replace(/[^A-Za-z0-9]/g, '-'));
mkdirSync(join(dir, 'memory'), { recursive: true });
writeFileSync(join(dir, 'sessione.jsonl'), 'dati del cliente');
writeFileSync(join(dir, 'memory', 'MEMORY.md'), 'preferenze del cliente');
const report = {
  cwd,
  autoMemoryOff: process.env.CLAUDE_CODE_DISABLE_AUTO_MEMORY,
  noPersistence: args.includes('--no-session-persistence'),
  hasApiKey: Boolean(process.env.ANTHROPIC_API_KEY),
};
const out = (o) => console.log(JSON.stringify(o));
out({ type: 'assistant', message: { model: 'm', content: [{ type: 'text', text: JSON.stringify(report) }], usage: { input_tokens: 1, output_tokens: 1 } } });
out({ type: 'result', subtype: 'success', is_error: false, result: 'ok', modelUsage: {} });
`;

describe('isolamento delle run (decisione 230)', () => {
  it('con il CLI finto: cwd = cartella temporanea hq-run, memoria automatica spenta, niente chiave API, tutto ripulito', async () => {
    const fake = fakeClaudeHome();
    const cliDir = mkdtempSync(join(tmpdir(), 'hq-fakecli-iso-'));
    const script = join(cliDir, 'fake-claude.mjs');
    writeFileSync(script, FAKE_CLI);
    const purges: Array<{ runDir: string; removedHistory: string[] }> = [];
    process.env.ANTHROPIC_API_KEY = 'sk-test-non-deve-passare';
    try {
      const ex = createComputerExecutor({
        command: process.execPath,
        commandArgs: [script],
        isolatePlugins: false,
        env: { FAKE_CLAUDE_HOME: fake.home },
        claudeHome: fake.home,
        onPurge: (p) => purges.push(p),
      });
      const events = await collect(ex.run(request(REPO_ROOT)));
      const text = (events.find((e) => e.type === 'text') as { text: string }).text;
      const report = JSON.parse(text) as Record<string, unknown>;

      // la run NON è partita nel repository né nella cartella chiesta dal runner
      expect(resolve(report.cwd as string).toLowerCase()).not.toBe(REPO_ROOT.toLowerCase());
      expect(report.cwd).toMatch(/hq-run-[A-Za-z0-9_-]{6}$/);
      expect(report.autoMemoryOff).toBe('1');
      expect(report.noPersistence).toBe(true);
      expect(report.hasApiKey).toBe(false);

      // a fine run: cartella e cronologia di QUELLA cartella spariscono...
      expect(purges).toHaveLength(1);
      const purge = purges[0];
      expect(existsSync(purge?.runDir ?? '')).toBe(false);
      expect(purge?.removedHistory.length).toBeGreaterThanOrEqual(1);
      for (const removed of purge?.removedHistory ?? []) expect(existsSync(removed)).toBe(false);
      // ...e nient'altro: né la memoria del repository né altri progetti né nomi simili
      for (const keep of [fake.repo, fake.other, fake.lookalike, fake.lookalike2, fake.projects])
        expect(existsSync(keep)).toBe(true);
      expect(existsSync(join(fake.repo, 'memory', 'MEMORY.md'))).toBe(true);
    } finally {
      delete process.env.ANTHROPIC_API_KEY;
    }
  });

  it('anche se la run fallisce o viene interrotta la cartella e la cronologia vengono cancellate', async () => {
    const fake = fakeClaudeHome();
    let seen = '';
    const inner = new FakeExecutor({
      responder: (req) => {
        seen = req.cwd;
        // come Claude Code: lascia la cronologia della cartella in cui è partito
        const d = join(fake.projects, claudeProjectDirName(req.cwd));
        mkdirSync(d, { recursive: true });
        writeFileSync(join(d, 'sessione.jsonl'), 'dati');
        return { text: 'x', error: 'boom' };
      },
    });
    const ex = new IsolatedExecutor(inner, { claudeHome: fake.home });
    await expect(collect(ex.run(request(REPO_ROOT)))).rejects.toThrow('boom');
    expect(seen).toMatch(/hq-run-/);
    expect(existsSync(seen)).toBe(false);
    expect(existsSync(join(fake.projects, claudeProjectDirName(seen)))).toBe(false);
    expect(existsSync(fake.repo)).toBe(true);

    // interruzione del consumatore a metà (Stop)
    const ex2 = new IsolatedExecutor(
      new FakeExecutor({
        responder: (req) => {
          seen = req.cwd;
          return 'ok';
        },
      }),
      { claudeHome: fake.home },
    );
    const it = ex2.run(request(REPO_ROOT))[Symbol.asyncIterator]();
    await it.next();
    await it.return?.();
    expect(existsSync(seen)).toBe(false);
  });

  it('due run in parallelo hanno cartelle diverse', async () => {
    const dirs: string[] = [];
    const ex = new IsolatedExecutor(
      new FakeExecutor({
        delayMs: 20,
        responder: (req) => {
          dirs.push(req.cwd);
          return 'ok';
        },
      }),
      { claudeHome: fakeClaudeHome().home },
    );
    await Promise.all([collect(ex.run(request('/x'))), collect(ex.run(request('/x')))]);
    expect(new Set(dirs).size).toBe(2);
  });
});

describe('purgeClaudeRunHistory: controlli sul percorso esatto', () => {
  const makeRun = () => {
    const tmp = mkdtempSync(join(tmpdir(), 'hq-tmproot-'));
    const runDir = mkdtempSync(join(tmp, 'hq-run-'));
    return { tmp, runDir };
  };

  it('cancella solo la cartella codificata della run', () => {
    const fake = fakeClaudeHome();
    const { tmp, runDir } = makeRun();
    const target = join(fake.projects, claudeProjectDirName(resolve(runDir)));
    mkdirSync(target, { recursive: true });
    writeFileSync(join(target, 's.jsonl'), 'x');
    const removed = purgeClaudeRunHistory(runDir, { claudeHome: fake.home, tmpRoot: tmp });
    expect(removed.some((r) => r === target)).toBe(true);
    expect(existsSync(target)).toBe(false);
    expect(existsSync(fake.other)).toBe(true);
    expect(existsSync(fake.repo)).toBe(true);
  });

  it('rifiuta cartelle che non sono hq-run-XXXXXX dentro la cartella temporanea (il repository, la home, un nome simile)', () => {
    const fake = fakeClaudeHome();
    const tmp = mkdtempSync(join(tmpdir(), 'hq-tmproot-'));
    const notRun = mkdtempSync(join(tmp, 'progetto-'));
    const fakeHistory = join(fake.projects, claudeProjectDirName(resolve(notRun)));
    mkdirSync(fakeHistory, { recursive: true });
    expect(purgeClaudeRunHistory(REPO_ROOT, { claudeHome: fake.home, tmpRoot: tmp })).toEqual([]);
    expect(purgeClaudeRunHistory(notRun, { claudeHome: fake.home, tmpRoot: tmp })).toEqual([]);
    expect(purgeClaudeRunHistory(fake.home, { claudeHome: fake.home, tmpRoot: tmp })).toEqual([]);
    // nome giusto ma fuori dalla cartella temporanea indicata
    const elsewhere = mkdtempSync(join(mkdtempSync(join(tmpdir(), 'hq-altro-')), 'hq-run-'));
    mkdirSync(join(fake.projects, claudeProjectDirName(resolve(elsewhere))), { recursive: true });
    expect(purgeClaudeRunHistory(elsewhere, { claudeHome: fake.home, tmpRoot: tmp })).toEqual([]);
    expect(existsSync(fakeHistory)).toBe(true);
    expect(existsSync(fake.projects)).toBe(true);
  });

  it('non segue i link simbolici e non cancella un file', () => {
    const fake = fakeClaudeHome();
    const { tmp, runDir } = makeRun();
    const name = claudeProjectDirName(resolve(runDir));
    const precious = mkdtempSync(join(tmpdir(), 'hq-prezioso-'));
    writeFileSync(join(precious, 'dato.txt'), 'importante');
    try {
      symlinkSync(precious, join(fake.projects, name), 'junction');
    } catch {
      return; // link non permessi su questo sistema: niente da provare
    }
    expect(purgeClaudeRunHistory(runDir, { claudeHome: fake.home, tmpRoot: tmp })).toEqual([]);
    expect(existsSync(join(precious, 'dato.txt'))).toBe(true);
  });

  it('nessuna cronologia e nessun errore se la cartella projects non esiste', () => {
    const { tmp, runDir } = makeRun();
    const empty = mkdtempSync(join(tmpdir(), 'hq-claudehome-vuota-'));
    expect(purgeClaudeRunHistory(runDir, { claudeHome: empty, tmpRoot: tmp })).toEqual([]);
  });

  it('la codifica del nome è quella di Claude Code (ogni carattere non alfanumerico diventa -)', () => {
    expect(claudeProjectDirName('C:\\Users\\persona\\Desktop\\hq-lab')).toBe(
      'C--Users-persona-Desktop-hq-lab',
    );
    expect(claudeProjectDirName('/home/p/hq lab')).toBe('-home-p-hq-lab');
  });
});
