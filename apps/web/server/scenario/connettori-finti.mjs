/**
 * Server MCP finti dello scenario (GoHighLevel e Meta Ads): `node connettori-finti.mjs ghl|meta`, su stdio, un
 * messaggio JSON-RPC per riga. Nessun servizio vero. Ogni sessione di Claude avvia un processo nuovo, quindi lo stato
 * sta in `HQ_SCENARIO_CONNETTORI_DIR`: `connettori-stato.json` (ciò che le scritture creano) e
 * `connettori-visti.jsonl` (una riga per chiamata).
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import * as ghl from './connettori-ghl.mjs';
import * as metaAds from './connettori-meta.mjs';

const quale = process.argv[2];
const connettore = { ghl, meta: metaAds }[quale];
const dir = process.env.HQ_SCENARIO_CONNETTORI_DIR;
if (!connettore || !dir) {
  process.stderr.write('uso: connettori-finti.mjs ghl|meta, con HQ_SCENARIO_CONNETTORI_DIR\n');
  process.exit(2);
}
mkdirSync(dir, { recursive: true });
const server = quale === 'ghl' ? 'ghl' : 'meta-ads';
const fileStato = join(dir, 'connettori-stato.json');
const registro = join(dir, 'connettori-visti.jsonl');

const leggiStato = () => (existsSync(fileStato) ? JSON.parse(readFileSync(fileStato, 'utf8')) : {});

function salva(tutto) {
  writeFileSync(`${fileStato}.${process.pid}`, JSON.stringify(tutto));
  renameSync(`${fileStato}.${process.pid}`, fileStato);
}

/** Come un server vero: un errore è un risultato con `isError` e il testo in JSON. */
function chiama(nome, input) {
  const strumento = connettore.STRUMENTI.find((s) => s.name === nome);
  const scrittura = strumento?.scrive?.(input) === true;
  let risposta;
  let errore = null;
  try {
    if (!strumento) throw new Error(`Unknown tool: ${nome}`);
    const tutto = leggiStato();
    tutto[server] ??= connettore.stato();
    risposta = strumento.fa(tutto[server], input);
    if (scrittura) salva(tutto);
  } catch (e) {
    errore = e.corpo ?? { statusCode: 500, message: e.message };
  }
  appendFileSync(
    registro,
    `${JSON.stringify({ at: new Date().toISOString(), server, strumento: nome, input, scrittura, esito: errore ? 'errore' : 'ok', ...(errore ? { errore } : {}) })}\n`,
  );
  return {
    content: [{ type: 'text', text: JSON.stringify(errore ?? risposta) }],
    ...(errore ? { isError: true } : {}),
  };
}

const METODI = {
  initialize: (p) => ({
    protocolVersion: p.protocolVersion ?? '2025-06-18',
    capabilities: { tools: {} },
    serverInfo: { name: `${server}-finto`, version: '1.0.0' },
  }),
  ping: () => ({}),
  'tools/list': () => ({
    tools: connettore.STRUMENTI.map(({ name, description, inputSchema }) => ({
      name,
      description,
      inputSchema,
    })),
  }),
  'tools/call': (p) => chiama(String(p.name), p.arguments ?? {}),
};

const manda = (msg) => process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', ...msg })}\n`);

createInterface({ input: process.stdin }).on('line', (riga) => {
  if (!riga.trim()) return;
  let msg;
  try {
    msg = JSON.parse(riga);
  } catch {
    return manda({ id: null, error: { code: -32700, message: 'Parse error' } });
  }
  // le notifiche (senza id) non vogliono risposta
  if (msg.id === undefined || !msg.method) return;
  const metodo = METODI[msg.method];
  if (!metodo) return manda({ id: msg.id, error: { code: -32601, message: 'Method not found' } });
  manda({ id: msg.id, result: metodo(msg.params ?? {}) });
});
