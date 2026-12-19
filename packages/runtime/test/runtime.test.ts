import { fileURLToPath } from 'node:url';
import {
  AgentRegistry,
  chatChannelKey,
  DEMO_USER_IDS,
  FakeExecutor,
  MemoryDriveClient,
  PILOT_CLIENT_ID,
  WORKSPACE_IDS,
} from '@hq/core';
import { devices } from '@hq/core/fixtures';
import { PgliteDataStore } from '@hq/db/pglite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  ClaudeVersionError,
  claudeVersionCheck,
  compareVersions,
  createLocalRuntime,
  MIN_CLAUDE_VERSION,
} from '../src/index.ts';

const AGENTS_DIR = fileURLToPath(new URL('../../core/test/fixtures/agents', import.meta.url));
const MCP_LIST = `Checking MCP server health…

claude.ai Higgsfield: https://mcp.higgsfield.ai/mcp - ✔ Connected
claude.ai CRM: https://services.leadconnectorhq.com/mcp/ - ✔ Connected
`;

/** `claude` finto: versione e `mcp list` configurabili, conta le chiamate. */
function fakeCli(version: string) {
  const calls: string[][] = [];
  const exec = async (_file: string, args: string[]) => {
    calls.push(args);
    if (args[0] === '--version') return { stdout: `${version} (Claude Code)\n`, stderr: '' };
    if (args[0] === 'mcp') return { stdout: MCP_LIST, stderr: '' };
    throw new Error(`comando inatteso: ${args.join(' ')}`);
  };
  return { exec, calls };
}

describe('versione minima di Claude Code', () => {
  it('confronta le versioni numericamente', () => {
    expect(compareVersions('2.1.332', MIN_CLAUDE_VERSION)).toBe(1);
    expect(compareVersions('2.1.295', MIN_CLAUDE_VERSION)).toBe(0);
    expect(compareVersions('2.1.99', MIN_CLAUDE_VERSION)).toBe(-1);
    expect(compareVersions('2.0.400', MIN_CLAUDE_VERSION)).toBe(-1);
    expect(compareVersions('10.0.0', MIN_CLAUDE_VERSION)).toBe(1);
  });

  it('versione vecchia, assente o illeggibile: errore chiaro; versione buona: passa (con cache)', async () => {
    const old = await claudeVersionCheck({ exec: fakeCli('2.1.290').exec })().catch((e) => e);
    expect(old).toBeInstanceOf(ClaudeVersionError);
    expect(old.kind).toBe('too_old');
    expect(old.message).toMatch(/2\.1\.290 è troppo vecchio.*almeno la 2\.1\.295.*claude update/);
    const missing = await claudeVersionCheck({
      exec: async () => {
        throw Object.assign(new Error('spawn claude ENOENT'), { code: 'ENOENT' });
      },
    })().catch((e) => e);
    expect(missing.kind).toBe('not_installed');
    const weird = await claudeVersionCheck({ exec: async () => ({ stdout: 'boh', stderr: '' }) })().catch(
      (e) => e,
    );
    expect(weird.kind).toBe('unreadable');
    const ok = fakeCli('2.1.332');
    const check = claudeVersionCheck({ exec: ok.exec });
    expect(await check()).toBe('2.1.332');
    await check();
    expect(ok.calls.filter((c) => c[0] === '--version')).toHaveLength(1);
  });
});

