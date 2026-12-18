import type { AgentManifest } from '../contracts/index.ts';

/** Nomi dei server MCP in Claude Code per ogni id di connettore (da `packages/connectors/registry.json`). */
export type McpServerNames = Readonly<Record<string, readonly string[]>>;

const WEB_TOOLS = ['WebSearch', 'WebFetch'];

/**
 * Strumenti che Claude Code può usare per l'agente: lettura dei file, ricerca web se serve,
 * e i server MCP dichiarati nel manifest (`requires.mcp` e `requires.optionalMcp`).
 * Mai Bash, Write o Edit: i file escono solo dal runner (Drive) e le azioni reali solo dopo l'approvazione.
 */
export function allowedToolsFor(manifest: AgentManifest, mcpServerNames: McpServerNames = {}): string[] {
  const tools = new Set<string>(['Read', 'Grep', 'Glob']);
  const usesWeb =
    manifest.requires.mcp.includes('web') ||
    manifest.requires.optionalMcp.includes('web') ||
    manifest.automations.some((a) => a.tools.includes('web'));
  if (usesWeb) for (const t of WEB_TOOLS) tools.add(t);
  for (const id of [...manifest.requires.mcp, ...manifest.requires.optionalMcp]) {
    if (id === 'web') continue;
    for (const server of mcpServerNames[id] ?? [id]) tools.add(`mcp__${server}`);
  }
  return [...tools];
}

/** Contenuto di `.claude/agents/<slug>.md` per Claude Code (frontmatter + prompt di base). */
export function renderClaudeAgentFile(
  manifest: AgentManifest,
  prompt: string,
  mcpServerNames: McpServerNames = {},
): string {
  const description = `${manifest.name}: ${manifest.role} (agente di HQ Lab)`;
  const front = [
    '---',
    `name: ${manifest.id}`,
    `description: ${JSON.stringify(description)}`,
    `model: ${manifest.models.default}`,
    `tools: ${allowedToolsFor(manifest, mcpServerNames).join(', ')}`,
    '---',
    '',
  ].join('\n');
  const note = `<!-- Generato dal registry di HQ Lab da agents/${manifest.id}/. Non modificare a mano: cambia prompt.md o agent.json. -->`;
  return `${front}${note}\n\n${prompt.trim()}\n`;
}
