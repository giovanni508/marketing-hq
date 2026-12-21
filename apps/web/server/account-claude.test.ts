import { DEMO_USER_IDS, WORKSPACE_IDS } from '@hq/core';
import { createClaudeLoginRepository } from '@hq/db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ClaudeLoginView, ConnectorAuthLink, ConnectorView, DataError } from '../src/data/types.ts';
import { createRuntime, type Runtime } from './runtime.ts';
import { BackendService } from './service.ts';

const WS = WORKSPACE_IDS.salesProcess;
const U = DEMO_USER_IDS;
const CODE = 'Zq9mKt#Lp3Wd8';

async function rejects(p: Promise<unknown>): Promise<DataError> {
  try {
    await p;
  } catch (e) {
    return e as DataError;
  }
  throw new Error('la chiamata doveva fallire');
}

/** "Cambia account Claude" e indirizzi "Autorizza", livello server (simulazione: PGlite, computer finto, nessun Claude vero). */
describe('account Claude (livello server, simulazione)', () => {
  let rt: Runtime;
  const as = (id: string) => new BackendService(rt, id);
  const call = <T>(s: BackendService, m: string, ...a: unknown[]) => s.call(m, a) as Promise<T>;
  const until = async (
    s: BackendService,
    ok: (v: ClaudeLoginView | null) => boolean,
  ): Promise<ClaudeLoginView | null> => {
    for (let i = 0; i < 400; i++) {
      const v = await call<ClaudeLoginView | null>(s, 'getClaudeAccountSwitch', WS);
      if (ok(v)) return v;
      await new Promise((r) => setTimeout(r, 20));
    }
    throw new Error('lo stato atteso non arriva');
  };

  beforeAll(async () => {
    rt = await createRuntime({ dataDir: null, driveDir: null, stateFile: null, llmDelayMs: 50, pollMs: 20 });
  }, 60_000);
  afterAll(async () => {
    await rt.close();
  });

  it('flusso completo: indirizzo di accesso, campo del codice, codice incollato, nuovo account nella spia', async () => {
    const me = as(U.socio);
    const start = await call<ClaudeLoginView>(me, 'startClaudeAccountSwitch', WS);
    expect(start.phase).toBe('in_coda');
    const waiting = await until(me, (v) => v?.phase === 'attesa_codice');
    expect(waiting).toMatchObject({ needsCode: true });
    expect(waiting?.loginUrl).toMatch(/^https:\/\/claude\.ai\/oauth\/authorize\?/);

    const after = await call<ClaudeLoginView>(me, 'submitClaudeLoginCode', WS, start.id, CODE);
    expect(after.codePending).toBe(true);
    // il codice non torna mai indietro: né nella risposta né nella lettura successiva
    expect(JSON.stringify(after)).not.toContain('Zq9mKt');
    const done = await until(me, (v) => v?.phase === 'fatto');
    expect(done?.message).toMatch(/Ora gli agenti usano nuovo\.account@studio-demo\.example/);
    expect(JSON.stringify(done)).not.toContain('Zq9mKt');
    // sparito dal DB
    expect(
      (await rt.gateway(U.socio).select('claude_login_sessions', {})).some((r) =>
        JSON.stringify(r).includes('Zq9mKt'),
      ),
    ).toBe(false);
    // la spia `claude` della persona dice il nuovo account
    const list = await call<ConnectorView[]>(me, 'listConnectors', WS);
    expect(list.find((c) => c.id === 'claude')?.accountLabel).toBe(
      'nuovo.account@studio-demo.example · Max · Studio Demo',
    );
  }, 30_000);

  it('il Viewer non può; nessuno vede o tocca la sessione di un altro', async () => {
    expect((await rejects(call(as(U.ospite), 'startClaudeAccountSwitch', WS))).code).toBe('forbidden');
    const mine = as(U.operatore);
    const s = await call<ClaudeLoginView>(mine, 'startClaudeAccountSwitch', WS);
    const capo = as(U.giovanni);
    expect(await call(capo, 'getClaudeAccountSwitch', WS)).toBeNull();
    expect((await rejects(call(capo, 'submitClaudeLoginCode', WS, s.id, CODE))).code).toBe('forbidden');
    expect((await rejects(call(capo, 'cancelClaudeAccountSwitch', WS, s.id))).code).toBe('forbidden');
    await call(mine, 'cancelClaudeAccountSwitch', WS, s.id);
  }, 30_000);

  it('annullare: la sessione chiude e il computer finto la vede; un codice non valido è rifiutato in chiaro', async () => {
    const me = as(U.giovanni);
    const s = await call<ClaudeLoginView>(me, 'startClaudeAccountSwitch', WS);
    await until(me, (v) => v?.phase === 'attesa_codice');
    expect(
      (await rejects(call(me, 'submitClaudeLoginCode', WS, s.id, 'con spazi dentro 1234'))).message,
    ).toMatch(/non sembra giusto/);
    const c = await call<ClaudeLoginView>(me, 'cancelClaudeAccountSwitch', WS, s.id);
    expect(c.phase).toBe('annullato');
    expect((await until(me, (v) => v?.phase === 'annullato'))?.finishedAt).not.toBeNull();
    // un codice a sessione chiusa non si accetta
    expect((await rejects(call(me, 'submitClaudeLoginCode', WS, s.id, CODE))).message).toMatch(
      /non è più in corso/,
    );
  }, 30_000);

  it("un'altra richiesta ritira la precedente", async () => {
    const me = as(U.socio);
    const a = await call<ClaudeLoginView>(me, 'startClaudeAccountSwitch', WS);
    const b = await call<ClaudeLoginView>(me, 'startClaudeAccountSwitch', WS);
    expect(b.id).not.toBe(a.id);
    const now = await call<ClaudeLoginView | null>(me, 'getClaudeAccountSwitch', WS);
    expect(now?.id).toBe(b.id);
    await call(me, 'cancelClaudeAccountSwitch', WS, b.id);
  }, 30_000);

  it('indirizzi "Autorizza": solo i miei', async () => {
    expect(await call<ConnectorAuthLink[]>(as(U.socio), 'listConnectorAuthLinks', WS)).toEqual([]);
    const dev = (await rt.gateway(U.socio).select('devices', {})).find((d) => d.user_id === U.socio);
    const url =
      'https://claude.ai/api/organizations/11111111-2222-4333-8444-555555555555/mcp/start-auth/mcpsrv_01AbCdEf2GhIjKl?product_surface=cli';
    await createClaudeLoginRepository(rt.gateway(U.socio)).reportAuthLinks(WS, dev?.id as string, [
      { serverName: 'claude.ai CRM', connectorId: 'ghl', url },
    ]);
    expect(await call(as(U.socio), 'listConnectorAuthLinks', WS)).toEqual([
      { serverName: 'claude.ai CRM', connectorId: 'ghl', url },
    ]);
    expect(await call(as(U.giovanni), 'listConnectorAuthLinks', WS)).toEqual([]);
  });

  it('argomenti validati: sessione non id, codice troppo corto', async () => {
    const me = as(U.socio);
    expect((await rejects(call(me, 'submitClaudeLoginCode', WS, 'x', CODE))).code).toBe('invalid');
    expect(
      (await rejects(call(me, 'submitClaudeLoginCode', WS, '00000000-0000-4000-8000-000000000001', 'ab')))
        .code,
    ).toBe('invalid');
  });
});
