import { defaultExec, type ExecFn, runClaudeMcpList } from './claude-cli.ts';
import { parseMcpList } from './mcp-list.ts';

/**
 * Nomi reali dei server MCP da `claude mcp list` (es. "claude.ai Higgsfield", "plugin:marketing:gmail"), per il
 * runner (`RunnerDeps.mcpServerList`): le scritture si negano anche con i nomi con cui i server compaiono davvero.
 * Il comando controlla la salute dei server e può durare decine di secondi: il risultato resta in cache.
 * Se il comando fallisce l'elenco è vuoto: la guardia delle azioni nega comunque ogni strumento MCP non concesso.
 */
export function mcpServerNamesFromCli(
  options: { exec?: ExecFn; ttlMs?: number; timeoutMs?: number; now?: () => number } = {},
): () => Promise<string[]> {
  const ttl = options.ttlMs ?? 10 * 60_000;
  const now = options.now ?? Date.now;
  let cache: { at: number; names: string[] } | null = null;
  let pending: Promise<string[]> | null = null;
  return async () => {
    if (cache && now() - cache.at < ttl) return cache.names;
    pending ??= (async () => {
      try {
        const out = await runClaudeMcpList(options.exec ?? defaultExec, options.timeoutMs);
        const names = parseMcpList(out).map((e) => e.name);
        cache = { at: now(), names };
        return names;
      } catch {
        return [];
      } finally {
        pending = null;
      }
    })();
    return pending;
  };
}
