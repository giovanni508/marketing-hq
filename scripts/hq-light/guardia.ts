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
 * 50, e mai una bozza `approvata` non ancora eseguita (un agente potrebbe eseguirla adesso). Più due comandi senza
 * rischi (decisione 570): `date` e `node scarica.mjs "bozze/<file>.md"`, che salva nella cartella del cliente i file di una
 * bozza. E `node risparmio.mjs` (decisione 583), che legge e basta. Tutto il resto: `deny`.
 *
 * File (Write, Edit, MultiEdit, NotebookEdit; decisione 545), sul percorso che il disco apre davvero (`percorsoVero`):
 * - nella cartella della light si scrive solo dove stanno i dati (`clienti/`, `bozze/`, `memoria/`, `registro/`,
 *   `chat-squadra.md`), mai nei file di HQ Light né nel registro delle ricerche. Vale per tutti;
 * - fuori un compagno non scrive mai; la Regia salva solo documenti (il Capo può chiederle un file sul Desktop).
 *
 * La riga «Location GoHighLevel» di una scheda cliente la cambia solo la Regia (decisione 548): dice di quale cliente si
 * possono leggere i dati di persone. Lo stesso per gli account e l'utente dei post (decisione 570).
 *
 * Post di Facebook e Instagram (decisione 570): l'agente che li programma dice solo quale bozza e quale file. La guardia
 * legge il post dalla bozza approvata, con le funzioni della web, e sostituisce i parametri (`updatedInput`): la logica è in
 * `hook/post-social.ts`. In GoHighLevel quell'agente non scrive altro, e gli altri non programmano post.
 *
 * Bozze scritte da un compagno (decisioni 461 e 545): si confronta la bozza com'è con quella che ne verrebbe. Un
 * compagno non la porta mai ad `approvata`, non scrive chi ha approvato e quando, non cambia una data di esecuzione già
 * scritta e, se è approvata, non tocca `agente:`, `cliente:`, `strumenti:` né il testo che il Capo ha approvato: segna
 * solo l'esito. Così l'approvazione resta della Regia. Se il compagno ha aperto pagine web e «## Fonti» non ne cita
 * nessuna, la bozza si rifiuta (decisione 499): registro e controllo in `ricerche.ts`.
 *
 * Con «Passa a Claude Code» chi apre la squadra può non essere il Capo dell'agenzia: la Regia approva con le regole
 * della web (`canDecideDraft`). Il ruolo lo scrive HQ Lab in `.claude/hq-lab.json`; senza quel file la light è del Capo.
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
 * Letture di GoHighLevel con dati di persone (decisione 548, come nella web): contatti, trattative, appuntamenti, incassi
 * e conversazioni li legge solo l'agente che li dichiara nel manifest (`ghlReads`, automazioni attive), solo sulla
 * Location scritta nella scheda di un cliente e con le regole della web sui parametri (`ghl-reads.mjs`). La Regia no, e
 * una bozza approvata non le apre. La risposta la riduce un altro hook (`letture-ghl.ts`): se le impostazioni della
 * sessione non ce l'hanno (la light aggiornata a sessione aperta), queste letture restano ferme. Sui server di
 * GoHighLevel gli strumenti che il registro non conosce si negano: darebbero gli stessi dati senza riduzione.
 *
 * Regole in più sulle scritture con bozza (decisioni 481-486, allineate alla web):
 * - Meta Ads: gli strumenti di spesa del registro (`ads_activate_entity`, boost, raccomandazioni) sempre `deny`;
 *   `ads_get_ad_accounts` mai ai compagni. Ogni scrittura con bozza porta l'ad account della scheda del cliente della
 *   bozza (`clienti/<cliente>/scheda.md`, riga «Ad account Meta»), e nessun altro. `ads_update_entity`: un solo id,
 *   una sola modifica, solo `status: PAUSED` (il budget via connettore resta spento finché l'unità non è verificata:
 *   si cambia con il browser). `ads_create_campaign`: solo `status: PAUSED` e nessun campo di budget o di spesa;
 * - GoHighLevel: `test-email-template` sempre `deny`; calendari solo con `googleInvitationEmails: false`.
 *
 * Browser (Playwright MCP della light, server `hq-browser`): solo i compagni che nella web hanno il browser, solo nei
 * loro domini. Aprire pagine (https, dominio ammesso), leggerle e fare screenshot: `allow`. Cliccare, scrivere,
 * scegliere, caricare file, rispondere ai dialoghi: solo con una bozza approvata dello stesso agente che elenca
 * `browser/<dominio>`. Mai campi di password, codici, pagamenti o documenti (li scrive solo la persona), mai
 * JavaScript, rete o console. La madre apre e legge le pagine dei domini della squadra (per esempio per far entrare il
 * Capo), senza azioni. La guardia non ha memoria: con la bozza approvata il compagno agisce in tutto il dominio,
 * quindi la bozza scrive i passi esatti e l'agente esegue solo quelli.
 *
 * Nelle impostazioni la guardia ha `onFailure: "block"`: se non parte (niente Node, file mancante, errore, tempo
 * scaduto), la chiamata è bloccata invece di passare.
 */
import type { CampiScheda } from './hook/post-social.ts';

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
  /** Letture di GoHighLevel con dati di persone che può fare (dal manifest). */
  letturePersone: string[];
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

/** Regole Meta Ads della light (dalle stesse costanti della web). */
export interface DatiMeta {
  /** Id del connettore nel registro ("meta-ads"). */
  connettore: string;
  /** Riga della scheda cliente con l'ad account (es. "Ad account Meta"). */
  campoScheda: string;
  /** Campi dell'input che indicano l'ad account (a qualsiasi profondità). */
  campiAccount: string[];
  /** Campi dell'id dell'oggetto in `ads_update_entity`. */
  campiId: string[];
  /** Campi del tipo di oggetto ammessi accanto all'id. */
  campiTipo: string[];
  /** Strumenti di spesa: sempre negati nella light (attivare è una decisione del Capo, a mano). */
  spesa: string[];
  /** Strumenti mai usati dai compagni. */
  maiAiCompagni: string[];
  /** Campi di budget o di spesa mai ammessi alla creazione di una campagna. */
  campiSpesa: string[];
}

