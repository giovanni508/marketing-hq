import type { DeviceInventory } from '@hq/core';

/**
 * Inventario dimostrativo dei computer simulati (sezione "Skill"): in produzione lo scrive il runner di ogni computer
 * (`pnpm hq:computer`, pezzo B7); in simulazione non c'è un Claude Code vero da leggere, quindi se ne finge uno.
 * Solo nomi, descrizioni brevi e stati, come nel contratto (mai percorsi, email o contenuti).
 */
export function demoInventory(
  deviceId: string,
  index: number,
): Omit<DeviceInventory, 'workspaceId' | 'userId' | 'reportedAt'> {
  const first = index === 0;
  return {
    deviceId,
    claudeVersion: '2.1.301',
    skills: [
      {
        name: 'ghl-builder',
        description: 'Costruire e verificare funnel, workflow e form su GoHighLevel',
        origin: 'project',
        enabled: first,
        inRuns: first ? null : false,
      },
      {
        name: 'frontend-design',
        description: 'Interfacce curate e senza look generico',
        origin: 'plugin',
        plugin: 'frontend-design',
        enabled: true,
        inRuns: false,
      },
      {
        name: 'pdf',
        description: 'Leggere e compilare file PDF',
        origin: 'user',
        enabled: true,
        inRuns: first ? true : null,
      },
    ],
    plugins: [
      { name: 'frontend-design', marketplace: 'claude-plugins-official', version: '1.2.0', enabled: true },
    ],
    mcpServers: [
      { name: 'claude.ai Google Drive', connectorId: 'google-drive', status: 'connected' },
      { name: 'claude.ai Dropbox', connectorId: 'dropbox', status: first ? 'connected' : 'needs_auth' },
      { name: 'ghl', connectorId: 'ghl', status: 'connected' },
      ...(first
        ? [
            { name: 'claude.ai Gmail', connectorId: 'gmail', status: 'needs_auth' as const },
            { name: 'claude.ai Asana', connectorId: 'asana', status: 'needs_auth' as const },
          ]
        : []),
    ],
  };
}
