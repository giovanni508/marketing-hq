import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import type { ClaudeRunRequest, ClaudeStreamEvent } from '../src/index.ts';
import { findExecutable, LocalCliExecutor, resolveSpawnTarget } from '../src/index.ts';

const here = dirname(fileURLToPath(import.meta.url));

async function collect(it: AsyncIterable<ClaudeStreamEvent>): Promise<ClaudeStreamEvent[]> {
  const out: ClaudeStreamEvent[] = [];
  for await (const e of it) out.push(e);
  return out;
}

function fakeCli(script: string) {
  const dir = mkdtempSync(join(tmpdir(), 'hq-fakecli-stdin-'));
  const file = join(dir, 'fake-claude.mjs');
  writeFileSync(file, script);
  return { command: process.execPath, commandArgs: [file], isolatePlugins: false as const };
}

const baseRequest: ClaudeRunRequest = {
  prompt: 'ciao',
  systemPrompt: 'Sei un test.',
  model: 'haiku',
  allowedTools: ['Read'],
  cwd: tmpdir(),
  meta: { runId: '00000000-0000-4000-8000-000000000001', agentSlug: 'clark-kent', phase: 'draft' },
};

/** Il finto CLI legge tutto lo stdin e riferisce lunghezza, estremi e lunghezza degli argomenti. */
const REPORT_SCRIPT = `
import { readFileSync, existsSync } from 'node:fs';
const args = process.argv.slice(2);
const stdin = readFileSync(0, 'utf8');
const flag = (n) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : undefined; };
const spf = flag('--append-system-prompt-file');
const st = flag('--settings');
const report = {
  stdinLength: stdin.length,
  head: stdin.slice(0, 12),
  tail: stdin.slice(-12),
  maxArg: Math.max(...args.map((a) => a.length)),
  hasInlineSystemPrompt: args.includes('--append-system-prompt'),
  systemPromptFile: spf,
  systemPromptLength: spf ? readFileSync(spf, 'utf8').length : 0,
  settingsFile: st,
  settingsOk: st ? Boolean(JSON.parse(readFileSync(st, 'utf8')).hooks) : null,
  totalArgs: args.reduce((n, a) => n + a.length + 3, 0),
  hasAllowedFlag: args.includes('--allowedTools'),
  allowCount: st ? (JSON.parse(readFileSync(st, 'utf8')).permissions?.allow ?? []).length : 0,
  denyCount: st ? (JSON.parse(readFileSync(st, 'utf8')).permissions?.deny ?? []).length : 0,
};
const out = (o) => console.log(JSON.stringify(o));
out({ type: 'assistant', message: { model: 'm', content: [{ type: 'text', text: JSON.stringify(report) }], usage: { input_tokens: 1, output_tokens: 1 } } });
out({ type: 'result', subtype: 'success', is_error: false, result: 'ok', modelUsage: {} });
`;

function reportOf(events: ClaudeStreamEvent[]): Record<string, unknown> {
  const text = events.find((e) => e.type === 'text') as { text: string } | undefined;
  return JSON.parse(text?.text ?? '{}');
}

