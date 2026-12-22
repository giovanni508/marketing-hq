import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { AgentRegistry, CLAUDE_CODE_CAPABILITY, DEMO_USER_IDS, FakeExecutor, WORKSPACE_IDS } from '@hq/core';
import { createClaudeCodeRepository } from '@hq/db';
import { PgGateway, PgliteDataStore } from '@hq/db/pglite';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createClaudeCodeBridge } from '../src/claude-code/bridge.ts';
import { bridgeFiles } from '../src/claude-code/files.ts';
import { claudeCodeFactory, OPENED_MESSAGE } from '../src/claude-code/handler.ts';
import { Computer, type ComputerRuntime } from '../src/computer/index.ts';

/**
 * «Passa a Claude Code»: il computer intero e il servizio del ponte sul database vero (PGlite, migrazioni e RLS), con la
 * finestra finta, cartelle temporanee e l'hook vero della light.
 */
const U = DEMO_USER_IDS;
const WS = WORKSPACE_IDS.salesProcess;
const ROOT = fileURLToPath(new URL('../../..', import.meta.url));
const TEMPLATE = join(ROOT, 'hq-light');

let root: PgliteDataStore;
// biome-ignore lint/suspicious/noExplicitAny: l'hook generato è JavaScript senza tipi
let ponte: any;
const dirs: string[] = [];
const temp = () => {
  const d = mkdtempSync(join(tmpdir(), 'hq-cc-'));
  dirs.push(d);
  return d;
};

beforeAll(async () => {
  root = await PgliteDataStore.create();
  const registry = new AgentRegistry({ store: root.asUser(U.giovanni), agentsDir: join(ROOT, 'agents') });
  registry.load();
  await registry.sync(WS);
  ponte = await import(pathToFileURL(join(TEMPLATE, '.claude/hooks/ponte.mjs')).href);
});
afterAll(async () => {
  await root.close();
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});
beforeEach(async () => {
  await root.db.pg.query('delete from public.claude_code_sessions');
  await root.db.pg.query('delete from public.job_queue');
  await root.db.pg.query('delete from public.devices');
});

const repo = () => createClaudeCodeRepository(new PgGateway(root.db, U.giovanni));

/** Il computer di Giovanni acceso, con la sessione aperta e il ponte acceso. */
async function opened() {
  const [device] = (
    await root.db.pg.query<{ id: string }>(
      `insert into public.devices (workspace_id, user_id, machine_id, name, platform, capabilities, last_seen_at)
       values ($1, $2, 'pc', 'pc', 'windows', $3, now()) returning id`,
      [WS, U.giovanni, ['claude', CLAUDE_CODE_CAPABILITY]],
    )
  ).rows;
  const r = repo();
  const session = await r.start(WS, null);
  await r.report(session.id, { phase: 'aperta' });
  const base = temp();
  const folder = temp();
  const dir = join(base, WS);
  const files = bridgeFiles(dir);
  files.turnOn({ sessionId: session.id, folder });
  const env = { HQ_CLAUDE_CODE_DIR: base, CLAUDE_PROJECT_DIR: folder };
  const hook = (nome: string, extra: Record<string, unknown> = {}, agent = 'kai') =>
    ponte.inoltra(
      {
        session_id: `aaaaaaaa-${agent}`.replace(/[^a-f0-9-]/g, '0'),
        hook_event_name: nome,
        agent_type: agent,
        ...extra,
      },
      env,
    );
  const stopped: string[] = [];
  const clock = { t: Date.parse('2026-12-22T10:00:00Z') };
  const bridge = (over: Partial<Parameters<typeof createClaudeCodeBridge>[0]> = {}) =>
    createClaudeCodeBridge({
      repo: repo(),
      agency: { workspaceId: WS, workspaceName: 'SP', deviceId: device?.id as string, role: 'capo' },
      dir,
      folder: async () => folder,
      stopSession: async (id) => {
        stopped.push(id);
      },
      now: () => new Date(clock.t),
      ...over,
    });
  const events = () => r.listEvents(session.id);
  const row = async () => (await r.get(session.id)) as NonNullable<Awaited<ReturnType<typeof r.get>>>;
  const stateOf = async (slug: string) => (await row()).agents.find((a) => a.slug === slug)?.state;
  return { session, dir, files, hook, bridge, events, row, stateOf, stopped, clock, deviceId: device?.id };
}

