import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Phase1Status } from '../contracts/common.ts';

/**
 * Stato di Fase 1 letto dai manifest (solo Node: lo usano lo script `catalog:phase1` e i test, mai il browser).
 * Un'automazione senza `phase1` è "in arrivo", come nel contratto.
 */
export interface Phase1Snapshot {
  agents: Record<string, Phase1Status>;
  automations: Record<string, Phase1Status>;
}

const status = (v: unknown): Phase1Status => (v === 'active' ? 'active' : 'coming_soon');

export function phase1FromManifests(agentsDir: string): Phase1Snapshot {
  const agents: Record<string, Phase1Status> = {};
  const automations: Record<string, Phase1Status> = {};
  for (const slug of readdirSync(agentsDir).sort()) {
    const file = join(agentsDir, slug, 'agent.json');
    if (/^[_.]/.test(slug) || !existsSync(file)) continue;
    const m = JSON.parse(readFileSync(file, 'utf8')) as {
      id: string;
      phase1?: unknown;
      automations?: Array<{ id: string; phase1?: unknown }>;
    };
    agents[m.id] = status(m.phase1);
    for (const a of m.automations ?? []) automations[a.id] = status(a.phase1);
  }
  return { agents, automations };
}

const key = (k: string): string => (/^[A-Za-z_$][\w$]*$/.test(k) ? k : `'${k}'`);
const block = (rec: Record<string, Phase1Status>): string =>
  Object.keys(rec)
    .sort()
    .map((k) => `    ${key(k)}: '${rec[k]}',`)
    .join('\n');

/** Testo di `phase1.ts` (formattato come Biome, così il file generato passa il lint). */
export function renderPhase1Module(s: Phase1Snapshot): string {
  return `// File generato da \`pnpm --filter @hq/core catalog:phase1\` dai manifest in agents/: non modificarlo a mano.
import type { Phase1Status } from '../contracts/common.ts';

/** Stato di Fase 1 di agenti e automazioni, copiato dai manifest (fonte unica) per UI, seed e catalogo. */
export const MANIFEST_PHASE1: {
  agents: Readonly<Record<string, Phase1Status>>;
  automations: Readonly<Record<string, Phase1Status>>;
} = {
  agents: {
${block(s.agents)}
  },
  automations: {
${block(s.automations)}
  },
};
`;
}
