/**
 * Ricerche sul web e fonti nella light (decisione 499; nella web le decisioni 490-494). Richiesta di Giovanni: «ogni
 * agente, se fa delle ricerche, deve citare le fonti».
 *
 * - L'hook `PostToolUse` `.claude/hooks/ricerche.mjs` annota in `registro/ricerche-AAAA-MM-GG.md` ogni pagina aperta
 *   (`WebFetch`) o trovata (`WebSearch`) e, con `Write`, la bozza in cui quelle pagine sono finite. Non stampa nulla
 *   (andrebbe nel contesto della sessione) e un suo errore non ferma mai il lavoro.
 * - La guardia legge quel registro quando un compagno scrive una bozza: se dopo la bozza prima ha aperto pagine e la
 *   sezione «## Fonti» non ne cita nessuna, la rifiuta e dice quali sono. C'è sempre una frase d'uscita.
 *
 * Il sottoagente `web-fetch` di Claude Code si spegne. Con un account claude.ai le pagine le legge lui: la sessione e i
 * compagni di squadra non hanno più `WebFetch` (https://code.claude.com/docs/en/sub-agents#available-tools), e quelli
 * della light, senza lo strumento `Agent`, non possono chiamarlo: nessuna pagina si aprirebbe. Spento
 * (https://code.claude.com/docs/en/tools-reference#turn-off-the-web-fetch-subagent), ogni agente apre le sue pagine e
 * nel registro c'è il suo nome.
 */
import {
  PAGE_NOT_READ,
  PRIVATE_PARAM,
  SECRET_VALUE,
  SOURCES_LIMITS,
} from '../../packages/core/src/runner/web-research.ts';

/** Gli stessi limiti e la stessa pulizia degli indirizzi della web. */
const DATI = {
  parametriPrivati: PRIVATE_PARAM.source,
  segreto: SECRET_VALUE.source,
  paginaNonLetta: PAGE_NOT_READ.source,
  lunghezzaMassima: SOURCES_LIMITS.url,
  linkPerRicerca: SOURCES_LIMITS.linksPerSearch,
};

