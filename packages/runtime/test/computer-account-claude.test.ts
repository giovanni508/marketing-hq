import { DEMO_USER_IDS, FakeExecutor, type Job, WORKSPACE_IDS } from '@hq/core';
import { createClaudeLoginRepository } from '@hq/db';
import { PgGateway, PgliteDataStore } from '@hq/db/pglite';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  COMPUTER_HANDLER_FACTORIES,
  Computer,
  type ComputerRuntime,
  type LoginProcess,
  SWITCH_REFUSAL_RUNS,
} from '../src/computer/index.ts';

/**
 * "Cambia account Claude" dal computer vero (Computer + Worker + coda con claim) con il DB vero (PGlite, RLS): il job
 * `health_check` con azione, la guardia sui run in corso, il codice incollato che passa dal DB allo stdin e sparisce.
 * Nessun Claude Code vero: processo di accesso, logout e `claude auth status` sono finti.
 */
const U = DEMO_USER_IDS;
const A = WORKSPACE_IDS.salesProcess;
const B = WORKSPACE_IDS.giovanni;
const URL1 = 'https://claude.ai/oauth/authorize?code=true&client_id=prova&response_type=code&state=st1';
const CODE = 'Zq9mKt#Lp3Wd8';

let root: PgliteDataStore;
beforeAll(async () => {
  root = await PgliteDataStore.create();
});
afterAll(async () => {
  await root.close();
});
beforeEach(async () => {
  await root.db.pg.query(`delete from public.claude_login_sessions`);
  await root.db.pg.query(
    `update public.job_queue set status = 'cancelled' where status in ('queued', 'claimed', 'running')`,
  );
});

const repo = () => createClaudeLoginRepository(new PgGateway(root.db, U.giovanni));
const until = async (fn: () => Promise<boolean> | boolean, ms = 8000) => {
  const t0 = Date.now();
  while (!(await fn())) {
    if (Date.now() - t0 > ms) throw new Error('attesa scaduta');
    await new Promise((r) => setTimeout(r, 15));
  }
};

class Proc implements LoginProcess {
  out: Array<(c: string) => void> = [];
  ex: Array<(c: number | null) => void> = [];
  stdin: string[] = [];
  killed = false;
  onOutput(cb: (c: string) => void) {
    this.out.push(cb);
  }
  onExit(cb: (c: number | null) => void) {
    this.ex.push(cb);
  }
  writeStdin(t: string) {
    this.stdin.push(t);
  }
  kill() {
    this.killed = true;
  }
  say(t: string) {
    for (const cb of this.out) cb(t);
  }
  exit(code: number | null) {
    for (const cb of this.ex) cb(code);
  }
}

function make(opts: { withAccount?: boolean; agentRun?: Promise<void> } = {}) {
  const logs: string[] = [];
  const procs: Proc[] = [];
  const cli: string[] = [];
  let loggedIn = true;
  const computer = new Computer({
    store: root.asUser(U.giovanni),
    userId: U.giovanni,
    machine: { machineId: 'm-claude-account', name: 'PC di prova', platform: 'windows', appVersion: '0' },
    enabledAgencies: () => [A, B],
    createRuntime: (): ComputerRuntime => ({
      handlers: () => ({}),
      extraCapabilities: async () => [],
      executor: new FakeExecutor(),
    }),
    handlerFactories: opts.agentRun
      ? [
          ...COMPUTER_HANDLER_FACTORIES,
          () => ({
            agent_run: async () => {
              await opts.agentRun;
              return { ok: true };
            },
          }),
        ]
      : COMPUTER_HANDLER_FACTORIES,
    healthDeps: () => ({
      mcpList: async () => 'Checking MCP server health…\n',
      claudeStatus: async () => ({
        installed: true,
        loggedIn,
        accountLabel: loggedIn ? 'nuova@studio.example · Max · Studio Nuovo' : null,
      }),
      driveAuth: async () => 'missing',
      supabasePing: async () => ({ ok: true, latencyMs: 3 }),
    }),
    ...(opts.withAccount === false
      ? {}
      : {
          claudeAccount: {
            port: () => ({
              report: (id, i) => repo().report(id, i as never),
              takeCode: (id) => repo().takeCode(id),
            }),
            spawnLogin: () => {
              const p = new Proc();
              procs.push(p);
              cli.push('login');
              return p;
            },
            logout: async () => {
              cli.push('logout');
              loggedIn = false;
            },
            readAccount: async () => {
              cli.push('status');
              loggedIn = true;
              return {
                installed: true,
                account: {
                  loggedIn: true,
                  email: 'nuova@studio.example',
                  orgName: 'Studio Nuovo',
                  orgId: null,
                  plan: 'max',
                },
              };
            },
            pollEveryMs: 20,
            timeoutMs: 5000,
          },
        }),
    pollEveryMs: 60_000,
    onLog: (l) => logs.push(l),
  });
  return { computer, logs, procs, cli };
}

