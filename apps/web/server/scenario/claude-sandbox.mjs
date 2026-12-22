/**
 * Involucro di Claude Code per lo scenario in modo vero. Aggiunge `--strict-mcp-config` (i connettori di claude.ai e i
 * server MCP della persona spariscono), legge la riga di avvio (`system/init`) prima di inoltrare qualsiasi cosa e, se
 * la CLI vede un server MCP non ammesso, chiude il processo: la run fallisce e lo scenario si ferma.
 * `claude mcp …` non arriva mai al CLI (contatterebbe i server veri).
 *
 * Ambiente: `HQ_SCENARIO_CLAUDE_BIN` (eseguibile vero), `HQ_SCENARIO_MCP_LOG` (registro JSONL),
 * `HQ_SCENARIO_MCP_ALLOWED` (nomi ammessi separati da virgola; di default nessuno).
 */
import { spawn } from 'node:child_process';
import { appendFileSync } from 'node:fs';

const args = process.argv.slice(2);
if (args[0] === 'mcp') process.exit(0);

const bin = process.env.HQ_SCENARIO_CLAUDE_BIN;
const log = process.env.HQ_SCENARIO_MCP_LOG;
if (!bin || !log) {
  process.stderr.write('sandbox: mancano HQ_SCENARIO_CLAUDE_BIN o HQ_SCENARIO_MCP_LOG\n');
  process.exit(2);
}
const allowed = new Set((process.env.HQ_SCENARIO_MCP_ALLOWED ?? '').split(',').filter(Boolean));
const isRun = args.includes('-p');
if (isRun && !args.includes('--strict-mcp-config')) args.push('--strict-mcp-config');

const script = /\.[cm]?js$/.test(bin);
const child = spawn(script ? process.execPath : bin, script ? [bin, ...args] : args, {
  stdio: ['inherit', isRun ? 'pipe' : 'inherit', 'inherit'],
  windowsHide: true,
});
child.on('error', (e) => {
  process.stderr.write(`sandbox: ${e.message}\n`);
  process.exit(2);
});

let checked = false;
let stopped = false;
let buffer = '';
const held = [];
const record = (entry) =>
  appendFileSync(log, `${JSON.stringify({ at: new Date().toISOString(), ...entry })}\n`);

function stop(reason, seen) {
  stopped = true;
  record({ blocked: true, reason, ...seen });
  process.stderr.write(`sandbox: ${reason}: run fermata\n`);
  if (process.platform === 'win32' && child.pid)
    spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true }).on(
      'close',
      () => process.exit(3),
    );
  else {
    child.kill('SIGKILL');
    process.exit(3);
  }
}

function line(text) {
  if (stopped) return;
  if (checked) return void process.stdout.write(`${text}\n`);
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    /* riga di log: si trattiene */
  }
  if (json?.type === 'system' && json.subtype === 'init') {
    const servers = (json.mcp_servers ?? []).map((s) => String(s.name));
    const tools = (json.tools ?? []).map(String).filter((t) => t.startsWith('mcp__'));
    const extra = servers.filter((n) => !allowed.has(n));
    const extraTools = tools.filter((t) => !allowed.has(t.split('__')[1]));
    if (extra.length > 0 || extraTools.length > 0)
      return stop(`la CLI vede server MCP non ammessi: ${[...extra, ...extraTools].join(', ')}`, {
        mcpServers: servers,
        mcpTools: tools,
      });
    checked = true;
    record({ blocked: false, mcpServers: servers, mcpTools: tools });
    for (const h of [...held, text]) process.stdout.write(`${h}\n`);
    return;
  }
  // prima del controllo non passa nulla; il modello che parla senza riga di avvio non è verificabile
  if (json?.type === 'assistant' || json?.type === 'result')
    return stop('nessuna riga di avvio da controllare', { mcpServers: [], mcpTools: [] });
  held.push(text);
}

if (isRun) {
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (d) => {
    buffer += d;
    let i = buffer.indexOf('\n');
    while (i >= 0) {
      line(buffer.slice(0, i));
      buffer = buffer.slice(i + 1);
      i = buffer.indexOf('\n');
    }
  });
}
child.on('close', (code) => {
  if (stopped) return;
  if (buffer) line(buffer);
  if (!stopped) process.exitCode = code ?? 1;
});