const CODICE = String.raw`
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const PRIVATO = new RegExp(DATI.parametriPrivati);
const SEGRETO = new RegExp(DATI.segreto);
const NON_LETTA = new RegExp(DATI.paginaNonLetta, 'i');

// le stesse regole di \`publicUrl\` della web, qui senza dipendenze
const nomePrivato = (nome) =>
  PRIVATO.test(nome.replace(/([a-z0-9])([A-Z])/g, '$1_$2').replace(/[^A-Za-z0-9]+/g, '_').toLowerCase());
const conParametroPrivato = (testo) =>
  [...testo.matchAll(/(?:^|[?&;#])([^=&?;#]{1,80})=/g)].some((m) => nomePrivato(m[1]));
const coppiaPrivata = (nome, valore) =>
  nomePrivato(nome) || [nome, valore].some((x) => x.includes('@') || SEGRETO.test(x)) || conParametroPrivato(valore);
const pezzoPrivato = (pezzo) => SEGRETO.test(pezzo) || /^[^@]+@[^@]+\.[a-z]{2}/i.test(pezzo.replace(/%40/gi, '@'));

/** Indirizzo da scrivere: solo http(s), senza credenziali, frammento, tracciamento, segreti e dati personali. */
export function indirizzo(grezzo) {
  if (typeof grezzo !== 'string') return null;
  const testo = grezzo.trim();
  if (!/^https?:\/\//i.test(testo)) return null;
  let u;
  try {
    u = new URL(testo);
  } catch {
    return null;
  }
  if (!u.hostname) return null;
  u.username = '';
  u.password = '';
  u.hash = '';
  const percorso = u.pathname.replace(/;([^=;/]*)=[^;/]*/g, (m, nome) => (nomePrivato(nome) ? '' : m));
  if (percorso !== u.pathname) u.pathname = percorso;
  const pezzi = percorso.split('/');
  const taglio = pezzi.findIndex(pezzoPrivato);
  if (taglio >= 0) {
    u.pathname = pezzi.slice(0, taglio).join('/') + '/';
    u.search = '';
  }
  const parametri = [...u.searchParams];
  const tenuti = parametri.filter(([nome, valore]) => !coppiaPrivata(nome, valore));
  if (tenuti.length < parametri.length) u.search = new URLSearchParams(tenuti).toString();
  let out = u.href;
  if (u.pathname === '/' && !u.search && !testo.split(/[?#]/)[0].endsWith('/')) out = out.slice(0, -1);
  return out.length <= DATI.lunghezzaMassima ? out : null;
}

/** Come \`indirizzo\`, ma uno troppo lungo si accorcia (senza query, o solo il sito): la pagina è stata letta. */
const indirizzoPagina = (grezzo) =>
  typeof grezzo === 'string'
    ? (indirizzo(grezzo) ?? indirizzo(grezzo.split(/[?#]/)[0]) ?? indirizzo(/^\s*https?:\/\/[^/\\?#]+/i.exec(grezzo)?.[0]))
    : null;

/** Le pagine di una chiamata: quella aperta con WebFetch, oppure i risultati di WebSearch. */
export function pagine(evento) {
  const risposta = evento?.tool_response;
  if (evento?.tool_name === 'WebFetch') {
    const testo = typeof risposta === 'string' ? risposta : risposta?.result;
    // un rimando a un altro sito o un errore HTTP non sono una pagina letta
    const url = NON_LETTA.test(String(testo ?? '')) ? null : indirizzoPagina(evento.tool_input?.url);
    return url ? [url] : [];
  }
  if (evento?.tool_name !== 'WebSearch') return [];
  // la forma della risposta non è documentata: si cercano i campi "url", ovunque siano, anche in un testo JSON
  const trovate = new Set();
  const aggiungi = (grezzo) => {
    const url = indirizzo(grezzo);
    if (url) trovate.add(url);
  };
  const cerca = (v) => {
    if (typeof v === 'string') {
      for (const m of v.matchAll(/"url"\s*:\s*("(?:[^"\\]|\\.)*")/g)) {
        try {
          aggiungi(JSON.parse(m[1]));
        } catch {
          /* non è JSON */
        }
      }
    } else if (v && typeof v === 'object') {
      for (const [chiave, x] of Object.entries(v)) {
        if (chiave === 'url' && typeof x === 'string') aggiungi(x);
        else cerca(x);
      }
    }
  };
  cerca(risposta);
  return [...trovate].slice(0, DATI.linkPerRicerca);
}

/** Chi sta lavorando: il nome dell'agente, o la Regia se la chiamata non indica nessuno. */
export function chi(evento) {
  const tipo = typeof evento?.agent_type === 'string' ? evento.agent_type.replace(/[^\w-]/g, '').slice(0, 60) : '';
  if (tipo) return tipo[0].toUpperCase() + tipo.slice(1);
  return evento?.agent_id ? 'Compagno' : 'Regia';
}

/** «bozze/<file>.md» se il percorso è una bozza vera (non il modello né LEGGIMI.md), altrimenti null. */
export function bozzaDa(percorso, cartella) {
  if (typeof percorso !== 'string') return null;
  const base = resolve(cartella);
  const parti = relative(base, resolve(base, percorso)).split(/[\\/]/);
  const nome = parti[parti.length - 1];
  return parti[0] === 'bozze' && nome.endsWith('.md') && !nome.startsWith('_') && nome !== 'LEGGIMI.md'
    ? parti.join('/')
    : null;
}

const due = (n) => String(n).padStart(2, '0');
/** Giorno e ora del computer, non UTC: è il registro che legge il Capo. */
const giorno = (d) => d.getFullYear() + '-' + due(d.getMonth() + 1) + '-' + due(d.getDate());
const ora = (d) => due(d.getHours()) + ':' + due(d.getMinutes());
const fileDi = (cartella, d) => join(cartella, 'registro', 'ricerche-' + giorno(d) + '.md');

/** Il registro delle ricerche di oggi ('' se non c'è). */
export function registroDiOggi(cartella, d = new Date()) {
  try {
    return readFileSync(fileDi(cartella, d), 'utf8');
  } catch {
    return '';
  }
}

/**
 * Le ricerche di un agente che riguardano una bozza: "aperte" sono quelle dopo la sua ultima bozza, "sue" quelle già
 * finite in questa (serve quando la riscrive). Le pagine di un'altra bozza non c'entrano.
 */
export function ricercheDi(registro, agente, bozza) {
  const sue = [];
  let aperte = [];
  for (const [, nome, strumento, voce] of registro.matchAll(/^- \d\d:\d\d · (\S+) · (\S+) · (.+)$/gm)) {
    if (nome !== agente) continue;
    if (strumento !== 'bozza') aperte.push({ strumento, url: voce });
    else {
      if (voce === bozza) sue.push(...aperte);
      aperte = [];
    }
  }
  return { sue, aperte };
}

/** Scrive nel registro di oggi ciò che una chiamata ha visto. */
export function annota(evento, cartella, d = new Date()) {
  const agente = chi(evento);
  let voci = pagine(evento).map((url) => [evento.tool_name, url]);
  if (evento?.tool_name === 'Write') {
    const bozza = bozzaDa(evento.tool_input?.file_path, cartella);
    // si segna solo una bozza con ricerche da chiudere: ciò che viene dopo è di un altro lavoro
    if (bozza && ricercheDi(registroDiOggi(cartella, d), agente, bozza).aperte.length > 0) voci = [['bozza', bozza]];
  }
  if (voci.length === 0) return;
  const file = fileDi(cartella, d);
  mkdirSync(dirname(file), { recursive: true });
  try {
    const testa =
      '# Ricerche sul web del ' + giorno(d) + '\n\nSi scrive da solo (.claude/hooks/ricerche.mjs): ora, agente, ' +
      'strumento, indirizzo, e la bozza in cui le pagine sono finite. Non si modifica a mano.\n\n';
    // "ax": si crea una volta sola e si scrive in coda, anche se due agenti arrivano insieme
    writeFileSync(file, testa, { flag: 'ax' });
  } catch {
    /* c'è già */
  }
  appendFileSync(file, voci.map(([cosa, dove]) => '- ' + [ora(d), agente, cosa, dove].join(' · ') + '\n').join(''));
}

/** Il testo sotto i titoli con la parola «fonti» (anche «Calcoli e fonti»), sottotitoli compresi. */
export function sezioneFonti(testo) {
  const out = [];
  let livello = 0;
  for (const riga of String(testo ?? '').split(/\r?\n/)) {
    const titolo = /^(#{1,6})\s+(.*)$/.exec(riga);
    if (titolo && (livello === 0 || titolo[1].length <= livello))
      livello = /\bfonti\b/i.test(titolo[2]) ? titolo[1].length : 0;
    else if (livello > 0) out.push(riga);
  }
  return out.join('\n');
}

const host = (url) => {
  const pulito = indirizzo(url);
  return pulito ? new URL(pulito).hostname.replace(/^www\./, '') : null;
};

/** Gli host degli indirizzi scritti in un testo (\x60 è l'apice del codice in Markdown). */
const hostScritti = (testo) =>
  [...testo.matchAll(/https?:\/\/[^\s<>"'()[\]|\x60]+/gi)].map((m) => host(m[0].replace(/[.,;:!?*_»”’]+$/, '')));

/** La frase d'uscita: le pagine c'erano, ma il lavoro non ne usa nessuna. */
const NON_USATE =
  /pagine\s+(web\s+)?(aperte|trovate|viste|lette)[\s,;:.*_()–—-]+((ma|e|però)\s+)?non\s+(usate|utilizzate)/i;

/** Vero se l'indirizzo o il sito di una pagina è scritto nel testo, anche senza «https://». */
const citata = (testo, citati, url) => {
  const sito = host(url);
  if (!sito) return false;
  if (citati.includes(sito)) return true;
  const nudo = sito.replace(/[.[\]]/g, '\\$&');
  return new RegExp('(^|[^a-z0-9.@/-])(www\\.)?' + nudo + '(?![a-z0-9-]|\\.[a-z0-9])', 'i').test(testo);
};

/**
 * Perché rifiutare la bozza che un agente sta scrivendo: ha fatto ricerche sul web e «## Fonti» non ne cita nessuna.
 * Null se va bene. Basta l'host di una pagina vista, come nella web. Si guarda solo Write: Edit mostra solo il pezzo
 * cambiato. Le pagine soltanto trovate contano se l'agente non ne ha aperta nessuna.
 */
export function fontiMancanti(evento, cartella, registro) {
  const bozza = evento?.tool_name === 'Write' ? bozzaDa(evento.tool_input?.file_path, cartella) : null;
  if (!bozza) return null;
  const { sue, aperte } = ricercheDi(registro, chi(evento), bozza);
  const viste = [...sue, ...aperte];
  const lette = viste.filter((v) => v.strumento === 'WebFetch');
  const url = [...new Set((lette.length > 0 ? lette : viste).map((v) => v.url))];
  if (url.length === 0) return null;
  const fonti = sezioneFonti(evento.tool_input.content);
  const citati = hostScritti(fonti);
  if (NON_USATE.test(fonti) || url.some((u) => citata(fonti, citati, u))) return null;
  const elenco = url.slice(0, 8).map((u) => '- ' + (u.length > 300 ? u.slice(0, 300) + '…' : u));
  if (url.length > 8) elenco.push('- e altre ' + (url.length - 8) + ', nel registro delle ricerche di oggi');
  const [fatto, come] = lette.length > 0 ? ['aperto', 'aperte'] : ['trovato', 'trovate'];
  return [
    'bozza non salvata, mancano le fonti. Hai ' + fatto + ' pagine web e la sezione «## Fonti» non ne cita nessuna:',
    ...elenco,
    'Riscrivi la bozza: in «## Fonti» una riga per ogni pagina usata, con a cosa è servita, l\'indirizzo completo e la ' +
      'data di lettura. Se non ne hai usata nessuna, scrivi lì «Pagine ' + come + ', non usate».',
  ].join('\n');
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const evento = JSON.parse(readFileSync(0, 'utf8'));
    annota(evento, process.env.CLAUDE_PROJECT_DIR || evento.cwd);
  } catch {
    /* il registro non ferma mai il lavoro */
  }
}
`;

