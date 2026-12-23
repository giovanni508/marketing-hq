import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { ClaudeRunRequest, ClaudeStreamEvent } from '../src/index.ts';
import {
  ACTION_GUARD_SCRIPT,
  buildClaudeArgs,
  FakeExecutor,
  isolationFromPluginIds,
  LocalCliExecutor,
  newParseState,
  parseStreamLine,
} from '../src/index.ts';

const request: ClaudeRunRequest = {
  prompt: 'ciao',
  systemPrompt: 'Sei un test.',
  model: 'haiku',
  allowedTools: ['Read', 'mcp__ghl'],
  cwd: tmpdir(),
  meta: { runId: '00000000-0000-4000-8000-000000000001', agentSlug: 'clark-kent', phase: 'draft' },
};

async function collect(it: AsyncIterable<ClaudeStreamEvent>): Promise<ClaudeStreamEvent[]> {
  const out: ClaudeStreamEvent[] = [];
  for await (const e of it) out.push(e);
  return out;
}

/** Finto eseguibile: stampa stream-json come il CLI vero e fa l'eco degli argomenti e dello stdin. */
function fakeCli(script: string): { command: string; commandArgs: string[]; isolatePlugins: false } {
  const dir = mkdtempSync(join(tmpdir(), 'hq-fakecli-'));
  const file = join(dir, 'fake-claude.mjs');
  writeFileSync(file, script);
  return { command: process.execPath, commandArgs: [file], isolatePlugins: false };
}

const STREAM_SCRIPT = `
import { readFileSync } from 'node:fs';
const args = process.argv.slice(2);
if (args[0] === '--version') { console.log('9.9.9 (Claude Code)'); process.exit(0); }
if (args[0] === 'auth') { console.log(JSON.stringify({ loggedIn: true })); process.exit(0); }
if (args[0] === 'mcp') { console.log('ghl: https://x - ✓ Connected'); process.exit(0); }
const stdin = readFileSync(0, 'utf8');
const out = (o) => console.log(JSON.stringify(o));
console.error('[mcp-sdk] rumore su stderr');
console.log('riga non JSON');
out({ type: 'system', subtype: 'init', model: 'claude-haiku-x' });
out({ type: 'assistant', message: { model: 'claude-haiku-x', content: [{ type: 'text', text: 'Ricevuto: ' + stdin }, { type: 'tool_use', id: 't1', name: 'Read', input: { path: 'a' } }], usage: { input_tokens: 10, output_tokens: 5 } } });
out({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 't1', content: [{ type: 'text', text: 'contenuto' }] }] } });
out({ type: 'assistant', message: { model: 'claude-haiku-x', content: [{ type: 'text', text: 'args=' + args.join('|') }], usage: { input_tokens: 20, output_tokens: 7 } } });
out({ type: 'result', subtype: 'success', is_error: false, duration_ms: 1234, total_cost_usd: 0.0123, result: 'FINE ' + stdin, modelUsage: { 'claude-haiku-x': { inputTokens: 30, outputTokens: 12, cacheReadInputTokens: 100, cacheCreationInputTokens: 0 } } });
`;

describe('parseStreamLine', () => {
  it('ignora righe non JSON e tipi sconosciuti', () => {
    const st = newParseState();
    expect(parseStreamLine('rumore', st)).toEqual([]);
    expect(parseStreamLine('{"type":"rate_limit_event"}', st)).toEqual([]);
    expect(parseStreamLine('{rotto', st)).toEqual([]);
  });

  it("senza riepilogo per modello usa l'uso dei messaggi", () => {
    const st = newParseState();
    parseStreamLine(
      JSON.stringify({
        type: 'assistant',
        message: { model: 'm', content: [], usage: { input_tokens: 3, output_tokens: 4 } },
      }),
      st,
    );
    const ev = parseStreamLine(JSON.stringify({ type: 'result', result: 'x', is_error: true }), st);
    expect(ev[0]).toEqual({ type: 'usage', model: 'm', inputTokens: 3, outputTokens: 4 });
    expect(ev[1]).toMatchObject({ type: 'result', isError: true, text: 'x' });
  });
});

