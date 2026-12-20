import type { InventorySnapshot } from './collect.ts';

/** Ciò che i manifest degli agenti chiedono: solo questo viene riportato a un'agenzia, con nome. */
export interface InventoryNeeds {
  skills: readonly string[];
  connectors: readonly string[];
}

/**
 * L'inventario è della persona, ma ogni agenzia deve vedere solo ciò che serve ai suoi agenti (nomi di skill
 * personali, plugin e server MCP possono contenere domini di clienti di un'altra agenzia). Restano le skill e i
 * connettori richiesti dai manifest; il resto diventa un solo conteggio "altri N", senza nomi. I segnaposto
 * rispettano i contratti (nessuna modifica): nome "altri N", origine `user`, stato neutro.
 */
export function scopeInventory(snapshot: InventorySnapshot, needs: InventoryNeeds): InventorySnapshot {
  const wantSkills = new Set(needs.skills.map((s) => s.toLowerCase()));
  const wantConnectors = new Set(needs.connectors);
  const skills = snapshot.skills.filter((s) => wantSkills.has(s.name.toLowerCase()));
  const mcpServers = snapshot.mcpServers.filter(
    (m) => m.connectorId !== null && wantConnectors.has(m.connectorId),
  );
  // un plugin si nomina solo se una skill richiesta viene da lui
  const wantedPlugins = new Set(skills.flatMap((s) => (s.origin === 'plugin' && s.plugin ? [s.plugin] : [])));
  const plugins = snapshot.plugins.filter((p) => wantedPlugins.has(p.name));

  const otherSkills = snapshot.skills.length - skills.length;
  const otherPlugins = snapshot.plugins.length - plugins.length;
  const otherServers = snapshot.mcpServers.length - mcpServers.length;
  if (otherSkills > 0)
    skills.push({
      name: `altre ${otherSkills}`,
      description: null,
      origin: 'user',
      enabled: true,
      inRuns: null,
    });
  if (otherPlugins > 0)
    plugins.push({ name: `altri ${otherPlugins}`, marketplace: null, version: null, enabled: true });
  if (otherServers > 0)
    mcpServers.push({ name: `altri ${otherServers}`, connectorId: null, status: 'unknown' });
  return { claudeVersion: snapshot.claudeVersion, skills, plugins, mcpServers };
}