describe('LocalCliExecutor: prompt da stdin, flag lunghi da file', () => {
  it('un prompt da 200.000 caratteri arriva intero, e nessun argomento supera 1.000 caratteri', async () => {
    const prompt =
      `INIZIO-PROMPT${'è0123456789'.repeat(18_181)}FINE-PROMPT`.slice(0, 200_000 - 11) + 'FINE-PROMPT';
    expect(prompt.length).toBe(200_000);
    const policy = join(mkdtempSync(join(tmpdir(), 'hq-pol-')), 'policy.json');
    writeFileSync(policy, JSON.stringify({ version: 1, draftId: null, mcpReadTools: [], write: null }));
    const cli = fakeCli(REPORT_SCRIPT);
    const ex = new LocalCliExecutor({
      ...cli,
      listPlugins: async () => ['a@locale'],
      isolatePlugins: undefined,
    });
    const events = await collect(
      ex.run({
        ...baseRequest,
        prompt,
        systemPrompt: `SYS${'x'.repeat(150_000)}`,
        allowedTools: Array.from({ length: 120 }, (_, i) => `mcp__server_lungo_${i}__operazione_${i}`),
        disallowedTools: Array.from({ length: 60 }, (_, i) => `mcp__altro__nega_${i}`),
        actionGuard: { policyFile: policy, logFile: join(dirname(policy), 'guard.log') },
      }),
    );
    const r = reportOf(events);
    expect(r.stdinLength).toBe(200_000);
    expect(r.head).toBe(prompt.slice(0, 12));
    expect(r.tail).toBe(prompt.slice(-12));
    expect(r.maxArg as number).toBeLessThan(1000);
    expect(r.hasInlineSystemPrompt).toBe(false);
    expect(r.systemPromptLength).toBe(150_003);
    expect(r.settingsOk).toBe(true);
  });

  it('elenchi di strumenti enormi (come quelli veri) vanno nel file delle impostazioni: riga sotto il limite di Windows', async () => {
    // ENAMETOOLONG (decisione 445): 900 concessi e 1.200 negati da ~45 caratteri = oltre 90.000 caratteri in linea
    const ex = new LocalCliExecutor(fakeCli(REPORT_SCRIPT));
    const name = (k: string, i: number) => `mcp__claude_ai_Server_Lungo_${k}__strumento_numero_${i}`;
    const r = reportOf(
      await collect(
        ex.run({
          ...baseRequest,
          allowedTools: Array.from({ length: 900 }, (_, i) => name('lettura', i)),
          disallowedTools: Array.from({ length: 1200 }, (_, i) => name('scrittura', i)),
        }),
      ),
    );
    expect(r.totalArgs as number).toBeLessThan(4_000);
    expect(r.hasAllowedFlag).toBe(false);
    expect(r.allowCount).toBe(900);
    expect(r.denyCount as number).toBeGreaterThanOrEqual(1200);
  });

  it('i file temporanei della run si cancellano a fine run', async () => {
    const ex = new LocalCliExecutor(fakeCli(REPORT_SCRIPT));
    const r = reportOf(await collect(ex.run({ ...baseRequest, systemPrompt: 'Sei un test.' })));
    expect(r.systemPromptFile).toBeTypeOf('string');
    expect(existsSync(r.systemPromptFile as string)).toBe(false);
  });

  it('se il CLI si chiude senza leggere lo stdin (EPIPE) la run fallisce con un errore, senza eccezioni non gestite', async () => {
    const ex = new LocalCliExecutor(fakeCli(`console.error('login scaduto'); process.exit(1);`));
    await expect(collect(ex.run({ ...baseRequest, prompt: 'x'.repeat(5_000_000) }))).rejects.toThrow(
      /senza risultato.*login scaduto/s,
    );
  });

  it('Stop funziona anche con un prompt enorme che il CLI non legge', async () => {
    const ex = new LocalCliExecutor(fakeCli('setInterval(() => {}, 1000);'));
    const ctrl = new AbortController();
    const p = collect(ex.run({ ...baseRequest, prompt: 'y'.repeat(5_000_000) }, ctrl.signal));
    setTimeout(() => ctrl.abort(), 300);
    await expect(p).rejects.toThrow(/Stop/);
  });

  it('nessun `shell: true` nei punti dove HQ Lab lancia il CLI', () => {
    const files = [
      join(here, '../src/executor/local-cli.ts'),
      join(here, '../src/executor/spawn-command.ts'),
      join(here, '../../connectors/src/claude-cli.ts'),
    ];
    for (const f of files) {
      const code = readFileSync(f, 'utf8')
        .split('\n')
        .filter((l) => !l.trim().startsWith('//') && !l.trim().startsWith('*') && !l.trim().startsWith('/*'))
        .join('\n');
      expect(code, f).not.toMatch(/shell\s*:\s*(true|process\.platform)/);
    }
  });
});

