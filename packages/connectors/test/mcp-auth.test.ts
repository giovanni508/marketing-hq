import { describe, expect, it } from 'vitest';
import {
  buildStartAuthUrl,
  type ExecFn,
  findMcpServerId,
  isClaudeAiServerName,
  resolveAuthLink,
  START_AUTH_URL_RE,
} from '../src/node.ts';

const ORG = '11111111-2222-4333-8444-555555555555';
const SID = 'mcpsrv_01AbCdEf2GhIjKl';
const GET = `claude.ai CRM:
  Scope: claude.ai
  Status: ! Needs authentication
  Type: http
  URL: https://services.leadconnectorhq.com/mcp/
  ID: ${SID}
`;

describe('indirizzo di autorizzazione dei connettori claude.ai', () => {
  it('riconosce i server di claude.ai', () => {
    expect(isClaudeAiServerName('claude.ai CRM')).toBe(true);
    expect(isClaudeAiServerName('plugin:github:github')).toBe(false);
    expect(isClaudeAiServerName('hq-memory')).toBe(false);
  });

  it("trova l'id nell'output di `claude mcp get`, anche dentro un indirizzo già completo", () => {
    expect(findMcpServerId(GET)).toBe(SID);
    expect(
      findMcpServerId(`vai su https://claude.ai/api/organizations/${ORG}/mcp/start-auth/${SID}?x=1`),
    ).toBe(SID);
    expect(findMcpServerId('Status: connected\nURL: https://x')).toBeNull();
  });

  it("costruisce l'indirizzo esatto e rifiuta pezzi non validi", () => {
    const url = buildStartAuthUrl(ORG, SID);
    expect(url).toBe(`https://claude.ai/api/organizations/${ORG}/mcp/start-auth/${SID}?product_surface=cli`);
    expect(START_AUTH_URL_RE.test(url as string)).toBe(true);
    expect(buildStartAuthUrl(null, SID)).toBeNull();
    expect(buildStartAuthUrl(ORG, null)).toBeNull();
    expect(buildStartAuthUrl('../evil', SID)).toBeNull();
    expect(buildStartAuthUrl(ORG, 'mcpsrv_/../x')).toBeNull();
    expect(START_AUTH_URL_RE.test('https://evil.example/api/organizations/a/mcp/start-auth/b')).toBe(false);
  });

  it('resolveAuthLink: usa solo `claude mcp get` (nessun file) e ricava il link', async () => {
    const calls: string[][] = [];
    const exec: ExecFn = async (_f, args) => {
      calls.push(args);
      return { stdout: GET, stderr: '' };
    };
    expect(await resolveAuthLink({ serverName: 'claude.ai CRM', orgId: ORG, exec })).toBe(
      `https://claude.ai/api/organizations/${ORG}/mcp/start-auth/${SID}?product_surface=cli`,
    );
    expect(calls).toEqual([['mcp', 'get', 'claude.ai CRM']]);
  });

  it("ripiego (null) se l'id non c'è, se manca l'organizzazione, se non è di claude.ai o se il comando fallisce", async () => {
    const noId: ExecFn = async () => ({ stdout: 'Status: needs auth\nURL: https://x', stderr: '' });
    expect(await resolveAuthLink({ serverName: 'claude.ai CRM', orgId: ORG, exec: noId })).toBeNull();
    const withId: ExecFn = async () => ({ stdout: GET, stderr: '' });
    expect(await resolveAuthLink({ serverName: 'claude.ai CRM', orgId: null, exec: withId })).toBeNull();
    expect(await resolveAuthLink({ serverName: 'plugin:x:y', orgId: ORG, exec: withId })).toBeNull();
    const boom: ExecFn = async () => {
      throw new Error('no');
    };
    expect(await resolveAuthLink({ serverName: 'claude.ai CRM', orgId: ORG, exec: boom })).toBeNull();
  });

  it("un indirizzo già stampato di un'altra organizzazione non si usa: si ricostruisce con la nostra", async () => {
    const other = `URL: https://claude.ai/api/organizations/99999999-aaaa-4bbb-8ccc-dddddddddddd/mcp/start-auth/${SID}`;
    const exec: ExecFn = async () => ({ stdout: other, stderr: '' });
    const r = await resolveAuthLink({ serverName: 'claude.ai CRM', orgId: ORG, exec });
    expect(r).toContain(`/organizations/${ORG}/`);
  });
});
