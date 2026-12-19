import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { ClaudeRunRequest, ClaudeStreamEvent } from '../src/index.ts';
import { LocalCliExecutor, resolveSpawnTarget } from '../src/index.ts';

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
