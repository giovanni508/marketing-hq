import { DEMO_USER_IDS, FakeExecutor, WORKSPACE_IDS } from '@hq/core';
import { PgliteDataStore } from '@hq/db/pglite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  Computer,
  createComputerSupabaseClient,
  googleOauthFromEnv,
  openSystemUrl,
  repositoryPaths,
} from '../src/computer/index.ts';

let root: PgliteDataStore;
beforeAll(async () => {
  root = await PgliteDataStore.create();
});
afterAll(async () => {
  await root.close();
});

describe('computer: parti riusabili dall app desktop', () => {
  it('onHeartbeat scatta a ogni battito riuscito, per agenzia', async () => {
    const beats: Array<{ workspaceId: string; at: Date }> = [];
    const at = new Date('2026-01-01T10:00:00Z');
    const computer = new Computer({
      store: root.asUser(DEMO_USER_IDS.giovanni),
      userId: DEMO_USER_IDS.giovanni,
      machine: { machineId: 'm-hb', name: 'PC', platform: 'windows', appVersion: '0' },
      enabledAgencies: () => [WORKSPACE_IDS.salesProcess],
      createRuntime: () => ({
        handlers: () => ({}),
        extraCapabilities: async () => [],
        executor: new FakeExecutor(),
      }),
      pollEveryMs: 60_000,
      now: () => at,
      onHeartbeat: (b) => beats.push(b),
    });
    await computer.start({ startWorkers: true });
    computer.stop();
    expect(beats).toEqual([{ workspaceId: WORKSPACE_IDS.salesProcess, at }]);
  });

  it('il client OAuth Google si legge dalle variabili solo se id e segreto ci sono entrambi', () => {
    expect(googleOauthFromEnv({})).toBeNull();
    expect(googleOauthFromEnv({ HQ_GOOGLE_OAUTH_CLIENT_ID: 'a' })).toBeNull();
    expect(
      googleOauthFromEnv({ HQ_GOOGLE_OAUTH_CLIENT_ID: 'a', HQ_GOOGLE_OAUTH_CLIENT_SECRET: 'b' }),
    ).toEqual({
      clientId: 'a',
      clientSecret: 'b',
    });
  });

  it('il client Supabase del computer rifiuta la chiave service role', () => {
    expect(() =>
      createComputerSupabaseClient({ url: 'https://x.supabase.co', anonKey: 'sb_secret_abc' }),
    ).toThrow(/service role/);
  });

  it('le cartelle del repository sono agents, playbooks e .claude/skills', () => {
    const p = repositoryPaths('/r');
    expect(p.agentsDir.replace(/\\/g, '/')).toBe('/r/agents');
    expect(p.playbooksDir.replace(/\\/g, '/')).toBe('/r/playbooks');
    expect(p.projectSkillsDir.replace(/\\/g, '/')).toBe('/r/.claude/skills');
  });

  it('openSystemUrl non apre nulla che non sia http(s)', async () => {
    await expect(openSystemUrl('file:///c:/windows/system32/calc.exe')).resolves.toBeUndefined();
    await expect(openSystemUrl('javascript:alert(1)')).resolves.toBeUndefined();
  });
});
