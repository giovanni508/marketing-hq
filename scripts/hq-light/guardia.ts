/**
 * Guardia di HQ Light (decisione 425): hook `PreToolUse` di Claude Code sugli strumenti MCP, sul terminale e sulla
 * scrittura dei file, scritto in `hq-light/.claude/hooks/guardia.mjs`. La logica è qui sotto (scritta a mano, senza
 * dipendenze: gira con il solo Node di Giovanni); i dati (connettori, strumenti di lettura e scrittura, letture GHL
 * ammesse, connettori di ogni agente) li mette il generatore dalle stesse fonti della web.
 *
 * Terminale (Bash, PowerShell; decisione 458): solo il comando di aggiornamento (`git pull --ff-only`), solo per la
 * sessione madre e solo se la cartella è un clone (c'è `.git`). In più (decisione 476), sempre solo per la madre,
 * l'eliminazione di bozze chiesta dal Capo, in una sola forma e solo in Bash: `rm -- "bozze/<file>.md" …` (in
 * PowerShell `Remove-Item` lo vietano le impostazioni); solo file veri di `bozze/` (non LEGGIMI.md né `_…`), al massimo
 * 50, e mai una bozza `approvata` non ancora eseguita (un agente potrebbe eseguirla adesso). Tutto il resto: `deny`.
 *
 * File delle bozze (Write, Edit, MultiEdit di un compagno dentro `bozze/`; decisione 461): un compagno non scrive mai
 * `stato: approvata` né `approvata_da`/`approvata_il` con un valore, e in una bozza già approvata non cambia
 * `agente:` né `strumenti:`. Così l'approvazione resta della Regia.
 *
 * Strumenti MCP, dalla decisione più forte:
 * - salvare un output nella cartella Drive del cliente (decisione 456): creare un file o una cartella dentro una
 *   cartella data (`parentId`), rinominare o descrivere un file, cercare cartelle per nome senza leggere contenuti:
 *   `allow` per tutti, anche per chi non ha il connettore Drive. È la destinazione normale degli output, non
 *   un'azione da bozza. Spostare, cancellare, condividere o cambiare permessi non rientra qui;
 * - un agente della squadra (riconosciuto da `agent_type`) che usa un server MCP fuori dai suoi connettori: `deny`;
 * - una scrittura (strumento di scrittura del registro, `execute_operation` di GHL fuori dalle letture ammesse, o un
 *   nome che scrive: send, publish, delete, update…) di un compagno, con una sua bozza in `bozze/` con
 *   `stato: approvata`, `approvata_da` scritto, `eseguita_il` vuoto e lo strumento nel campo `strumenti:`
 *   (`connettore/strumento`; per GHL `ghl/execute_operation:<operationId>`): `allow` (decisione 461);
 * - ogni altra scrittura: `deny` con il motivo (decisione 462). La light gira senza richieste di permesso
 *   (`bypassPermissions`), dove un `ask` non è garantito: la guardia quindi non chiede mai, blocca. Una
 *   scrittura passa solo con la bozza approvata; la madre non ne esegue (le esegue l'agente della bozza);
 * - una lettura del registro: `allow` (niente richieste inutili);
 * - tutto il resto: nessuna decisione (vale il normale sistema dei permessi; in `bypassPermissions` passa).
 *
 * Nelle impostazioni la guardia ha `onFailure: "block"`: se non parte (niente Node, file mancante, errore, tempo
 * scaduto), la chiamata è bloccata invece di passare.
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

/** Strumenti Drive con cui chiunque salva gli output nella cartella del cliente (scritti a mano nel generatore). */
export interface DatiSalvataggioDrive {
  /** Id del connettore Drive nel registro (es. "google-drive"). */
  connettore: string;
  /** Creano un file o una cartella: ammessi solo con `parentId` e senza cambiare i permessi. */
  crea: string[];
  /** Aggiornano un file: ammessi solo se l'input ha soltanto questi campi (niente spostamenti né permessi). */
  aggiorna: { strumento: string; campi: string[] }[];
  /** Letture di soli metadati, per trovare le sottocartelle. */
  metadati: string[];
  /** Ricerca: ammessa solo con `excludeContentSnippets: true` (nomi, senza contenuti dei file). */
  cerca: string[];
}

