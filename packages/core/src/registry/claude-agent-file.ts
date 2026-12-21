import type { ActionSpec, AgentManifest, McpToolPolicies, McpToolPolicy } from '../contracts/index.ts';
import { META_NEVER_IN_RUNS } from '../guard/meta-scope.ts';

/** Letture del registro mai concesse alle run degli agenti, per connettore (decisione 481). */
const NEVER_IN_RUNS: Readonly<Record<string, readonly string[]>> = { 'meta-ads': META_NEVER_IN_RUNS };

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
  /** Da passare a Claude Code come `allowedTools`: letture. Mai uno strumento di scrittura. */
  allowed: string[];
  /** Da passare a Claude Code come `disallowedTools` (in più a quelli sempre negati). */
  disallowed: string[];
  /** Strumento di scrittura della bozza approvata, senza prefisso (null se nessuno o non determinabile). */
  writeTool: string | null;
  /**
   * Nomi completi con cui lo strumento di scrittura può comparire. Non sono in `allowed`: la chiamata la lascia
   * passare solo la guardia delle azioni (hook PreToolUse), e solo se identica alla bozza approvata.
   */
  writeToolNames: string[];
  /**
   * Nomi completi degli strumenti che scrivono ma che la guardia lascia passare solo per letture verificate
   * (`options.guardedReads`, es. `execute_operation` di GHL con le sole operazioni GET). Non sono in `allowed` né in
   * `disallowed`: ogni chiamata la decide l'hook.
   */
  guardedReadNames: string[];
  /** Letture concesse (nomi completi) per connettore: serve alle regole per chiamata (es. `metaScope`). */
  readsByConnector: Record<string, string[]>;
}

/**
 * Forma confrontabile di un nome di server (come `normalizeServerName` di @hq/connectors): senza i prefissi
 * "claude.ai " e "plugin:<origine>:", minuscolo, senza spazi, trattini e underscore.
 */
export function normalizeMcpServerName(name: string): string {
  return name
    .trim()
    .replace(CLAUDE_AI_PREFIX, '')
    .replace(/^plugin:[^:]+:/i, '')
    .toLowerCase()
    .replace(/[\s_-]+/g, '');
}

/** Nomi dei server di un connettore: quelli del registro (anche come claude.ai) e quelli reali che corrispondono. */
function serversOf(p: McpToolPolicy, realServerNames: readonly string[]): string[] {
  const names = [...p.serverNames, ...(p.toolServerNames ?? [])];
  const wanted = new Set(names.map(normalizeMcpServerName));
  const real = realServerNames.filter((r) => wanted.has(normalizeMcpServerName(r)));
  return [...new Set([...names.flatMap(mcpServerVariants), ...real.map((r) => r.trim())])];
}

/**
 * Strumenti di una run: lettura dei file, web se serve, e gli strumenti MCP di SOLA lettura dei connettori del
 * manifest. Scritture e spese note sono negate con tutti i nomi noti del server: quelli del registro, la forma
 * claude.ai e i nomi reali di `claude mcp list` (`realServerNames`). Con una bozza approvata
 * (`approvedAction`) si individua lo strumento di scrittura di quell'azione (`mcpTool`, oppure l'unico del
 * connettore), che non viene negato ma nemmeno concesso: lo concede solo la guardia delle azioni.
 * Il divieto non dipende da questi nomi: la guardia nega comunque ogni strumento MCP non elencato.
 */
