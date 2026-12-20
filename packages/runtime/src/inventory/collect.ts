import { homedir } from 'node:os';
import { join } from 'node:path';
import { CONNECTOR_REGISTRY, findServerFor } from '@hq/connectors';
import { defaultExec, type ExecFn, parseMcpList } from '@hq/connectors/node';
import {
  type DeviceInventory,
  InventoryMcpServer,
  InventoryPlugin,
  InventorySkill,
  sanitizeInventoryText,
} from '@hq/core';
import { parseClaudeVersion } from '../claude-version.ts';
import type { RunObservation } from './run-observation.ts';
import { readSkillsDir } from './skills.ts';

/** Fotografia dell'inventario di un computer: uguale per tutte le agenzie della persona. */
export type InventorySnapshot = Pick<DeviceInventory, 'claudeVersion' | 'skills' | 'plugins' | 'mcpServers'>;

export interface CollectOptions {
  /** Esecutore dei comandi di Claude Code (`--version`, `plugin list --json`, `mcp list`); nei test una finta. */
  exec?: ExecFn;
  claudeBin?: string;
  /** `.claude/skills` del repository HQ Lab (skill "project"). */
  projectSkillsDir?: string;
  /** `~/.claude/skills` della persona (skill "user"). */
  userSkillsDir?: string;
  /** Cosa si è visto nell'evento `init` delle run (decisione 253). */
  observation?: RunObservation;
  /** Le run isolano i plugin (decisione 68) e partono in una cartella temporanea: default true. */
  isolatedRuns?: boolean;
}

const BIN = () => process.env.HQ_CLAUDE_BIN?.trim() || 'claude';

async function tryExec(exec: ExecFn, bin: string, args: string[], timeoutMs: number): Promise<string | null> {
  try {
    return (await exec(bin, args, { timeoutMs })).stdout;
  } catch {
    return null;
  }
}

interface RawPlugin {
  id?: unknown;
  name?: unknown;
  version?: unknown;
  enabled?: unknown;
  marketplace?: unknown;
  installPath?: unknown;
}

/** `claude plugin list --json`: elenco dei plugin (id `nome@marketplace`). Forma non riconosciuta = elenco vuoto. */
export function parsePluginList(
  stdout: string | null,
): Array<InventoryPlugin & { installPath: string | null }> {
  if (!stdout) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(stdout);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  const out: Array<InventoryPlugin & { installPath: string | null }> = [];
  for (const raw of parsed as RawPlugin[]) {
    if (typeof raw !== 'object' || raw === null) continue;
    const id = typeof raw.id === 'string' ? raw.id : typeof raw.name === 'string' ? raw.name : null;
    if (!id) continue;
    const [name, ...rest] = id.split('@');
    const marketplace = typeof raw.marketplace === 'string' ? raw.marketplace : rest.join('@') || null;
    const entry = {
      name: sanitizeInventoryText(name ?? id)?.slice(0, 120) ?? id.slice(0, 120),
      marketplace: sanitizeInventoryText(marketplace)?.slice(0, 120) ?? null,
      version:
        typeof raw.version === 'string' ? (sanitizeInventoryText(raw.version)?.slice(0, 40) ?? null) : null,
      enabled: raw.enabled !== false,
      installPath: typeof raw.installPath === 'string' ? raw.installPath : null,
    };
    if (InventoryPlugin.safeParse(entry).success) out.push(entry);
  }
  return out;
}

/**
 * Inventario di Claude Code di questo computer: skill (repository, persona, plugin), plugin e server MCP. Solo nome,
 * descrizione breve ripulita, origine, versione e stato. Nessun contenuto, percorso, URL, comando o segreto; ciò che
 * dopo la ripulitura non rispetta ancora la forma dei contratti si scarta.
 */
export async function collectInventory(options: CollectOptions = {}): Promise<InventorySnapshot> {
  const exec = options.exec ?? defaultExec;
  const bin = options.claudeBin ?? BIN();
  const obs = options.observation;
  const isolated = options.isolatedRuns !== false;

  const versionOut = await tryExec(exec, bin, ['--version'], 15_000);
  const claudeVersion = versionOut ? (parseClaudeVersion(versionOut) ?? null) : null;

  const plugins = parsePluginList(await tryExec(exec, bin, ['plugin', 'list', '--json'], 90_000));

  const skills: InventorySkill[] = [];
  const push = (s: InventorySkill) => {
    const parsed = InventorySkill.safeParse(s);
    if (parsed.success) skills.push(parsed.data);
  };
  const seenProject = options.projectSkillsDir ? readSkillsDir(options.projectSkillsDir) : [];
  const userDir = options.userSkillsDir ?? join(homedir(), '.claude', 'skills');
  for (const s of seenProject)
    push({
      name: s.name,
      description: s.description,
      origin: 'project',
      enabled: true,
      inRuns: obs?.inRuns(s.name) ?? (isolated ? false : null),
    });
  for (const s of readSkillsDir(userDir))
    push({
      name: s.name,
      description: s.description,
      origin: 'user',
      enabled: true,
      inRuns: obs?.inRuns(s.name) ?? null,
    });
  for (const p of plugins) {
    if (!p.installPath) continue;
    for (const s of readSkillsDir(join(p.installPath, 'skills')))
      push({
        name: s.name,
        description: s.description,
        origin: 'plugin',
        plugin: p.name,
        version: p.version ?? null,
        enabled: p.enabled,
        // i plugin sono spenti nelle run (decisione 68): le loro skill non arrivano agli agenti
        inRuns: isolated ? false : (obs?.inRuns(s.name) ?? null),
      });
  }

  const mcpOut = await tryExec(exec, bin, ['mcp', 'list'], 90_000);
  const entries = mcpOut ? parseMcpList(mcpOut) : [];
  const mcpServers: InventoryMcpServer[] = [];
  for (const e of entries) {
    const connector = CONNECTOR_REGISTRY.find((c) => findServerFor(c, [e]) !== null);
    const item = {
      name: sanitizeInventoryText(e.name)?.slice(0, 120) ?? 'server',
      connectorId: connector?.id ?? null,
      status: e.state,
    };
    const parsed = InventoryMcpServer.safeParse(item);
    if (parsed.success) mcpServers.push(parsed.data);
  }

  return {
    claudeVersion,
    skills: skills.slice(0, 1000),
    plugins: plugins.map(({ installPath: _omit, ...p }) => p).slice(0, 300),
    mcpServers: mcpServers.slice(0, 200),
  };
}
