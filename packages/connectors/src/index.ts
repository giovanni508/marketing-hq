import { ConnectorSpec } from '@hq/core/browser';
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