describe('ponte', () => {
  it('manda gli eventi, oscura i segreti, aggiorna gli stati e cancella i file', async () => {
    const t = await opened();
    const chiave = `sk-${'Ab9'.repeat(12)}`;
    t.hook('SessionStart', { source: 'startup' });
    t.hook('UserPromptSubmit', { prompt: `usa ${chiave}` });
    t.hook('PreToolUse', { tool_name: 'Read', tool_input: { file_path: 'x' } });
    expect(await t.bridge().sweep()).toMatchObject({ sent: 3, closed: false });
    const events = await t.events();
    expect(events.map((e) => [e.seq, e.kind])).toEqual([
      [0, 'stato'],
      [1, 'persona'],
      [2, 'attivita'],
    ]);
    expect(events[1]?.text).toBe('usa [nascosto]');
    expect(t.files.events(t.session.id)).toEqual([]);
    const kai = events[1]?.agentSlug as string;
    expect(await t.stateOf(kai)).toBe('al_lavoro');
    t.hook('Stop', { last_assistant_message: 'fatto' });
    await t.bridge().sweep();
    expect(await t.stateOf(kai)).toBe('pronto');
    expect((await t.events()).at(-1)).toMatchObject({ seq: 3, kind: 'agente', text: 'fatto' });
  });

  it('senza rete i file restano; dopo un riavvio si rimandano con lo stesso numero, senza doppioni', async () => {
    const t = await opened();
    t.hook('UserPromptSubmit', { prompt: 'uno' });
    const real = repo();
    // il database riceve il lotto ma la risposta si perde
    const flaky = {
      get: real.get,
      report: real.report,
      lastSeq: real.lastSeq,
      listOpenOnDevice: real.listOpenOnDevice,
      appendEvents: async (...a: Parameters<typeof real.appendEvents>) => {
        await real.appendEvents(...a);
        throw new Error('rete assente');
      },
    };
    await expect(t.bridge({ repo: flaky }).sweep()).rejects.toThrow('rete assente');
    expect(t.files.events(t.session.id)).toHaveLength(1);
    t.hook('UserPromptSubmit', { prompt: 'due' });
    // l'orologio va indietro: si controlla e si manda lo stesso
    t.clock.t -= 3_600_000;
    await t.bridge().sweep();
    expect((await t.events()).map((e) => [e.seq, e.text])).toEqual([
      [0, 'uno'],
      [1, 'due'],
    ]);
    expect(t.files.events(t.session.id)).toEqual([]);
  });

  it('un file a metà o illeggibile non blocca gli altri', async () => {
    const t = await opened();
    const dir = join(t.dir, 'eventi', t.session.id);
    writeFileSync(join(dir, '000000000000001-a.json'), '{"v":1,');
    writeFileSync(join(dir, '000000000000002-a.json.tmp'), 'x');
    t.hook('UserPromptSubmit', { prompt: 'ciao' });
    expect(await t.bridge().sweep()).toMatchObject({ sent: 1 });
    expect(readdirSync(dir)).toEqual(['000000000000002-a.json.tmp']);
  });

  it('chiusa dalla web: spegne il ponte e ferma solo le sessioni avviate dallo script', async () => {
    const t = await opened();
    mkdirSync(join(t.dir, 'avviate'));
    writeFileSync(join(t.dir, 'avviate', 'c971e91d'), '');
    writeFileSync(join(t.dir, 'avviate', 'non-un-id'), '');
    const bridge = t.bridge();
    await bridge.sweep();
    expect(t.stopped).toEqual([]);
    await repo().close(t.session.id);
    // senza eventi si guarda ogni 3 secondi
    t.clock.t += 1000;
    expect(await bridge.sweep()).toMatchObject({ closed: false });
    t.clock.t += 3000;
    expect(await bridge.sweep()).toMatchObject({ closed: true });
    expect(t.stopped).toEqual(['c971e91d']);
    expect(t.files.read()).toBeNull();
    expect(t.hook('UserPromptSubmit', { prompt: 'dopo' })).toBeNull();
    expect(await t.events()).toEqual([]);
  });

  it('dopo un riavvio riaccende il ponte di una sessione ancora aperta, con la cartella calcolata qui', async () => {
    const t = await opened();
    t.files.turnOff();
    await t.bridge().sweep();
    expect(t.files.read()?.sessionId).toBe(t.session.id);
  });
});

