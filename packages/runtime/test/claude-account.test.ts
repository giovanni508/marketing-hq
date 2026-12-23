import type { ClaudeAuthRead } from '@hq/connectors/node';
import { describe, expect, it } from 'vitest';
import {
  asksForCode,
  type ClaudeAccountContext,
  type ClaudeLoginPort,
  findLoginUrl,
  type LoginProcess,
  type LoginSessionState,
  runClaudeAccountSwitch,
  SWITCH_REFUSAL_RUNS,
} from '../src/computer/index.ts';

const U = '00000000-0000-4000-8000-0000000000aa';
const SID = '11111111-2222-4333-8444-555555555555';
const URL1 = 'https://claude.ai/oauth/authorize?code=true&client_id=prova&response_type=code&state=st1';
const CODE = 'Zq9mKt#Lp3Wd8';
const job = (over: Record<string, unknown> = {}) =>
  ({
    payload: { action: 'switch_claude_account', sessionId: SID },
    createdBy: U,
    targetUserId: U,
    ...over,
  }) as never;

class FakeLogin implements LoginProcess {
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

interface Setup {
  c: ClaudeAccountContext;
  proc: FakeLogin;
  reports: Array<{ phase: string; url?: string | null; needsCode?: boolean | null; message?: string | null }>;
  logs: string[];
  calls: string[];
  state: { phase: string; codePending: boolean };
  pendingCode: { value: string | null };
  clock: { t: number };
}

/** Un mondo finto: ogni `sleep` fa avanzare l'orologio e permette al test di scrivere un copione. */
function setup(
  opts: {
    gate?: string | null;
    script?: (tick: number, s: Setup) => void;
    account?: ClaudeAuthRead;
    timeoutMs?: number;
    logoutError?: Error;
  } = {},
): Setup {
  const proc = new FakeLogin();
  const reports: Setup['reports'] = [];
  const logs: string[] = [];
  const calls: string[] = [];
  const state = { phase: 'in_coda', codePending: false };
  const pendingCode = { value: null as string | null };
  const clock = { t: 0 };
  let tick = 0;
  const port: ClaudeLoginPort = {
    async report(_id, input): Promise<LoginSessionState> {
      reports.push(input);
      if (state.phase !== 'annullato') state.phase = input.phase;
      return { phase: state.phase, codePending: state.codePending };
    },
    async takeCode() {
      const v = pendingCode.value;
      pendingCode.value = null;
      state.codePending = false;
      return v;
    },
  };
  const s: Setup = { c: null as never, proc, reports, logs, calls, state, pendingCode, clock };
  s.c = {
    port,
    spawnLogin: () => {
      calls.push('spawn');
      return s.proc;
    },
    logout: async () => {
      calls.push('logout');
      if (opts.logoutError) throw opts.logoutError;
    },
    readAccount: async () => {
      calls.push('read');
      return (
        opts.account ?? {
          installed: true,
          account: {
            loggedIn: true,
            email: 'ada@studio.example',
            orgName: 'Studio',
            orgId: null,
            plan: 'pro',
          },
        }
      );
    },
    gate: {
      begin: () => {
        calls.push('begin');
        return opts.gate ?? null;
      },
      end: () => void calls.push('end'),
    },
    refresh: async () => void calls.push('refresh'),
    sleep: async (ms) => {
      clock.t += ms;
      opts.script?.(tick++, s);
    },
    now: () => clock.t,
    pollEveryMs: 1000,
    timeoutMs: opts.timeoutMs ?? 600_000,
    onLog: (l) => logs.push(l),
  };
  return s;
}

describe("lettura dell'output di `claude auth login`", () => {
  it("trova l'indirizzo di accesso (anche con colori e punteggiatura) e solo se è di claude.ai", () => {
    expect(findLoginUrl(`If the browser didn't open, visit: ${URL1}\n`)).toBe(URL1);
    expect(findLoginUrl(`\u001b[36mvisit: ${URL1}\u001b[0m.`)).toBe(URL1);
    expect(findLoginUrl('visit: https://evil.example/oauth/authorize?x=1')).toBeNull();
    expect(findLoginUrl('visit: https://claude.ai.evil.example/oauth/authorize?x=1')).toBeNull();
    expect(findLoginUrl('nessun indirizzo')).toBeNull();
  });
  it('riconosce "Paste code here"', () => {
    expect(asksForCode('Paste code here if prompted > ')).toBe(true);
    expect(asksForCode('paste the code here')).toBe(true);
    expect(asksForCode('Opening browser')).toBe(false);
  });
});

describe('cambio account Claude: il computer', () => {
  it('flusso normale: login SENZA logout, indirizzo riportato, uscita 0, nuovo account, controllo connettori', async () => {
    const s = setup({
      script: (tick, w) => {
        if (tick === 0) w.proc.say(`Opening browser...\nIf the browser didn't open, visit: ${URL1}\n`);
        if (tick === 2) w.proc.exit(0);
      },
    });
    const r = await runClaudeAccountSwitch(job(), U, s.c);
    expect(r.outcome).toBe('done');
    // ordine: guardia, Claude Code c'è?, login (mai logout: se fallisce resta l'account di prima), nuovo account, fine
    expect(s.calls).toEqual(['begin', 'read', 'spawn', 'read', 'end', 'refresh']);
    const urlReport = s.reports.find((x) => x.url);
    expect(urlReport).toMatchObject({ phase: 'attesa_browser', url: URL1, needsCode: false });
    expect(urlReport?.message).toMatch(/Si è aperta la pagina di claude\.ai sul PC/);
    const last = s.reports.at(-1);
    expect(last?.phase).toBe('fatto');
    expect(last?.message).toBe('Ora gli agenti usano ada@studio.example · Pro · Studio.');
    expect(s.proc.killed).toBe(true); // ripulito comunque a fine lavoro
  });

  it('nuovo account: la pausa per il limite di quello di prima si toglie; se il login non riesce, no', async () => {
    for (const [code, resumed] of [
      [0, 1],
      [1, 0],
    ] as const) {
      const s = setup({ script: (tick, w) => void (tick === 1 && w.proc.exit(code)) });
      let n = 0;
      await runClaudeAccountSwitch(job(), U, { ...s.c, onSwitched: async () => void n++ });
      expect(n).toBe(resumed);
    }
    // se la pausa non si toglie, il cambio di account è riuscito lo stesso
    const s = setup({ script: (tick, w) => void (tick === 1 && w.proc.exit(0)) });
    const r = await runClaudeAccountSwitch(job(), U, {
      ...s.c,
      onSwitched: () => Promise.reject(new Error('rete giù')),
    });
    expect(r.outcome).toBe('done');
    expect(s.logs.join()).toContain('pausa non tolta');
  });

  it('run in corso: rifiuta con un messaggio chiaro, senza logout e senza avviare il login', async () => {
    const s = setup({ gate: SWITCH_REFUSAL_RUNS });
    const r = await runClaudeAccountSwitch(job(), U, s.c);
    expect(r.outcome).toBe('refused');
    expect(s.calls).toEqual(['begin']);
    expect(s.reports).toEqual([{ phase: 'errore', message: SWITCH_REFUSAL_RUNS }]);
    expect(SWITCH_REFUSAL_RUNS).toMatch(/lavori degli agenti in corso/);
  });

  it('"Paste code here": il codice dal DB arriva allo stdin, una volta, e non finisce nei log', async () => {
    const s = setup({
      script: (tick, w) => {
        if (tick === 0) w.proc.say(`visit: ${URL1}\nPaste code here if prompted > `);
        if (tick === 1) {
          w.pendingCode.value = CODE;
          w.state.codePending = true;
        }
        if (tick === 3) w.proc.exit(0);
      },
    });
    const r = await runClaudeAccountSwitch(job(), U, s.c);
    expect(r.outcome).toBe('done');
    expect(s.proc.stdin).toEqual([`${CODE}\n`]);
    expect(s.pendingCode.value).toBeNull();
    expect(s.reports.find((x) => x.needsCode)).toMatchObject({
      phase: 'attesa_codice',
      url: URL1,
      needsCode: true,
    });
    const everything = JSON.stringify({ logs: s.logs, reports: s.reports });
    expect(everything).not.toContain(CODE);
    expect(everything).not.toContain('Zq9mKt');
  });

  it('un codice mai incollato non viene inventato: nessuna scrittura sullo stdin', async () => {
    const s = setup({
      script: (t, w) => {
        if (t === 0) w.proc.say(`visit: ${URL1}\nPaste code here`);
      },
    });
    s.c.timeoutMs = 5000;
    const r = await runClaudeAccountSwitch(job(), U, s.c);
    expect(r.outcome).toBe('timeout');
    expect(s.proc.stdin).toEqual([]);
  });

  it('timeout di 10 minuti: uccide il processo, dice cosa è successo, rifà il controllo', async () => {
    const s = setup({ timeoutMs: 600_000 });
    s.c.pollEveryMs = 60_000;
    const r = await runClaudeAccountSwitch(job(), U, s.c);
    expect(r.outcome).toBe('timeout');
    expect(s.proc.killed).toBe(true);
    expect(s.reports.at(-1)).toMatchObject({ phase: 'errore' });
    expect(s.reports.at(-1)?.message).toMatch(/10 minuti/);
    expect(s.calls.slice(-2)).toEqual(['end', 'refresh']);
    expect(s.clock.t).toBeGreaterThanOrEqual(600_000);
  });

  it("annullato dalla persona nell'app: ferma il processo, non scrive altro, rifà il controllo", async () => {
    const s = setup({
      script: (tick, w) => {
        if (tick === 0) w.proc.say(`visit: ${URL1}`);
        if (tick === 1) w.state.phase = 'annullato';
      },
    });
    const r = await runClaudeAccountSwitch(job(), U, s.c);
    expect(r.outcome).toBe('cancelled');
    expect(s.proc.killed).toBe(true);
    expect(s.reports.some((x) => x.phase === 'fatto' || x.phase === 'errore')).toBe(false);
    expect(s.calls.at(-1)).toBe('refresh');
  });

  it('il login esce con errore: messaggio chiaro, senza il testo del processo', async () => {
    const s = setup({
      script: (tick, w) => {
        if (tick === 0) w.proc.say('Error: invalid_grant code=Zq9mKt#Lp3Wd8 refresh_token=sk-ant-oat01-xxxx');
        if (tick === 1) w.proc.exit(1);
      },
    });
    const r = await runClaudeAccountSwitch(job(), U, s.c);
    expect(r.outcome).toBe('failed');
    const last = s.reports.at(-1);
    expect(last).toMatchObject({ phase: 'errore' });
    expect(last?.message).toMatch(/non è andato a buon fine \(codice 1\)/);
    expect(JSON.stringify({ r: s.reports, l: s.logs })).not.toMatch(/Zq9mKt|sk-ant|refresh_token/);
  });

  it('uscita 0 ma Claude Code non risulta collegato: errore, non "fatto"', async () => {
    const s = setup({
      account: {
        installed: true,
        account: { loggedIn: false, email: null, orgName: null, orgId: null, plan: null },
      },
      script: (tick, w) => tick === 0 && w.proc.exit(0),
    });
    const r = await runClaudeAccountSwitch(job(), U, s.c);
    expect(r.outcome).toBe('failed');
    expect(s.reports.at(-1)?.message).toMatch(/non risulta collegato/);
  });

  it('Claude Code non installato: messaggio chiaro, il login non parte', async () => {
    const s = setup({ account: { installed: false, account: null } });
    const r = await runClaudeAccountSwitch(job(), U, s.c);
    expect(r.outcome).toBe('failed');
    expect(s.calls).not.toContain('spawn');
    expect(s.reports.at(-1)).toMatchObject({
      phase: 'errore',
      message: 'Claude Code non è installato su questo computer',
    });
    expect(s.calls.slice(-2)).toEqual(['end', 'refresh']);
  });

  it('un job non di questa persona (o senza autore) si rifiuta senza toccare niente', async () => {
    for (const j of [
      job({ createdBy: '00000000-0000-4000-8000-0000000000bb' }),
      job({ createdBy: null }),
      job({ targetUserId: '00000000-0000-4000-8000-0000000000bb' }),
    ]) {
      const s = setup();
      await expect(runClaudeAccountSwitch(j, U, s.c)).rejects.toThrow(/rifiutato/);
      expect(s.calls).toEqual([]);
    }
    const s = setup();
    await expect(runClaudeAccountSwitch(job({ payload: { sessionId: '../x' } }), U, s.c)).rejects.toThrow(
      /sessione non valida/,
    );
    expect(s.calls).toEqual([]);
  });

  it('Claude Code rifiuta perché già collegato: solo allora logout e un secondo tentativo', async () => {
    const s = setup({
      script: (tick, w) => {
        if (tick === 0) {
          w.proc.say('You are already logged in. Run claude auth logout first.');
          w.proc.exit(1);
          w.proc = new FakeLogin();
        }
        if (tick === 1) w.proc.say(`visit: ${URL1}`);
        if (tick === 3) w.proc.exit(0);
      },
    });
    const r = await runClaudeAccountSwitch(job(), U, s.c);
    expect(r.outcome).toBe('done');
    expect(s.calls).toEqual(['begin', 'read', 'spawn', 'logout', 'spawn', 'read', 'end', 'refresh']);
  });

  it('il login fallisce per altri motivi: nessun logout, resta l\u2019account di prima', async () => {
    const s = setup({
      script: (tick, w) => {
        if (tick === 0) w.proc.say(`visit: ${URL1}`);
        if (tick === 1) w.proc.exit(1);
      },
    });
    const r = await runClaudeAccountSwitch(job(), U, s.c);
    expect(r.outcome).toBe('failed');
    expect(s.calls).not.toContain('logout');
    expect(s.reports.at(-1)?.message).toMatch(/resta collegato all\u2019account di prima/);
  });

  it('sessione già chiusa o annullata prima di partire: niente logout', async () => {
    const s = setup();
    s.state.phase = 'annullato';
    const r = await runClaudeAccountSwitch(job(), U, s.c);
    expect(r.outcome).toBe('cancelled');
    expect(s.calls).not.toContain('logout');
    expect(s.calls).not.toContain('spawn');
  });
});
