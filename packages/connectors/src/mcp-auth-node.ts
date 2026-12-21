import { claudeBin, defaultExec, type ExecFn } from './claude-cli.ts';
import { buildStartAuthUrl, findMcpServerId, isClaudeAiServerName } from './mcp-auth.ts';

const START_AUTH_RE =
  /https:\/\/claude\.ai\/api\/organizations\/([A-Za-z0-9-]{8,64})\/mcp\/start-auth\/(mcpsrv_[A-Za-z0-9]{6,80})/;

export interface AuthLinkLookup {
  serverName: string;
  orgId: string | null;
  exec?: ExecFn;
  timeoutMs?: number;
}

/**
 * Indirizzo per autorizzare il server `serverName`, o null (ripiego). Non lancia mai. Nessun file di Claude Code è
 * aperto: solo l'output di `claude mcp get`.
 */
export async function resolveAuthLink(o: AuthLinkLookup): Promise<string | null> {
  if (!isClaudeAiServerName(o.serverName) || !o.orgId) return null;
  try {
    const { stdout } = await (o.exec ?? defaultExec)(claudeBin(), ['mcp', 'get', o.serverName], {
      timeoutMs: o.timeoutMs ?? 30_000,
    });
    // un indirizzo già completo nell'output vale solo se è della stessa organizzazione di questo account
    const full = START_AUTH_RE.exec(stdout);
    if (full && full[1] === o.orgId) return buildStartAuthUrl(o.orgId, full[2] as string);
    return buildStartAuthUrl(o.orgId, findMcpServerId(stdout));
  } catch (e) {
    const out = (e as { stdout?: string }).stdout;
    return out ? buildStartAuthUrl(o.orgId, findMcpServerId(out)) : null;
  }
}
