/**
 * Rigenera `src/catalog/phase1.ts` dai manifest `agents/<slug>/agent.json` (fonte unica dello stato di Fase 1).
 * Uso: `pnpm --filter @hq/core catalog:phase1` (dopo aver acceso o spento agenti e automazioni nei manifest).
 * Il test `catalog-phase1.test.ts` fallisce se il file generato non corrisponde ai manifest.
 */
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { phase1FromManifests, renderPhase1Module } from '../src/catalog/phase1-source.ts';

const agentsDir = fileURLToPath(new URL('../../../agents/', import.meta.url));
const target = fileURLToPath(new URL('../src/catalog/phase1.ts', import.meta.url));
const snapshot = phase1FromManifests(agentsDir);
writeFileSync(target, renderPhase1Module(snapshot));
console.log(
  `phase1.ts rigenerato: ${Object.values(snapshot.agents).filter((s) => s === 'active').length} agenti e ${
    Object.values(snapshot.automations).filter((s) => s === 'active').length
  } automazioni attivi.`,
);
