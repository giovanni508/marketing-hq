import type { ActionSpec, AgentManifest, McpToolPolicies, McpToolPolicy } from '../contracts/index.ts';

/** Nomi dei server MCP in Claude Code per ogni id di connettore (da `packages/connectors/registry.json`). */
export type McpServerNames = Readonly<Record<string, readonly string[]>>;

/**
 * Strumenti MCP di SOLA LETTURA per ogni id di connettore (nomi dei tool senza prefisso, es. `get_insights`).
 * Un connettore senza elenco non concede nessuno strumento: si fallisce chiusi.
 */
export type McpReadTools = Readonly<Record<string, readonly string[]>>;

const WEB_TOOLS = ['WebSearch', 'WebFetch'];

export type { McpToolPolicies, McpToolPolicy } from '../contracts/connector.ts';

/**
 * Nome dello strumento in Claude Code: `mcp__<server>__<tool>`, con i caratteri del nome del server che non
 * sono lettere, cifre, `_` o `-` sostituiti da `_` (come fa Claude Code, es. "Meta Ads" → "Meta_Ads").
 */
export function mcpToolName(server: string, tool: string): string | null {
  const name = server.trim();
  let s = name.replace(/[^A-Za-z0-9_-]/g, '_');
  // i connettori di claude.ai ("claude.ai CRM") hanno anche gli underscore compattati e senza bordi
  if (CLAUDE_AI_PREFIX.test(name)) s = s.replace(/_+/g, '_').replace(/^_|_$/g, '');
  if (!s || !/^[A-Za-z0-9_-]+$/.test(tool)) return null;
  return `mcp__${s}__${tool}`;
}

const CLAUDE_AI_PREFIX = /^claude\.ai\s/i;

/**
 * Nomi con cui lo stesso server può comparire in Claude Code: come è scritto nel registro e, se non lo è già,
 * come connettore di claude.ai (`claude mcp list` mostra "claude.ai CRM", gli strumenti si chiamano
 * `mcp__claude_ai_CRM__...`). Senza la seconda forma le scritture di un connettore claude.ai non sarebbero negate.
 */
export function mcpServerVariants(server: string): string[] {
  const name = server.trim();
  return CLAUDE_AI_PREFIX.test(name) ? [name] : [name, `claude.ai ${name}`];
}

export interface RunTools {
  allowed: string[];
  /** Da passare a Claude Code come `disallowedTools` (in più a quelli sempre negati). */
  disallowed: string[];
  /** Strumento di scrittura concesso per la bozza approvata (null se nessuno o non determinabile). */
  writeTool: string | null;
}

/**
 * Strumenti di una run: lettura dei file, web se serve, e gli strumenti MCP di SOLA lettura dei connettori del
 * manifest. Tutti gli strumenti di scrittura noti sono negati. Con una bozza approvata (`approvedAction`) si
 * concede in più SOLO lo strumento di scrittura di quell'azione (`mcpTool`, oppure l'unico del connettore).
 */
export function toolsForRun(
  manifest: AgentManifest,
  policies: McpToolPolicies,
  options: { approvedAction?: ActionSpec | null; excludeConnectors?: readonly string[] } = {},
): RunTools {
  const allowed = new Set<string>(['Read', 'Grep', 'Glob']);
  const usesWeb =
    manifest.requires.mcp.includes('web') ||
    manifest.requires.optionalMcp.includes('web') ||
    manifest.automations.some((a) => a.tools.includes('web'));
  if (usesWeb) for (const t of WEB_TOOLS) allowed.add(t);
  const excluded = new Set(options.excludeConnectors ?? []);
  for (const id of [...manifest.requires.mcp, ...manifest.requires.optionalMcp]) {
    const p = policies[id];
    if (!p || excluded.has(id)) continue;
    for (const server of p.serverNames.flatMap(mcpServerVariants))
      for (const tool of p.readTools) {
        const name = mcpToolName(server, tool);
        if (name) allowed.add(name);
      }
  }

  let writeTool: string | null = null;
  const approved = options.approvedAction;
  if (approved?.connector && !excluded.has(approved.connector)) {
    const p = policies[approved.connector];
    if (p) {
      if (approved.mcpTool) writeTool = p.writeTools.includes(approved.mcpTool) ? approved.mcpTool : null;
      else if (p.writeTools.length === 1) writeTool = p.writeTools[0] ?? null;
    }
  }

  const disallowed = new Set<string>();
  for (const [id, p] of Object.entries(policies))
    for (const server of p.serverNames.flatMap(mcpServerVariants))
      for (const tool of p.writeTools) {
        const name = mcpToolName(server, tool);
        if (!name) continue;
        if (writeTool && id === approved?.connector && tool === writeTool) allowed.add(name);
        else disallowed.add(name);
      }
  return { allowed: [...allowed], disallowed: [...disallowed], writeTool };
}

/** Da registry.json in forma di politiche (per chi ha ancora le due mappe separate). */
export function policiesFromMaps(names: McpServerNames, readTools: McpReadTools): McpToolPolicies {
  const out: Record<string, McpToolPolicy> = {};
  for (const id of new Set([...Object.keys(names), ...Object.keys(readTools)]))
    out[id] = { serverNames: names[id] ?? [id], readTools: readTools[id] ?? [], writeTools: [] };
  return out;
}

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
  /** Strumenti dal registro connettori: se presenti, sostituiscono le due mappe precedenti. */
  mcpTools?: McpToolPolicies,
): string {
  const tools = mcpTools
    ? toolsForRun(manifest, mcpTools).allowed
    : allowedToolsFor(manifest, mcpServerNames, mcpReadTools);
  const description = `${manifest.name}: ${manifest.role} (agente di HQ Lab)`;
  const front = [
    '---',
    `name: ${manifest.id}`,
    `description: ${JSON.stringify(description)}`,
    `model: ${manifest.models.default}`,
    `tools: ${tools.join(', ')}`,
    '---',
    '',
  ].join('\n');
  const note = `<!-- Generato dal registry di HQ Lab da agents/${manifest.id}/. Non modificare a mano: cambia prompt.md o agent.json. -->`;
  return `${front}${note}\n\n${prompt.trim()}\n`;
}
