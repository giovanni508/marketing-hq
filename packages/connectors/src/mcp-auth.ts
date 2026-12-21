/**
 * Indirizzo con cui si autorizza un connettore di claude.ai (quelli che `claude mcp list` mostra come
 * "claude.ai <nome>" in stato "Needs authentication"). Claude Code lo apre da `/mcp → Authenticate`:
 *   https://claude.ai/api/organizations/<orgId>/mcp/start-auth/<mcpsrv_…>?product_surface=cli
 * L'id del server (`mcpsrv_…`) non si legge da nessun file di credenziali: si cerca nell'output di
 * `claude mcp get "<nome>"` (comando documentato, mostra la configurazione del server senza segreti). Se non c'è,
 * si usa il ripiego (istruzioni + claude.ai/settings/connectors).
 */

const SERVER_ID_RE = /\bmcpsrv_[A-Za-z0-9]{6,80}\b/;
const START_AUTH_RE =
  /https:\/\/claude\.ai\/api\/organizations\/([A-Za-z0-9-]{8,64})\/mcp\/start-auth\/(mcpsrv_[A-Za-z0-9]{6,80})/;
const ORG_RE = /^[A-Za-z0-9_-]{8,64}$/;

/** I soli connettori di claude.ai hanno questo indirizzo di autorizzazione. */
export function isClaudeAiServerName(name: string): boolean {
  return /^claude\.ai\s+\S/.test(name.trim());
}

/** Id del server (`mcpsrv_…`) nell'output di `claude mcp get`, anche dentro un indirizzo di autorizzazione già stampato. */
export function findMcpServerId(output: string): string | null {
  const full = START_AUTH_RE.exec(output);
  if (full) return full[2] as string;
  return SERVER_ID_RE.exec(output)?.[0] ?? null;
}

/** L'indirizzo di autorizzazione, o null se manca un pezzo o non ha la forma attesa. */
export function buildStartAuthUrl(orgId: string | null, serverId: string | null): string | null {
  if (!orgId || !serverId || !ORG_RE.test(orgId) || !/^mcpsrv_[A-Za-z0-9]{6,80}$/.test(serverId)) return null;
  return `https://claude.ai/api/organizations/${orgId}/mcp/start-auth/${serverId}?product_surface=cli`;
}

/** Forma accettata dalla RPC e dall'app: solo claude.ai, solo questo percorso. */
export const START_AUTH_URL_RE =
  /^https:\/\/claude\.ai\/api\/organizations\/[A-Za-z0-9-]{8,64}\/mcp\/start-auth\/mcpsrv_[A-Za-z0-9]{6,80}\?product_surface=cli$/;
