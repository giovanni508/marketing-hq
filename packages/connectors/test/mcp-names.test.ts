import { describe, expect, it } from 'vitest';
import { mcpServerNamesFromCli } from '../src/node.ts';

const OUTPUT = [
  'Checking MCP server health…',
  '',
  'claude.ai CRM: https://services.leadconnectorhq.com/mcp/ - ! Needs authentication',
  'claude.ai Higgsfield: https://mcp.higgsfield.ai/mcp - ✔ Connected',
  'plugin:marketing:gmail: https://gmail.example/mcp (HTTP) - ✗ Failed to connect',
  'hq-memory: node C:\\hq\\packages\\memory\\dist\\mcp.js - ✔ Connected',
].join('\n');

describe('nomi reali dei server MCP (claude mcp list)', () => {
  it('restituisce i nomi come li mostra Claude Code e li tiene in cache', async () => {
    let calls = 0;
    let now = 0;
    const names = mcpServerNamesFromCli({
      exec: async () => {
        calls++;
        return { stdout: OUTPUT, stderr: '' };
      },
      ttlMs: 60_000,
      now: () => now,
    });
    expect(await names()).toEqual([
      'claude.ai CRM',
      'claude.ai Higgsfield',
      'plugin:marketing:gmail',
      'hq-memory',
    ]);
    await names();
    expect(calls).toBe(1);
    now = 61_000;
    await names();
    expect(calls).toBe(2);
  });

  it('se il comando non risponde restituisce un elenco vuoto (la guardia nega comunque ogni server non elencato)', async () => {
    const names = mcpServerNamesFromCli({
      exec: async () => {
        throw Object.assign(new Error('boom'), { code: 'ENOENT' });
      },
    });
    expect(await names()).toEqual([]);
  });
});