describe('computer intero', () => {
  async function until<T>(fn: () => Promise<T | false | undefined | null>): Promise<T> {
    const t0 = Date.now();
    for (;;) {
      const v = await fn();
      if (v) return v;
      if (Date.now() - t0 > 20_000) throw new Error('attesa scaduta');
      await new Promise((r) => setTimeout(r, 40));
    }
  }

  function computer(o: { claudeCode: boolean; template?: string; open?: (folder: string) => Promise<void> }) {
    const base = temp();
    const home = temp();
    const opened: string[] = [];
    const c = new Computer({
      store: root.asUser(U.giovanni),
      userId: U.giovanni,
      machine: { machineId: 'm-cc', name: 'PC', platform: 'windows', appVersion: '0.0.1' },
      enabledAgencies: () => [WS],
      createRuntime: (): ComputerRuntime => ({
        handlers: () => ({}),
        extraCapabilities: async () => [],
        executor: new FakeExecutor(() => ''),
      }),
      handlerFactories: [
        claudeCodeFactory({
          repo,
          template: o.template ?? TEMPLATE,
          baseDir: base,
          folderFor: (slug) => join(home, slug),
          open:
            o.open ??
            (async (folder) => {
              opened.push(folder);
            }),
        }),
      ],
      ...(o.claudeCode
        ? {
            claudeCode: {
              bridge: (agency) =>
                createClaudeCodeBridge({
                  repo: repo(),
                  agency,
                  dir: join(base, agency.workspaceId),
                  folder: async () => home,
                  stopSession: async () => {},
                  everyMs: 50,
                  checkEveryMs: 50,
                }),
            },
          }
        : {}),
      healthDeps: () => ({
        mcpList: async () => '',
        claudeStatus: async () => ({ installed: true, loggedIn: true }),
        driveAuth: async () => 'missing',
        supabasePing: async () => ({ ok: true, latencyMs: 1 }),
      }),
      pollEveryMs: 50,
      heartbeatEveryMs: 60_000,
      deviceTouchEveryMs: 60_000,
    });
    return { c, base, opened };
  }
  const caps = async () =>
    (await root.db.pg.query<{ capabilities: string[] }>('select capabilities from public.devices')).rows[0]
      ?.capabilities ?? [];

  it('dichiara `claude-code`, apre la finestra, inoltra gli eventi e poi la chiusura', async () => {
    const t = computer({ claudeCode: true });
    await t.c.start();
    try {
      expect(await caps()).toEqual(expect.arrayContaining(['claude', CLAUDE_CODE_CAPABILITY]));
      const s = await repo().start(WS, null);
      const open = await until(async () => {
        const row = await repo().get(s.id);
        return row?.phase === 'aperta' ? row : null;
      });
      expect(open.message).toBe(OPENED_MESSAGE);
      expect(t.opened).toEqual([open.folder]);
      expect(readFileSync(join(open.folder as string, 'CLAUDE.md'), 'utf8')).toContain('Sessioni separate');
      // l'hook della cartella preparata scrive, il servizio inoltra
      ponte.inoltra(
        {
          session_id: 'abcdef12-0000',
          hook_event_name: 'UserPromptSubmit',
          agent_type: 'zeno',
          prompt: 'ciao',
        },
        { HQ_CLAUDE_CODE_DIR: t.base, CLAUDE_PROJECT_DIR: open.folder },
      );
      const events = await until(async () => {
        const e = await repo().listEvents(s.id);
        return e.length > 0 ? e : null;
      });
      expect(events[0]).toMatchObject({ kind: 'persona', agentSlug: 'nick-fury', text: 'ciao' });
      await repo().close(s.id);
      await until(async () => bridgeFiles(join(t.base, WS)).read() === null);
    } finally {
      t.c.stop();
    }
  });

  it('un computer senza la finestra (non Windows) non dichiara la capacità', async () => {
    const t = computer({ claudeCode: false });
    await t.c.start();
    try {
      expect(await caps()).toContain('claude');
      expect(await caps()).not.toContain(CLAUDE_CODE_CAPABILITY);
    } finally {
      t.c.stop();
    }
  });

  it.each([
    ['senza la versione light', { template: join(ROOT, 'non-esiste') }, /versione light non c’è/],
    [
      'se la finestra non si apre',
      {
        open: async () => {
          throw new Error('accesso negato');
        },
      },
      /accesso negato/,
    ],
  ])('%s: errore chiaro sulla sessione, ponte spento', async (_n, over, message) => {
    const t = computer({ claudeCode: true, ...over });
    await t.c.start();
    try {
      const s = await repo().start(WS, null);
      const row = await until(async () => {
        const r = await repo().get(s.id);
        return r?.phase === 'errore' ? r : null;
      });
      expect(row.message).toMatch(message);
      expect(bridgeFiles(join(t.base, WS)).read()).toBeNull();
    } finally {
      t.c.stop();
    }
  });

  it('riapertura fallita: la sessione resta aperta, con il motivo', async () => {
    let calls = 0;
    const t = computer({
      claudeCode: true,
      open: async () => {
        if (calls++ > 0) throw new Error('accesso negato');
      },
    });
    await t.c.start();
    try {
      const s = await repo().start(WS, null);
      await until(async () => (await repo().get(s.id))?.phase === 'aperta');
      await until(async () => {
        const [j] = (
          await root.db.pg.query<{ n: number }>(
            `select count(*)::int as n from public.job_queue where status in ('queued', 'claimed', 'running')`,
          )
        ).rows;
        return j?.n === 0;
      });
      await repo().start(WS, null);
      const row = await until(async () => {
        const r = await repo().get(s.id);
        return r?.message?.includes('accesso negato') ? r : null;
      });
      expect(row.phase).toBe('aperta');
      expect(bridgeFiles(join(t.base, WS)).read()?.sessionId).toBe(s.id);
    } finally {
      t.c.stop();
    }
  });
});
