import { describe, expect, it } from 'vitest';
import { fromRawServers, parseMcpList, parseMcpListLine } from '../src/index.ts';

const REAL = `Checking MCP server health...

claude.ai Google Drive: https://drivemcp.googleapis.com/mcp/v1 - ✔ Connected
claude.ai CRM: https://services.leadconnectorhq.com/mcp/ - ! Needs authentication
claude.ai hf: https://mcp.higgsfield.ai/mcp - ✔ Connected
plugin:github:github: https://api.githubcopilot.com/mcp/ (HTTP) - ✗ Failed to connect
hq-memory: node C:\\Users\\UTENTE\\Desktop\\hq-lab\\packages\\memory\\dist\\mcp.js - ✔ Connected
muapi: npx -y muapi-mcp --flag - x - ✗ Failed to connect
`;

describe('parser di `claude mcp list`', () => {
  it('righe reali: nome (anche con spazi e due punti), indirizzo, stato', () => {
    const list = parseMcpList(REAL);
    expect(list.map((e) => [e.name, e.state])).toEqual([
      ['claude.ai Google Drive', 'connected'],
      ['claude.ai CRM', 'needs_auth'],
      ['claude.ai hf', 'connected'],
      ['plugin:github:github', 'failed'],
      ['hq-memory', 'connected'],
      ['muapi', 'failed'],
    ]);
    expect(list[0]).toMatchObject({
      target: 'https://drivemcp.googleapis.com/mcp/v1',
      transport: 'http',
      statusText: 'Connected',
    });
    expect(list[1]).toMatchObject({ statusText: 'Needs authentication' });
    expect(list[3]).toMatchObject({ target: 'https://api.githubcopilot.com/mcp/ (HTTP)', transport: 'http' });
    expect(list[4]).toMatchObject({
      transport: 'stdio',
      target: 'node C:\\Users\\UTENTE\\Desktop\\hq-lab\\packages\\memory\\dist\\mcp.js',
    });
    expect(list[5]?.target).toBe('npx -y muapi-mcp --flag - x');
  });

  it('ignora intestazioni, righe vuote, CRLF e colori ANSI', () => {
    const text =
      'Checking MCP server health...\r\n\r\n\u001b[32mclaude.ai CRM: https://x.example/mcp - \u001b[33m! Needs authentication\u001b[0m\r\nnon è una riga di server\r\n';
    const list = parseMcpList(text);
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ name: 'claude.ai CRM', state: 'needs_auth' });
  });

  it('output vuoto o senza server', () => {
    expect(parseMcpList('')).toEqual([]);
    expect(parseMcpList('No MCP servers configured. Use `claude mcp add` to add a server.')).toEqual([]);
  });

  it('stati con simboli o testi diversi', () => {
    expect(parseMcpListLine('a: https://x - ✓ Connected')?.state).toBe('connected');
    expect(parseMcpListLine('a: https://x - ⚠ Needs authentication')?.state).toBe('needs_auth');
    expect(parseMcpListLine('a: https://x - ✗ Connection timed out')?.state).toBe('failed');
    expect(parseMcpListLine('a: https://x - ✗ Not connected')?.state).toBe('failed');
    expect(parseMcpListLine('a: https://x - ? Pending')?.state).toBe('unknown');
    expect(parseMcpListLine('senza stato')).toBeNull();
    expect(parseMcpListLine('a: b - nessun simbolo')).toBeNull();
  });

  it('dal formato grezzo di ClaudeStatus.mcpServers', () => {
    expect(
      fromRawServers([
        { name: 'ghl', status: '✔ Connected' },
        { name: 'meta-ads', status: '! Needs authentication' },
        { name: 'x', status: 'boh' },
      ]).map((e) => e.state),
    ).toEqual(['connected', 'needs_auth', 'unknown']);
  });

  it("senza console (computer acceso dall'icona) Windows scrive √ al posto di ✔: conta il testo, non il simbolo", () => {
    const out = [
      'Checking MCP server health…',
      '',
      'claude.ai Gmail: https://gmailmcp.googleapis.com/mcp/v1 - √ Connected',
      'claude.ai https://mcp.facebook.com/ads: https://mcp.facebook.com/ads - √ Connected',
      'claude.ai CRM: https://services.leadconnectorhq.com/mcp/anthropic/v2 - ! Needs authentication',
      'plugin:x:y: https://example.invalid/mcp (HTTP) - ? Failed to connect',
      'hq-memory: node mcp.js - • Connected',
    ].join('\r\n');
    const s = parseMcpList(out);
    expect(s.map((x) => [x.name, x.state])).toEqual([
      ['claude.ai Gmail', 'connected'],
      ['claude.ai https://mcp.facebook.com/ads', 'connected'],
      ['claude.ai CRM', 'needs_auth'],
      ['plugin:x:y', 'failed'],
      ['hq-memory', 'connected'],
    ]);
  });
});
