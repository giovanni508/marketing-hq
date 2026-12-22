import { type ClaudeCodeEvent, DEMO_USER_IDS, PILOT_CLIENT_ID, WORKSPACE_IDS } from '@hq/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ClaudeCodeOverview, ClaudeCodeSessionView, DataError } from '../src/data/types.ts';
import { DEMO_CLAUDE_CODE_SCRIPT } from '../src/lib/claude-code-demo.ts';
import { createRuntime, type Runtime } from './runtime.ts';
import { BackendService } from './service.ts';

const WS = WORKSPACE_IDS.salesProcess;
const U = DEMO_USER_IDS;

async function rejects(p: Promise<unknown>): Promise<DataError> {
  try {
    await p;
  } catch (e) {
    return e as DataError;
  }
  throw new Error('la chiamata doveva fallire');
}

/** «Passa a Claude Code», livello server (simulazione: PGlite, computer finti, nessun Claude e nessuna finestra). */
describe('passa a Claude Code (livello server, simulazione)', () => {
  let rt: Runtime;
  const as = (id: string) => new BackendService(rt, id);
  const call = <T>(s: BackendService, m: string, ...a: unknown[]) => s.call(m, a) as Promise<T>;
  const overview = (uid: string) => call<ClaudeCodeOverview>(as(uid), 'getClaudeCode', WS);
  const events = (uid: string, id: string, options = {}) =>
    call<ClaudeCodeEvent[]>(as(uid), 'listClaudeCodeEvents', WS, id, options);
  const until = async (fn: () => Promise<boolean>) => {
    for (let i = 0; i < 400; i++) {
      if (await fn()) return;
      await new Promise((r) => setTimeout(r, 20));
    }
    throw new Error('attesa scaduta');
  };

  beforeAll(async () => {
    rt = await createRuntime({ dataDir: null, driveDir: null, stateFile: null, llmDelayMs: 50, pollMs: 20 });
  }, 60_000);
  afterAll(async () => {
    await rt.close();
  });

  it('il bottone apre sul mio computer finto: fasi, 19 agenti e la conversazione che arriva', async () => {
    expect(await overview(U.socio)).toEqual({ mine: null, others: [] });
    const s = await call<ClaudeCodeSessionView>(as(U.socio), 'startClaudeCode', WS, {
      clientId: PILOT_CLIENT_ID,
    });
    expect(s).toMatchObject({ phase: 'in_coda', mine: true, clientId: PILOT_CLIENT_ID });
    expect(s.deviceName).toEqual(expect.any(String));
    expect(s.agents).toHaveLength(19);
    await until(async () => (await events(U.socio, s.id)).length === DEMO_CLAUDE_CODE_SCRIPT.length);
    const mine = (await overview(U.socio)).mine;
    expect(mine).toMatchObject({ id: s.id, phase: 'aperta' });
    expect(mine?.folder).toContain('HQ-Lab-Claude');
    expect(mine?.lastEventAt).not.toBeNull();
    await until(
      async () => (await overview(U.socio)).mine?.agents.some((a) => a.state === 'aspetta_te') === true,
    );
    const all = await events(U.socio, s.id);
    expect(all.map((e) => e.seq)).toEqual(all.map((_e, i) => i));
    expect((await events(U.socio, s.id, { afterSeq: 3 })).map((e) => e.seq)).toEqual([4, 5]);
    // nessun messaggio finisce nella chat di squadra
    const chat = await rt.root.db.pg.query(`select 1 from public.chat_messages where text = $1`, [
      DEMO_CLAUDE_CODE_SCRIPT[0]?.text,
    ]);
    expect(chat.rows).toEqual([]);
  });

  it('dice se il computer è acceso: da spento gli stati degli agenti sono gli ultimi arrivati', async () => {
    const vero = new BackendService(Object.create(rt, { simulated: { value: false } }) as Runtime, U.socio);
    const acceso = async (secondiFa: number) => {
      await rt.root.db.pg.query(
        `update public.devices set last_seen_at = now() - make_interval(secs => $1) where user_id = $2`,
        [secondiFa, U.socio],
      );
      return (await call<ClaudeCodeOverview>(vero, 'getClaudeCode', WS)).mine?.deviceOnline;
    };
    expect(await acceso(600)).toBe(false);
    expect((await overview(U.socio)).mine?.deviceOnline).toBe(true); // simulazione: il computer è il server
    expect(await acceso(10)).toBe(true);
  });

  it('il Capo la vede tra le altre; gli altri no', async () => {
    const capo = await overview(U.giovanni);
    expect(capo.mine).toBeNull();
    expect(capo.others).toHaveLength(1);
    expect(capo.others[0]).toMatchObject({ mine: false, phase: 'aperta' });
    expect(capo.others[0]?.requestedByName).not.toBe('Sistema');
    const id = capo.others[0]?.id as string;
    expect((await events(U.giovanni, id)).length).toBeGreaterThan(0);
    for (const u of [U.operatore, U.ospite]) {
      expect(await overview(u)).toEqual({ mine: null, others: [] });
      expect((await rejects(events(u, id))).code).toBe('not_found');
      expect((await rejects(call(as(u), 'closeClaudeCode', WS, id))).code).toBe('forbidden');
    }
    expect((await rejects(call(as(U.giovanni), 'closeClaudeCode', WS, id))).code).toBe('forbidden');
  });

  it('secondo clic: stessa sessione; chiudere la ferma', async () => {
    const before = (await overview(U.socio)).mine as ClaudeCodeSessionView;
    const again = await call<ClaudeCodeSessionView>(as(U.socio), 'startClaudeCode', WS, { clientId: null });
    expect(again.id).toBe(before.id);
    await rt.idle();
    expect((await overview(U.socio)).mine).toMatchObject({ id: before.id, phase: 'aperta' });
    const closed = await call<ClaudeCodeSessionView>(as(U.socio), 'closeClaudeCode', WS, before.id);
    expect(closed.phase).toBe('chiusa');
    expect(closed.closedAt).not.toBeNull();
  });

  it('Viewer e richieste malformate rifiutati', async () => {
    const e = await rejects(call(as(U.ospite), 'startClaudeCode', WS, { clientId: null }));
    expect(e.code).toBe('forbidden');
    expect((await rejects(call(as(U.socio), 'startClaudeCode', WS, { clientId: 'x' }))).code).toBe('invalid');
    expect((await rejects(call(as(U.socio), 'startClaudeCode', WS, {}))).code).toBe('invalid');
  });

  it('un’altra agenzia non vede la sessione', async () => {
    const id = (await overview(U.socio)).mine?.id as string;
    const other = WORKSPACE_IDS.giovanni;
    expect((await rejects(call(as(U.giovanni), 'listClaudeCodeEvents', other, id, {}))).code).toBe(
      'not_found',
    );
  });
});
