import { requiredCapabilitiesFor } from '@hq/core';
import { describe, expect, it } from 'vitest';
import { loadEvalSuite } from '../src/index.ts';

/**
 * BUG trovato nel giro dello Step 9 (core, da riportare all'architetto: qui non si corregge).
 * `AgentLauncher.launch` e lo scheduler richiedono al computer TUTTI i connettori di `automation.tools`, anche
 * quelli che il manifest dichiara facoltativi (`requires.optionalMcp`). Il briefing di Charles Xavier richiede
 * ghl, meta-ads, google-calendar e google-drive, ma solo google-drive è obbligatorio: con i computer demo
 * (nessuno ha Google Calendar) il job resta "queued" per sempre, mentre la UI lo lascia lanciare.
 * `it.fails` passa finché il bug c'è e diventa rosso quando viene corretto: allora va tolto il `.fails`.
 */
describe('capacità richieste dai job', () => {
  const charles = loadEvalSuite({ agents: ['charles-xavier'] }).agents[0];
  const automation = charles?.manifest.automations.find((a) => a.id === 'charles-xavier.briefing-mattino');

  it('fotografia del problema: il briefing richiede anche connettori facoltativi', () => {
    const required = requiredCapabilitiesFor(automation?.tools ?? []);
    expect(required).toContain('google-calendar');
    expect(charles?.manifest.requires.mcp).toEqual(['google-drive']);
    expect(charles?.manifest.requires.optionalMcp).toContain('google-calendar');
  });

  it.fails('BUG: un job dovrebbe richiedere solo i connettori obbligatori del manifest', () => {
    const required = requiredCapabilitiesFor(automation?.tools ?? []);
    const allowed = new Set(['claude', ...(charles?.manifest.requires.mcp ?? [])]);
    expect(required.filter((c) => !allowed.has(c))).toEqual([]);
  });
});
