import type { ConnectorSpec } from '@hq/core/browser';
import type { McpServerEntry } from './mcp-list.ts';
import { CONNECTOR_REGISTRY } from './registry.ts';

/**
 * Nomi MCP aggiuntivi per connettori che nel registro non hanno un server MCP "obbligatorio"
 * (Google Drive lo gestisce l'app con OAuth; l'MCP di Claude, se c'è, è solo un extra per gli agenti).
 */
export const OPTIONAL_MCP_ALIASES: Readonly<Record<string, readonly string[]>> = {
  'google-drive': ['Google Drive', 'google-drive', 'gdrive'],
};

/** Prefissi con cui Claude Code decora i nomi: "claude.ai Nome", "plugin:origine:nome". */
const PREFIXES = [/^claude\.ai\s+/i, /^plugin:[^:]+:/i];

/** Forma confrontabile di un nome di server: senza prefissi, minuscolo, senza spazi, trattini e underscore. */
export function normalizeServerName(name: string): string {
  let n = name.trim();
  for (const p of PREFIXES) n = n.replace(p, '');
  return n.toLowerCase().replace(/[\s_-]+/g, '');
}

export function serverNamesFor(spec: ConnectorSpec): string[] {
  return [...(spec.mcp?.serverNames ?? []), ...(OPTIONAL_MCP_ALIASES[spec.id] ?? [])];
}

/** Server MCP che corrisponde al connettore. Con più corrispondenze preferisce quello collegato. */
export function findServerFor(spec: ConnectorSpec, servers: McpServerEntry[]): McpServerEntry | null {
  const wanted = new Set(serverNamesFor(spec).map(normalizeServerName));
  if (wanted.size === 0) return null;
  const matches = servers.filter((s) => wanted.has(normalizeServerName(s.name)));
  return matches.find((m) => m.state === 'connected') ?? matches[0] ?? null;
}

/** Mappa servizio → server MCP per tutti i connettori del registro. */
export function mapServersToConnectors(
  servers: McpServerEntry[],
  registry: readonly ConnectorSpec[] = CONNECTOR_REGISTRY,
): Array<{ connector: ConnectorSpec; server: McpServerEntry | null }> {
  return registry.map((connector) => ({ connector, server: findServerFor(connector, servers) }));
}

/** Server presenti in Claude Code che nessun connettore del registro rivendica (utile per suggerire nuove voci). */
export function unclaimedServers(
  servers: McpServerEntry[],
  registry: readonly ConnectorSpec[] = CONNECTOR_REGISTRY,
): McpServerEntry[] {
  const claimed = new Set(registry.flatMap((c) => serverNamesFor(c).map(normalizeServerName)));
  return servers.filter((s) => !claimed.has(normalizeServerName(s.name)));
}