/** Testo di `ricerche.mjs`: codice fisso più i dati presi dalla web. */
export function renderRicerche(avviso: string): string {
  return `// ${avviso}\n// Registro delle ricerche sul web e controllo delle fonti di una bozza (decisione 499).\n\nconst DATI = ${JSON.stringify(DATI, null, 2)};\n${CODICE}`;
}

/** Le ricerche, più `Write` per sapere in quale bozza sono finite. */
export const MATCHER_RICERCHE = 'WebSearch|WebFetch|Write';

/**
 * Aggiunge a `settings.json` il registro delle ricerche, dopo gli hook che ci sono già, e spegne il sottoagente
 * `web-fetch`. Senza `onFailure`: se il registro non parte, il lavoro continua.
 */
export function conRicerche<T extends { permissions: { deny: string[] }; hooks: Record<string, unknown[]> }>(
  settings: T,
): T {
  const registro = {
    matcher: MATCHER_RICERCHE,
    hooks: [
      {
        type: 'command',
        command: 'node',
        args: [`${'$'}{CLAUDE_PROJECT_DIR}/.claude/hooks/ricerche.mjs`],
        timeout: 10,
      },
    ],
  };
  return {
    ...settings,
    permissions: { ...settings.permissions, deny: [...settings.permissions.deny, 'Agent(web-fetch)'] },
    hooks: { ...settings.hooks, PostToolUse: [...(settings.hooks.PostToolUse ?? []), registro] },
  };
}
