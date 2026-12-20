import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  type ActionGuardPolicy,
  buildClaudeArgs,
  type ClaudeRunRequest,
  createActionGuard,
  LocalCliExecutor,
} from '../src/index.ts';

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

/** Il finto CLI scrive su stdout gli argomenti e il contenuto del file di `--mcp-config` come testo del risultato. */
const SCRIPT = `
import { readFileSync } from 'node:fs';
const args = process.argv.slice(2);
readFileSync(0, 'utf8');
const i = args.indexOf('--mcp-config');
const cfg = i >= 0 ? readFileSync(args[i + 1], 'utf8') : null;
const text = JSON.stringify({ args, cfg, strict: args.includes('--strict-mcp-config') });
console.log(JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: text, duration_ms: 1, total_cost_usd: 0 }));
`;

async function run(browser: ActionGuardPolicy['browser'], browserMcp: boolean) {
  const dir = mkdtempSync(join(tmpdir(), 'hq-bmcp-'));
  dirs.push(dir);
  const file = join(dir, 'fake.mjs');
  writeFileSync(file, SCRIPT);
  const g = await createActionGuard({ version: 1, draftId: null, mcpReadTools: [], write: null, browser });
  dirs.push(g.dir);
  const ex = new LocalCliExecutor({
    command: process.execPath,
    commandArgs: [file],
    isolatePlugins: false,
    ...(browserMcp
      ? {
          browserMcp: ({ runId }) => ({
            command: 'node',
            args: ['playwright-mcp', '--browser', 'msedge', '--output-dir', `shots/${runId}`],
          }),
        }
      : {}),
  });
  const request: ClaudeRunRequest = {
    prompt: 'x',
    systemPrompt: '',
    model: 'haiku',
    allowedTools: [],
    cwd: tmpdir(),
    actionGuard: { policyFile: g.policyFile, logFile: g.logFile },
    meta: { runId: 'run_1', agentSlug: 'a', phase: 'draft' },
  };
  let text = '';
  for await (const e of ex.run(request)) if (e.type === 'result') text = e.text;
  return JSON.parse(text) as { args: string[]; cfg: string | null; strict: boolean };
}

describe('server del browser per run (decisione 257)', () => {
  it('con il browser nella guardia aggiunge --mcp-config (senza --strict-mcp-config)', async () => {
    const r = await run({ domains: ['panel.example.com'], readClicks: false, plan: null }, true);
    expect(r.args).toContain('--mcp-config');
    expect(r.args).toContain('--setting-sources');
    expect(r.strict).toBe(false);
    const cfg = JSON.parse(r.cfg as string) as { mcpServers: Record<string, { args: string[] }> };
    expect(Object.keys(cfg.mcpServers)).toEqual(['hq-browser']);
    expect(cfg.mcpServers['hq-browser']?.args).toContain('msedge');
    expect(cfg.mcpServers['hq-browser']?.args).toContain('shots/run_1');
  });

  it('senza browser nella guardia, o senza provider, nessun server in più', async () => {
    expect((await run(null, true)).args).not.toContain('--mcp-config');
    expect(
      (await run({ domains: ['panel.example.com'], readClicks: false, plan: null }, false)).args,
    ).not.toContain('--mcp-config');
  });

  it('buildClaudeArgs non aggiunge il file se la run non ha strumenti', () => {
    const req = {
      prompt: '',
      systemPrompt: '',
      model: 'haiku',
      allowedTools: [],
      noTools: true,
      cwd: '.',
      meta: { runId: 'r', agentSlug: 'a', phase: 'draft' },
    } as ClaudeRunRequest;
    expect(buildClaudeArgs(req, {}, null, { mcpConfigFile: 'x.json' })).not.toContain('--mcp-config');
  });
});
