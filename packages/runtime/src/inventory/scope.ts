import { INVENTORY_FORBIDDEN } from '@hq/core';
import type { InventorySnapshot } from './collect.ts';

/**
 * Oltre questa dimensione (JSON delle skill) le descrizioni delle skill che gli agenti non usano si tolgono: il
 * database rifiuta un inventario sopra 256 KB in tutto, e un rifiuto lascerebbe la pagina Skill senza aggiornamenti.
 */
export const INVENTORY_SKILLS_MAX_BYTES = 180_000;

/** Ciò che i manifest degli agenti chiedono: di plugin e server MCP solo questo viene riportato a un'agenzia, con nome. */
export interface InventoryNeeds {
  skills: readonly string[];
  connectors: readonly string[];
}

/**
 * L'inventario è della persona; ogni agenzia per cui il computer lavora lo riceve così:
 * - **skill: tutte, con nome e descrizione breve** (già ripulita da percorsi ed email da `collect`). Richiesta di
 *   Giovanni (decisione 446): la pagina Skill deve elencarle, non scrivere «altre 323». Prima (decisione 330) restavano
 *   solo quelle dei manifest, perché un nome di skill personale può citare un cliente di un'altra agenzia: è il prezzo
 *   accettato, chi non vuole può non abilitare quell'agenzia su questo computer;
 * - plugin e server MCP: solo quelli che servono agli agenti (i server MCP spesso hanno nel nome il dominio di un
 *   cliente), il resto diventa un solo conteggio "altri N", senza nomi. I segnaposto rispettano i contratti.
 */
export function scopeInventory(snapshot: InventorySnapshot, needs: InventoryNeeds): InventorySnapshot {
  const wantSkills = new Set(needs.skills.map((s) => s.toLowerCase()));
  const wantConnectors = new Set(needs.connectors);
  // un nome che il database rifiuterebbe (percorso, email) farebbe scartare tutto l'inventario: quella skill si salta
  let skills = snapshot.skills.filter((s) => !INVENTORY_FORBIDDEN.test(s.name));
  if (JSON.stringify(skills).length > INVENTORY_SKILLS_MAX_BYTES)
    skills = skills.map((s) => (wantSkills.has(s.name.toLowerCase()) ? s : { ...s, description: null }));
  const mcpServers = snapshot.mcpServers.filter(
    (m) => m.connectorId !== null && wantConnectors.has(m.connectorId),
  );
  // un plugin si nomina solo se una skill richiesta dai manifest viene da lui
  const wantedPlugins = new Set(
    skills.flatMap((s) =>
      wantSkills.has(s.name.toLowerCase()) && s.origin === 'plugin' && s.plugin ? [s.plugin] : [],
    ),
  );
  const plugins = snapshot.plugins.filter((p) => wantedPlugins.has(p.name));

  const otherPlugins = snapshot.plugins.length - plugins.length;
  const otherServers = snapshot.mcpServers.length - mcpServers.length;
  if (otherPlugins > 0)
    plugins.push({ name: `altri ${otherPlugins}`, marketplace: null, version: null, enabled: true });
  if (otherServers > 0)
    mcpServers.push({ name: `altri ${otherServers}`, connectorId: null, status: 'unknown' });
  return { claudeVersion: snapshot.claudeVersion, skills, plugins, mcpServers };
}