describe('buildClaudeArgs', () => {
  it('usa i flag del CLI corrente e nega gli strumenti che scrivono', () => {
    const args = buildClaudeArgs(request);
    expect(args.slice(0, 6)).toEqual([
      '-p',
      '--output-format',
      'stream-json',
      '--verbose',
      '--model',
      'haiku',
    ]);
    expect(args).toContain('--allowedTools');
    expect(args[args.indexOf('--allowedTools') + 1]).toBe('Read,mcp__ghl');
    const denied = args[args.indexOf('--disallowedTools') + 1]?.split(',') ?? [];
    expect(denied).toEqual(expect.arrayContaining(['Bash', 'PowerShell', 'Write', 'Edit', 'NotebookEdit']));
    expect(args).toContain('--append-system-prompt');
    expect(args).not.toContain('--dangerously-skip-permissions');
  });

  it('gli strumenti integrati sono un elenco chiuso: niente altre sessioni, lavori programmati o pubblicazioni', () => {
    const tools = (r: Partial<ClaudeRunRequest>, o = {}) => {
      const args = buildClaudeArgs({ ...request, ...r }, o);
      return args[args.indexOf('--tools') + 1]?.split(',');
    };
    // i connettori non dipendono da questo elenco
    expect(tools({ allowedTools: ['Read', 'mcp__ghl'] })).toEqual(['Read', 'Glob', 'Grep', 'ToolSearch']);
    expect(tools({ allowedTools: ['Read', 'WebSearch', 'WebFetch', 'SendMessage', 'ListAgents'] })).toEqual([
      'Read',
      'Glob',
      'Grep',
      'ToolSearch',
      'WebSearch',
      'WebFetch',
    ]);
    // una lettura mirata nega anche i file: resta solo la ricerca degli strumenti MCP
    expect(tools({ allowedTools: ['ToolSearch'], disallowedTools: ['Read', 'Glob', 'Grep'] })).toEqual([
      'ToolSearch',
    ]);
    expect(tools({}, { disableSlashCommands: false })).toContain('Skill');
  });

  it('non eredita una modalità permissiva dalle impostazioni personali e nega la lettura di credenziali', () => {
    const args = buildClaudeArgs(request);
    expect(args[args.indexOf('--permission-mode') + 1]).toBe('default');
    const denied = args[args.indexOf('--disallowedTools') + 1]?.split(',') ?? [];
    expect(denied).toEqual(
      expect.arrayContaining([
        'Read(~/.claude/**)',
        'Read(~/.claude.json)',
        'Read(**/.env)',
        'Read(**/.env.*)',
      ]),
    );
  });
});

describe('buildClaudeArgs: chiamata senza strumenti (risposte in chat)', () => {
  it('noTools: nessuno strumento integrato, nessun server MCP, nessun --allowedTools; i divieti restano', () => {
    const args = buildClaudeArgs({ ...request, noTools: true, systemPromptMode: 'replace' });
    expect(args[args.indexOf('--tools') + 1]).toBe('');
    expect(args).toContain('--strict-mcp-config');
    expect(args).not.toContain('--mcp-config');
    expect(args).not.toContain('--allowedTools');
    const denied = args[args.indexOf('--disallowedTools') + 1]?.split(',') ?? [];
    expect(denied).toEqual(expect.arrayContaining(['Bash', 'Write', 'Edit']));
    // il system prompt sostituisce quello di Claude Code (in linea senza file, da file nell'esecutore)
    expect(args).toContain('--system-prompt');
    expect(args).not.toContain('--append-system-prompt');
    const fromFile = buildClaudeArgs({ ...request, noTools: true, systemPromptMode: 'replace' }, {}, null, {
      systemPromptFile: 'C:/tmp/sp.txt',
    });
    expect(fromFile[fromFile.indexOf('--system-prompt-file') + 1]).toBe('C:/tmp/sp.txt');
  });
});

