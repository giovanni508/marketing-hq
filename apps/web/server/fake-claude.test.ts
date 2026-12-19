import { join } from 'node:path';
import {
  type AgentManifest,
  draftPayloadIssues,
  type LoadedAgent,
  loadManifests,
  parseHqOutput,
} from '@hq/core';
import { listinoSpendPricer } from '@hq/costs';
import { describe, expect, it } from 'vitest';
import { createFakeResponder } from './fake-claude.ts';
import { repoRoot } from './sim-db.ts';

const loaded = loadManifests(join(repoRoot(), 'agents'));
const agents = new Map<string, LoadedAgent>(loaded.agents.map((a) => [a.manifest.id, a]));

/** Consegna del Claude finto per un agente e un'automazione, come la leggerebbe il Runner. */
async function deliver(
  agentSlug: string,
  automationId: string | null,
  options: Record<string, unknown> = {},
) {
  const responder = createFakeResponder({
    store: {
      runs: { get: async () => ({ automationId, clientId: null, input: { options, instructions: null } }) },
      clients: { get: async () => null },
    } as never,
    agents,
    now: () => new Date('2026-12-19T10:00:00Z'),
  });
  const reply = await responder(
    {
      prompt: '',
      systemPrompt: '',
      model: 'sonnet',
      allowedTools: [],
      cwd: '.',
      meta: { runId: 'run_test', agentSlug, phase: 'draft' },
    },
    0,
  );
  const parsed = parseHqOutput(typeof reply === 'string' ? reply : reply.text);
  if (!('output' in parsed)) throw new Error(parsed.issues.join('; '));
  return { output: parsed.output, manifest: agents.get(agentSlug)?.manifest as AgentManifest };
}

describe('Claude finto del runtime simulato: bozze conformi agli schemi completi dei manifest', () => {
  const cases: Array<[string, string | null, Record<string, unknown>]> = [
    ['clark-kent', 'clark-kent.risposta-recensioni', {}],
    ['clark-kent', 'clark-kent.richiesta-recensioni', {}],
    ['tony-stark', 'tony-stark.pacchetto-annunci', { includi_creativita: true }],
  ];

  it.each(cases)(
    '%s (%s): ogni bozza passa schema e controlli in creazione e in approvazione',
    async (slug, auto, opts) => {
      const { output, manifest } = await deliver(slug, auto, opts);
      expect(output.drafts.length).toBeGreaterThan(0);
      for (const d of output.drafts) {
        const action = manifest.actions.find((a) => a.id === d.actionId);
        expect(action, d.actionId).toBeTruthy();
        if (!action) continue;
        for (const stage of ['creazione', 'approvazione', 'esecuzione'] as const)
          expect(
            draftPayloadIssues(action, d.payload, {
              stage,
              estimatedCostEur: d.estimatedCostEur ?? null,
              pricer: listinoSpendPricer,
            }),
            `${slug}.${d.actionId} (${stage})`,
          ).toEqual([]);
      }
    },
  );

  it('la bozza di spesa delle creatività dichiara il costo del listino e lo stesso costEstimate', async () => {
    const { output } = await deliver('tony-stark', 'tony-stark.pacchetto-annunci', {
      includi_creativita: true,
    });
    const spend = output.drafts.find((d) => d.actionId === 'creativita-statiche');
    expect(spend?.estimatedCostEur).toBe(output.costEstimate?.eur);
    expect(output.costEstimate?.quantity).toBe(6);
  });
});
