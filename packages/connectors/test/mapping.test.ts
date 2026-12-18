import { describe, expect, it } from 'vitest';
import {
  CONNECTOR_REGISTRY,
  findServerFor,
  getConnector,
  mapServersToConnectors,
  normalizeServerName,
  parseMcpList,
  unclaimedServers,
} from '../src/index.ts';

const servers = parseMcpList(`claude.ai Google Drive: https://drivemcp.googleapis.com/mcp/v1 - ✔ Connected
claude.ai CRM: https://services.leadconnectorhq.com/mcp/ - ! Needs authentication
claude.ai hf: https://mcp.higgsfield.ai/mcp - ✔ Connected
claude.ai ElevenLabs: https://mcp.elevenlabs.io/mcp - ✔ Connected
claude.ai Meta Ads: https://mcp.facebook.com/ads - ✔ Connected
hq-memory: node mcp.js - ✔ Connected
mio-server-strano: https://x.example - ✔ Connected
`);

describe('mappa servizio → server MCP', () => {
  it('normalizza i nomi (prefissi di Claude Code, maiuscole, separatori)', () => {
    expect(normalizeServerName('claude.ai Google Drive')).toBe('googledrive');
    expect(normalizeServerName('plugin:github:GitHub')).toBe('github');
    expect(normalizeServerName('meta_ads')).toBe(normalizeServerName('Meta Ads'));
  });

  it('abbina i server ai connettori come da registro', () => {
    const find = (id: string) => findServerFor(getConnector(id) as never, servers)?.name ?? null;
    expect(find('ghl')).toBe('claude.ai CRM');
    expect(find('higgsfield')).toBe('claude.ai hf');
    expect(find('elevenlabs')).toBe('claude.ai ElevenLabs');
    expect(find('meta-ads')).toBe('claude.ai Meta Ads');
    expect(find('hq-memory')).toBe('hq-memory');
    expect(find('google-drive')).toBe('claude.ai Google Drive');
    expect(find('muapi')).toBeNull();
    expect(find('claude')).toBeNull();
  });

  it('con più corrispondenze preferisce il server collegato', () => {
    const two = parseMcpList('CRM: https://a - ✗ Failed to connect\nclaude.ai CRM: https://b - ✔ Connected');
    expect(findServerFor(getConnector('ghl') as never, two)?.state).toBe('connected');
  });

  it('mapServersToConnectors copre tutto il registro; i server sconosciuti si segnalano', () => {
    expect(mapServersToConnectors(servers)).toHaveLength(CONNECTOR_REGISTRY.length);
    expect(unclaimedServers(servers).map((s) => s.name)).toEqual(['mio-server-strano']);
  });
});