describe('LocalCliExecutor (finto eseguibile)', () => {
  it('legge lo stream riga per riga, passa il prompt da stdin e raccoglie token, costo e durata', async () => {
    const ex = new LocalCliExecutor(fakeCli(STREAM_SCRIPT));
    const events = await collect(ex.run(request));
    const types = events.map((e) => e.type);
    expect(types).toEqual(['text', 'tool_use', 'tool_result', 'text', 'usage', 'result']);
    const result = events.at(-1);
    expect(result).toMatchObject({
      type: 'result',
      text: 'FINE ciao',
      isError: false,
      durationMs: 1234,
      costUsd: 0.0123,
    });
    const usage = events.find((e) => e.type === 'usage');
    expect(usage).toMatchObject({ model: 'claude-haiku-x', inputTokens: 130, outputTokens: 12 });
    const args = events.find((e) => e.type === 'text' && e.text.startsWith('args='));
    expect(args && 'text' in args ? args.text : '').toContain('--model|haiku');
    const tr = events.find((e) => e.type === 'tool_result');
    expect(tr).toMatchObject({ toolUseId: 't1', content: 'contenuto', isError: false });
  });

  it('status: installato, loggato, versione e server MCP', async () => {
    const ex = new LocalCliExecutor(fakeCli(STREAM_SCRIPT));
    const s = await ex.status();
    expect(s).toMatchObject({ installed: true, loggedIn: true, version: '9.9.9' });
    expect(s.mcpServers).toEqual([{ name: 'ghl', status: '✓ Connected' }]);
  });

  it('status: CLI assente', async () => {
    const ex = new LocalCliExecutor({ command: 'questo-comando-non-esiste-hq' });
    expect(await ex.status()).toMatchObject({ installed: false, loggedIn: false });
  });

  it("non passa ANTHROPIC_API_KEY al processo (usa l'abbonamento della persona)", async () => {
    const previous = process.env.ANTHROPIC_API_KEY;
    process.env.ANTHROPIC_API_KEY = 'sk-finta';
    try {
      const ex = new LocalCliExecutor(
        fakeCli(`
          console.log(JSON.stringify({ type: 'result', result: String(process.env.ANTHROPIC_API_KEY), is_error: false }));
        `),
      );
      const events = await collect(ex.run(request));
      expect(events.at(-1)).toMatchObject({ type: 'result', text: 'undefined' });
    } finally {
      if (previous === undefined) Reflect.deleteProperty(process.env, 'ANTHROPIC_API_KEY');
      else process.env.ANTHROPIC_API_KEY = previous;
    }
  });

  it('Stop: AbortSignal termina il processo', async () => {
    const ex = new LocalCliExecutor(fakeCli('setInterval(() => {}, 1000);'));
    const ctrl = new AbortController();
    const p = collect(ex.run(request, ctrl.signal));
    setTimeout(() => ctrl.abort(), 300);
    await expect(p).rejects.toThrow(/Stop/);
  });

  it('Stop: termina anche i processi figli del CLI (server MCP, strumenti), Windows compreso', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'hq-tree-'));
    const pidFile = join(dir, 'figlio.pid').replace(/\\/g, '/');
    const ex = new LocalCliExecutor(
      fakeCli(`
        import { spawn } from 'node:child_process';
        import { writeFileSync } from 'node:fs';
        // Su Windows libuv lega i figli di un processo Node al suo job object; claude.exe non lo fa.
        // detached simula un figlio fuori dal job (resta figlio per PID, come i server MCP del CLI).
        const figlio = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], {
          stdio: 'ignore',
          detached: process.platform === 'win32',
        });
        writeFileSync('${pidFile}', String(figlio.pid));
        setInterval(() => {}, 1000);
      `),
    );
    const ctrl = new AbortController();
    const p = collect(ex.run(request, ctrl.signal));
    const started = Date.now();
    while (!existsSync(pidFile) && Date.now() - started < 10_000) await new Promise((r) => setTimeout(r, 50));
    const pid = Number(readFileSync(pidFile, 'utf8'));
    expect(pid).toBeGreaterThan(0);
    ctrl.abort();
    await expect(p).rejects.toThrow(/Stop/);
    const alive = () => {
      try {
        process.kill(pid, 0);
        return true;
      } catch {
        return false;
      }
    };
    const until = Date.now() + 5000;
    while (alive() && Date.now() < until) await new Promise((r) => setTimeout(r, 100));
    const stillAlive = alive();
    if (stillAlive) process.kill(pid);
    expect(stillAlive).toBe(false);
  }, 20_000);

  it('segnala il processo che termina senza risultato, con la coda di stderr', async () => {
    const ex = new LocalCliExecutor(fakeCli(`console.error('login scaduto'); process.exit(1);`));
    await expect(collect(ex.run(request))).rejects.toThrow(/login scaduto/);
  });
});

