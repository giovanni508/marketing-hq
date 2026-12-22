import { mcpToolPolicies } from '@hq/connectors';
import {
  AgentLauncher,
  type AgentManifest,
  FakeExecutor,
  type LoadedAgent,
  Runner,
  RunnerRefusal,
  renderHqOutput,
  Scheduler,
} from '@hq/core';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { CLIENT, createWorld, DEVICE, errorOf, switchOnSchedule, U, type World, WS } from './world.ts';

/**
 * Di chi è la casella Gmail (decisione 130): i job che richiedono Gmail vanno ai computer della proprietaria indicata
 * dal Capo, e una run legge Gmail solo su quel computer. Si prova con una variante di Clark Kent che richiede Gmail.
 */
let w: World;
beforeAll(async () => {
  w = await createWorld();
  await switchOnSchedule(w);
  await w.capo.clients.setAgentEnabled(CLIENT, 'clark-kent', true);
});
afterAll(async () => {
  await w.close();
});
beforeEach(async () => {
  await w.root.db.pg.query(`delete from job_queue`);
  await w.capo.workspaces.updateSettings(WS, { mailboxOwnerUserId: null });
});

const AUTO = 'clark-kent.risposta-recensioni';
/** Clark con Gmail obbligatorio nell'automazione (come il triage di Nina), o facoltativo (come il briefing). */
const withGmail = (m: AgentManifest, mode: 'required' | 'optional'): AgentManifest =>
  m.id !== 'clark-kent'
    ? m
    : {
        ...m,
        requires:
          mode === 'required'
            ? { mcp: [...m.requires.mcp, 'gmail'], optionalMcp: m.requires.optionalMcp }
            : { mcp: m.requires.mcp, optionalMcp: [...m.requires.optionalMcp, 'gmail'] },
        automations: m.automations.map((a) =>
          a.id === AUTO && mode === 'required'
            ? { ...a, tools: [...a.tools, 'gmail'], scope: 'workspace' as const }
            : a,
        ),
      };
const agentsWith = (mode: 'required' | 'optional') => ({
  get: (slug: string): LoadedAgent | undefined => {
    const a = w.registry.get(slug);
    return a ? { ...a, manifest: withGmail(a.manifest, mode) } : undefined;
  },
});

describe('impostazione: proprietaria della casella', () => {
  it('la sceglie il Capo, tra i membri che operano: un Viewer o un estraneo no', async () => {
    const s = await w.capo.workspaces.updateSettings(WS, { mailboxOwnerUserId: U.socio });
    expect(s.mailboxOwnerUserId).toBe(U.socio);
    expect(await errorOf(w.capo.workspaces.updateSettings(WS, { mailboxOwnerUserId: U.ospite }))).toMatch(
      /proprietaria della casella/,
    );
    // l'Operatore non cambia le impostazioni del workspace (RLS: solo il Capo)
    await expect(
      w.operatore.workspaces.updateSettings(WS, { mailboxOwnerUserId: U.operatore }),
    ).rejects.toThrow();
    expect((await w.capo.workspaces.getSettings(WS)).mailboxOwnerUserId).toBe(U.socio);
  });
});

describe('coda: un job della casella lo prende solo un computer della proprietaria', () => {
  const sched = () =>
    new Scheduler({
      store: w.capo,
      manifests: () => w.registry.list().map((a) => withGmail(a.manifest, 'required')),
      now: () => new Date('2026-12-21T08:00:30.000Z'),
    });

  it('senza proprietaria lo scheduler non mette in coda nulla (mai a "qualunque computer con Gmail")', async () => {
    const r = await sched().tick(WS);
    expect(r.enqueued).toEqual([]);
    expect(r.skipped).toContainEqual({ automationId: AUTO, clientId: null, reason: 'no_mailbox_owner' });
  });

  it('con la proprietaria il job porta targetUserId: il computer di un altro con Gmail non lo prende', async () => {
    await w.capo.workspaces.updateSettings(WS, { mailboxOwnerUserId: U.socio });
    const r = await sched().tick(WS);
    expect(r.enqueued).toHaveLength(1);
    const job = await w.capo.jobs.get(r.enqueued[0]?.jobId as string);
    expect(job).toMatchObject({ targetUserId: U.socio, requiredCapabilities: ['claude', 'ghl', 'gmail'] });
    const caps = ['claude', 'ghl', 'gmail', 'google-drive', 'hq-memory'];
    // il PC del Capo ha Gmail ma non è della proprietaria
    expect(await w.capo.jobs.claim(DEVICE.pcUfficio, caps)).toBeNull();
    expect(await w.operatore.jobs.claim(DEVICE.operatore, caps)).toBeNull();
    const claimed = await w.manager.jobs.claim(DEVICE.socio, caps);
    expect(claimed?.id).toBe(job?.id);
  });

  it('un job non si indirizza a un Viewer', async () => {
    await expect(
      w.capo.jobs.enqueue({
        workspaceId: WS,
        kind: 'agent_run',
        source: 'manual',
        agentSlug: 'clark-kent',
        targetUserId: U.ospite,
      }),
    ).rejects.toThrow(/destinataria del job/);
  });
});

