import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ExecFn } from '@hq/connectors/node';
import { afterAll, describe, expect, it } from 'vitest';
import {
  accountStateLine,
  defaultAccountStatePath,
  writeAccountState,
} from '../src/computer/account-state.ts';
import { createClaudeHealth } from '../src/computer/claude-health.ts';

const ORG = '11111111-2222-4333-8444-555555555555';
const SID = 'mcpsrv_01AbCdEf2GhIjKl';
const STATUS = JSON.stringify({
  loggedIn: true,
  email: 'ada@studio.example',
  orgId: ORG,
  orgName: 'Studio Ada',
  subscriptionType: 'pro',
  accessToken: 'token-che-non-si-deve-vedere',
});
const dir = mkdtempSync(join(tmpdir(), 'hq-claude-health-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

function exec(handlers: { status?: string | Error; get?: string | Error }): {
  fn: ExecFn;
  calls: string[][];
} {
  const calls: string[][] = [];
  const fn: ExecFn = async (_f, args) => {
    calls.push(args);
    const h = args[0] === 'auth' ? handlers.status : handlers.get;
    if (h instanceof Error) throw h;
    return { stdout: h ?? '', stderr: '' };
  };
  return { fn, calls };
}

describe("spia di Claude con l'account", () => {
  it("scrive l'account come etichetta e la riga per l'icona (solo e-mail e piano)", async () => {
    const file = join(dir, 'a.txt');
    const e = exec({ status: STATUS });
    const h = createClaudeHealth({
      exec: e.fn,
      stateFile: file,
      fallbackStatus: async () => ({ installed: true, loggedIn: false }),
      reportLinks: async () => 0,
    });
    const r = await (h.claudeStatus as NonNullable<typeof h.claudeStatus>)();
    expect(r).toEqual({
      installed: true,
      loggedIn: true,
      accountLabel: 'ada@studio.example · Pro · Studio Ada',
    });
    expect(e.calls).toEqual([['auth', 'status']]);
    const text = readFileSync(file, 'utf8');
    expect(text).toBe('Claude: ada@studio.example (Pro)\n');
    expect(text + JSON.stringify(r)).not.toMatch(/token-che|11111111/);
  });

  it('non collegato: loggedIn false e riga "non collegato"', async () => {
    const file = join(dir, 'b.txt');
    const h = createClaudeHealth({
      exec: exec({ status: '{"loggedIn": false}' }).fn,
      stateFile: file,
      fallbackStatus: async () => ({ installed: true, loggedIn: true }),
      reportLinks: async () => 0,
    });
    expect(await (h.claudeStatus as NonNullable<typeof h.claudeStatus>)()).toEqual({
      installed: true,
      loggedIn: false,
      accountLabel: null,
    });
    expect(readFileSync(file, 'utf8')).toBe('Claude: non collegato a nessun account\n');
  });

  it('output strano: non si conclude "scollegato", si ripiega sul controllo di sempre', async () => {
    const h = createClaudeHealth({
      exec: exec({ status: 'boh' }).fn,
      stateFile: null,
      fallbackStatus: async () => ({ installed: true, loggedIn: true }),
      reportLinks: async () => 0,
    });
    expect(await (h.claudeStatus as NonNullable<typeof h.claudeStatus>)()).toEqual({
      installed: true,
      loggedIn: true,
    });
  });

  it('Claude Code assente', async () => {
    const h = createClaudeHealth({
      exec: exec({ status: Object.assign(new Error('x'), { code: 'ENOENT' }) }).fn,
      stateFile: null,
      fallbackStatus: async () => ({ installed: true, loggedIn: true }),
      reportLinks: async () => 0,
    });
    expect(await (h.claudeStatus as NonNullable<typeof h.claudeStatus>)()).toEqual({
      installed: false,
      loggedIn: false,
    });
  });

  it('un file di stato non scrivibile non ferma il controllo', async () => {
    expect(
      writeAccountState(join(dir, 'x', 'y.txt'), 'riga', {
        write: () => {
          throw new Error('EPERM');
        },
      }),
    ).toBe(false);
  });
});

describe('indirizzi "Autorizza"', () => {
  it("usa `claude mcp get` e l'organizzazione letta da auth status; nessun file", async () => {
    const e = exec({ status: STATUS, get: `Status: needs authentication\nID: ${SID}\n` });
    const reported: unknown[] = [];
    const h = createClaudeHealth({
      exec: e.fn,
      stateFile: null,
      fallbackStatus: async () => ({ installed: true, loggedIn: true }),
      reportLinks: async (ws, dev, links) => void reported.push({ ws, dev, links }),
    });
    await (h.claudeStatus as NonNullable<typeof h.claudeStatus>)();
    await (h.onNeedsAuth as NonNullable<typeof h.onNeedsAuth>)(
      [{ serverName: 'claude.ai CRM', connectorId: 'ghl' }],
      { workspaceId: 'w1', userId: 'u1', deviceId: 'd1' },
    );
    expect(reported).toEqual([
      {
        ws: 'w1',
        dev: 'd1',
        links: [
          {
            serverName: 'claude.ai CRM',
            connectorId: 'ghl',
            url: `https://claude.ai/api/organizations/${ORG}/mcp/start-auth/${SID}?product_surface=cli`,
          },
        ],
      },
    ]);
    expect(e.calls).toEqual([
      ['auth', 'status'],
      ['mcp', 'get', 'claude.ai CRM'],
    ]);
  });

  it("ripiego: senza id del server o senza account letto, url null (l'app mostra le istruzioni)", async () => {
    const reported: Array<{ links: Array<{ url: string | null }> }> = [];
    const noId = createClaudeHealth({
      exec: exec({ status: STATUS, get: 'Status: needs authentication\n' }).fn,
      stateFile: null,
      fallbackStatus: async () => ({ installed: true, loggedIn: true }),
      reportLinks: async (_w, _d, links) => void reported.push({ links }),
    });
    await (noId.claudeStatus as NonNullable<typeof noId.claudeStatus>)();
    await (noId.onNeedsAuth as NonNullable<typeof noId.onNeedsAuth>)(
      [{ serverName: 'claude.ai CRM', connectorId: 'ghl' }],
      { workspaceId: 'w', userId: 'u', deviceId: 'd' },
    );
    const noAccount = createClaudeHealth({
      exec: exec({ get: `ID: ${SID}` }).fn,
      stateFile: null,
      fallbackStatus: async () => ({ installed: true, loggedIn: true }),
      reportLinks: async (_w, _d, links) => void reported.push({ links }),
    });
    await (noAccount.onNeedsAuth as NonNullable<typeof noAccount.onNeedsAuth>)(
      [{ serverName: 'claude.ai CRM', connectorId: 'ghl' }],
      { workspaceId: 'w', userId: 'u', deviceId: 'd' },
    );
    expect(reported.map((r) => r.links[0]?.url)).toEqual([null, null]);
  });

  it('senza computer (deviceId nullo) non scrive niente', async () => {
    const reported: unknown[] = [];
    const h = createClaudeHealth({
      exec: exec({}).fn,
      stateFile: null,
      fallbackStatus: async () => ({ installed: true, loggedIn: true }),
      reportLinks: async () => void reported.push(1),
    });
    await (h.onNeedsAuth as NonNullable<typeof h.onNeedsAuth>)([], {
      workspaceId: 'w',
      userId: 'u',
      deviceId: null,
    });
    expect(reported).toEqual([]);
  });
});

describe("file di stato per l'icona", () => {
  it('una sola riga: e-mail e piano, o il motivo', () => {
    const ok = { loggedIn: true, email: 'a@x.example', orgName: 'O', orgId: 'zzzzzzzz', plan: 'team' };
    expect(accountStateLine({ installed: true, account: ok })).toBe('Claude: a@x.example (Team)');
    expect(accountStateLine({ installed: true, account: { ...ok, plan: null } })).toBe('Claude: a@x.example');
    expect(accountStateLine({ installed: true, account: { ...ok, loggedIn: false } })).toMatch(
      /non collegato/,
    );
    expect(accountStateLine({ installed: true, account: null })).toMatch(/non leggibile/);
    expect(accountStateLine({ installed: false, account: null })).toMatch(/non è installato/);
  });
  it('percorso: HQ_ACCOUNT_STATE_FILE, poi LOCALAPPDATA su Windows, poi la home', () => {
    expect(defaultAccountStatePath({ HQ_ACCOUNT_STATE_FILE: 'C:\\x\\s.txt' }, 'win32', 'h')).toBe(
      'C:\\x\\s.txt',
    );
    expect(defaultAccountStatePath({ LOCALAPPDATA: 'C:\\L' }, 'win32', 'h').replace(/\\/g, '/')).toBe(
      'C:/L/hq-lab/claude-account.txt',
    );
    expect(defaultAccountStatePath({}, 'linux', '/home/u').replace(/\\/g, '/')).toBe(
      '/home/u/.hq-lab/claude-account.txt',
    );
    expect(existsSync(dir)).toBe(true);
  });
});
