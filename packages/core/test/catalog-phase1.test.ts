import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { phase1FromManifests, renderPhase1Module } from '../src/catalog/phase1-source.ts';
import { AGENT_CATALOG, AUTOMATION_CATALOG, PHASE1_ACTIVE_AGENTS } from '../src/index.ts';

/**
 * Fonte unica dello stato di Fase 1: i manifest. Il catalogo (UI, seed, chat) lo legge da `phase1.ts`, generato dai
 * manifest: se qualcuno accende un agente o un'automazione in un manifest senza rigenerare, questo test fallisce.
 */
const AGENTS_DIR = fileURLToPath(new URL('../../../agents/', import.meta.url));
const GENERATED = fileURLToPath(new URL('../src/catalog/phase1.ts', import.meta.url));
const FIX = 'esegui `pnpm --filter @hq/core catalog:phase1` e committa src/catalog/phase1.ts';

describe('catalogo e manifest: stesso stato di Fase 1', () => {
  const snapshot = phase1FromManifests(AGENTS_DIR);

  it(`phase1.ts è aggiornato ai manifest (${FIX})`, () => {
    expect(readFileSync(GENERATED, 'utf8').replace(/\r\n/g, '\n'), FIX).toBe(renderPhase1Module(snapshot));
  });

  it('ogni agente del catalogo ha lo stato del suo manifest', () => {
    for (const a of AGENT_CATALOG) expect(a.phase1, a.slug).toBe(snapshot.agents[a.slug] ?? 'coming_soon');
    expect([...PHASE1_ACTIVE_AGENTS].sort()).toEqual(
      Object.keys(snapshot.agents)
        .filter((s) => snapshot.agents[s] === 'active')
        .sort(),
    );
  });

  it('ogni automazione del catalogo ha lo stato del manifest; nessuna automazione attiva fuori catalogo', () => {
    for (const a of AUTOMATION_CATALOG)
      expect(a.phase1, a.id).toBe(snapshot.automations[a.id] ?? 'coming_soon');
    const ids = new Set(AUTOMATION_CATALOG.map((a) => a.id));
    for (const [id, s] of Object.entries(snapshot.automations))
      if (s === 'active') expect(ids.has(id), `${id} attiva nel manifest ma assente dal catalogo`).toBe(true);
  });

  it('un’automazione attiva appartiene a un agente attivo', () => {
    for (const a of AUTOMATION_CATALOG)
      if (a.phase1 === 'active') expect(snapshot.agents[a.agentSlug], a.id).toBe('active');
  });
});
