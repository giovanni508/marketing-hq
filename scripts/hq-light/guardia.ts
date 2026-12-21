/**
 * Guardia di HQ Light (decisione 425): hook `PreToolUse` di Claude Code sugli strumenti MCP, scritto in
 * `hq-light/.claude/hooks/guardia.mjs`. La logica è qui sotto (scritta a mano, senza dipendenze: gira con il solo
 * Node di Giovanni); i dati (connettori, strumenti di lettura e scrittura, letture GHL ammesse, connettori di ogni
 * agente) li mette il generatore dalle stesse fonti della web.
 *
 * Decisioni, dalla più forte:
 * - un agente della squadra (riconosciuto da `agent_type`) che usa un server MCP fuori dai suoi connettori: `deny`;
 * - una scrittura (strumento di scrittura del registro, `execute_operation` di GHL fuori dalle letture ammesse, o un
 *   nome che scrive: send, publish, delete, update…): `ask`, così il Capo la vede e la approva nella sessione madre;
 * - una lettura del registro: `allow` (niente richieste inutili);
 * - tutto il resto: nessuna decisione (vale il normale sistema dei permessi).
 */

export interface DatiConnettore {
  id: string;
  nome: string;
  /** Nomi dei server, già normalizzati (minuscolo, solo lettere e numeri). */
  server: string[];
  /** Server che ospitano anche gli strumenti di questo connettore (es. Meta Ads su Higgsfield), normalizzati. */
  serverOspiti: string[];
  letture: string[];
  scritture: string[];
}

export interface DatiAgente {
  slug: string;
  eroe: string;
  connettori: string[];
}

export interface DatiGuardia {
  connettori: DatiConnettore[];
  /** Chiave: nome del tipo di agente (es. "kai"). */
  agenti: Record<string, DatiAgente>;
  /** Operazioni GHL di sola lettura ammesse con `execute_operation`. */
  letturaGhl: string[];
}

/** Normalizzazione dei nomi dei server: la stessa nella guardia e nel generatore. */
export const normServer = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]/g, '');

const CODICE = String.raw`
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const norm = (s) => String(s).toLowerCase().replace(/[^a-z0-9]/g, '');

/** Nomi di strumenti che scrivono, mandano o spendono (quando il registro non li conosce). */
const SCRIVE =
  /(^|[_.-])(send|publish|post|reply|forward|share|delete|remove|trash|create|update|edit|write|put|insert|append|upload|move|copy|rename|archive|label|unlabel|mark|modify|apply|activate|deploy|execute|run|cancel|invite|respond|set|pay|charge|boost|duplicate|connect|disconnect|clone|import|merge|finalize)([_.-]|$|[A-Z])/;

function serverCorrisponde(server, nome) {
  return server === nome || server === 'claudeai' + nome || (nome.length >= 4 && server.endsWith(nome));
}

/** Connettori del registro a cui appartiene lo strumento. */
export function connettoriDi(server, strumento, dati) {
  const s = norm(server);
  return dati.connettori.filter(
    (c) =>
      c.server.some((n) => serverCorrisponde(s, n)) ||
      (c.serverOspiti.some((n) => serverCorrisponde(s, n)) &&
        (c.letture.includes(strumento) || c.scritture.includes(strumento))),
  );
}

function letturaGhl(input, dati) {
  if (!input || typeof input !== 'object') return false;
  const params = input.params;
  if (params && typeof params === 'object' && 'body' in params) return false;
  return typeof input.operationId === 'string' && dati.letturaGhl.includes(input.operationId);
}

const esito = (decisione, motivo) => ({
  hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: decisione, permissionDecisionReason: motivo },
});

/** Decide una chiamata (null: nessuna decisione). */
export function decidi(evento, dati = DATI) {
  const tool = typeof evento?.tool_name === 'string' ? evento.tool_name : '';
  if (!tool.startsWith('mcp__')) return null;
  const parti = tool.split('__');
  const server = parti[1] ?? '';
  const strumento = parti.slice(2).join('__');
  const connettori = connettoriDi(server, strumento, dati);
  const agente = typeof evento.agent_type === 'string' ? dati.agenti[norm(evento.agent_type)] : undefined;
  let validi = connettori;
  if (agente) {
    validi = connettori.filter((c) => agente.connettori.includes(c.id));
    if (validi.length === 0)
      return esito(
        'deny',
        'HQ Light: ' +
          agente.eroe +
          ' non ha questo connettore (' +
          server +
          '). Chiedi alla Regia di passare il compito a chi ce l\'ha.',
      );
  }
  const ghl = validi.some((c) => c.id === 'ghl') && strumento === 'execute_operation';
  const scrittura = ghl
    ? !letturaGhl(evento.tool_input, dati)
    : validi.some((c) => c.scritture.includes(strumento)) || SCRIVE.test(strumento) || SCRIVE.test(strumento.toLowerCase());
  if (scrittura)
    return esito(
      'ask',
      'HQ Light: azione esterna (' +
        strumento +
        '). Approva solo se il Capo ha già approvato la bozza in bozze/ per questa azione.',
    );
  if (ghl || validi.some((c) => c.letture.includes(strumento)))
    return esito('allow', 'HQ Light: lettura ammessa dal registro dei connettori.');
  return null;
}

function principale() {
  let evento = null;
  try {
    evento = JSON.parse(readFileSync(0, 'utf8'));
  } catch {
    process.stdout.write(JSON.stringify(esito('ask', 'HQ Light: la guardia non ha letto la chiamata. Controlla prima di approvare.')));
    return;
  }
  const d = decidi(evento);
  if (d) process.stdout.write(JSON.stringify(d));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) principale();
`;

/** Testo di `guardia.mjs`: codice fisso più i dati generati. */
export function renderGuardia(dati: DatiGuardia, avviso: string): string {
  return `// ${avviso}\n// Guardia di HQ Light: hook PreToolUse sugli strumenti MCP (decisione 425).\n\nexport const DATI = ${JSON.stringify(dati, null, 2)};\n${CODICE}`;
}