/** Regole GoHighLevel della light. */
export interface DatiGhl {
  /** Operazioni mai eseguite, nemmeno con bozza. */
  mai: string[];
  /** Operazioni che vogliono `params.body.googleInvitationEmails === false`. */
  calendari: string[];
  /** Letture la cui risposta contiene dati di persone. */
  letturePersone: string[];
  /** Riga della scheda cliente con la Location (es. "Location GoHighLevel"). */
  campoScheda: string;
  /** Ricerca degli account social e degli utenti di una Location: solo la Regia. */
  ricercaAccount: string[];
  /** Contatti e trattative che la Regia può solo contare, per dire quanto c'è già (decisione 582). */
  conteggi: string[];
  /** Post di Facebook e Instagram (decisione 570). */
  pianificatore: {
    /** Tipo dell'agente che li programma. */
    agente: string;
    operazioni: string[];
    /** L'operazione che programma: agli altri agenti è negata. */
    post: string;
    /** Righe della scheda con gli id da usare. */
    campi: CampiScheda;
  };
}

/** Browser della light: Playwright MCP locale, con profilo persistente nella cartella della light. */
export interface DatiBrowser {
  /** Nome del server nel `.mcp.json` della light (normalizzato). */
  server: string;
  /** Tipo di agente → domini ammessi (dai manifest della web). */
  domini: Record<string, string[]>;
  /** Strumenti per aprire pagine. */
  apri: string[];
  /** Strumenti di sola lettura o attesa. */
  leggi: string[];
  /** Strumenti con effetti: solo con bozza approvata `browser/<dominio>`. */
  agisci: string[];
  /** Campi sensibili (sorgente della regex della web). */
  sensibili: string;
}

export interface DatiGuardia {
  connettori: DatiConnettore[];
  meta: DatiMeta;
  ghl: DatiGhl;
  browser: DatiBrowser;
  /** Chiave: nome del tipo di agente (es. "kai"). */
  agenti: Record<string, DatiAgente>;
  /** Tipo del coordinatore: in una sessione separata, aperta da `avvia-squadra.mjs`, è la Regia (decisione 516). */
  regia: string;
  /** Operazioni GHL di sola lettura ammesse con `execute_operation`. */
  letturaGhl: string[];
  salvataggioDrive: DatiSalvataggioDrive;
  /** L'unico comando del terminale ammesso, alla sessione madre: l'aggiornamento della light. */
  aggiornamento: string;
  /** Dove si scrivono i file, dentro la cartella della light (percorsi con `/`). */
  scrittura: {
    /** Cartelle dei dati: si scrive dentro. */
    cartelle: string[];
    /** File dei dati fuori da quelle cartelle. */
    file: string[];
    /** File di HQ Light dentro le cartelle dei dati (modelli, LEGGIMI): cambiarli fermerebbe gli aggiornamenti. */
    fissi: string[];
  };
}

/** Con questo argomento le impostazioni dicono alla guardia che c'è anche l'hook che riduce le risposte di GoHighLevel. */
export const ARGOMENTO_RIDUCE = '--riduce-ghl';

/** Normalizzazione dei nomi dei server: la stessa nella guardia e nel generatore. */
export const normServer = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]/g, '');