describe('createLocalRuntime', () => {
  let root: PgliteDataStore;
  let operatore: PgliteDataStore;
  let registry: AgentRegistry;
  beforeAll(async () => {
    root = await PgliteDataStore.create();
    const capo = root.asUser(DEMO_USER_IDS.giovanni);
    registry = new AgentRegistry({ store: capo, agentsDir: AGENTS_DIR });
    await registry.sync(WORKSPACE_IDS.salesProcess);
    await capo.clients.setAgentEnabled(PILOT_CLIENT_ID, 'clark-kent', true);
    operatore = root.asUser(DEMO_USER_IDS.operatore);
  });
  afterAll(async () => {
    await root.close();
  });

  const build = (cli: ReturnType<typeof fakeCli>) => {
    const executor = new FakeExecutor({ responder: () => 'Risposta simulata' });
    const rt = createLocalRuntime({
      store: operatore,
      drive: new MemoryDriveClient(),
      agents: registry,
      executor,
      exec: cli.exec,
      // la pulizia all'avvio ha il suo test con una cartella di prova: qui non si tocca %TEMP%
      cleanupTempDirs: false,
    });
    return { rt, executor };
  };
  const launch = (rt: ReturnType<typeof build>['rt']) =>
    rt.runner.launch({
      workspaceId: WORKSPACE_IDS.salesProcess,
      agentSlug: 'clark-kent',
      clientId: PILOT_CLIENT_ID,
      automationId: null,
      launchedBy: DEMO_USER_IDS.operatore,
      deviceId: devices.find((d) => d.userId === DEMO_USER_IDS.operatore)!.id,
    });

  it('con Claude Code troppo vecchio la run non parte: nessuna chiamata, nessuna run creata', async () => {
    const { rt, executor } = build(fakeCli('2.1.200'));
    const err = await launch(rt).catch((e) => e);
    expect(err).toBeInstanceOf(ClaudeVersionError);
    expect(err.message).toMatch(/troppo vecchio/);
    expect(executor.calls).toHaveLength(0);
    const runs = await operatore.runs.list(WORKSPACE_IDS.salesProcess, { limit: 50 }).catch(() => []);
    expect(runs).toHaveLength(0);
  });

  it('con la versione giusta usa i nomi reali di `claude mcp list` nei divieti e la regola di spesa unica', async () => {
    const cli = fakeCli('2.1.332');
    const { rt, executor } = build(cli);
    expect(await rt.checkClaude()).toBe('2.1.332');
    const r = await launch(rt);
    expect(['delivered', 'quality_failed', 'failed']).toContain(r.outcome);
    // `claude mcp list` letto una volta: i server reali entrano nei divieti (Higgsfield serve anche gli strumenti Meta)
    expect(cli.calls.filter((c) => c[0] === 'mcp')).toHaveLength(1);
    const call = executor.calls[0];
    expect(call?.disallowedTools).toEqual(
      expect.arrayContaining(['mcp__claude_ai_Higgsfield__generate_video']),
    );
    expect(rt.handlers()).toHaveProperty('agent_run');
    expect(rt.handlers()).not.toHaveProperty('publish');
    // chat della squadra: il narratore è collegato al bus e racconta la run nel canale del cliente
    const chat = await rt.chat.list(WORKSPACE_IDS.salesProcess, chatChannelKey(PILOT_CLIENT_ID));
    expect(chat.find((m) => m.runId === r.run.id && m.dedupeKey === `run:${r.run.id}:started`)).toMatchObject(
      {
        authorName: 'Nilo',
        kind: 'status',
      },
    );
    rt.detachChatNarrator();
  });

  it('risposte tra agenti collegate: un handoff di Nilo a Kai pubblicato da qui riceve una risposta, senza strumenti', async () => {
    await root.asUser(DEMO_USER_IDS.giovanni).clients.setAgentEnabled(PILOT_CLIENT_ID, 'tony-stark', true);
    const executor = new FakeExecutor({
      responder: (req) =>
        req.meta.purpose === 'chat-reply'
          ? '{"kind":"question","text":"Ci sto! Per quale fascia oraria vuoi l\u2019annuncio?"}'
          : 'Risposta simulata',
    });
    const rt = createLocalRuntime({
      store: operatore,
      drive: new MemoryDriveClient(),
      agents: registry,
      executor,
      exec: fakeCli('2.1.332').exec,
      chatNarrator: false,
    });
    const out = await rt.chat.postAgent({
      workspaceId: WORKSPACE_IDS.salesProcess,
      clientId: PILOT_CLIENT_ID,
      agentSlug: 'clark-kent',
      kind: 'handoff',
      text: '@Kai i clienti chiedono corsi al mattino: un annuncio?',
      dedupeKey: 'test:runtime:handoff',
    });
    expect(out.status).toBe('posted');
    await rt.chatReplier.idle();
    const list = await rt.chat.list(WORKSPACE_IDS.salesProcess, chatChannelKey(PILOT_CLIENT_ID));
    const reply = list.find((m) => out.status === 'posted' && m.replyTo === out.message.id);
    expect(reply).toMatchObject({ authorName: 'Kai', kind: 'question' });
    const call = executor.calls.find((c) => c.meta.purpose === 'chat-reply');
    expect(call).toMatchObject({ model: 'haiku', allowedTools: [], noTools: true });
    rt.detachChatReplies();
  });

  it('espone il listino per ricalcolare il costo delle bozze di spesa (sconosciuto se il modello non è nel listino)', () => {
    const { rt } = build(fakeCli('2.1.332'));
    const known = rt.spendPricer({
      service: 'muapi',
      model: 'flux-kontext-pro-t2i',
      kind: 'image',
      count: 2,
    });
    expect(known.eur).toBeCloseTo(2 * 0.03 * 0.95, 4);
    expect(rt.spendPricer({ service: 'muapi', model: 'boh', kind: 'image', count: 1 }).eur).toBeNull();
  });
});
