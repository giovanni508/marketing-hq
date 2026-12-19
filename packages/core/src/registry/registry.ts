import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Id } from '../contracts/index.ts';
import type { HqStore } from '../store/extensions.ts';
import {
  type McpReadTools,
  type McpServerNames,
  type McpToolPolicies,
  renderClaudeAgentFile,
} from './claude-agent-file.ts';
import { type LoadedAgent, loadManifests, type ManifestProblem } from './manifests.ts';

export const sha256 = (text: string): string => createHash('sha256').update(text, 'utf8').digest('hex');

export interface RegistryOptions {
  store: HqStore;
  /** Cartella `agents/`. */
  agentsDir: string;
  /** Cartella in cui generare i file per Claude Code (`.claude/agents`). Se assente non si scrive nulla. */
  claudeAgentsDir?: string;
  mcpServerNames?: McpServerNames;
  /** Strumenti MCP di sola lettura per connettore (vedi `allowedToolsFor`). */
  mcpReadTools?: McpReadTools;
  /** Strumenti dal registro connettori (`mcpToolPolicies()` di @hq/connectors): preferito alle due mappe. */
  mcpTools?: McpToolPolicies;
}

export interface AgentSyncResult {
  slug: string;
  promptVersionId: Id;
  promptVersion: number;
  /** True se questa sincronizzazione ha creato una nuova versione del prompt. */
  newPromptVersion: boolean;
  claudeFileWritten: boolean;
}

export interface SyncReport {
  agents: AgentSyncResult[];
  problems: ManifestProblem[];
}

/**
 * Registry degli agenti: legge i manifest, li installa nel workspace, genera i file per Claude Code
 * e versiona i prompt (una nuova versione solo se il testo di `prompt.md` cambia).
 */
export class AgentRegistry {
  private readonly options: RegistryOptions;
  private loaded = new Map<string, LoadedAgent>();

  constructor(options: RegistryOptions) {
    this.options = options;
  }

  /** Carica da disco (senza toccare il database). */
  load(): { agents: LoadedAgent[]; problems: ManifestProblem[] } {
    const result = loadManifests(this.options.agentsDir);
    this.loaded = new Map(result.agents.map((a) => [a.manifest.id, a]));
    return result;
  }

  get(slug: string): LoadedAgent | undefined {
    return this.loaded.get(slug);
  }

  list(): LoadedAgent[] {
    return [...this.loaded.values()];
  }

  /** Installa gli agenti nel workspace e registra le versioni del prompt. Serve il ruolo Capo (o service). */
  async sync(workspaceId: Id): Promise<SyncReport> {
    const { agents, problems } = this.load();
    const results: AgentSyncResult[] = [];
    for (const a of agents) {
      const { store } = this.options;
      await store.agents.upsertFromManifest(workspaceId, a.manifest);

      const versions = await store.agents.listPromptVersions(workspaceId, a.manifest.id);
      const hash = sha256(a.prompt);
      const existing = versions.find((v) => sha256(v.body.trim()) === hash);
      let row = existing;
      let isNew = false;
      if (!row) {
        row = await store.agents.addPromptVersion({
          workspaceId,
          agentSlug: a.manifest.id,
          body: a.prompt,
          origin: 'manual',
        });
        isNew = true;
      } else {
        const installed = await store.agents.get(workspaceId, a.manifest.id);
        // La versione attiva non si tocca (potrebbe averla promossa Alfred): solo se non ce n'è nessuna.
        if (installed && installed.activePromptVersionId === null) {
          await store.agents.activatePromptVersion(workspaceId, a.manifest.id, row.id);
        }
      }
      results.push({
        slug: a.manifest.id,
        promptVersionId: row.id,
        promptVersion: row.version,
        newPromptVersion: isNew,
        claudeFileWritten: this.writeClaudeFile(a),
      });
    }
    return { agents: results, problems };
  }

  /** Scrive `.claude/agents/<slug>.md` solo se il contenuto cambia. */
  private writeClaudeFile(a: LoadedAgent): boolean {
    const dir = this.options.claudeAgentsDir;
    if (!dir) return false;
    mkdirSync(dir, { recursive: true });
    const path = join(dir, `${a.manifest.id}.md`);
    const content = renderClaudeAgentFile(
      a.manifest,
      a.prompt,
      this.options.mcpServerNames,
      this.options.mcpReadTools,
      this.options.mcpTools,
    );
    if (existsSync(path) && readFileSync(path, 'utf8') === content) return false;
    writeFileSync(path, content, 'utf8');
    return true;
  }
}
