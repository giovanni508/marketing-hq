import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import full from './generated/agent-manifests.full.json' with { type: 'json' };

/**
 * Il server online (Vercel) non ha `agents/`: legge i manifest da `server/generated/agent-manifests.full.json`. Se il
 * file resta indietro, l'app online lavora con manifest vecchi (successo il 2026-12-21: la pagina Skill diceva
 * «ghl-builder · Nessun agente la dichiara» perché mancava `skills` del costruttore GHL). Per aggiornarlo:
 * `node apps/web/scripts/agent-manifests-full.mjs` (o `pnpm --filter @hq/web sync-assets`).
 */
const agentsDir = join(dirname(fileURLToPath(import.meta.url)), '../../../agents');

describe('manifest impacchettati per il server online', () => {
  it('sono identici a agents/*/agent.json', () => {
    const fromDisk: Record<string, unknown> = {};
    for (const slug of readdirSync(agentsDir).sort()) {
      try {
        fromDisk[slug] = JSON.parse(readFileSync(join(agentsDir, slug, 'agent.json'), 'utf8'));
      } catch {
        /* non è la cartella di un agente */
      }
    }
    expect(Object.keys(full).sort()).toEqual(Object.keys(fromDisk).sort());
    for (const [slug, manifest] of Object.entries(fromDisk))
      expect(
        (full as Record<string, unknown>)[slug],
        `${slug}: rigenera con agent-manifests-full.mjs`,
      ).toEqual(manifest);
  });
});
