import { AgentManifest, type LoadedAgent } from '@hq/core';
import full from '../generated/agent-manifests.full.json' with { type: 'json' };

/**
 * Manifest degli agenti impacchettati nel deploy (`server/generated/agent-manifests.full.json`, scritto da
 * `sync-assets`): su Vercel non c'è la cartella `agents/`. Servono a controllare le bozze e il lancio; i prompt li
 * usa il computer, qui il testo è vuoto.
 */
export function loadPackagedManifests(source: Record<string, unknown> = full as Record<string, unknown>): {
  get(slug: string): LoadedAgent | undefined;
  size: number;
} {
  const map = new Map<string, LoadedAgent>();
  for (const [slug, raw] of Object.entries(source)) {
    const parsed = AgentManifest.safeParse(raw);
    if (!parsed.success) {
      console.warn(`[hq] manifest di ${slug} scartato: ${parsed.error.issues[0]?.message ?? 'non valido'}`);
      continue;
    }
    map.set(parsed.data.id, { manifest: parsed.data, prompt: '', dir: '' });
  }
  return { get: (slug) => map.get(slug), size: map.size };
}

let cached: ReturnType<typeof loadPackagedManifests> | null = null;
export const packagedManifests = (): ReturnType<typeof loadPackagedManifests> =>
  (cached ??= loadPackagedManifests());