const labelOf = async (ws: string) =>
  (
    await root.db.pg.query<{ light: string; account_label: string | null }>(
      `select light, account_label from public.connector_status where workspace_id = $1 and user_id = $2 and connector_id = 'claude'`,
      [ws, U.giovanni],
    )
  ).rows[0];

describe('cambio account Claude: computer + coda + DB', () => {
  it("flusso completo: indirizzo riportato, codice incollato dall'app allo stdin, codice sparito dal DB, spie rifatte", async () => {
    const { computer, procs, cli, logs } = make();
    await computer.start({ startWorkers: false });
    try {
      const w = computer.workerOf(A) as NonNullable<ReturnType<Computer['workerOf']>>;
      const s = await repo().enqueue(A);
      const ticking = w.tick();
      await until(() => procs.length === 1);
      procs[0]?.say(`If the browser didn't open, visit: ${URL1}\nPaste code here if prompted > `);
      await until(async () => (await repo().latest(A))?.needsCode === true);
      expect(await repo().latest(A)).toMatchObject({ loginUrl: URL1, phase: 'attesa_codice' });

      await repo().submitCode(s.id, CODE);
      await until(() => (procs[0]?.stdin.length ?? 0) === 1);
      expect(procs[0]?.stdin).toEqual([`${CODE}\n`]);
      expect((await root.db.pg.query(`select 1 from public.claude_login_codes`)).rows).toEqual([]);
      procs[0]?.exit(0);

      const done = await ticking;
      expect(done).toHaveLength(1);
      expect(done[0]?.status).toBe('succeeded');
      const fin = await repo().latest(A);
      expect(fin).toMatchObject({ phase: 'fatto', codePending: false });
      expect(fin?.message).toBe('Ora gli agenti usano nuova@studio.example · Max · Studio Nuovo.');
      expect(cli).toEqual(['logout', 'login', 'status']);
      // alla fine il computer ha rifatto il controllo: la spia `claude` dice il nuovo account, in tutte le agenzie
      expect(await labelOf(A)).toMatchObject({
        light: 'green',
        account_label: 'nuova@studio.example · Max · Studio Nuovo',
      });
      expect(await labelOf(B)).toMatchObject({
        light: 'green',
        account_label: 'nuova@studio.example · Max · Studio Nuovo',
      });
      // né il codice né l'indirizzo finiscono nel registro del computer
      expect(logs.join('\n')).not.toMatch(/Zq9mKt|oauth\/authorize/);
    } finally {
      computer.stop();
    }
  });

  it("run in corso su questo PC (anche per un'altra agenzia): rifiuto chiaro, nessun logout", async () => {
    let release: () => void = () => {};
    const gate = new Promise<void>((r) => {
      release = r;
    });
    const { computer, cli } = make({ agentRun: gate });
    await computer.start({ startWorkers: false });
    try {
      const g = root.asUser(U.giovanni);
      const run = (await g.jobs.enqueue({
        workspaceId: B,
        kind: 'agent_run',
        source: 'manual',
        payload: {},
        requiredCapabilities: [],
        maxAttempts: 1,
      })) as Job;
      const wB = computer.workerOf(B) as NonNullable<ReturnType<Computer['workerOf']>>;
      const runTick = wB.tick();
      await until(() => wB.activeJobs.includes(run.id));

      const s = await repo().enqueue(A);
      const wA = computer.workerOf(A) as NonNullable<ReturnType<Computer['workerOf']>>;
      await wA.tick();
      const after = await repo().latest(A);
      expect(after).toMatchObject({ id: s.id, phase: 'errore', message: SWITCH_REFUSAL_RUNS });
      expect(cli).toEqual([]);

      release();
      await runTick;
      // finito il run, un nuovo tentativo parte (la guardia non resta bloccata)
      const again = await repo().enqueue(A);
      const t2 = wA.tick();
      await until(() => cli.includes('login'));
      expect(again.id).not.toBe(s.id);
      await repo().cancel(again.id);
      await t2;
    } finally {
      computer.stop();
    }
  });

  it('durante il cambio il computer non prende job che richiedono Claude; dopo sì', async () => {
    const { computer, procs } = make();
    await computer.start({ startWorkers: false });
    try {
      const g = root.asUser(U.giovanni);
      const w = computer.workerOf(A) as NonNullable<ReturnType<Computer['workerOf']>>;
      const s = await repo().enqueue(A);
      const ticking = w.tick();
      await until(() => procs.length === 1);
      const queued = (await g.jobs.enqueue({
        workspaceId: B,
        kind: 'agent_run',
        source: 'manual',
        payload: {},
        requiredCapabilities: ['claude'],
        maxAttempts: 1,
      })) as Job;
      const wB = computer.workerOf(B) as NonNullable<ReturnType<Computer['workerOf']>>;
      expect(await wB.tick()).toEqual([]); // `claude` non è tra le capacità finché dura il cambio
      expect((await g.jobs.get(queued.id))?.status).toBe('queued');
      await repo().cancel(s.id);
      await ticking;
    } finally {
      computer.stop();
    }
  });

  it('timeout: dopo il tempo massimo la sessione va in errore e il processo è fermato', async () => {
    const { computer, procs } = make();
    await computer.start({ startWorkers: false });
    try {
      const w = computer.workerOf(A) as NonNullable<ReturnType<Computer['workerOf']>>;
      await repo().enqueue(A);
      const ticking = (async () => {
        // timeout corto per la prova: si rifà l'opzione con 300 ms
        return w.tick();
      })();
      await until(() => procs.length === 1);
      // nessun output, nessun codice: si aspetta il timeout (5 s nelle opzioni di prova)
      await ticking;
      expect(procs[0]?.killed).toBe(true);
      expect(await repo().latest(A)).toMatchObject({ phase: 'errore' });
      expect((await repo().latest(A))?.message).toMatch(/10 minuti/);
    } finally {
      computer.stop();
    }
  }, 20_000);

  it("senza la funzione sul computer, o con un'azione sconosciuta, il job fallisce senza fare niente", async () => {
    const { computer, cli } = make({ withAccount: false });
    await computer.start({ startWorkers: false });
    try {
      const w = computer.workerOf(A) as NonNullable<ReturnType<Computer['workerOf']>>;
      const s = await repo().enqueue(A);
      const done = await w.tick();
      expect(done[0]?.status).toBe('failed');
      expect(cli).toEqual([]);
      expect((await repo().latest(A))?.id).toBe(s.id);
      // il job è morto: la sessione non resta aperta per sempre (trigger del DB)
      expect((await repo().latest(A))?.phase).toBe('errore');
    } finally {
      computer.stop();
    }
  });
});