describe('lancio manuale', () => {
  const launcher = () => new AgentLauncher({ store: w.operatore, agents: agentsWith('required') });
  const req = { workspaceId: WS, agentSlug: 'clark-kent', clientId: null, automationId: AUTO };

  it('senza proprietaria il lancio è rifiutato con un messaggio chiaro', async () => {
    const err = await launcher()
      .launch(req, U.operatore)
      .catch((e) => e);
    expect(err).toBeInstanceOf(RunnerRefusal);
    expect(err.code).toBe('mailbox_owner_missing');
    expect(err.message).toMatch(/di chi è la casella/);
  });

  it('con la proprietaria che lancia, il job va ai suoi computer, anche se indica il computer di un altro', async () => {
    await w.capo.workspaces.updateSettings(WS, { mailboxOwnerUserId: U.operatore });
    const r = await launcher().launch({ ...req, targetDeviceId: DEVICE.socio }, U.operatore);
    expect(r.job).toMatchObject({ targetUserId: U.operatore, targetDeviceId: null });
  });

  it("se la casella è di un'altra persona il lancio è rifiutato subito (la run sarebbe a nome di chi lancia)", async () => {
    await w.capo.workspaces.updateSettings(WS, { mailboxOwnerUserId: U.socio });
    const err = await launcher()
      .launch(req, U.operatore)
      .catch((e) => e);
    expect(err).toBeInstanceOf(RunnerRefusal);
    expect(err.code).toBe('mailbox_owner_missing');
    expect(err.message).toMatch(/solo la proprietaria/);
  });
});

describe('run: Gmail solo sul computer della proprietaria', () => {
  const out = renderHqOutput({
    schema: 'hq-output/1',
    agent: 'clark-kent',
    automationId: null,
    status: 'nothing_to_do',
    summary: 'Niente da fare',
  });
  const runner = (mode: 'required' | 'optional', ex: FakeExecutor) =>
    new Runner({
      store: w.operatore,
      executor: ex,
      drive: w.drive,
      bus: w.bus,
      agents: agentsWith(mode),
      mcpTools: mcpToolPolicies(),
    });
  const launch = (r: Runner, deviceUserId: string) =>
    r.launch({
      workspaceId: WS,
      agentSlug: 'clark-kent',
      clientId: CLIENT,
      launchedBy: U.operatore,
      deviceId: DEVICE.operatore,
      deviceUserId,
    });
  const gmailTools = (t: readonly string[]) => t.filter((x) => /gmail/i.test(x));

  it('Gmail obbligatorio fuori dal computer della proprietaria: la run non parte (nessuna chiamata a Claude)', async () => {
    await w.capo.workspaces.updateSettings(WS, { mailboxOwnerUserId: U.socio });
    const ex = new FakeExecutor(() => out);
    const err = await launch(runner('required', ex), U.operatore).catch((e) => e);
    expect(err).toBeInstanceOf(RunnerRefusal);
    expect(err.code).toBe('mailbox_owner_missing');
    expect(ex.calls).toHaveLength(0);
  });

  it('Gmail facoltativo fuori dal computer della proprietaria: escluso dalla run, con una nota', async () => {
    await w.capo.workspaces.updateSettings(WS, { mailboxOwnerUserId: U.socio });
    const ex = new FakeExecutor(() => out);
    const r = await launch(runner('optional', ex), U.operatore);
    expect(r.outcome).toBe('delivered');
    expect(gmailTools(ex.calls[0]?.allowedTools ?? [])).toEqual([]);
  });

  it('sul computer della proprietaria le letture Gmail sono concesse e invio, bozze ed etichette negati', async () => {
    await w.capo.workspaces.updateSettings(WS, { mailboxOwnerUserId: U.operatore });
    const ex = new FakeExecutor(() => out);
    await launch(runner('optional', ex), U.operatore);
    const call = ex.calls[0];
    expect(call?.allowedTools).toEqual(
      expect.arrayContaining(['mcp__Gmail__search_threads', 'mcp__claude_ai_Gmail__search_threads']),
    );
    expect(call?.disallowedTools).toEqual(
      expect.arrayContaining([
        'mcp__claude_ai_Gmail__create_draft',
        'mcp__claude_ai_Gmail__send_message',
        'mcp__claude_ai_Gmail__label_thread',
      ]),
    );
    expect(gmailTools(call?.allowedTools ?? []).some((t) => /send|draft_|create|label_/.test(t))).toBe(false);
  });
});
