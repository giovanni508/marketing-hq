import { spawnSync } from 'node:child_process';
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { AgentRegistry, CLAUDE_CODE_CAPABILITY, DEMO_USER_IDS, FakeExecutor, WORKSPACE_IDS } from '@hq/core';
import { createClaudeCodeRepository, HqStoreError } from '@hq/db';
import { PgGateway, PgliteDataStore } from '@hq/db/pglite';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createClaudeCodeBridge } from '../src/claude-code/bridge.ts';
import { type ListedSession, RESTING_MESSAGE } from '../src/claude-code/events.ts';
import { bridgeFiles } from '../src/claude-code/files.ts';
import { claudeCodeFactory, OPENED_MESSAGE, readableError } from '../src/claude-code/handler.ts';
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
  files.turnOn({ sessionId: session.id, folder, userId: U.giovanni });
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
  const logs: string[] = [];
  const agency = {
    workspaceId: WS,
    workspaceName: 'SP',
    deviceId: device?.id as string,
    role: 'capo' as const,
  };
  const bridge = (over: Partial<Parameters<typeof createClaudeCodeBridge>[0]> = {}) =>
    createClaudeCodeBridge({
      repo: repo(),
      agency,
      userId: U.giovanni,
      dir,
      folder: async () => folder,
      stopSession: async (id) => {
        stopped.push(id);
      },
      now: () => new Date(clock.t),
      onLog: (l) => logs.push(l),
      ...over,
    });
  /** Annota sessioni aperte dallo script (id → agente). */
  const annota = (...ids: string[]) => {
    mkdirSync(join(dir, 'avviate'), { recursive: true });
    for (const id of ids) writeFileSync(join(dir, 'avviate', id), 'kai');
  };
  const events = () => r.listEvents(session.id);
  const row = async () => (await r.get(session.id)) as NonNullable<Awaited<ReturnType<typeof r.get>>>;
  const stateOf = async (slug: string) => (await row()).agents.find((a) => a.slug === slug)?.state;
  return { session, dir, files, hook, bridge, agency, annota, events, row, stateOf, stopped, clock, logs };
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

  it('con HQ Lab acceso due volte manda un servizio solo; se si ferma o si blocca subentra l’altro', async () => {
    const t = await opened();
    const altro = (pid: number, at = t.clock.t) =>
      writeFileSync(join(t.dir, 'servizio.json'), JSON.stringify({ pid, at }));
    const bridge = t.bridge();
    t.hook('UserPromptSubmit', { prompt: 'uno' });
    // il processo che ha lanciato i test: vivo, e non è questo
    altro(process.ppid);
    expect(await bridge.sweep()).toEqual({ sent: 0, closed: false });
    await bridge.sweep();
    expect(t.logs.filter((l) => /acceso due volte/.test(l))).toHaveLength(1);
    expect(t.files.events(t.session.id)).toHaveLength(1);
    // vivo ma fermo da troppo tempo
    altro(process.ppid, t.clock.t - 151_000);
    expect(await bridge.sweep()).toMatchObject({ sent: 1 });
    // morto: Riavvia dall'icona non fa aspettare nessuno
    t.hook('UserPromptSubmit', { prompt: 'due' });
    altro(spawnSync(process.execPath, ['-e', '0']).pid);
    expect(await bridge.sweep()).toMatchObject({ sent: 1 });
    expect((await t.events()).map((e) => e.text)).toEqual(['uno', 'due']);
    // la presa si rinnova solo ogni tanto: niente scritture a ogni giro
    const presa = () => readFileSync(join(t.dir, 'servizio.json'), 'utf8');
    const prima = presa();
    t.clock.t += 40_000;
    await bridge.sweep();
    expect(presa()).toBe(prima);
    t.clock.t += 20_000;
    await bridge.sweep();
    expect(presa()).not.toBe(prima);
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

  it('dopo lo spegnimento del computer gli agenti non restano «al lavoro»: si dice una volta, poi riprendono', async () => {
    const t = await opened();
    t.annota('aaaa1111');
    t.clock.t = Date.now();
    t.hook('SessionStart', { source: 'startup' });
    await t.bridge().sweep();
    const kai = (await t.events())[0]?.agentSlug as string;
    // il computer si spegne mentre lavora: l'ultimo evento è ancora sul disco, e nessun hook dice che si è fermato
    t.hook('UserPromptSubmit', { prompt: 'prepara il piano' });
    t.clock.t = Date.now() + 1000;
    let elenco: ListedSession[] = [
      { id: 'aaaa1111', sessionId: 'x', state: 'failed', status: undefined, alive: false },
      { id: undefined, sessionId: 'altra-della-persona', state: undefined, status: 'busy', alive: true },
    ];
    let letture = 0;
    const listSessions = async () => {
      letture++;
      return elenco;
    };
    const riavviato = t.bridge({ listSessions });
    await riavviato.sweep();
    await riavviato.sweep();
    expect(letture).toBe(1);
    expect(await t.stateOf(kai)).toBe('chiuso');
    expect((await t.events()).map((e) => e.text)).toEqual([
      'Sessione aperta',
      'prepara il piano',
      RESTING_MESSAGE,
    ]);
    expect((await t.events()).at(-1)).toMatchObject({ agentSlug: null, kind: 'stato' });
    // acceso e spento di nuovo senza usarli: non si ripete
    await t.bridge({ listSessions }).sweep();
    expect(await t.events()).toHaveLength(3);
    // la persona riapre la finestra e scrive; il servizio riparte mentre l'agente lavora
    t.hook('SessionStart', { source: 'resume' });
    t.hook('UserPromptSubmit', { prompt: 'continua' });
    t.clock.t = Date.now() + 1000;
    elenco = [{ id: 'aaaa1111', sessionId: 'x', state: 'working', status: 'busy', alive: true }];
    await t.bridge({ listSessions }).sweep();
    expect(await t.stateOf(kai)).toBe('al_lavoro');
    expect(await t.events()).toHaveLength(4);
  });

  it('se l’elenco di Claude Code non si legge restano gli stati di prima; senza sessioni non si chiede niente', async () => {
    const t = await opened();
    let letture = 0;
    const listSessions = async () => {
      letture++;
      throw new Error('non riesco a leggere le sessioni di Claude Code');
    };
    await t.bridge({ listSessions }).sweep();
    expect(letture).toBe(0);
    t.hook('UserPromptSubmit', { prompt: 'ciao' });
    await t.bridge().sweep();
    const kai = (await t.events())[0]?.agentSlug as string;
    const b = t.bridge({ listSessions });
    await b.sweep();
    await b.sweep();
    expect(letture).toBe(1);
    expect(t.logs.filter((l) => l.includes('non riallineati'))).toHaveLength(1);
    expect(await t.stateOf(kai)).toBe('al_lavoro');
    // un'altra persona ha aperto la sessione: qui non si guarda niente
    t.files.turnOn({ sessionId: t.session.id, folder: 'x', userId: U.socio });
    await t.bridge({ listSessions }).sweep();
    expect(letture).toBe(1);
  });

  it('un testo che il database rifiuterebbe non blocca la coda: passa ripulito', async () => {
    const t = await opened();
    // incollato da un terminale: carattere zero, colori; e una risposta tagliata proprio dentro un’emoji
    t.hook('UserPromptSubmit', { prompt: 'prima\u0000 \u001b[31mrosso\u001b[0m \ud83d fine' });
    t.hook('Stop', { last_assistant_message: '\u{1f600}'.repeat(4001) });
    t.hook('UserPromptSubmit', { prompt: 'dopo' });
    expect(await t.bridge().sweep()).toMatchObject({ sent: 3 });
    const testi = (await t.events()).map((e) => e.text);
    expect(testi[0]).toBe('prima rosso \ufffd fine');
    expect(testi[1]?.length).toBeLessThanOrEqual(8000);
    expect(testi[2]).toBe('dopo');
  });

  it('se il database rifiuta comunque un evento, si scarta solo quello', async () => {
    const t = await opened();
    for (const prompt of ['uno', 'velenoso', 'due']) t.hook('UserPromptSubmit', { prompt });
    const real = repo();
    const schizzinoso = {
      ...real,
      appendEvents: async (...a: Parameters<typeof real.appendEvents>) => {
        if (a[1].some((e) => e.text === 'velenoso')) throw new HqStoreError('unsupported Unicode', '22P05');
        return real.appendEvents(...a);
      },
    };
    await t.bridge({ repo: schizzinoso }).sweep();
    expect((await t.events()).map((e) => e.text)).toEqual(['uno', 'due']);
    expect(t.files.events(t.session.id)).toEqual([]);
    expect(t.logs.join()).toContain('scartato');
  });

  it('un evento scritto per intero ma mai rinominato si recupera; un pezzo vecchio si butta', async () => {
    const t = await opened();
    const dir = join(t.dir, 'eventi', t.session.id);
    const vecchio = new Date(Date.now() - 60_000);
    const metti = (nome: string, testo: string) => {
      writeFileSync(join(dir, nome), testo);
      utimesSync(join(dir, nome), vecchio, vecchio);
    };
    const voce = {
      v: 1,
      at: '2026-12-22T10:00:00.000Z',
      evento: 'UserPromptSubmit',
      claude: 'x',
      agente: 'kai',
    };
    metti('000000000000001-a.tmp', JSON.stringify({ ...voce, testo: 'recuperato' }));
    metti('000000000000002-a.tmp', '{"v":1,');
    expect(await t.bridge().sweep()).toMatchObject({ sent: 1 });
    expect((await t.events()).map((e) => e.text)).toEqual(['recuperato']);
    expect(readdirSync(dir)).toEqual([]);
  });

  it('un’altra persona entra in HQ Lab su questo computer: ponte sospeso, finestre aperte; poi riprende', async () => {
    const t = await opened();
    t.annota('c971e91d');
    t.hook('UserPromptSubmit', { prompt: 'privato' });
    const altra = createClaudeCodeRepository(new PgGateway(root.db, U.socio));
    const dopo = t.bridge({ repo: altra, userId: U.socio, agency: { ...t.agency, role: 'manager' } });
    expect(await dopo.sweep()).toEqual({ sent: 0, closed: false });
    expect(t.stopped).toEqual([]);
    expect(t.files.read()).toBeNull();
    expect(t.hook('UserPromptSubmit', { prompt: 'dopo' })).toBeNull();
    // riavviato con l'altra persona ancora dentro: non tocca comunque le finestre
    await t.bridge({ repo: altra, userId: U.socio }).sweep();
    expect(t.stopped).toEqual([]);
    // torna chi l'aveva aperta: il ponte si riaccende da solo
    await t.bridge().sweep();
    expect(t.files.read()?.sessionId).toBe(t.session.id);
    // sospesa di nuovo, e intanto chiusa dalla web: al ritorno si chiude la squadra
    await t.bridge({ repo: altra, userId: U.socio }).sweep();
    await repo().close(t.session.id);
    await t.bridge().sweep();
    expect(t.stopped).toEqual(['c971e91d']);
    expect(t.files.suspended()).toBeNull();
  });

  it('una sessione che per un momento non si legge (accesso che si rinnova) non chiude niente', async () => {
    const t = await opened();
    t.annota('c971e91d');
    const cieco = { ...repo(), get: async () => null };
    const bridge = t.bridge({ repo: cieco });
    for (let i = 0; i < 5; i++) {
      t.clock.t += 60_000;
      expect(await bridge.sweep()).toMatchObject({ closed: false });
    }
    expect(t.files.read()).not.toBeNull();
    // se resta così, il ponte si spegne ma le finestre della persona restano aperte
    t.clock.t += 10 * 60_000;
    await bridge.sweep();
    expect(t.files.read()).toBeNull();
    expect(t.stopped).toEqual([]);
  });

  it('con tutto fermo guarda sempre meno spesso il database, e torna svelto appena si scrive', async () => {
    const t = await opened();
    const real = repo();
    let letture = 0;
    const contato = {
      ...real,
      get: (id: string) => {
        letture++;
        return real.get(id);
      },
    };
    const bridge = t.bridge({ repo: contato });
    const perMinuti = async (n: number) => {
      const prima = letture;
      // il giro vero è di un secondo: qui di tre, come la lettura più fitta, per non far durare la prova un minuto
      for (let s = 0; s < n * 20; s++) {
        t.clock.t += 3000;
        await bridge.sweep();
      }
      return letture - prima;
    };
    expect(await perMinuti(1)).toBeGreaterThanOrEqual(19);
    await perMinuti(40);
    // fermo da più di mezz'ora: una lettura al minuto invece di venti
    expect(await perMinuti(10)).toBeLessThanOrEqual(11);
    t.hook('UserPromptSubmit', { prompt: 'ciao' });
    expect(await perMinuti(1)).toBeGreaterThanOrEqual(19);
  });

  it('senza rete riprova sempre meno spesso, e nel registro lo scrive una volta', async () => {
    const t = await opened();
    vi.useFakeTimers();
    try {
      let tentativi = 0;
      const giu = {
        ...repo(),
        get: async () => {
          tentativi++;
          throw new Error('rete assente');
        },
      };
      const bridge = t.bridge({ repo: giu, now: () => new Date() });
      bridge.start();
      await vi.advanceTimersByTimeAsync(10 * 60_000);
      bridge.stop();
      // ogni 5 secondi sarebbero 120
      expect(tentativi).toBeGreaterThan(8);
      expect(tentativi).toBeLessThan(20);
      expect(t.logs.filter((l) => l.includes('rete assente'))).toHaveLength(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('chi guarda soltanto non lascia il ponte acceso: l’hook non scrive file che nessuno legge', async () => {
    const t = await opened();
    const bridge = t.bridge({ agency: { ...t.agency, role: 'viewer' } });
    bridge.start();
    expect(t.files.read()).toBeNull();
    expect(t.hook('UserPromptSubmit', { prompt: 'ciao' })).toBeNull();
  });

  it('chiusura a gruppi di tre; se il computer si riavvia a metà, riprende da dove era', async () => {
    const t = await opened();
    const ids = Array.from({ length: 7 }, (_, i) => `aaaaaaa${i}`);
    t.annota(...ids);
    await repo().close(t.session.id);
    let insieme = 0;
    let massimo = 0;
    const fermate: string[] = [];
    // il computer si spegne dopo le prime tre: la quarta non risponde mai
    let sbloccata = () => {};
    const bloccata = new Promise<void>((r) => {
      sbloccata = r;
    });
    void t
      .bridge({
        stopSession: async (id) => {
          massimo = Math.max(massimo, ++insieme);
          if (fermate.length >= 3) await bloccata;
          await new Promise((r) => setTimeout(r, 5));
          fermate.push(id);
          insieme--;
        },
      })
      .sweep();
    await vi.waitFor(() => expect(readdirSync(join(t.dir, 'da-fermare')).length).toBe(4));
    expect(massimo).toBe(3);
    expect(t.files.started()).toEqual([]);
    // riavvio: la cartella è la stessa, il servizio è nuovo
    sbloccata();
    await t.bridge().sweep();
    expect(readdirSync(join(t.dir, 'da-fermare'))).toEqual([]);
    expect(new Set([...fermate, ...t.stopped])).toEqual(new Set(ids));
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

  function computer(o: {
    claudeCode: boolean;
    template?: string;
    open?: (folder: string) => Promise<void>;
    repo?: () => ReturnType<typeof repo>;
    stopSession?: (id: string) => Promise<void>;
    factory?: Partial<Parameters<typeof claudeCodeFactory>[0]>;
    served?: (agencies: readonly string[]) => void;
    handlers?: ReturnType<ComputerRuntime['handlers']>;
  }) {
    const base = temp();
    const home = temp();
    const opened: string[] = [];
    const stopSession = o.stopSession ?? (async () => {});
    const c = new Computer({
      store: root.asUser(U.giovanni),
      userId: U.giovanni,
      machine: { machineId: 'm-cc', name: 'PC', platform: 'windows', appVersion: '0.0.1' },
      enabledAgencies: () => [WS],
      createRuntime: (): ComputerRuntime => ({
        handlers: () => o.handlers ?? {},
        extraCapabilities: async () => [],
        executor: new FakeExecutor(() => ''),
      }),
      handlerFactories: [
        claudeCodeFactory({
          repo: o.repo ?? repo,
          stopSession,
          retryMs: [5, 5, 5],
          template: o.template ?? TEMPLATE,
          baseDir: base,
          folderFor: (slug) => join(home, slug),
          open:
            o.open ??
            (async (folder) => {
              opened.push(folder);
            }),
          ...o.factory,
        }),
      ],
      ...(o.claudeCode
        ? {
            claudeCode: {
              ...(o.served ? { served: o.served } : {}),
              claim: (deviceId) => repo().claim(deviceId),
              bridge: (agency) =>
                createClaudeCodeBridge({
                  repo: repo(),
                  agency,
                  userId: U.giovanni,
                  dir: join(base, agency.workspaceId),
                  folder: async () => home,
                  stopSession,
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
      const [folder] = t.opened as [string];
      expect(readFileSync(join(folder, 'CLAUDE.md'), 'utf8')).toContain('Sessioni separate');
      // al sito solo il nome della cartella: il percorso intero ha dentro il nome utente di Windows
      expect(open.folder).toBe(`HQ-Lab-Claude/${folder.split(/[\\/]/).at(-1)}`);
      // l'hook della cartella preparata scrive, il servizio inoltra
      ponte.inoltra(
        {
          session_id: 'abcdef12-0000',
          hook_event_name: 'UserPromptSubmit',
          agent_type: 'zeno',
          prompt: 'ciao',
        },
        { HQ_CLAUDE_CODE_DIR: t.base, CLAUDE_PROJECT_DIR: folder },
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

  it('con un agente al lavoro il bottone apre lo stesso, e di quello prende solo il suo lavoro', async () => {
    const partiti: string[] = [];
    let finisci = () => {};
    const lungo = new Promise<void>((r) => {
      finisci = r;
    });
    const t = computer({
      claudeCode: true,
      handlers: {
        agent_run: async (job) => {
          partiti.push(job.id);
          await lungo;
          return undefined;
        },
      },
    });
    const store = root.asUser(U.giovanni);
    const run = () =>
      store.jobs.enqueue({
        workspaceId: WS,
        kind: 'agent_run',
        source: 'manual',
        requiredCapabilities: ['claude'],
        priority: 50,
        maxAttempts: 1,
      } as never);
    await t.c.start();
    try {
      const primo = await run();
      await until(async () => partiti.length === 1);
      const secondo = await run();
      const s = await repo().start(WS, null);
      await until(async () => (await repo().get(s.id))?.phase === 'aperta');
      expect(t.opened).toHaveLength(1);
      expect(partiti).toEqual([primo?.id]);
      expect((await store.jobs.get(secondo?.id as string))?.status).toBe('queued');
      expect((await store.jobs.get(s.jobId as string))?.status).toBe('succeeded');
      expect(await caps()).toEqual(expect.arrayContaining(['claude', CLAUDE_CODE_CAPABILITY]));
    } finally {
      finisci();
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

  it('chiudi e riapri subito: prima finisce la chiusura della squadra vecchia, poi si apre la finestra', async () => {
    const passi: string[] = [];
    const t = computer({
      claudeCode: true,
      open: async () => {
        passi.push('finestra');
      },
      stopSession: async (id) => {
        await new Promise((r) => setTimeout(r, 30));
        passi.push(id);
      },
    });
    await t.c.start();
    try {
      const uno = await repo().start(WS, null);
      await until(async () => (await repo().get(uno.id))?.phase === 'aperta');
      const avviate = join(t.base, WS, 'avviate');
      mkdirSync(avviate, { recursive: true });
      for (const id of ['aaaaaaa1', 'aaaaaaa2', 'aaaaaaa3', 'aaaaaaa4'])
        writeFileSync(join(avviate, id), 'kai');
      await repo().close(uno.id);
      const due = await repo().start(WS, null);
      expect(due.id).not.toBe(uno.id);
      await until(async () => (await repo().get(due.id))?.phase === 'aperta');
      expect(passi).toHaveLength(6);
      expect(passi[0]).toBe('finestra');
      expect(passi.at(-1)).toBe('finestra');
      expect(bridgeFiles(join(t.base, WS)).read()?.sessionId).toBe(due.id);
    } finally {
      t.c.stop();
    }
  });

  it('la chiusura di prima non finisce mai: lo dice, e non apre una squadra che si chiuderebbe', async () => {
    const t = computer({
      claudeCode: true,
      stopSession: () => new Promise(() => {}),
      factory: { closingTimeoutMs: 50 },
    });
    mkdirSync(join(t.base, WS, 'avviate'), { recursive: true });
    writeFileSync(join(t.base, WS, 'avviate', 'aaaaaaa1'), 'kai');
    await t.c.start();
    try {
      const s = await repo().start(WS, null);
      const row = await until(async () => {
        const r = await repo().get(s.id);
        return r?.phase === 'errore' ? r : null;
      });
      expect(row.message).toContain('Riprova tra un minuto');
      expect(t.opened).toEqual([]);
    } finally {
      t.c.stop();
    }
  });

  it('annullata mentre si prepara la cartella, o computer addormentato nel mezzo: nessuna finestra a sorpresa', async () => {
    let chiudi = true;
    const t = computer({
      claudeCode: true,
      repo: () => {
        const r = repo();
        let letture = 0;
        return {
          ...r,
          get: async (id: string) => {
            // la seconda lettura è l'ultimo sguardo prima di aprire
            if (++letture > 1 && chiudi) await r.close(id);
            return r.get(id);
          },
        };
      },
    });
    await t.c.start();
    try {
      const s = await repo().start(WS, null);
      await until(async () => (await repo().get(s.id))?.phase === 'annullata');
      await new Promise((r) => setTimeout(r, 200));
      expect(t.opened).toEqual([]);
      expect(bridgeFiles(join(t.base, WS)).read()).toBeNull();
    } finally {
      t.c.stop();
    }
    chiudi = false;
    let ora = Date.now();
    const d = computer({
      claudeCode: true,
      factory: {
        // ogni lettura dell'orologio avanza di tre minuti
        now: () => {
          ora += 180_000;
          return ora;
        },
      },
    });
    await d.c.start();
    try {
      const s = await repo().start(WS, null);
      const row = await until(async () => {
        const r = await repo().get(s.id);
        return r?.phase === 'errore' ? r : null;
      });
      expect(row.message).toContain('troppo tempo');
      expect(d.opened).toEqual([]);
    } finally {
      d.c.stop();
    }
  });

  it('la rete manca proprio quando la finestra è aperta: riprova, e la sessione risulta aperta', async () => {
    let cadute = 2;
    const t = computer({
      claudeCode: true,
      repo: () => {
        const r = repo();
        return {
          ...r,
          report: async (...a: Parameters<typeof r.report>) => {
            if (a[1].phase === 'aperta' && cadute-- > 0) throw new Error('rete assente');
            return r.report(...a);
          },
        };
      },
    });
    await t.c.start();
    try {
      const s = await repo().start(WS, null);
      await until(async () => (await repo().get(s.id))?.phase === 'aperta');
      expect(t.opened).toHaveLength(1);
    } finally {
      t.c.stop();
    }
  });

  it('gli errori del disco si leggono in italiano', () => {
    const e = (code: string) => Object.assign(new Error(`${code}: write`), { code });
    expect(readableError(e('ENOSPC'))).toContain('disco del computer è pieno');
    expect(readableError(e('EBUSY'))).toContain('antivirus');
    expect(readableError(new Error('altro'))).toBe('altro');
  });

  it('all’avvio dice quali agenzie serve, così il ponte delle altre si spegne', async () => {
    const servite: string[][] = [];
    const t = computer({ claudeCode: true, served: (a) => servite.push([...a]) });
    await t.c.start();
    t.c.stop();
    expect(servite).toEqual([[WS]]);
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