export interface DatiGuardia {
  connettori: DatiConnettore[];
  /** Chiave: nome del tipo di agente (es. "kai"). */
  agenti: Record<string, DatiAgente>;
  /** Operazioni GHL di sola lettura ammesse con `execute_operation`. */
  letturaGhl: string[];
  salvataggioDrive: DatiSalvataggioDrive;
  /** L'unico comando del terminale ammesso, alla sessione madre: l'aggiornamento della light. */
  aggiornamento: string;
}

/** Normalizzazione dei nomi dei server: la stessa nella guardia e nel generatore. */
export const normServer = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]/g, '');

const CODICE = String.raw`
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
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

const isDrive = (connettori, dati) =>
  Boolean(dati.salvataggioDrive) && connettori.some((c) => c.id === dati.salvataggioDrive.connettore);

/**
 * Salvataggio di un output nella cartella Drive del cliente: creare un file o una cartella dentro una cartella data,
 * rinominare o descrivere un file, leggere metadati, cercare per nome senza contenuti. Mai spostare, cancellare,
 * condividere o cambiare permessi.
 */
function salvataggioDrive(connettori, strumento, input, dati) {
  if (!isDrive(connettori, dati)) return false;
  const s = dati.salvataggioDrive;
  const i = input && typeof input === 'object' && !Array.isArray(input) ? input : {};
  if (s.crea.includes(strumento))
    return typeof i.parentId === 'string' && i.parentId.trim() !== '' && i.inheritedPermissionsDisabled !== true;
  const aggiorna = s.aggiorna.find((a) => a.strumento === strumento);
  if (aggiorna) return typeof i.fileId === 'string' && Object.keys(i).every((k) => aggiorna.campi.includes(k));
  if (s.metadati.includes(strumento)) return true;
  if (s.cerca.includes(strumento)) return i.excludeContentSnippets === true;
  return false;
}

/** Cartella di HQ Light: quella del progetto di Claude Code. */
const cartella = (evento) =>
  process.env.CLAUDE_PROJECT_DIR || (typeof evento?.cwd === 'string' && evento.cwd ? evento.cwd : process.cwd());

/** Quello che la guardia legge dal disco: nei test si sostituisce. */
export const AMBIENTE = {
  cartella,
  /** Le bozze vere in bozze/ (non LEGGIMI.md né i file che cominciano con _). */
  bozze(evento) {
    const dir = join(cartella(evento), 'bozze');
    try {
      return readdirSync(dir)
        .filter((n) => n.endsWith('.md') && !n.startsWith('_') && n !== 'LEGGIMI.md')
        .map((n) => ({ nome: n, testo: readFileSync(join(dir, n), 'utf8') }));
    } catch {
      return [];
    }
  },
  file(percorso) {
    try {
      return readFileSync(percorso, 'utf8');
    } catch {
      return null;
    }
  },
  clone(evento) {
    return existsSync(join(cartella(evento), '.git'));
  },
};

/** Campi dell'intestazione di una bozza (tra le due righe ---). */
export function campiBozza(testo) {
  const out = {};
  const m = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n---/.exec(String(testo ?? ''));
  if (!m) return out;
  for (const riga of m[1].split(/\r?\n/)) {
    const i = riga.indexOf(':');
    if (i > 0) out[riga.slice(0, i).trim()] = riga.slice(i + 1).trim();
  }
  return out;
}

/** La bozza approvata e non ancora eseguita di questo agente che elenca questo strumento (null se non c'è). */
export function bozzaApprovata(agente, validi, strumento, input, evento, ambiente) {
  for (const b of ambiente.bozze(evento)) {
    const f = campiBozza(b.testo);
    if (norm(f.stato ?? '') !== 'approvata' || (f.eseguita_il ?? '') !== '' || !(f.approvata_da ?? '')) continue;
    if (norm(f.agente ?? '') !== norm(agente.eroe)) continue;
    for (const voce of (f.strumenti ?? '').split(',')) {
      const m = /^([a-z0-9-]+)\/([^:\s]+)(?::(\S+))?$/i.exec(voce.trim());
      if (!m || m[2] !== strumento || !validi.some((c) => c.id === m[1])) continue;
      if (m[1] === 'ghl' && strumento === 'execute_operation' && (!m[3] || input?.operationId !== m[3])) continue;
      return b.nome;
    }
  }
  return null;
}

const RIGHE_DELLA_REGIA = [
  [/^\s*stato:\s*approvata\b/im, "solo la Regia scrive «stato: approvata», dopo l'ok del Capo"],
  [/^\s*approvata_(da|il):[ \t]*\S/im, 'solo la Regia scrive chi ha approvato e quando'],
];

const COME_SEGNARE =
  " Per segnare l'esecuzione cambia con Edit solo le righe stato ed eseguita_il, poi scrivi la sezione Esecuzione.";

/** Un compagno che scrive un file in bozze/: mai l'approvazione, e in una bozza approvata né agente né strumenti. */
function scritturaBozza(evento, ambiente) {
  const input = evento.tool_input && typeof evento.tool_input === 'object' ? evento.tool_input : {};
  if (typeof input.file_path !== 'string') return null;
  const base = resolve(ambiente.cartella(evento));
  const percorso = resolve(base, input.file_path);
  if (relative(base, percorso).split(/[\\/]/)[0] !== 'bozze') return null;
  const testo =
    evento.tool_name === 'Write'
      ? String(input.content ?? '')
      : evento.tool_name === 'Edit'
        ? String(input.new_string ?? '')
        : (Array.isArray(input.edits) ? input.edits : []).map((e) => String(e?.new_string ?? '')).join('\n');
  for (const [re, motivo] of RIGHE_DELLA_REGIA)
    if (re.test(testo)) return esito('deny', 'HQ Light: ' + motivo + '.' + COME_SEGNARE);
  const attuale = campiBozza(ambiente.file(percorso));
  if (norm(attuale.stato ?? '') === 'approvata' && /^\s*(agente|strumenti):/im.test(testo))
    return esito('deny', 'HQ Light: in una bozza approvata non si cambiano agente e strumenti.' + COME_SEGNARE);
  return null;
}

const NOME_BOZZA = '[A-Za-z0-9][A-Za-z0-9._-]{0,150}\\.md';
const ELIMINA_BASH = new RegExp('^rm (?:-f )?--((?: "bozze/' + NOME_BOZZA + '")+)$');

/** Eliminare bozze (decisione 476): null se il comando non è un'eliminazione di bozze. */
function eliminaBozze(evento, comando, ambiente) {
  if (evento.tool_name !== 'Bash') return null;
  const m = ELIMINA_BASH.exec(comando);
  if (!m) return null;
  const nomi = [...m[1].matchAll(/"bozze\/([^"]+)"/g)].map((x) => x[1]);
  if (nomi.length > 50) return esito('deny', 'HQ Light: al massimo 50 bozze per comando.');
  const base = resolve(ambiente.cartella(evento), 'bozze');
  for (const nome of nomi) {
    if (nome.startsWith('_') || nome === 'LEGGIMI.md')
      return esito('deny', 'HQ Light: ' + nome + ' non è una bozza: resta.');
    const testo = ambiente.file(join(base, nome));
    if (testo == null) return esito('deny', 'HQ Light: la bozza ' + nome + ' non esiste.');
    const f = campiBozza(testo);
    if (norm(f.stato ?? '') === 'approvata' && (f.eseguita_il ?? '') === '')
      return esito(
        'deny',
        'HQ Light: la bozza ' +
          nome +
          " è approvata e non ancora eseguita: un agente potrebbe eseguirla adesso. Fermalo, scrivi «stato: annullata», poi eliminala.",
      );
  }
  return esito('allow', 'HQ Light: eliminazione di bozze chiesta dal Capo (i file su Drive restano).');
}

/** Terminale: l'aggiornamento (in un clone) e l'eliminazione di bozze, solo per la madre. */
function terminale(evento, dati, ambiente) {
  if (typeof evento.agent_type === 'string' && evento.agent_type)
    return esito('deny', 'HQ Light: i compagni di squadra non usano il terminale.');
  const comando = String(evento.tool_input?.command ?? '').trim();
  const elimina = eliminaBozze(evento, comando, ambiente);
  if (elimina) return elimina;
  if (comando !== dati.aggiornamento)
    return esito('deny', "HQ Light: il terminale serve solo per l'aggiornamento (" + dati.aggiornamento + ').');
  if (!ambiente.clone(evento))
    return esito(
      'deny',
      "HQ Light: questa cartella non è un clone del repository di HQ Light, quindi non si aggiorna da qui. Si va avanti con la versione che c'è.",
    );
  return esito('allow', 'HQ Light: aggiornamento della light (solo avanti veloce, nessun file locale toccato).');
}

/** Decide una chiamata (null: nessuna decisione). */
export function decidi(evento, dati = DATI, ambiente = AMBIENTE) {
  const tool = typeof evento?.tool_name === 'string' ? evento.tool_name : '';
  if (tool === 'Bash' || tool === 'PowerShell') return terminale(evento, dati, ambiente);
  if (tool === 'Write' || tool === 'Edit' || tool === 'MultiEdit')
    return typeof evento.agent_type === 'string' && evento.agent_type ? scritturaBozza(evento, ambiente) : null;
  if (!tool.startsWith('mcp__')) return null;
  const parti = tool.split('__');
  const server = parti[1] ?? '';
  const strumento = parti.slice(2).join('__');
  const connettori = connettoriDi(server, strumento, dati);
  if (salvataggioDrive(connettori, strumento, evento.tool_input, dati))
    return esito(
      'allow',
      'HQ Light: salvataggio nella cartella Drive del cliente (nessuna bozza serve). Cancellare, spostare o condividere file e cambiare permessi restano con bozza approvata.',
    );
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
          ').' +
          (isDrive(connettori, dati)
            ? ' Su Drive puoi solo salvare nella cartella del cliente: create_file con parentId, oppure search_files con excludeContentSnippets: true per trovare la sottocartella.'
            : ' Chiedi alla Regia di passare il compito a chi ce l\'ha.'),
      );
  }
  const ghl = validi.some((c) => c.id === 'ghl') && strumento === 'execute_operation';
  const scrittura = ghl
    ? !letturaGhl(evento.tool_input, dati)
    : validi.some((c) => c.scritture.includes(strumento)) || SCRIVE.test(strumento) || SCRIVE.test(strumento.toLowerCase());
  if (scrittura && agente) {
    const bozza = bozzaApprovata(agente, validi, strumento, evento.tool_input, evento, ambiente);
    if (bozza)
      return esito(
        'allow',
        'HQ Light: esecuzione della bozza approvata dal Capo (bozze/' + bozza + '). Esegui solo quello che c\'è scritto.',
      );
  }
  if (scrittura)
    return esito(
      'deny',
      'HQ Light: bloccata. ' +
        strumento +
        (agente
          ? ' è un\'azione esterna e nessuna tua bozza approvata dal Capo, non ancora eseguita, lo elenca nel campo strumenti. Prepara la bozza in bozze/ (o falla correggere) e aspetta l\'ok del Capo e il via della Regia.'
          : ' è un\'azione esterna: la Regia non la esegue. La esegue l\'agente della bozza approvata dal Capo, con lo strumento nel campo strumenti.'),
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
    process.stdout.write(JSON.stringify(esito('deny', 'HQ Light: bloccata, la guardia non ha letto la chiamata. Riprova; se si ripete, avvisa il Capo.')));
    return;
  }
  const d = decidi(evento);
  if (d) process.stdout.write(JSON.stringify(d));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) principale();
`;

/** Testo di `guardia.mjs`: codice fisso più i dati generati. */
export function renderGuardia(dati: DatiGuardia, avviso: string): string {
  return `// ${avviso}\n// Guardia di HQ Light: hook PreToolUse su strumenti MCP, terminale e file delle bozze (decisioni 425, 458, 461, 462).\n\nexport const DATI = ${JSON.stringify(dati, null, 2)};\n${CODICE}`;
}
