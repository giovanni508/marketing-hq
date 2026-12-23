/**
 * Id dei connettori usati nel catalogo. Le specifiche complete (MCP, test, proprietà) stanno in
 * `packages/connectors/registry.json`; qui solo gli id che non sono connettori MCP.
 */
export const PSEUDO_TOOLS = ['web', 'playbook', 'agents', 'evals', 'hq', '*'] as const;