describe('FakeExecutor', () => {
  it('è deterministico e registra le chiamate', async () => {
    const ex = new FakeExecutor((req, i) => `risposta ${i} a ${req.model}`);
    const a = await collect(ex.run(request));
    const b = await collect(ex.run({ ...request, model: 'opus' }));
    expect(a.at(-1)).toMatchObject({ text: 'risposta 0 a haiku' });
    expect(b.at(-1)).toMatchObject({ text: 'risposta 1 a opus' });
    expect(ex.calls).toHaveLength(2);
  });

  it('si ferma con lo Stop durante il ritardo', async () => {
    const ex = new FakeExecutor({ delayMs: 5000 });
    const ctrl = new AbortController();
    const p = collect(ex.run(request, ctrl.signal));
    setTimeout(() => ctrl.abort(), 20);
    await expect(p).rejects.toThrow(/Stop/);
  });
});

describe('buildClaudeArgs: strumenti negati della run', () => {
  it('somma i disallowedTools della richiesta a quelli fissi', () => {
    const args = buildClaudeArgs({ ...request, disallowedTools: ['mcp__ghl__execute_operation'] });
    const denied = args[args.indexOf('--disallowedTools') + 1]?.split(',') ?? [];
    expect(denied).toEqual(expect.arrayContaining(['Bash', 'mcp__ghl__execute_operation']));
  });
});

describe('buildClaudeArgs: guardia delle azioni e impostazioni personali', () => {
  const guarded = {
    ...request,
    actionGuard: { policyFile: join(tmpdir(), 'hq-guard-x', 'policy.json'), logFile: 'guard.log' },
  };

  it("installa l'hook hq-action-guard con --settings: PreToolUse su ogni strumento e SessionStart, che bloccano se falliscono", () => {
    const args = buildClaudeArgs(guarded);
    const settings = JSON.parse(args[args.indexOf('--settings') + 1] ?? '{}');
    expect(settings.disableAllHooks).toBe(false);
    const pre = settings.hooks.PreToolUse[0];
    expect(pre.matcher).toBe('*');
    expect(pre.hooks[0]).toMatchObject({
      type: 'command',
      command: process.execPath,
      args: [ACTION_GUARD_SCRIPT, 'pre', guarded.actionGuard.policyFile],
      onFailure: 'block',
    });
    expect(settings.hooks.SessionStart[0].hooks[0]).toMatchObject({
      args: [ACTION_GUARD_SCRIPT, 'start', guarded.actionGuard.policyFile],
      onFailure: 'block',
    });
  });

  it('le regole "consenti" di progetto e locali non valgono; nessuno risponde ai permessi (negati)', () => {
    for (const r of [request, guarded]) {
      const args = buildClaudeArgs(r);
      expect(args[args.indexOf('--setting-sources') + 1]).toBe('user');
      expect(args[args.indexOf('--permission-prompts') + 1]).toBe('none');
    }
    // senza guardia nessun hook aggiunto
    expect(buildClaudeArgs(request)).not.toContain('--settings');
  });

  it("PostToolUse registra l'input davvero eseguito (dopo gli altri hook), con gli stessi vincoli di avvio", () => {
    const settings = JSON.parse(
      buildClaudeArgs(guarded)[buildClaudeArgs(guarded).indexOf('--settings') + 1] ?? '{}',
    );
    expect(settings.hooks.PostToolUse[0].matcher).toBe('*');
    expect(settings.hooks.PostToolUse[0].hooks[0]).toMatchObject({
      args: [ACTION_GUARD_SCRIPT, 'post', guarded.actionGuard.policyFile],
    });
  });

  it('i due esecutori dichiarano di saper installare la guardia', () => {
    expect(new LocalCliExecutor().supportsActionGuard).toBe(true);
    expect(new FakeExecutor().supportsActionGuard).toBe(true);
  });
});

