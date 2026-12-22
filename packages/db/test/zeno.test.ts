import { fileURLToPath } from 'node:url';
import {
  AgentLauncher,
  AgentRegistry,
  FakeExecutor,
  FURY_ORDER_AUTOMATION,
  Runner,
  RunnerRefusal,
  renderHqOutput,
} from '@hq/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CLIENT, createWorld, DEVICE, U, type World, WS } from './world.ts';

/**
 * Zeno (nick-fury, decisione 133): gli ordini della consolle portano il cliente dell'ordine (catena per il cliente,
 * altrimenti piano di workspace) e la run dell'orchestratore riceve lo stato della squadra come dati.
 */
const REAL_AGENTS = fileURLToPath(new URL('../../../agents/', import.meta.url));

let w: World;
let real: AgentRegistry;
beforeAll(async () => {
  w = await createWorld();
  real = new AgentRegistry({ store: w.capo, agentsDir: REAL_AGENTS });
  await real.sync(WS);
});
afterAll(async () => {
  await w.close();
});

const launcher = () => new AgentLauncher({ store: w.operatore, agents: real });

describe('ordine a Zeno dalla consolle', () => {
  it('con un cliente e Zeno spento per lui: rifiuto chiaro (accendilo, oppure ordine senza cliente)', async () => {
    await w.capo.clients.setAgentEnabled(CLIENT, 'nick-fury', false);
    const err = await launcher()
      .orderToFury({ workspaceId: WS, clientId: CLIENT, text: 'Lancia la promo di gennaio' }, U.operatore)
      .catch((e) => e);
    expect(err).toBeInstanceOf(RunnerRefusal);
    expect(err.code).toBe('agent_off_for_client');
    expect(err.message).toMatch(/Zeno .* spento per Palestra Demo Pilota/);
    expect(err.message).toMatch(/senza cliente per un piano di workspace/);
  });

  it('con un cliente e Zeno acceso: catena per quel cliente (automazione catena-da-obiettivo)', async () => {
    await w.capo.clients.setAgentEnabled(CLIENT, 'nick-fury', true);
    const r = await launcher().orderToFury(
      { workspaceId: WS, clientId: CLIENT, text: 'Lancia la promo di gennaio' },
      U.operatore,
    );
    expect(r.job).toMatchObject({
      agentSlug: 'nick-fury',
      clientId: CLIENT,
      automationId: FURY_ORDER_AUTOMATION,
      payload: { instructions: 'Lancia la promo di gennaio' },
      requiredCapabilities: ['claude'],
    });
  });

  it('senza cliente: piano di workspace', async () => {
    const r = await launcher().orderToFury(
      { workspaceId: WS, clientId: null, text: 'Come organizziamo gennaio?' },
      U.operatore,
    );
    expect(r.job).toMatchObject({
      agentSlug: 'nick-fury',
      clientId: null,
      automationId: FURY_ORDER_AUTOMATION,
    });
  });
});

describe('stato della squadra nel contesto di Zeno', () => {
  const zenoOut = (clientless: boolean) =>
    renderHqOutput({
      schema: 'hq-output/1',
      agent: 'nick-fury',
      automationId: FURY_ORDER_AUTOMATION,
      status: 'nothing_to_do',
      summary: clientless ? 'Niente da pianificare (workspace)' : 'Niente da pianificare',
    });
  const run = (agentSlug: string, clientId: string | null, text: string, automationId: string | null) => {
    const ex = new FakeExecutor(() => text);
    const runner = new Runner({ store: w.operatore, executor: ex, drive: w.drive, bus: w.bus, agents: real });
    return runner
      .launch({
        workspaceId: WS,
        agentSlug,
        clientId,
        automationId,
        launchedBy: U.operatore,
        deviceId: DEVICE.operatore,
      })
      .then(() => ex.calls[0]?.prompt ?? '');
  };

  it('con un cliente: accensioni e automazioni accese per lui, spie dei connettori, spesa residua', async () => {
    await w.capo.clients.setAgentEnabled(CLIENT, 'nick-fury', true);
    await w.capo.clients.setAgentEnabled(CLIENT, 'clark-kent', true);
    await w.capo.clients.setAgentEnabled(CLIENT, 'tony-stark', false);
    // le recensioni di Nilo partono spente: si accendono per il cliente
    await w.capo.clients.setAutomationOverride({
      workspaceId: WS,
      clientId: CLIENT,
      agentSlug: 'clark-kent',
      automationId: 'clark-kent.risposta-recensioni',
      enabled: true,
      options: {},
    });
    const prompt = await run('nick-fury', CLIENT, zenoOut(false), FURY_ORDER_AUTOMATION);
    expect(prompt).toContain('## Stato della squadra (dal DB, al momento del lancio)');
    expect(prompt).toMatch(/\| `clark-kent` \| Nilo \| attivo \| sì \| .*`clark-kent\.risposta-recensioni`/);
    expect(prompt).toMatch(/\| `tony-stark` \| [^|]+ \| attivo \| no \| — \|/);
    expect(prompt).toContain('### Spie dei connettori');
    expect(prompt).toMatch(/Tetto mensile del workspace: 0 €; speso nel mese: [\d.]+ €; residuo: 0 €/);
  });

  it('senza cliente: su quanti clienti è acceso ogni agente', async () => {
    const prompt = await run('nick-fury', null, zenoOut(true), FURY_ORDER_AUTOMATION);
    expect(prompt).toContain('Run di workspace');
    expect(prompt).toMatch(/\| `clark-kent` \| Nilo \| attivo \| 1 clienti \|/);
  });

  it('gli altri agenti non ricevono lo stato della squadra', async () => {
    await w.capo.clients.setAgentEnabled(CLIENT, 'diana-prince', true);
    const out = renderHqOutput({
      schema: 'hq-output/1',
      agent: 'diana-prince',
      automationId: null,
      status: 'nothing_to_do',
      summary: 'Niente da tradurre',
    });
    const prompt = await run('diana-prince', CLIENT, out, null);
    expect(prompt).not.toContain('Stato della squadra');
  });
});
