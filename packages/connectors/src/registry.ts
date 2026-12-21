import { ConnectorSpec, type McpToolPolicies } from '@hq/core/browser';
import { z } from 'zod';
import raw from '../registry.json' with { type: 'json' };

/**
 * Registro dei connettori. Nuovo connettore = una voce in `registry.json` (+ icona), nessuna modifica al core.
 * `test: null` = chiamata innocua ancora da definire (backend/Victor Stone, dopo `claude mcp list`).
 */
export const CONNECTOR_REGISTRY: readonly ConnectorSpec[] = z.array(ConnectorSpec).parse(raw);

export const STATUS_BAR_CONNECTORS = CONNECTOR_REGISTRY.filter((c) => c.statusBar);

export function getConnector(id: string): ConnectorSpec | undefined {
  return CONNECTOR_REGISTRY.find((c) => c.id === id);
}

/** Strumenti MCP per connettore: server, letture concesse nelle run, scritture negate (vedi `toolsForRun`). */
export function mcpToolPolicies(registry: readonly ConnectorSpec[] = CONNECTOR_REGISTRY): McpToolPolicies {
  const out: Record<string, McpToolPolicies[string]> = {};
  for (const c of registry) {
    if (!c.mcp) continue;
    out[c.id] = {
      serverNames: c.mcp.serverNames,
      ...(c.mcp.toolServerNames ? { toolServerNames: c.mcp.toolServerNames } : {}),
      readTools: c.mcp.readTools ?? [],
      writeTools: c.mcp.writeTools ?? [],
      spendTools: c.mcp.spendTools ?? [],
      ...(c.mcp.budgetUnit ? { budgetUnitVerified: c.mcp.budgetUnit.verified } : {}),
    };
  }
  return out;
}