describe('resolveSpawnTarget', () => {
  it("un eseguibile vero passa com'è, argomenti come array", () => {
    expect(resolveSpawnTarget('C:\\bin\\claude.exe', ['-p', 'a b'], 'win32', {})).toEqual({
      file: 'C:\\bin\\claude.exe',
      args: ['-p', 'a b'],
    });
    expect(resolveSpawnTarget('claude', ['-p'], 'linux', {})).toEqual({ file: 'claude', args: ['-p'] });
  });

  it('uno shim .cmd su Windows passa da cmd.exe /d /s /c con argomenti quotati e verbatim', () => {
    const t = resolveSpawnTarget('C:\\npm\\claude.cmd', ['-p', '--model', 'a b&c'], 'win32', {
      ComSpec: 'C:\\Windows\\System32\\cmd.exe',
    });
    expect(t.file).toBe('C:\\Windows\\System32\\cmd.exe');
    expect(t.args).toEqual(['/d', '/s', '/c', '""C:\\npm\\claude.cmd" "-p" "--model" "a b&c""']);
    expect(t.windowsVerbatimArguments).toBe(true);
  });

  it('rifiuta gli argomenti che cmd.exe non permette di proteggere', () => {
    for (const bad of ['a"b', '%PATH%', 'x\ny', '!x']) {
      expect(() => resolveSpawnTarget('C:\\npm\\claude.cmd', ['-p', bad], 'win32', {})).toThrow(/non sicuro/);
    }
  });
});

describe('resolveSpawnTarget: revisione', () => {
  it('le barre rovesciate finali si raddoppiano: un argomento successivo con spazi non diventa un flag', () => {
    const t = resolveSpawnTarget(
      'C:\\npm\\claude.cmd',
      ['C:\\dir\\', ' --dangerously-skip-permissions '],
      'win32',
      {
        ComSpec: 'C:\\Windows\\System32\\cmd.exe',
      },
    );
    expect(t.args[3]).toBe('""C:\\npm\\claude.cmd" "C:\\dir\\\\" " --dangerously-skip-permissions ""');
  });

  it('uno shim senza percorso assoluto è rifiutato (cmd.exe lo cercherebbe nella cartella della run)', () => {
    expect(() => resolveSpawnTarget('claude.cmd', ['-p'], 'win32', { PATH: '' })).toThrow(/non trovato/);
    expect(() => resolveSpawnTarget('bin\\claude.cmd', ['-p'], 'win32', {})).toThrow(/non trovato/);
  });

  it('le voci relative del PATH non si usano; quelle tra virgolette sì', () => {
    const dir = mkdtempSync(join(tmpdir(), 'hq-path-'));
    writeFileSync(join(dir, 'finto-cli.cmd'), '@echo off\r\n');
    expect(findExecutable('finto-cli', 'win32', { PATH: `.;${relative(process.cwd(), dir)}` })).toBe(
      'finto-cli',
    );
    if (process.platform === 'win32')
      expect(findExecutable('finto-cli', 'win32', { PATH: `"${dir}"` }).toLowerCase()).toBe(
        join(dir, 'finto-cli.cmd').toLowerCase(),
      );
  });

  it.skipIf(process.platform !== 'win32')(
    'dal vivo: uno shim .cmd riceve intatti metacaratteri, spazi e barre finali, senza eseguire altro',
    () => {
      const dir = mkdtempSync(join(tmpdir(), 'hq shim '));
      writeFileSync(join(dir, 'argv.cjs'), 'console.log(JSON.stringify(process.argv.slice(2)));');
      writeFileSync(join(dir, 'finto.cmd'), '@ECHO off\r\nSETLOCAL\r\nnode "%~dp0\\argv.cjs" %*\r\n');
      const args = [
        'a&b',
        'c|d',
        '(e)',
        'f^g',
        '<h>',
        'x & echo INIETTATO',
        'C:\\dir\\',
        ' --flag ',
        'fine\\\\',
        '',
      ];
      const t = resolveSpawnTarget(join(dir, 'finto.cmd'), args);
      const r = spawnSync(t.file, t.args, {
        windowsVerbatimArguments: t.windowsVerbatimArguments,
        encoding: 'utf8',
      });
      expect(JSON.parse(r.stdout.trim())).toEqual(args);
    },
  );
});

