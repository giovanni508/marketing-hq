import {
  type AgentManifest,
  type AutomationSpec,
  type GhlReadsSpec,
  isAutomationActive,
} from '../contracts/index.ts';
import { GHL_READ_GROUPS, type GhlReadGroup } from '../guard/ghl-reads.ts';

/**
 * Dati di GoHighLevel che un lavoro può leggere, oltre alla configurazione (decisione 548): quelli della sua automazione.
 * Un lancio libero non ne indica una: valgono le automazioni attive che usano quell'azione o, senza azione, tutte
 * quelle attive dell'agente, così non sa fare meno di quando parte da un'automazione.
 */
export function ghlReadsFor(
  manifest: Pick<AgentManifest, 'phase1' | 'automations'>,
  automation: Pick<AutomationSpec, 'ghlReads'> | null = null,
  actionId: string | null = null,
): GhlReadsSpec {
  const specs = automation
    ? [automation.ghlReads]
    : manifest.automations
        .filter((a) => isAutomationActive(manifest, a) && (!actionId || a.actionId === actionId))
        .map((a) => a.ghlReads);
  const wanted = new Set(specs.flatMap((s) => s?.groups ?? []));
  return {
    // sempre nello stesso ordine
    groups: (Object.keys(GHL_READ_GROUPS) as GhlReadGroup[]).filter((g) => wanted.has(g)),
    names: specs.some((s) => s?.names === true),
  };
}
