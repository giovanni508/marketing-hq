import type { AgentManifest } from '../contracts/index.ts';

/** Nomi dei server MCP in Claude Code per ogni id di connettore (da `packages/connectors/registry.json`). */
export type McpServerNames = Readonly<Record<string, readonly string[]>>;

/**
 * Strumenti MCP di SOLA LETTURA per ogni id di connettore (nomi dei tool senza prefisso, es. `get_insights`).
 * Un connettore senza elenco non concede nessuno strumento: si fallisce chiusi.
 */
export type McpReadTools = Readonly<Record<string, readonly string[]>>;

const WEB_TOOLS = ['WebSearch', 'WebFetch'];

/**
 * Strumenti che Claude Code può usare per l'agente: lettura dei file, ricerca web se serve,
 * e gli strumenti MCP di sola lettura dei connettori dichiarati nel manifest (`requires.mcp` e
 * `requires.optionalMcp`), elencati in `mcpReadTools`.
 * Mai un intero server MCP (`mcp__ghl` concederebbe anche invii, pubblicazioni e spese durante la bozza,
 * senza approvazione) e mai Bash, Write o Edit: i file escono solo dal runner (Drive) e le azioni reali
 * solo dopo l'approvazione, dall'esecutore delle bozze approvate.
 */
export function allowedToolsFor(
  manifest: AgentManifest,
  mcpServerNames: McpServerNames = {},
  mcpReadTools: McpReadTools = {},
): string[] {
  const tools = new Set<string>(['Read', 'Grep', 'Glob']);
  const usesWeb =
    manifest.requires.mcp.includes('web') ||
    manifest.requires.optionalMcp.includes('web') ||
    manifest.automations.some((a) => a.tools.includes('web'));
  if (usesWeb) for (const t of WEB_TOOLS) tools.add(t);
  for (const id of [...manifest.requires.mcp, ...manifest.requires.optionalMcp]) {
    if (id === 'web') continue;
    const readTools = mcpReadTools[id] ?? [];
    for (const server of mcpServerNames[id] ?? [id]) {
      for (const tool of readTools) {
        // Solo nomi semplici: niente caratteri jolly né separatori che allarghino la regola.
        if (/^[A-Za-z0-9_-]+$/.test(tool)) tools.add(`mcp__${server}__${tool}`);
      }
    }
  }
  return [...tools];
}

/** Contenuto di `.claude/agents/<slug>.md` per Claude Code (frontmatter + prompt di base). */
export function renderClaudeAgentFile(
  manifest: AgentManifest,
  prompt: string,
  mcpServerNames: McpServerNames = {},
  mcpReadTools: McpReadTools = {},
): string {
  const description = `${manifest.name}: ${manifest.role} (agente di HQ Lab)`;
  const front = [
    '---',
    `name: ${manifest.id}`,
    `description: ${JSON.stringify(description)}`,
    `model: ${manifest.models.default}`,
    `tools: ${allowedToolsFor(manifest, mcpServerNames, mcpReadTools).join(', ')}`,
    '---',
    '',
  ].join('\n');
  const note = `<!-- Generato dal registry di HQ Lab da agents/${manifest.id}/. Non modificare a mano: cambia prompt.md o agent.json. -->`;
  return `${front}${note}\n\n${prompt.trim()}\n`;
}