describe('LocalCliExecutor: cartella temporanea della run (revisione)', () => {
  /** Il finto CLI scrive in HQ_TEST_OUT i file ricevuti e se può modificarli, poi fa quello che dice `then`. */
  const probe = (then: string) => `
    import { readFileSync, writeFileSync, appendFileSync } from 'node:fs';
    const a = process.argv.slice(2);
    const flag = (n) => { const i = a.indexOf(n); return i >= 0 ? a[i + 1] : undefined; };
    const st = flag('--settings');
    const spf = flag('--append-system-prompt-file');
    let settingsWritable = true;
    try { appendFileSync(st, ' '); } catch { settingsWritable = false; }
    const hooks = Object.keys(JSON.parse(readFileSync(st, 'utf8')).hooks ?? {});
    writeFileSync(process.env.HQ_TEST_OUT, JSON.stringify({ st, spf, settingsWritable, hooks }));
    ${then}`;

  const outFile = () => join(mkdtempSync(join(tmpdir(), 'hq-probe-')), 'out.json');
  const policyFile = () => {
    const p = join(mkdtempSync(join(tmpdir(), 'hq-pol-')), 'policy.json');
    writeFileSync(p, JSON.stringify({ version: 1, draftId: null, mcpReadTools: [], write: null }));
    return p;
  };
  const guarded = (policy: string) => ({
    ...baseRequest,
    actionGuard: { policyFile: policy, logFile: join(dirname(policy), 'guard.log') },
  });

  it('le impostazioni con la guardia sono in sola lettura per il CLI e la cartella sparisce a fine run', async () => {
    const out = outFile();
    const ex = new LocalCliExecutor({ ...fakeCli(probe(STREAM_OK)), env: { HQ_TEST_OUT: out } });
    await collect(ex.run(guarded(policyFile())));
    const r = JSON.parse(readFileSync(out, 'utf8'));
    expect(r.settingsWritable).toBe(false);
    expect(r.hooks).toEqual(['PreToolUse', 'PostToolUse', 'SessionStart']);
    expect(existsSync(dirname(r.st))).toBe(false);
  });

  it('dopo uno Stop la cartella temporanea (system prompt e impostazioni) è cancellata', async () => {
    const out = outFile();
    const ex = new LocalCliExecutor({
      ...fakeCli(probe('setInterval(() => {}, 1000);')),
      env: { HQ_TEST_OUT: out },
    });
    const ctrl = new AbortController();
    const p = collect(ex.run(guarded(policyFile()), ctrl.signal));
    await vi.waitFor(() => expect(existsSync(out)).toBe(true), { timeout: 15_000, interval: 20 });
    const r = JSON.parse(readFileSync(out, 'utf8'));
    expect(existsSync(r.spf)).toBe(true);
    ctrl.abort();
    await expect(p).rejects.toThrow(/Stop/);
    expect(existsSync(dirname(r.st))).toBe(false);
  });

  it('anche se il CLI fallisce la cartella temporanea è cancellata', async () => {
    const out = outFile();
    const ex = new LocalCliExecutor({
      ...fakeCli(probe("console.error('login scaduto'); process.exit(1);")),
      env: { HQ_TEST_OUT: out },
    });
    await expect(collect(ex.run(guarded(policyFile())))).rejects.toThrow(/login scaduto/);
    const r = JSON.parse(readFileSync(out, 'utf8'));
    expect(existsSync(dirname(r.st))).toBe(false);
  });
});

const STREAM_OK = `
  console.log(JSON.stringify({ type: 'assistant', message: { model: 'm', content: [{ type: 'text', text: 'ok' }], usage: { input_tokens: 1, output_tokens: 1 } } }));
  console.log(JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: 'ok', modelUsage: {} }));`;