const CODICE = String.raw`
import { existsSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join, parse, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

// il controllo delle fonti è un di più: se ricerche.mjs manca o è rotto, la guardia resta in piedi senza
let ricerche = null;
try {
  ricerche = await import('./ricerche.mjs');
} catch {
  /* si salta solo il controllo delle fonti */
}

// i post di Facebook e Instagram: senza questo pezzo non se ne programma nessuno
let postSocial = null;
try {
  postSocial = await import('./post-social.mjs');
} catch {
  /* lo dice postProgrammato */
}

// le regole della web sulle letture GoHighLevel: se mancano, quelle con dati di persone restano ferme
let regoleGhl = null;
try {
  regoleGhl = await import('./ghl-reads.mjs');
} catch {
  /* lo dice letturaPersone */
}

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
  /** Sessione aperta da avvia-squadra.mjs: il segno sta nelle impostazioni del solo coordinatore (.claude/sessioni/). */
  separata() {
    return process.env.HQ_LIGHT_SESSIONE === 'separata';
  },
  /** Il ruolo di chi ha aperto la squadra da HQ Lab ('' se non si legge), o null se la light non è aperta da lì. */
  ruolo(evento) {
    const file = join(cartella(evento), '.claude', 'hq-lab.json');
    if (!existsSync(file)) return null;
    try {
      return String(JSON.parse(readFileSync(file, 'utf8')).role ?? '');
    } catch {
      return '';
    }
  },
  /** Le ricerche sul web di oggi (registro/ricerche-AAAA-MM-GG.md), '' se non ce ne sono. */
  ricerche(evento) {
    return ricerche?.registroDiOggi(cartella(evento));
  },
  /** La scheda del cliente (clienti/<cliente>/scheda.md), o null. */
  scheda(evento, cliente) {
    if (!/^[a-z0-9][a-z0-9_-]{0,80}$/i.test(String(cliente))) return null;
    try {
      return readFileSync(join(cartella(evento), 'clienti', cliente, 'scheda.md'), 'utf8');
    } catch {
      return null;
    }
  },
  /** Le schede di tutti i clienti (non l'esempio). */
  schede(evento) {
    const dir = join(cartella(evento), 'clienti');
    try {
      return readdirSync(dir)
        .filter((nome) => !nome.startsWith('_'))
        .map((nome) => AMBIENTE.file(join(dir, nome, 'scheda.md')));
    } catch {
      return [];
    }
  },
  /** Data e ora italiane di adesso: «2026-12-23 10:17». */
  adesso() {
    return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Rome', dateStyle: 'short', timeStyle: 'short' }).format(new Date());
  },
  /** L'hook che riduce le risposte di GoHighLevel c'è, anche nelle impostazioni con cui è partita la sessione. */
  riduce() {
    return process.argv.includes('${ARGOMENTO_RIDUCE}') && existsSync(new URL('./letture-ghl.mjs', import.meta.url));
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

/**
 * Le bozze approvate e non ancora eseguite di questo agente che elencano questo strumento: { nome, testo, campi }.
 */
export function bozzeApprovate(agente, validi, strumento, input, evento, ambiente) {
  return ambiente.bozze(evento).flatMap((b) => {
    const f = campiBozza(b.testo);
    if (norm(f.stato ?? '') !== 'approvata' || (f.eseguita_il ?? '') !== '' || !(f.approvata_da ?? '')) return [];
    if (norm(f.agente ?? '') !== norm(agente.eroe)) return [];
    const elencato = (f.strumenti ?? '').split(',').some((voce) => {
      const m = /^([a-z0-9-]+)\/([^:\s]+)(?::(\S+))?$/i.exec(voce.trim());
      if (!m || m[2] !== strumento || !validi.some((c) => c.id === m[1])) return false;
      return !(m[1] === 'ghl' && strumento === 'execute_operation' && (!m[3] || input?.operationId !== m[3]));
    });
    return elencato ? [{ nome: b.nome, testo: b.testo, campi: f }] : [];
  });
}

/** La prima di quelle bozze, o null. */
export const bozzaApprovata = (...chiamata) => bozzeApprovate(...chiamata)[0] ?? null;

const WINDOWS = process.platform === 'win32';
/** Windows e macOS non distinguono maiuscole e minuscole nei nomi dei file. */
const nomeFile = (s) => (WINDOWS || process.platform === 'darwin' ? s.toLowerCase() : s);

/**
 * Il file che il disco apre davvero per questo percorso: collegamenti risolti e, su Windows, nomi senza punti e spazi in
 * fondo. null se è scritto in un modo che può nascondere un altro file (prefissi di sistema, «file:flusso»).
 */
export function percorsoVero(base, grezzo) {
  let p = String(grezzo ?? '').trim();
  if (!p || p.includes('\0')) return null;
  if (p === '~' || /^~[\\/]/.test(p)) p = homedir() + p.slice(1);
  if (WINDOWS) {
    if (/^[\\/]{2}[?.]/.test(p)) return null;
    // /c/Users: come lo scrive Git Bash
    p = p.replace(/^[\\/]([a-z])(?=[\\/]|$)/i, '$1:\\');
  }
  p = resolve(base, p);
  if (WINDOWS) {
    const { root } = parse(p);
    const pezzi = p.slice(root.length).split('\\');
    if (pezzi.some((x) => x.includes(':'))) return null;
    p = root + pezzi.map((x) => x.replace(/[. ]+$/, '')).filter(Boolean).join('\\');
  }
  // i collegamenti si risolvono nella parte che esiste già
  const resto = [];
  for (let su = p; ; su = dirname(su)) {
    try {
      return join(realpathSync.native(su), ...resto);
    } catch {
      if (dirname(su) === su) return p;
      resto.unshift(basename(su));
    }
  }
}

/** Il file di una chiamata che scrive. "dentro": la posizione nella cartella della light, con /, o null se è fuori. */
function bersaglio(evento, ambiente) {
  const input = oggetto(evento.tool_input) ?? {};
  const grezzo = String(input.file_path ?? input.notebook_path ?? '');
  const base = percorsoVero(process.cwd(), ambiente.cartella(evento));
  const percorso = base && percorsoVero(base, grezzo);
  if (!percorso) return null;
  const rel = relative(nomeFile(base), nomeFile(percorso));
  const fuori = rel === '' || rel === '..' || rel.startsWith('..' + sep) || isAbsolute(rel);
  return { grezzo, base, percorso, dentro: fuori ? null : rel.split(sep).join('/') };
}

const DOCUMENTO = /\.(md|txt|csv|tsv|html?|css|svg|srt|vtt|ics|eml|rtf)$/i;
/** Le istruzioni di altri progetti di Claude Code e simili: non sono documenti. */
const ISTRUZIONI = /^(claude(\.local)?|agents|gemini)\.md$/i;
const DI_SISTEMA = WINDOWS
  ? /^(windows|program files( \(x86\))?|programdata|recovery|\$.*)$/
  : /^(etc|usr|bin|sbin|var|opt|dev|proc|sys|boot|system|library|private)$/;
const DEI_PROGRAMMI = WINDOWS ? /^(\..*|appdata)$/ : /^(\..*|library)$/;

/** Fuori dalla cartella della light la Regia salva solo documenti: il motivo del rifiuto, o null. */
function fuoriVietato({ grezzo, percorso }) {
  const nome = basename(percorso);
  if (!DOCUMENTO.test(nome) || ISTRUZIONI.test(nome))
    return 'fuori dalla cartella di HQ Light si salvano solo documenti (testi, tabelle csv, pagine html)';
  const pezzi = percorso.slice(parse(percorso).root.length).toLowerCase().split(sep).slice(0, -1);
  if (/^\s*[\\/]{2}/.test(grezzo) || DI_SISTEMA.test(pezzi[0] ?? '') || pezzi.some((x) => DEI_PROGRAMMI.test(x)))
    return 'lì ci sono i file del computer e dei programmi. Salva per esempio in Documenti o sul Desktop';
  return null;
}

/** Edit cerca il testo con gli a capo semplici e con le virgolette curve uguali a quelle dritte. */
const semplice = (s) => String(s ?? '').replace(/\r\n/g, '\n');
const dritte = (s) => s.replace(/[\u2018\u2019]/g, "'").replace(/[\u201C\u201D]/g, '"');

/**
 * La bozza come sarebbe dopo la chiamata, o null se non si può dire (il testo da cambiare non c'è). Quando cancella una
 * riga Edit può togliere anche il suo a capo: si guardano tutti e due i casi.
 */
function testiDopo(evento, prima) {
  const input = oggetto(evento.tool_input) ?? {};
  if (evento.tool_name === 'Write') return [semplice(input.content)];
  const modifiche = evento.tool_name === 'Edit' ? [input] : evento.tool_name === 'MultiEdit' ? input.edits : null;
  if (!Array.isArray(modifiche)) return null;
  let testi = [semplice(prima)];
  for (const m of modifiche) {
    const cerca = semplice(m?.old_string);
    const nuovo = semplice(m?.new_string);
    const dopo = new Set();
    for (const t of testi) {
      if (cerca === '') {
        if (t.trim() === '') dopo.add(nuovo);
        continue;
      }
      const dove = t.includes(cerca) ? t.indexOf(cerca) : dritte(t).indexOf(dritte(cerca));
      if (dove < 0) continue;
      const trovato = t.slice(dove, dove + cerca.length);
      const cambia = (da) => (m.replace_all ? t.split(da).join(nuovo) : t.replace(da, () => nuovo));
      dopo.add(cambia(trovato));
      if (nuovo === '' && t.includes(trovato + '\n')) dopo.add(cambia(trovato + '\n'));
    }
    if (dopo.size === 0 || dopo.size > 64) return null;
    testi = [...dopo];
  }
  return testi;
}

const statoDi = (campi) => norm(campi.stato ?? '');

/** Ciò che il Capo ha approvato: il testo della bozza fino alla sezione Esecuzione, la sola che scrive l'agente. */
const testoApprovato = (testo) =>
  semplice(testo)
    .replace(/^\uFEFF?---\n[\s\S]*?\n---/, '')
    .split(/^##[ \t]+Esecuzione\b/im)[0]
    .replace(/\s+/g, ' ')
    .trim();

/** Perché un compagno non può cambiare così una bozza, o null. */
function cambioVietato(prima, dopo) {
  const a = campiBozza(prima);
  const b = campiBozza(dopo);
  const cambia = (campo) => (a[campo] ?? '') !== (b[campo] ?? '');
  if (statoDi(b) === 'approvata' && statoDi(a) !== 'approvata')
    return "solo la Regia scrive «stato: approvata», dopo l'ok del Capo";
  // una bozza rifatta torna da approvare: l'approvazione di prima si può togliere, mai scrivere
  const rifatta = statoDi(b) === 'daapprovare';
  if (['approvata_da', 'approvata_il'].some((campo) => cambia(campo) && !(rifatta && !b[campo])))
    return 'solo la Regia scrive chi ha approvato e quando';
  if (['riprova_il', 'risposta_cliente'].some((campo) => cambia(campo) && b[campo]))
    return 'riprova_il e risposta_cliente li scrive solo la Regia, con le parole del Capo';
  if (a.eseguita_il && cambia('eseguita_il')) return 'la data di esecuzione già scritta non si cambia';
  if (statoDi(a) !== 'approvata' || rifatta) return null;
  if (['agente', 'cliente', 'strumenti'].some(cambia))
    return 'in una bozza approvata non si cambiano agente, cliente e strumenti';
  if (testoApprovato(prima) !== testoApprovato(dopo))
    return 'in una bozza approvata il testo approvato dal Capo non si cambia. Se serve una modifica, fermati e dillo alla Regia';
  return null;
}

const COME_SEGNARE =
  " Per segnare l'esecuzione cambia con Edit solo le righe stato ed eseguita_il, poi scrivi la sezione Esecuzione.";
const nonTrovato = (dove) =>
  esito('deny', 'HQ Light: ' + dove + ' non trovo il testo da cambiare. Rileggila e riprova con il testo esatto.');

/** Un compagno che scrive un file in bozze/. */
function scritturaBozza(evento, file, ambiente) {
  const prima = ambiente.file(file.percorso) ?? '';
  const testi = testiDopo(evento, prima);
  if (!testi) return nonTrovato('nella bozza');
  for (const dopo of testi) {
    const motivo = cambioVietato(prima, dopo);
    if (motivo) return esito('deny', 'HQ Light: ' + motivo + '.' + COME_SEGNARE);
  }
  let senzaFonti = null;
  try {
    const chiamata = { ...evento, tool_input: { ...evento.tool_input, file_path: file.percorso } };
    senzaFonti = ricerche?.fontiMancanti(chiamata, file.base, ambiente.ricerche?.(evento) ?? '');
  } catch {
    /* un errore del controllo delle fonti non ferma una scrittura */
  }
  return senzaFonti ? esito('deny', 'HQ Light: ' + senzaFonti) : null;
}

/** La Regia che scrive in bozze/: con «Passa a Claude Code» approva solo ciò che la persona può approvare nella web. */
function approvazione(evento, file, dati, ambiente) {
  const ruolo = ambiente.ruolo?.(evento) ?? null;
  if (ruolo === null || ruolo === 'capo') return null;
  const testi = testiDopo(evento, ambiente.file(file.percorso));
  if (!testi) return nonTrovato('nella bozza');
  const pubblica = (f) => (f.strumenti ?? '').includes(dati.ghl?.pianificatore?.post ?? 'create-post');
  const sua = (f) =>
    ruolo === 'manager' &&
    norm(f.serve_capo ?? '') === 'no' &&
    !pubblica(f) &&
    Number(String(f.costo_stimato_eur ?? '').replace(',', '.')) === 0;
  if (!testi.map(campiBozza).some((f) => statoDi(f) === 'approvata' && !sua(f))) return null;
  return esito(
    'deny',
    'HQ Light: ' +
      (ruolo === 'manager'
        ? "questa bozza la approva solo il Capo dell'agenzia: è una spesa o una pubblicazione (serve_capo, costo_stimato_eur)"
        : 'in questa agenzia le bozze le approvano il Capo e i Manager') +
      '. Lasciala da approvare e dillo a chi te lo chiede.',
  );
}

/** Un compagno che scrive nella scheda di un cliente: Location e account dei post restano quelli scritti dalla Regia. */
function scritturaScheda(evento, file, dati, ambiente) {
  const prima = ambiente.file(file.percorso) ?? '';
  const testi = testiDopo(evento, prima);
  if (!testi) return nonTrovato('nella scheda');
  const riga = (testo, campo) => valoriScheda(testo, campo).join('\n');
  const { facebook, instagram, utente } = dati.ghl.pianificatore?.campi ?? {};
  const cambiata = [dati.ghl.campoScheda, facebook, instagram, utente].find(
    (campo) => campo && testi.some((dopo) => riga(dopo, campo) !== riga(prima, campo)),
  );
  if (!cambiata) return null;
  return esito(
    'deny',
    'HQ Light: la riga «' +
      cambiata +
      '» della scheda la cambia solo la Regia, perché dice ' +
      (cambiata === dati.ghl.campoScheda ? 'di quale cliente si leggono i dati' : 'dove escono i post') +
      '. Chiedi a lei.',
  );
}

/** Dove si scrivono i file (decisione 545): null se va bene. */
function scritturaFile(evento, dati, ambiente) {
  const regia = !compagno(evento, dati, ambiente);
  const file = bersaglio(evento, ambiente);
  if (!file)
    return esito('deny', 'HQ Light: percorso non valido. Scrivilo in modo normale, per esempio bozze/<nome>.md.');
  if (file.dentro === null) {
    const motivo = regia
      ? fuoriVietato(file)
      : 'gli agenti scrivono solo nella cartella di HQ Light. Le consegne vanno in clienti/<cliente>/consegne/';
    return motivo ? esito('deny', 'HQ Light: ' + motivo + '.') : null;
  }
  const { cartelle, file: singoli, fissi } = dati.scrittura;
  const [cima, ...resto] = file.dentro.split('/');
  if (!singoli.includes(file.dentro) && !(resto.length > 0 && cartelle.includes(cima)))
    return esito(
      'deny',
      'HQ Light: qui si scrive solo in ' + [...cartelle.map((c) => c + '/'), ...singoli].join(', ') + '. Il resto è di HQ Light.',
    );
  if (fissi.some((f) => nomeFile(f) === file.dentro) || /^registro\/(ricerche-|post-social\.)/.test(file.dentro))
    return esito('deny', 'HQ Light: ' + file.dentro + ' lo scrive HQ Light da solo: non si modifica.');
  if (cima === 'clienti' && resto[1] === 'scheda.md' && !regia) return scritturaScheda(evento, file, dati, ambiente);
  if (cima !== 'bozze') return null;
  return regia ? approvazione(evento, file, dati, ambiente) : scritturaBozza(evento, file, ambiente);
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

// l'ora: date da solo o con un formato fra virgolette (date "+%Y-%m-%d %H:%M"), mai altre opzioni o altri comandi
const ORA = /^date(?: (["'])\+[%A-Za-z0-9 :_.,/-]+\1)?$/;
const SCARICA = new RegExp('^node scarica\\.mjs "bozze/' + NOME_BOZZA + '"$');
const RISPARMIO = /^node risparmio\.mjs(?: 20\d{2}-(?:0[1-9]|1[0-2]))?$/;

const oggetto = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : null);

/** Valori dei campi indicati, a qualsiasi profondità dell'input. */
function valoriCampi(input, campi, out = [], profondita = 0) {
  if (profondita > 8 || input === null || typeof input !== 'object') return out;
  for (const [k, v] of Object.entries(input)) {
    if (campi.includes(k)) out.push(v);
    if (v && typeof v === 'object') valoriCampi(v, campi, out, profondita + 1);
  }
  return out;
}

const normAct = (s) => String(s).trim().toLowerCase().replace(/^act_/, '');

/** Cosa c'è scritto nelle righe «- Campo: valore» della scheda cliente con quel campo. */
function valoriScheda(testo, campo) {
  const out = [];
  for (const riga of String(testo ?? '').split(/\r?\n/)) {
    const m = /^\s*[-*]\s*([^:]+):(.*)$/.exec(riga);
    if (m && m[1].trim().toLowerCase() === String(campo).toLowerCase()) out.push(m[2].trim());
  }
  return out;
}

/** Ad account (act_…) scritti nella riga della scheda cliente, normalizzati. */
export function accountScheda(testo, campo) {
  return valoriScheda(testo, campo).flatMap((v) => (v.match(/act_[A-Za-z0-9_]+/g) ?? []).map(normAct));
}

/** Scrittura Meta con bozza approvata: il motivo del rifiuto, o null se va bene. */
function controlloMeta(strumento, input, bozza, evento, dati, ambiente) {
  const m = dati.meta;
  const i = oggetto(input) ?? {};
  const cliente = String(bozza.campi.cliente ?? '').trim();
  if (!cliente) return 'la bozza non indica il cliente (cliente:), quindi non si sa quale ad account usare';
  const ammessi = accountScheda(ambiente.scheda(evento, cliente), m.campoScheda);
  if (ammessi.length === 0)
    return 'nella scheda di ' + cliente + ' manca l\'ad account Meta (riga «' + m.campoScheda + '», act_…)';
  const valori = valoriCampi(i, m.campiAccount);
  if (valori.length === 0) return 'manca l\'ad account nella chiamata (ad_account_id = act_…)';
  for (const v of valori)
    if (typeof v !== 'string' || !ammessi.includes(normAct(v)))
      return 'l\'ad account ' + String(v) + ' non è quello della scheda di ' + cliente;
  if (valoriCampi(i, m.campiSpesa).length > 0)
    return 'niente budget o spesa via connettore: l\'unità non è verificata. Il budget si cambia con il browser (campo in euro)';
  for (const st of valoriCampi(i, ['status', 'configured_status']))
    if (st !== 'PAUSED') return 'via connettore si crea o si mette solo in pausa (status: PAUSED): attivare è del Capo';
  if (strumento === 'ads_update_entity') {
    const chiavi = Object.keys(i);
    const id = chiavi.filter((k) => m.campiId.includes(k));
    const resto = chiavi.filter((k) => !m.campiAccount.includes(k) && !m.campiId.includes(k) && !m.campiTipo.includes(k));
    if (id.length !== 1) return 'ads_update_entity: serve l\'id di un solo oggetto';
    if (resto.length !== 1 || resto[0] !== 'status' || i.status !== 'PAUSED')
      return 'ads_update_entity: solo status PAUSED, nient\'altro (il budget si cambia con il browser)';
  }
  if (strumento === 'ads_create_campaign' && i.status !== 'PAUSED')
    return 'la campagna nasce solo in pausa (status: PAUSED)';
  return null;
}

/** Un SMS parte tra le 9 e le 20, ora italiana, e mai prima dell'ora scritta nella bozza (decisione 577). */
function troppoPresto(testo, adesso) {
  const dalle = /invio[_ ]dalle\W+(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2})/i.exec(String(testo ?? '').split(/^##[ \t]+Esecuzione\b/im)[0]);
  const ora = adesso.slice(11);
  const riprova = '. Non è un errore: la bozza resta approvata e si esegue a quell\'ora';
  if (dalle && !Number.isNaN(Date.parse(dalle[1] + 'T' + dalle[2] + ':00Z')) && adesso < dalle[1] + ' ' + dalle[2])
    return 'questo SMS parte dal ' + dalle[1] + ' alle ' + dalle[2] + ', adesso sono le ' + ora + riprova;
  if (ora < '09:00' || ora >= '20:00')
    return 'gli SMS si mandano tra le 9 e le 20, adesso sono le ' + ora + riprova;
  return null;
}

/** Scrittura GoHighLevel con bozza approvata: il motivo del rifiuto, o null. */
function controlloGhl(input, dati, bozza, ambiente) {
  const i = oggetto(input) ?? {};
  if (i.operationId === 'send-a-new-message' && norm(oggetto(oggetto(i.params)?.body)?.type) === 'sms')
    return troppoPresto(bozza.testo, ambiente.adesso());
  if (dati.ghl.calendari.includes(i.operationId)) {
    const body = oggetto(oggetto(i.params)?.body);
    if (!body || body.googleInvitationEmails !== false)
      return i.operationId + ': serve googleInvitationEmails: false nel body (niente inviti Google ai clienti)';
  }
  return null;
}

/**
 * Un post da programmare (decisione 570): la guardia lo legge dalla bozza approvata e scrive lei la chiamata. L'agente dice
 * solo quale bozza e quale file.
 */
function postProgrammato(evento, agente, validi, dati, ambiente) {
  const input = oggetto(evento.tool_input) ?? {};
  const params = oggetto(input.params) ?? {};
  const no = (motivo) => esito('deny', 'HQ Light: bloccata. ' + motivo + '.');
  if (!postSocial)
    return no('Per ora i post non si programmano, perché manca post-social.mjs. Il Capo deve aggiornare HQ Light: dillo alla Regia');
  const pronte = bozzeApprovate(agente, validi, 'execute_operation', input, evento, ambiente);
  const nomi = pronte.map((b) => b.nome).join(', ');
  if (pronte.length === 0)
    return no(
      input.operationId +
        " è un'azione esterna e nessuna tua bozza approvata dal Capo, non ancora eseguita, la elenca nel campo strumenti",
    );
  const nome = String(params.bozza ?? '').trim().replace(/^bozze[\\/]/, '');
  const bozza = nome ? pronte.find((b) => b.nome === nome) : pronte.length === 1 ? pronte[0] : null;
  if (!bozza)
    return no(
      (nome ? '«' + nome + '» non è una tua bozza approvata e da eseguire' : 'Di\' quale post, in params.bozza') +
        '. Pronte: ' +
        nomi,
    );
  const cliente = String(bozza.campi.cliente ?? '').trim();
  const scheda = ambiente.scheda(evento, cliente);
  if (scheda === null) return no('Non trovo la scheda del cliente della bozza (clienti/' + cliente + '/scheda.md)');
  const p = postSocial.preparaChiamata({
    operationId: input.operationId,
    params,
    bozza: { ...bozza, campi: { ...bozza.campi, cliente } },
    scheda,
    campi: dati.ghl.pianificatore.campi,
    cartella: ambiente.cartella(evento),
    chiamata: evento.tool_use_id,
  });
  if (p.motivo !== null) return no('bozze/' + bozza.nome + ': ' + p.motivo);
  const ok = esito('allow', 'HQ Light: ' + p.detto + ' della bozza approvata dal Capo (bozze/' + bozza.nome + ').');
  ok.hookSpecificOutput.updatedInput = p.input;
  return ok;
}

/** Gli id della scheda di una chiamata su GoHighLevel: nella riga c'è l'id, da solo o accanto al nome. */
const locationClienti = (evento, dati, ambiente) =>
  (ambiente.schede?.(evento) ?? []).flatMap((testo) =>
    valoriScheda(testo, dati.ghl.campoScheda).flatMap((v) => v.match(/[\w-]+/g) ?? []),
  );

const MANCA_RIDUCE =
  'per ora i dati di persone di GoHighLevel non si leggono, perché manca il pezzo che toglie telefoni ed email dalle risposte. Il Capo deve chiudere e riaprire Claude Code: dillo alla Regia.';

/**
 * Account social e utenti di una Location (nella web li cerca HQ, decisione 563): solo la Regia, per scrivere gli id nella
 * scheda. La risposta arriva senza recapiti e con i soli utenti di quella Location.
 */
function ricercaAccount(evento, agente, dati, ambiente) {
  const no = (motivo) => esito('deny', 'HQ Light: ' + motivo);
  if (agente) return no("gli id degli account social li cerca la Regia e li scrive nella scheda del cliente. Chiedi a lei.");
  if (!regoleGhl || !ambiente.riduce?.()) return no(MANCA_RIDUCE);
  const input = evento.tool_input;
  const azienda = input.params?.query?.companyId;
  const motivo = regoleGhl.ghlReadMismatch(
    {
      operationIds: dati.ghl.ricercaAccount,
      locationIds: locationClienti(evento, dati, ambiente),
      companyIds: typeof azienda === 'string' && azienda ? [azienda] : [],
    },
    input,
  );
  return motivo
    ? no('lettura non ammessa, ' + motivo + '.')
    : esito('allow', 'HQ Light: ricerca degli account social di questo cliente. Email e telefoni non arrivano.');
}

/**
 * Quanti contatti e quante trattative ha un cliente (ricerca attiva della web, decisione 582): la Regia può contarli. Le
 * arriva solo il totale, nessuna persona.
 */
function conteggio(evento, dati, ambiente) {
  const no = (motivo) => esito('deny', 'HQ Light: ' + motivo);
  if (!regoleGhl || !ambiente.riduce?.()) return no(MANCA_RIDUCE);
  const motivo = regoleGhl.ghlReadMismatch(
    { operationIds: dati.ghl.conteggi, locationIds: locationClienti(evento, dati, ambiente) },
    evento.tool_input,
  );
  return motivo
    ? no('lettura non ammessa, ' + motivo + '.')
    : esito('allow', 'HQ Light: quanti sono, e basta. Nomi, telefoni ed email non arrivano.');
}

/**
 * Una lettura di GoHighLevel con dati di persone (decisione 548): solo chi la dichiara nel manifest, solo sulla Location di
 * un cliente della light, con le regole della web sui parametri.
 */
function letturaPersone(evento, agente, dati, ambiente) {
  const input = evento.tool_input;
  const op = input.operationId;
  const no = (motivo) => esito('deny', 'HQ Light: ' + motivo);
  if (!agente?.letturePersone.includes(op)) {
    const chi = Object.values(dati.agenti).filter((a) => a.letturePersone.includes(op)).map((a) => a.eroe);
    return no(
      op +
        ' legge dati di persone e ' +
        (agente?.eroe ?? 'la Regia') +
        ' non può farlo. Chi può: ' +
        chi.join(', ') +
        (agente ? '. Chiedi alla Regia di passare a loro il compito.' : '. Passa a loro il compito.'),
    );
  }
  if (!regoleGhl || !ambiente.riduce?.()) return no(MANCA_RIDUCE);
  const campo = dati.ghl.campoScheda;
  const location = locationClienti(evento, dati, ambiente);
  if (input.locationId && !location.includes(input.locationId))
    return no(
      'questa Location non è nella scheda di nessun cliente. Usa l\'id scritto nella riga «' +
        campo +
        '» di clienti/<cliente>/scheda.md. Se manca, chiedilo alla Regia.',
    );
  const motivo = regoleGhl.ghlReadMismatch({ operationIds: agente.letturePersone, locationIds: location }, input);
  if (motivo) return no('lettura non ammessa, ' + motivo + '.');
  return esito('allow', 'HQ Light: lettura ammessa, solo per questo cliente. Telefoni, email e indirizzi non arrivano.');
}

function hostDi(url) {
  try {
    const u = new URL(String(url));
    if (u.protocol !== 'https:' || u.username || u.password) return null;
    return u.hostname.toLowerCase().replace(/\.$/, '');
  } catch {
    return null;
  }
}

const hostAmmesso = (host, domini) =>
  domini.some((d) => (d.startsWith('*.') ? host.endsWith(d.slice(1)) && host.length > d.length - 1 : host === d));

/** Etichette dei campi toccati da una chiamata del browser (per i campi sensibili). */
function etichette(input) {
  const out = [];
  if (typeof input.element === 'string') out.push(input.element);
  if (typeof input.name === 'string') out.push(input.name);
  if (Array.isArray(input.fields))
    for (const f of input.fields) if (f && typeof f.name === 'string') out.push(f.name);
  return out;
}

/** Browser della light (Playwright MCP, profilo persistente): domini dei manifest, azioni solo con bozza. */
function browser(evento, strumento, dati, ambiente) {
  const b = dati.browser;
  const tipo = typeof evento.agent_type === 'string' && evento.agent_type ? norm(evento.agent_type) : '';
  const agente = tipo ? dati.agenti[tipo] : undefined;
  const domini = tipo ? (b.domini[tipo] ?? []) : [...new Set(Object.values(b.domini).flat())];
  const input = oggetto(evento.tool_input) ?? {};
  if (domini.length === 0)
    return esito('deny', 'HQ Light: ' + (agente?.eroe ?? 'questo agente') + ' non usa il browser. Chiedi alla Regia.');
  if (b.apri.includes(strumento)) {
    if (strumento === 'browser_navigate') {
      const host = hostDi(input.url);
      if (!host || !hostAmmesso(host, domini))
        return esito('deny', 'HQ Light: nel browser solo pagine https di ' + domini.join(', ') + '.');
    }
    return esito('allow', 'HQ Light: pagina di un dominio ammesso.');
  }
  // con "filename" una lettura diventa un file sul disco: solo gli screenshot, con un nome semplice (come nella web)
  if (
    input.filename !== undefined &&
    !(strumento === 'browser_take_screenshot' && /^[a-z0-9][a-z0-9 _-]{0,80}\.(png|jpe?g)$/i.test(String(input.filename)))
  )
    return esito('deny', 'HQ Light: togli filename, il risultato arriva comunque.');
  if (b.leggi.includes(strumento)) return esito('allow', 'HQ Light: lettura della pagina.');
  if (!b.agisci.includes(strumento))
    return esito('deny', 'HQ Light: ' + strumento + ' non si usa (niente JavaScript, rete, console o installazioni).');
  if (!agente)
    return esito(
      'deny',
      'HQ Light: la Regia nel browser apre e legge soltanto. Le azioni le fa l\'agente della bozza approvata.',
    );
  const sensibile = new RegExp(b.sensibili, 'i');
  const file = Array.isArray(input.paths) ? input.paths.map(String) : [];
  if (etichette(input).some((t) => sensibile.test(t)) || file.some((p) => sensibile.test(p)))
    return esito(
      'deny',
      'HQ Light: password, codici, pagamenti e documenti li scrive solo la persona, nella finestra del browser. Fermati e chiedi al Capo di farlo.',
    );
  if (strumento === 'browser_handle_dialog' && (input.accept !== true || input.promptText !== undefined))
    return esito('deny', 'HQ Light: nei dialoghi si accetta soltanto, senza testo.');
  for (const host of domini) {
    if (host.startsWith('*.')) continue;
    const bozza = bozzaApprovata(agente, [{ id: 'browser' }], host, input, evento, ambiente);
    if (bozza)
      return esito(
        'allow',
        'HQ Light: passo del piano della bozza approvata (bozze/' + bozza.nome + '). Esegui solo i passi scritti lì, nell\'ordine.',
      );
  }
  return esito(
    'deny',
    'HQ Light: bloccata. Nel browser clicchi, scrivi o carichi file solo con una tua bozza approvata dal Capo che elenca browser/<dominio> in strumenti (' +
      domini.join(', ') +
      ').',
  );
}

/** Terminale, solo per la madre: aggiornamento (in un clone), eliminazione di bozze, file da scaricare, data e ora. */
function terminale(evento, dati, ambiente) {
  if (typeof evento.agent_type === 'string' && evento.agent_type)
    return esito('deny', 'HQ Light: i compagni di squadra non usano il terminale.');
  const comando = String(evento.tool_input?.command ?? '').trim();
  const elimina = eliminaBozze(evento, comando, ambiente);
  if (elimina) return elimina;
  if (ORA.test(comando)) return esito('allow', 'HQ Light: data e ora.');
  if (SCARICA.test(comando))
    return esito('allow', 'HQ Light: scarico i file di questa bozza nella cartella del cliente.');
  if (RISPARMIO.test(comando)) return esito('allow', 'HQ Light: il risparmio del mese, letto dal registro.');
  if (comando !== dati.aggiornamento)
    return esito(
      'deny',
      "HQ Light: il terminale serve solo per l'aggiornamento (" +
        dati.aggiornamento +
        '), per l\'ora (date), per scaricare i file di una bozza (node scarica.mjs "bozze/<nome>.md"), per il risparmio del mese (node risparmio.mjs AAAA-MM) e per eliminare bozze.',
    );
  if (!ambiente.clone(evento))
    return esito(
      'deny',
      "HQ Light: questa cartella non è un clone del repository di HQ Light, quindi non si aggiorna da qui. Si va avanti con la versione che c'è.",
    );
  return esito('allow', 'HQ Light: aggiornamento della light (solo avanti veloce, nessun file locale toccato).');
}

/**
 * Chi non può approvare una bozza: ogni agente, tranne il coordinatore in una sessione separata (decisione 516). Un
 * sottoagente ha 'agent_id'; un compagno di squadra può non averlo (riquadri tmux o iTerm2), ma non ha il segno.
 */
function compagno(evento, dati, ambiente) {
  if (typeof evento.agent_type !== 'string' || !evento.agent_type) return false;
  if (!dati.regia || norm(evento.agent_type) !== dati.regia || evento.agent_id) return true;
  return ambiente.separata?.() !== true;
}

/** Come si chiama la sessione madre per chi le scrive. */
const REGIA = ['main', 'teamlead', 'lead', 'leader', 'regia'];

/**
 * A chi si può scrivere: la squadra e la Regia (decisione 572). Claude Code fa vedere anche le altre sessioni aperte sul
 * computer, di altri progetti: un messaggio sbagliato porterebbe lì i dati di un cliente, o un lavoro da fare.
 */
function messaggio(evento, dati) {
  const squadra = Object.entries(dati.agenti).flatMap(([tipo, x]) => [norm(tipo), norm(x.eroe)]);
  const dentro = (a) => {
    if (typeof a !== 'string') return false;
    // un compagno può avere un numero («kai-2»), la squadra dopo la chiocciola o il riferimento tra parentesi quadre
    const nome = norm(a.replace(/\s*\[[^\]]*\]\s*$/, '').replace(/@[\w-]+$/, '').replace(/-\d+$/, ''));
    // l'ultimo caso è il codice di un proprio aiutante: vive in questa sessione
    return REGIA.includes(nome) || nome === dati.regia || squadra.includes(nome) || /^a[0-9a-f]{12,}$/.test(a);
  };
  // Claude Code scrive il destinatario in due campi: devono andare bene tutti e due
  const a = [evento.tool_input?.to, evento.tool_input?.recipient].filter((x) => x !== undefined && x !== null);
  if (a.length > 0 && a.every(dentro)) return null;
  return esito(
    'deny',
    'HQ Light: si scrive solo alla squadra (' +
      Object.keys(dati.agenti).join(', ') +
      ') e alla Regia. Le altre sessioni aperte su questo computer sono di altri progetti. Se la Regia non risponde, finisci qui con la sintesi.',
  );
}

/** Decide una chiamata (null: nessuna decisione). */
export function decidi(evento, dati = DATI, ambiente = AMBIENTE) {
  const tool = typeof evento?.tool_name === 'string' ? evento.tool_name : '';
  if (tool === 'Bash' || tool === 'PowerShell') return terminale(evento, dati, ambiente);
  if (['Write', 'Edit', 'MultiEdit', 'NotebookEdit'].includes(tool)) return scritturaFile(evento, dati, ambiente);
  if (tool === 'SendMessage') return messaggio(evento, dati);
  if (!tool.startsWith('mcp__')) return null;
  const parti = tool.split('__');
  const server = parti[1] ?? '';
  const strumento = parti.slice(2).join('__');
  if (dati.browser && norm(server) === dati.browser.server) return browser(evento, strumento, dati, ambiente);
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
            ? ' Su Drive puoi solo salvare nella cartella del cliente: create_file con parentId, oppure search_files con excludeContentSnippets: true per trovare la sottocartella. I materiali del cliente li leggi in clienti/<cliente>/materiali.md: se manca qualcosa, dillo alla Regia.'
            : ' Chiedi alla Regia di passare il compito a chi ce l\'ha.'),
      );
  }
  const meta = Boolean(dati.meta) && validi.some((c) => c.id === dati.meta.connettore);
  if (meta && dati.meta.spesa.includes(strumento))
    return esito(
      'deny',
      'HQ Light: ' + strumento + ' è una spesa (attiva o promuove): non si esegue mai da qui. Lo fa il Capo in Gestione inserzioni.',
    );
  if (meta && agente && dati.meta.maiAiCompagni.includes(strumento))
    return esito('deny', 'HQ Light: ' + strumento + ' non serve: usa l\'ad account scritto nella scheda del cliente.');
  const suGhl = validi.some((c) => c.id === 'ghl');
  const ghl = suGhl && strumento === 'execute_operation';
  if (ghl && dati.ghl && dati.ghl.mai.includes(evento.tool_input?.operationId))
    return esito('deny', 'HQ Light: ' + evento.tool_input.operationId + ' non si usa mai (manda email vere).');
  if (ghl && !evento.agent_type && dati.ghl.conteggi?.includes(evento.tool_input?.operationId))
    return conteggio(evento, dati, ambiente);
  if (ghl && dati.ghl.letturePersone.includes(evento.tool_input?.operationId))
    return letturaPersone(evento, agente, dati, ambiente);
  if (ghl && dati.ghl.ricercaAccount?.includes(evento.tool_input?.operationId))
    return ricercaAccount(evento, agente, dati, ambiente);
  const pianificatore = ghl && agente ? dati.ghl.pianificatore : null;
  if (pianificatore) {
    const op = evento.tool_input?.operationId;
    const suo = norm(evento.agent_type) === pianificatore.agente;
    if (suo && pianificatore.operazioni.includes(op)) return postProgrammato(evento, agente, validi, dati, ambiente);
    if (suo && !letturaGhl(evento.tool_input, dati))
      return esito(
        'deny',
        'HQ Light: in GoHighLevel ' + agente.eroe + ' programma solo i post (' + pianificatore.operazioni.join(', ') + ').',
      );
    if (!suo && op === pianificatore.post)
      return esito(
        'deny',
        'HQ Light: i post li programma solo ' +
          (dati.agenti[pianificatore.agente]?.eroe ?? pianificatore.agente) +
          '. Chiedi alla Regia di passare a chi li fa.',
      );
  }
  const scrittura = ghl
    ? !letturaGhl(evento.tool_input, dati)
    : validi.some((c) => c.scritture.includes(strumento)) || SCRIVE.test(strumento) || SCRIVE.test(strumento.toLowerCase());
  if (scrittura && agente) {
    const tutte = bozzeApprovate(agente, validi, strumento, evento.tool_input, evento, ambiente);
    // con più messaggi approvati conta la bozza di quella persona
    const contatto = oggetto(oggetto(evento.tool_input?.params)?.body)?.contactId;
    const bozza =
      (typeof contatto === 'string' && contatto && tutte.find((b) => b.testo.includes(contatto))) || tutte[0] || null;
    if (bozza) {
      const motivo = meta
        ? controlloMeta(strumento, evento.tool_input, bozza, evento, dati, ambiente)
        : ghl
          ? controlloGhl(evento.tool_input, dati, bozza, ambiente)
          : null;
      if (motivo) return esito('deny', 'HQ Light: bloccata. ' + motivo + '. La bozza resta da eseguire: dillo alla Regia.');
      return esito(
        'allow',
        'HQ Light: esecuzione della bozza approvata dal Capo (bozze/' + bozza.nome + '). Esegui solo quello che c\'è scritto.',
      );
    }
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
  if (suGhl)
    return esito(
      'deny',
      'HQ Light: ' + strumento + ' non è tra gli strumenti di GoHighLevel di HQ Light. Le letture si fanno con execute_operation.',
    );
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
  return `// ${avviso}\n// Guardia di HQ Light: hook PreToolUse su strumenti MCP, terminale e file (decisioni 425, 458, 461, 462, 545, 548).\n\nexport const DATI = ${JSON.stringify(dati, null, 2)};\n${CODICE}`;
}