describe('isolamento delle run da plugin e hook personali', () => {
  const ids = [
    'superpowers@claude-plugins-official',
    'impeccable@skills-locali',
    'marketing@synced',
    'cc-plugin-privacy@builtin',
  ];

  it('spegne ogni plugin installato e i plugin sincronizzati da claude.ai; non spegne gli hook (spegnerebbe anche la guardia)', () => {
    const isolation = isolationFromPluginIds(ids);
    expect(isolation).toEqual({
      syncClaudeAiPlugins: false,
      enabledPlugins: { 'superpowers@claude-plugins-official': false, 'impeccable@skills-locali': false },
    });
    const guarded = {
      ...request,
      actionGuard: { policyFile: join(tmpdir(), 'hq-guard-x', 'policy.json'), logFile: 'guard.log' },
    };
    const args = buildClaudeArgs(guarded, {}, isolation);
    // la sorgente user resta: senza, spariscono anche i connettori di claude.ai (verificato dal vivo)
    expect(args[args.indexOf('--setting-sources') + 1]).toBe('user');
    const settings = JSON.parse(args[args.indexOf('--settings') + 1] ?? '{}');
    expect(settings.syncClaudeAiPlugins).toBe(false);
    expect(settings.enabledPlugins['superpowers@claude-plugins-official']).toBe(false);
    expect(settings.disableAllHooks).toBe(false);
    expect(settings.hooks.PreToolUse).toBeDefined();
    // anche senza guardia le impostazioni di isolamento ci sono
    const plain = buildClaudeArgs(request, {}, isolation);
    expect(JSON.parse(plain[plain.indexOf('--settings') + 1] ?? '{}')).not.toHaveProperty('hooks');
  });

  it("l'esecutore legge i plugin installati e li spegne in ogni run; se non riesce a elencarli la run non parte", async () => {
    const dump = `
      const a = process.argv.slice(2);
      // le impostazioni arrivano da file: il finto CLI le legge e le mostra in linea
      const si = process.argv.indexOf('--settings');
      if (si > 0) process.argv[si + 1] = readFileSync(process.argv[si + 1], 'utf8');
      if (a[0] === 'plugin') { console.log(JSON.stringify([{ id: 'superpowers@claude-plugins-official' }, { id: 'x@synced' }])); process.exit(0); }
      ${STREAM_SCRIPT}`;
    const cli = fakeCli(dump);
    const ex = new LocalCliExecutor({ command: cli.command, commandArgs: cli.commandArgs });
    const events = await collect(ex.run(request));
    const text = events
      .filter((e) => e.type === 'text')
      .map((e) => (e as { text: string }).text)
      .join('\n');
    expect(text).toMatch(/--settings\|\{[^|]*superpowers@claude-plugins-official[^|]*false/);
    const broken = fakeCli(`process.exit(1);`);
    const ex2 = new LocalCliExecutor({ command: broken.command, commandArgs: broken.commandArgs });
    await expect(collect(ex2.run(request))).rejects.toThrow(/impossibile isolare/);
  });

  it("l'elenco dei plugin si rilegge prima di ogni run di esecuzione (non solo ogni 10 minuti)", async () => {
    const dir = mkdtempSync(join(tmpdir(), 'hq-iso-'));
    const policy = (draftId: string | null) => {
      const file = join(dir, `policy-${draftId ?? 'bozze'}.json`);
      writeFileSync(file, JSON.stringify({ version: 1, draftId, mcpReadTools: [], write: null }));
      return { policyFile: file, logFile: join(dir, 'guard.log') };
    };
    const cli = fakeCli(STREAM_SCRIPT);
    let listed = 0;
    const ex = new LocalCliExecutor({
      command: cli.command,
      commandArgs: cli.commandArgs,
      listPlugins: async () => {
        listed++;
        return ['nuovo@locale'];
      },
    });
    // run che producono bozze: una lettura, poi la cache
    await collect(ex.run({ ...request, actionGuard: policy(null) }));
    await collect(ex.run({ ...request, actionGuard: policy(null) }));
    expect(listed).toBe(1);
    // run di esecuzione (bozza approvata): ogni volta si rilegge, anche dentro i 10 minuti
    await collect(ex.run({ ...request, actionGuard: policy('d1') }));
    await collect(ex.run({ ...request, actionGuard: policy('d1') }));
    expect(listed).toBe(3);
  });
});