export function toolsForRun(
  manifest: AgentManifest,
  policies: McpToolPolicies,
  options: {
    approvedAction?: ActionSpec | null;
    excludeConnectors?: readonly string[];
    realServerNames?: readonly string[];
    /**
     * Strumenti di scrittura da lasciare alla guardia per le sole letture (connettore → nomi senza prefisso). Solo
     * nelle run senza bozza approvata e solo per i connettori del manifest non esclusi; la regola delle letture la
     * scrive il runner nella policy della guardia (es. `ghlReads`).
     */
    guardedReads?: Readonly<Record<string, readonly string[]>>;
    /**
     * Spesa approvata dal Capo con il gate di spesa passato (lo verifica il runner prima): solo allora un'azione di
     * livello `spend` può avere lo strumento di scrittura (decisione 480). Senza, le spese non passano da una run.
     */
    spendApproved?: boolean;
  } = {},
): RunTools {
  const real = options.realServerNames ?? [];
  const allowed = new Set<string>(['Read', 'Grep', 'Glob']);
  const usesWeb =
    manifest.requires.mcp.includes('web') ||
    manifest.requires.optionalMcp.includes('web') ||
    manifest.automations.some((a) => a.tools.includes('web'));
  if (usesWeb) for (const t of WEB_TOOLS) allowed.add(t);
  const excluded = new Set(options.excludeConnectors ?? []);
  const readsByConnector: Record<string, string[]> = {};
  for (const id of [...manifest.requires.mcp, ...manifest.requires.optionalMcp]) {
    const p = policies[id];
    if (!p || excluded.has(id)) continue;
    const never = NEVER_IN_RUNS[id] ?? [];
    const names = new Set<string>();
    for (const server of serversOf(p, real))
      for (const tool of p.readTools) {
        if (never.includes(tool)) continue;
        const name = mcpToolName(server, tool);
        if (name) {
          allowed.add(name);
          names.add(name);
        }
      }
    readsByConnector[id] = [...names];
  }

  let writeTool: string | null = null;
  const approved = options.approvedAction;
  // le spese passano da una run solo con l'ok del Capo e il gate di spesa già passati (`spendApproved`)
  const levelOk =
    approved?.level === 'action' || (approved?.level === 'spend' && options.spendApproved === true);
  if (approved?.connector && levelOk && !excluded.has(approved.connector)) {
    const p = policies[approved.connector];
    if (p) {
      if (approved.mcpTool) writeTool = p.writeTools.includes(approved.mcpTool) ? approved.mcpTool : null;
      else if (p.writeTools.length === 1) writeTool = p.writeTools[0] ?? null;
    }
  }

  const disallowed = new Set<string>();
  const writeToolNames = new Set<string>();
  // 1) lo strumento di scrittura della bozza approvata, con tutti i nomi dei server del suo connettore (anche
  //    `toolServerNames`: es. meta_ads_write è servito dal server Higgsfield)
  if (writeTool && approved?.connector) {
    const p = policies[approved.connector];
    if (p)
      for (const server of serversOf(p, real)) {
        const name = mcpToolName(server, writeTool);
        if (name) writeToolNames.add(name);
      }
  }
  // 2) tutto il resto che scrive o spende è negato. Un nome che è la scrittura approvata non lo nega la lista
  //    delle scritture di un altro connettore dello stesso server (Higgsfield elenca meta_ads_write per negarlo
  //    nelle run che non lo hanno approvato); le spese sono negate sempre, senza eccezioni.
  for (const p of Object.values(policies))
    for (const server of serversOf(p, real)) {
      for (const tool of p.writeTools) {
        const name = mcpToolName(server, tool);
        if (name && !writeToolNames.has(name)) disallowed.add(name);
      }
      for (const tool of p.spendTools ?? []) {
        const name = mcpToolName(server, tool);
        if (name) disallowed.add(name);
      }
    }
  // 3) letture guardate: lo strumento non si nega (lo decide l'hook chiamata per chiamata), ma nemmeno si concede
  const guardedReadNames = new Set<string>();
  const declared = new Set([...manifest.requires.mcp, ...manifest.requires.optionalMcp]);
  if (!approved)
    for (const [id, guardedTools] of Object.entries(options.guardedReads ?? {})) {
      const p = policies[id];
      if (!p || excluded.has(id) || !declared.has(id)) continue;
      for (const server of serversOf(p, real))
        for (const tool of guardedTools) {
          if (!p.writeTools.includes(tool)) continue; // solo strumenti noti del connettore
          const name = mcpToolName(server, tool);
          if (name) guardedReadNames.add(name);
        }
    }
  // uno strumento che spende resta negato anche se qualcuno lo elencasse come lettura guardata
  for (const p of Object.values(policies))
    for (const server of serversOf(p, real))
      for (const tool of p.spendTools ?? []) {
        const name = mcpToolName(server, tool);
        if (name) guardedReadNames.delete(name);
      }
  for (const n of guardedReadNames) disallowed.delete(n);
  for (const n of disallowed) writeToolNames.delete(n);
  for (const n of [...allowed]) if (disallowed.has(n)) allowed.delete(n);
  for (const id of Object.keys(readsByConnector))
    readsByConnector[id] = (readsByConnector[id] ?? []).filter((n) => allowed.has(n));
  return {
    readsByConnector,
    allowed: [...allowed],
    disallowed: [...disallowed],
    writeTool,
    writeToolNames: [...writeToolNames],
    guardedReadNames: [...guardedReadNames],
  };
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
