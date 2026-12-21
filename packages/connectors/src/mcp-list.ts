/**
 * Parser dell'output di `claude mcp list`. Righe reali:
 *   claude.ai Google Drive: https://drivemcp.googleapis.com/mcp/v1 - ✔ Connected
 *   claude.ai CRM: https://services.leadconnectorhq.com/mcp/ - ! Needs authentication
 *   plugin:github:github: https://api.githubcopilot.com/mcp/ (HTTP) - ✗ Failed to connect
 *   hq-memory: node C:\hq\packages\memory\dist\mcp.js - ✔ Connected
 * Le righe che non hanno questa forma (intestazione "Checking MCP server health…", righe vuote) si ignorano.
 */

export type McpServerState = 'connected' | 'needs_auth' | 'failed' | 'unknown';
export type McpTransport = 'http' | 'sse' | 'stdio';

export interface McpServerEntry {
  /** Nome completo come lo mostra Claude Code, es. "claude.ai Google Drive". */
  name: string;
  /** URL o comando. */
  target: string;
  transport: McpTransport | null;
  state: McpServerState;
  /** Testo dello stato senza il simbolo, es. "Connected", "Needs authentication". */
  statusText: string;
}

// biome-ignore lint/suspicious/noControlCharactersInRegex: sequenze ANSI dei colori del terminale
const ANSI = /\u001b\[[0-9;?]*[ -/]*[@-~]/g;

/**
 * Stato dopo " - ": un simbolo (uno qualunque) e il testo. Il simbolo NON è affidabile: senza console (il computer acceso
 * dall'icona gira senza finestra) Windows sostituisce ✔ con √ e altri simboli con "?". Decide il testo; il simbolo
 * serve solo se il testo non dice niente.
 */
const STATUS_RE = /^(?<symbol>[^\p{L}\p{N}\s])\s*(?<text>\p{L}.*)$/u;

function stateOf(symbol: string, text: string): McpServerState {
  const t = text.toLowerCase();
  if (/needs? auth|authenticat|reauth|login required|unauthori[sz]ed/.test(t)) return 'needs_auth';
  if (/fail|error|unreachable|refused|timed? ?out|disconnected|not connected/.test(t)) return 'failed';
  if (/connected|^ok\b|healthy|ready/.test(t) && !/not connected|disconnected/.test(t)) return 'connected';
  if (!symbol) return 'unknown';
  if ('✔✓√'.includes(symbol)) return 'connected';
  if ('✗✘✕×x'.includes(symbol)) return 'failed';
  if (symbol === '!' || symbol === '⚠') return 'needs_auth';
  return 'unknown';
}

function transportOf(target: string): McpTransport | null {
  const m = /\((HTTP|SSE|STDIO)\)\s*$/i.exec(target);
  if (m) return (m[1] as string).toLowerCase() as McpTransport;
  if (/^https?:\/\//i.test(target)) return 'http';
  if (target.trim()) return 'stdio';
  return null;
}

/** Interpreta una riga di `claude mcp list`; null se non è una riga di server. */
export function parseMcpListLine(rawLine: string): McpServerEntry | null {
  const line = rawLine.replace(ANSI, '').trim();
  if (!line) return null;
  const sep = line.lastIndexOf(' - ');
  if (sep < 0) return null;
  const status = STATUS_RE.exec(line.slice(sep + 3).trim());
  if (!status?.groups) return null;
  const left = line.slice(0, sep);
  // il nome arriva fino al primo ": " (i nomi possono contenere ":" senza spazio e spazi: "plugin:x:y", "claude.ai CRM")
  const colon = left.indexOf(': ');
  if (colon <= 0) return null;
  const name = left.slice(0, colon).trim();
  const target = left.slice(colon + 2).trim();
  const symbol = status.groups.symbol as string;
  const statusText = (status.groups.text as string).trim();
  return { name, target, transport: transportOf(target), state: stateOf(symbol, statusText), statusText };
}

export function parseMcpList(output: string): McpServerEntry[] {
  return output
    .split(/\r?\n/)
    .map(parseMcpListLine)
    .filter((e): e is McpServerEntry => e !== null);
}

/** Dal formato grezzo di `ClaudeStatus.mcpServers` ({ name, status }) alle voci tipizzate. */
export function fromRawServers(raw: Array<{ name: string; status: string }>): McpServerEntry[] {
  return raw.map(({ name, status }) => {
    const m = STATUS_RE.exec(status.trim());
    const symbol = m?.groups?.symbol ?? '';
    const text = (m?.groups?.text ?? status).trim();
    return { name, target: '', transport: null, state: stateOf(symbol, text), statusText: text };
  });
}
