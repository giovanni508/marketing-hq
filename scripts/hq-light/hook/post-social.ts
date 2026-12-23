/**
 * I post di Facebook e Instagram nella light (decisione 570; nella web 562, 564 e 569).
 *
 * La bozza mostra il post com'è: testo, file, canali, data. Da lì si ricavano le chiamate a GoHighLevel, con le stesse
 * funzioni della web: l'agente dice solo quale bozza e quale file, e la guardia sostituisce i parametri. Parte ciò che il
 * Capo ha letto, sempre programmato, sugli account scritti nella scheda del cliente.
 *
 * `registro/post-social.jsonl` è la memoria: un post non parte due volte e un file già caricato non si ricarica. Si
 * aggiunge soltanto, una riga alla volta, così due chiamate insieme non si cancellano. `registro/post-social.md` è lo
 * stesso elenco da leggere: lo usa la Regia per sapere quali post controllare dopo la data.
 *
 * Il generatore copia questo file in `.claude/hooks/post-social.mjs`, senza i tipi. Lo usa la guardia prima della chiamata,
 * e Claude Code lo lancia dopo (`PostToolUse` e `PostToolUseFailure`).
 */
import { createHash, randomUUID } from 'node:crypto';
import { appendFileSync, mkdirSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { basename, extname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  callFileId,
  createdId,
  fillCallRefs,
  uploadedUrl,
  uploadRefCall,
} from '../../../packages/core/src/guard/call-files.ts';
import { reduceGhlResponse } from '../../../packages/core/src/guard/ghl-reduce.ts';
import {
  GHL_POST_OPERATION,
  GHL_UPLOAD_OPERATION,
  SOCIAL_MEDIA_MAX_BYTES,
  SOCIAL_POST_FORMATS,
  type SocialPostAccount,
  type SocialPostChannel,
  type SocialPostFormat,
  type SocialPostPayload,
  socialPostCalls,
  socialPostIsLate,
  socialPostIssues,
} from '../../../packages/core/src/social/ghl-post.ts';
import { plannerPost, socialPostVerdict } from '../../../packages/core/src/social/planner-post.ts';

/** Le date delle bozze sono ore italiane. */
const FUSO = 'Europe/Rome';
/** Come nella web: una pubblicazione si prova al massimo tre volte. */
const TENTATIVI_MAX = 3;
const GIORNALE = 'post-social.jsonl';
const ELENCO = 'post-social.md';

type Oggetto = Record<string, unknown>;
const oggetto = (v: unknown): v is Oggetto => typeof v === 'object' && v !== null && !Array.isArray(v);

/** I nomi delle righe della scheda cliente con gli account del pianificatore (gli stessi della web). */
export interface CampiScheda {
  location: string;
  facebook: string;
  instagram: string;
  utente: string;
}

/** Il post scritto nella sezione «## Post» di una bozza. */
export interface PostScritto {
  canali: SocialPostChannel[];
  formato: SocialPostFormat;
  /** Data e ora in UTC. */
  data: string;
  testo: string;
  file: string[];
}

const oraLocale = (t: number): string =>
  new Intl.DateTimeFormat('sv-SE', { timeZone: FUSO, dateStyle: 'short', timeStyle: 'short' })
    .format(t)
    .replace(' ', 'T');

/** «2027-01-05 18:00», ora italiana, in UTC. `null` se quell'ora non esiste. */
export function istante(giornoOra: string): string | null {
  const m = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2})(?:\s*\(ora italiana\))?$/i.exec(giornoOra.trim());
  if (!m) return null;
  const scritta = `${m[1]}T${m[2]}`;
  const come = Date.parse(`${scritta}:00Z`);
  if (Number.isNaN(come)) return null;
  const vero = come - (Date.parse(`${oraLocale(come)}:00Z`) - come);
  // il 31 febbraio e l'ora che salta a fine marzo non tornano indietro uguali
  return oraLocale(vero) === scritta ? new Date(vero).toISOString() : null;
}

/** Il post della bozza, o il motivo per cui non si legge. Conta solo la parte approvata: non l'«Esecuzione». */
export function leggiPost(bozza: string): PostScritto | string {
  const approvata = bozza.replace(/\r\n/g, '\n').split(/^##[ \t]+Esecuzione\b/im)[0] ?? '';
  const titoli = [...approvata.matchAll(/^##[ \t]+Post[ \t]*$/gim)];
  if (titoli.length !== 1)
    return titoli.length === 0
      ? 'nella bozza manca la sezione «## Post»'
      : 'nella bozza ci sono due sezioni «## Post»: una bozza è un post solo';
  const dopo = approvata.slice((titoli[0]?.index ?? 0) + (titoli[0]?.[0].length ?? 0));
  const fine = /^##[ \t]/m.exec(dopo)?.index ?? dopo.length;
  const apre = /^```\w*[ \t]*$/m.exec(dopo);
  let testo = '';
  let righe = dopo.slice(0, fine);
  if (apre && apre.index < fine) {
    righe = dopo.slice(0, apre.index);
    const resto = dopo.slice(apre.index + apre[0].length + 1);
    const chiude = /^```[ \t]*$/m.exec(resto);
    if (!chiude) return 'il testo del post non è chiuso: servono tre accenti gravi prima e dopo';
    testo = resto.slice(0, chiude.index).trim();
    const coda = resto.slice(chiude.index + chiude[0].length);
    const altro = /^```/m.exec(coda);
    if (altro && altro.index < (/^##[ \t]/m.exec(coda)?.index ?? coda.length))
      return 'nella sezione «## Post» ci sono due testi: il testo è uno solo';
  }
  const campi = new Map<string, string[]>();
  for (const riga of righe.split('\n')) {
    const m = /^\s*[-*]\s*([^:]+):(.*)$/.exec(riga);
    if (!m) continue;
    const nome = (m[1] ?? '').trim().toLowerCase();
    campi.set(nome, [...(campi.get(nome) ?? []), (m[2] ?? '').trim()]);
  }
  for (const nome of ['canali', 'formato', 'data e ora'])
    if (campi.get(nome)?.length !== 1 || !campi.get(nome)?.[0])
      return `nella sezione «## Post» serve una riga «- ${nome[0]?.toUpperCase()}${nome.slice(1)}: …», una sola`;
  const valore = (nome: string) => campi.get(nome)?.[0] ?? '';
  const canali = valore('canali')
    .toLowerCase()
    .split(/\s*(?:,|\+|&|\se\s)\s*/)
    .filter(Boolean);
  const noti = canali.filter((c): c is SocialPostChannel => c === 'facebook' || c === 'instagram');
  if (noti.length === 0 || noti.length !== canali.length || new Set(noti).size !== noti.length)
    return 'i canali sono Facebook, Instagram o tutti e due';
  const formato = SOCIAL_POST_FORMATS.find((f) => f === valore('formato').toLowerCase());
  if (!formato) return `il formato è uno tra ${SOCIAL_POST_FORMATS.join(', ')}`;
  const data = istante(valore('data e ora'));
  if (!data) return 'data e ora si scrivono così: 2027-01-05 18:00 (ora italiana)';
  const file = (campi.get('file') ?? [])
    .filter(Boolean)
    .map((f) => f.replace(/^`|`$/g, '').replace(/\\/g, '/'));
  return { canali: noti, formato, data, testo, file };
}

/** Cosa c'è nella riga «- Campo: valore» della scheda. */
function rigaScheda(scheda: string, campo: string): string {
  for (const riga of scheda.split(/\r?\n/)) {
    const m = /^\s*[-*]\s*([^:]+):(.*)$/.exec(riga);
    if (m && (m[1] ?? '').trim().toLowerCase() === campo.toLowerCase()) return (m[2] ?? '').trim();
  }
  return '';
}

/** L'id scritto in una riga della scheda, da solo o accanto al nome. `null` se manca o se ce n'è più di uno. */
export function idScheda(scheda: string, campo: string): string | null {
  const lunghi = (rigaScheda(scheda, campo).match(/[A-Za-z0-9_-]{15,}/g) ?? []).filter(
    (x) => !/^[_-]+$/.test(x),
  );
  const conCifre = lunghi.filter((x) => /\d/.test(x));
  const trovati = conCifre.length > 0 ? conCifre : lunghi;
  return trovati.length === 1 ? (trovati[0] ?? null) : null;
}

const TIPI: Readonly<Record<string, string>> = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.mp4': 'video/mp4',
};

/** Che file è davvero, dai primi byte. */
export function tipoVero(b: Uint8Array): string | null {
  const ascii = (da: number, a: number) => String.fromCharCode(...b.subarray(da, a));
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b[0] === 0x89 && ascii(1, 4) === 'PNG') return 'image/png';
  if (ascii(4, 8) === 'ftyp') return 'video/mp4';
  if (ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') return 'image/webp';
  return null;
}

/** Un file del post, letto dalla cartella del cliente. Una stringa è il motivo per cui non si può usare. */
function leggiFile(
  cartella: string,
  cliente: string,
  percorso: string,
): { contenuto: Buffer; impronta: string } | string {
  const dove = `clienti/${cliente}/`;
  if (/^https?:/i.test(percorso))
    return `«${percorso}» è un indirizzo: prima la Regia lo scarica, poi nella bozza va il percorso del file`;
  if (!percorso.startsWith(dove) || percorso.split('/').includes('..'))
    return `«${percorso}» non è nella cartella del cliente (${dove}…)`;
  try {
    const radice = realpathSync.native(join(cartella, 'clienti', cliente));
    const vero = realpathSync.native(join(cartella, ...percorso.split('/')));
    if (!vero.startsWith(radice + sep)) return `«${percorso}» porta fuori dalla cartella del cliente`;
    if (statSync(vero).size > SOCIAL_MEDIA_MAX_BYTES)
      return `«${percorso}» pesa più di ${SOCIAL_MEDIA_MAX_BYTES / 1024 / 1024} MB, il massimo di GoHighLevel`;
    const contenuto = readFileSync(vero);
    if (tipoVero(contenuto) !== TIPI[extname(vero).toLowerCase()])
      return `«${percorso}» non è un vero JPG, PNG o MP4: il nome e il contenuto non tornano`;
    return { contenuto, impronta: createHash('sha256').update(contenuto).digest('hex') };
  } catch {
    return `il file «${percorso}» non c'è`;
  }
}

// ---- Il giornale dei post ----

interface Riga {
  quando: string;
  bozza: string;
  /**
   * `carico` e `invio` si scrivono prima della chiamata, gli altri dopo. Un `invio` senza seguito è un tentativo di cui non
   * si sa l'esito: il post potrebbe esserci già.
   */
  cosa: 'carico' | 'caricato' | 'invio' | 'programmato' | 'errore' | 'uscito' | 'non uscito';
  chiamata?: string;
  cliente?: string;
  canali?: string;
  data?: string;
  file?: string;
  impronta?: string;
  url?: string;
  id?: string;
  motivo?: string;
  /** Il servizio ha detto di no: il post di certo non c'è. */
  certo?: boolean;
  /** Il valore di `riprova_il` della bozza quando è partito il tentativo. */
  riprova?: string;
}

function leggiGiornale(cartella: string): Riga[] {
  let testo: string;
  try {
    testo = readFileSync(join(cartella, 'registro', GIORNALE), 'utf8');
  } catch {
    return [];
  }
  return testo.split('\n').flatMap((r): Riga[] => {
    try {
      const v: unknown = JSON.parse(r);
      return oggetto(v) && typeof v.bozza === 'string' && typeof v.cosa === 'string'
        ? [v as unknown as Riga]
        : [];
    } catch {
      return [];
    }
  });
}

const cella = (s: string): string => s.replace(/[|\r\n]+/g, ' ').trim();

/** L'elenco da leggere: una riga per ogni post programmato o in dubbio. */
export function elencoPost(righe: readonly Riga[]): string {
  const post = new Map<string, { base: Riga; id: string; esito: string }>();
  for (const r of righe) {
    const p = post.get(r.bozza);
    if (r.cosa === 'invio')
      post.set(r.bozza, { base: r, id: '', esito: 'in dubbio: il tentativo non ha avuto risposta' });
    else if (!p) continue;
    else if (r.cosa === 'errore' && r.chiamata === p.base.chiamata)
      p.esito = `${r.certo ? 'non programmato' : 'in dubbio'}: ${r.motivo ?? 'errore'}`;
    else if (r.cosa === 'programmato') Object.assign(p, { id: r.id ?? '', esito: 'programmato' });
    else if (r.cosa === 'uscito') p.esito = `uscito${r.url ? ` ${r.url}` : ''}`;
    else if (r.cosa === 'non uscito') p.esito = `non uscito: ${r.motivo ?? ''}`;
  }
  const ordinati = [...post.values()].sort((a, b) => String(a.base.data).localeCompare(String(b.base.data)));
  return [
    '# Post di Facebook e Instagram',
    '',
    'Lo scrive HQ Light da solo: non si modifica. Un post «programmato» con la data passata è da controllare.',
    '',
    "| Data (ora italiana) | Cliente | Canali | Bozza | Id in GoHighLevel | Com'è andata |",
    '|---|---|---|---|---|---|',
    ...ordinati.map(({ base, id, esito }) => {
      const data = base.data ? oraLocale(Date.parse(base.data)).replace('T', ' ') : '';
      return `| ${[data, base.cliente ?? '', base.canali ?? '', base.bozza, id, esito].map(cella).join(' | ')} |`;
    }),
    '',
  ].join('\n');
}

function scriviRiga(cartella: string, riga: Riga): void {
  const dir = join(cartella, 'registro');
  mkdirSync(dir, { recursive: true });
  appendFileSync(join(dir, GIORNALE), `${JSON.stringify(riga)}\n`);
  if (riga.cosa === 'carico' || riga.cosa === 'caricato') return;
  try {
    writeFileSync(join(dir, ELENCO), elencoPost(leggiGiornale(cartella)));
  } catch {
    // l'elenco si rifà alla prossima riga: conta il giornale
  }
}

// ---- Prima della chiamata ----

export interface Preparazione {
  operationId: string;
  /** Come ha scritto la chiamata l'agente: `{ bozza, file }`. */
  params: unknown;
  bozza: { nome: string; testo: string; campi: Readonly<Record<string, string>> };
  scheda: string;
  campi: CampiScheda;
  cartella: string;
  /** Id della chiamata in Claude Code: lega il «prima» al «dopo». */
  chiamata?: string;
  adesso?: Date;
}

const NOME_CANALE: Readonly<Record<SocialPostChannel, string>> = {
  facebook: 'Facebook',
  instagram: 'Instagram',
};

/** Il post della bozza con gli account della scheda, pronto per le funzioni della web. */
function componi(p: Preparazione): { post: PostScritto; payload: SocialPostPayload } | string {
  const post = leggiPost(p.bozza.testo);
  if (typeof post === 'string') return post;
  const locationId = idScheda(p.scheda, p.campi.location);
  if (!locationId) return `nella scheda del cliente serve l'id nella riga «${p.campi.location}»`;
  const account: SocialPostAccount[] = [];
  for (const canale of post.canali) {
    const id = idScheda(p.scheda, p.campi[canale]);
    if (!id) return `nella scheda del cliente serve l'id nella riga «${p.campi[canale]}»`;
    account.push({ id, canale, nome: NOME_CANALE[canale] });
  }
  const utente = idScheda(p.scheda, p.campi.utente);
  if (!utente) return `nella scheda del cliente serve l'id nella riga «${p.campi.utente}»`;
  const payload: SocialPostPayload = {
    socialPlanId: '',
    itemRef: p.bozza.nome,
    canali: post.canali,
    formato: post.formato,
    scheduledAt: post.data,
    ...(post.testo ? { caption: post.testo } : {}),
    media: post.file.map((f, i) => ({
      driveFileId: `f${i + 1}`,
      nome: basename(f),
      tipo: TIPI[extname(f).toLowerCase()] ?? '',
    })),
    account,
    utente: { id: utente, nome: '' },
    locationId,
  };
  const problemi = socialPostIssues(payload);
  if (new Set(post.file.map((f) => basename(f).toLowerCase())).size !== post.file.length)
    problemi.push('due file hanno lo stesso nome');
  return problemi.length > 0 ? problemi.join('; ') : { post, payload };
}

/**
 * La chiamata vera, o il motivo per cui non parte. Scrive nel giornale che il tentativo comincia: per il post si rilegge
 * dopo aver scritto, così di due chiamate insieme ne passa una.
 */
export function preparaChiamata(
  p: Preparazione,
): { motivo: string } | { motivo: null; input: Oggetto; detto: string } {
  const no = (motivo: string) => ({ motivo });
  const adesso = p.adesso ?? new Date();
  const composto = componi(p);
  if (typeof composto === 'string') return no(composto);
  const { post, payload } = composto;
  if (socialPostIsLate(payload, adesso))
    return no('la data del post è passata o è tra meno di cinque minuti: serve una bozza con una data nuova');
  const cliente = p.bozza.campi.cliente ?? '';
  const file: Array<{ contenuto: Buffer; impronta: string }> = [];
  for (const f of post.file) {
    const letto = leggiFile(p.cartella, cliente, f);
    if (typeof letto === 'string') return no(letto);
    file.push(letto);
  }
  const chiamate = socialPostCalls(payload);
  const giornale = () => leggiGiornale(p.cartella).filter((r) => r.bozza === p.bozza.nome);
  const righe = giornale();
  const chiamata = p.chiamata || randomUUID();
  const comune = { quando: adesso.toISOString(), bozza: p.bozza.nome, chiamata };
  /** Dove sta il file `i` nella libreria di GoHighLevel, se è già lì. */
  const caricato = (i: number) =>
    righe.findLast(
      (r) => r.cosa === 'caricato' && r.file === post.file[i] && r.impronta === file[i]?.impronta,
    )?.url;
  /** Una chiave per tentativo: con la stessa, il servizio potrebbe ripetere la risposta di prima. */
  const chiave = (n: number, volta: number) =>
    `hq-${createHash('sha256').update(`${p.bozza.nome}|${post.data}|${n}|${volta}`).digest('hex').slice(0, 32)}`;
  const pronta = (n: number, volta: number, detto: string) => {
    const { value, missing } = fillCallRefs(chiamate[n]?.params, (ref) => {
      const id = callFileId(ref);
      if (id) return file[Number(id.slice(1)) - 1]?.contenuto.toString('base64') ?? null;
      const carico = uploadRefCall(ref);
      return carico === null ? null : (caricato(carico - 1) ?? null);
    });
    if (missing) return no('manca un file già caricato');
    return {
      motivo: null,
      detto,
      input: {
        operationId: p.operationId,
        locationId: payload.locationId,
        idempotencyKey: chiave(n, volta),
        params: value,
      },
    } as const;
  };

  if (p.operationId === GHL_UPLOAD_OPERATION) {
    if (file.length === 0) return no('questo post non ha file: passa a create-post');
    const chiesto =
      oggetto(p.params) && typeof p.params.file === 'string' ? basename(p.params.file.trim()) : '';
    const nomi = post.file.map((f) => basename(f));
    const i = chiesto ? nomi.indexOf(chiesto) : file.length === 1 ? 0 : -1;
    if (i < 0) return no(`di' quale file carichi, in params.file. I file di questo post: ${nomi.join(', ')}`);
    if (caricato(i)) return no(`«${nomi[i]}» è già caricato: non serve rifarlo`);
    const volta = righe.filter((r) => r.cosa === 'carico' && r.file === post.file[i]).length;
    const esito = pronta(i, volta, `carico «${nomi[i]}»`);
    if (esito.motivo === null)
      scriviRiga(p.cartella, { ...comune, cosa: 'carico', file: post.file[i], impronta: file[i]?.impronta });
    return esito;
  }

  if (p.operationId !== GHL_POST_OPERATION) return no(`${p.operationId} non serve per programmare un post`);
  const daCaricare = post.file.filter((_, i) => !caricato(i)).map((f) => basename(f));
  if (daCaricare.length > 0) return no(`prima carica con ${GHL_UPLOAD_OPERATION}: ${daCaricare.join(', ')}`);
  const fatto = righe.find((r) => r.cosa === 'programmato');
  if (fatto)
    return no(`questo post è già programmato (id ${fatto.id ?? 'non noto'}): non si programma due volte`);
  const riprova = p.bozza.campi.riprova_il ?? '';
  /** I tentativi di cui non si sa la fine, dopo l'ultimo controllo del Capo. */
  const aperti = (tutte: readonly Riga[]) =>
    tutte.filter(
      (r) =>
        r.cosa === 'invio' &&
        (r.riprova ?? '') === riprova &&
        !tutte.some((e) => e.cosa === 'errore' && e.certo && e.chiamata === r.chiamata),
    );
  if (aperti(righe).length > 0)
    return no(
      "un tentativo di prima non ha avuto una risposta chiara, quindi il post potrebbe esserci già. Il Capo guarda nel pianificatore social di GoHighLevel: se non c'è, la Regia scrive data e ora in riprova_il",
    );
  const volta = righe.filter((r) => r.cosa === 'invio').length;
  if (volta >= TENTATIVI_MAX)
    return no(
      `tentativi finiti (${TENTATIVI_MAX}): il Capo programma il post a mano, oppure serve una bozza nuova`,
    );
  const esito = pronta(chiamate.length - 1, volta, 'programmo il post');
  if (esito.motivo !== null) return esito;
  const invio: Riga = {
    ...comune,
    cosa: 'invio',
    cliente,
    canali: post.canali.map((c) => NOME_CANALE[c]).join(', '),
    data: post.data,
    riprova,
  };
  scriviRiga(p.cartella, invio);
  if (aperti(giornale())[0]?.chiamata !== chiamata) {
    scriviRiga(p.cartella, { ...comune, cosa: 'errore', certo: true, motivo: 'già in corso' });
    return no("un'altra chiamata sta già programmando questo post");
  }
  return esito;
}

// ---- Dopo la chiamata ----

/** La risposta dello strumento come valore: arriva come testo, come elenco di pezzi o già pronta. */
function valoreRisposta(risposta: unknown): unknown {
  const testo = Array.isArray(risposta)
    ? risposta.map((x) => (oggetto(x) && typeof x.text === 'string' ? x.text : '')).join('')
    : risposta;
  if (typeof testo !== 'string') return testo;
  try {
    return JSON.parse(testo);
  } catch {
    return testo;
  }
}

/** Errori con cui il servizio dice di no: la richiesta non è stata eseguita. */
const RIFIUTO = /\b(400|401|403|404|405|409|415|422)\b/;
const senzaRecapiti = (s: string) => s.replace(/[^\s@]+@[^\s@]+/g, '…').replace(/\+?\d[\d ()-]{7,}\d/g, '…');
const breve = (s: string) => senzaRecapiti(s).replace(/\s+/g, ' ').trim().slice(0, 200);

export interface EventoDopo {
  hook_event_name?: string;
  tool_use_id?: string;
  tool_input?: unknown;
  tool_response?: unknown;
  error?: unknown;
  is_interrupt?: boolean;
}

/** Segna com'è andata una chiamata del pianificatore. Restituisce cosa dire all'agente, o `null`. */
export function dopoChiamata(evento: EventoDopo, cartella: string, adesso = new Date()): string | null {
  const input = oggetto(evento.tool_input) ? evento.tool_input : {};
  const quando = adesso.toISOString();
  const giornale = leggiGiornale(cartella);
  if (input.operationId === 'get-post') {
    const path = oggetto(input.params) && oggetto(input.params.path) ? input.params.path : {};
    const post = giornale.find((r) => r.cosa === 'programmato' && r.id !== undefined && r.id === path.id);
    if (!post || evento.hook_event_name === 'PostToolUseFailure') return null;
    const ridotta = valoreRisposta(reduceGhlResponse('get-post', evento.tool_response, { names: false }));
    const letto = oggetto(ridotta) ? plannerPost(ridotta.data) : null;
    if (!letto) return null;
    const v = socialPostVerdict(letto, post.data ?? quando, adesso);
    if (v.outcome === 'waiting')
      return 'HQ Light: non si sa ancora se questo post è uscito. Riguardalo più tardi.';
    const cosa = v.outcome === 'published' ? 'uscito' : 'non uscito';
    const ultimo = giornale.findLast(
      (r) => r.bozza === post.bozza && (r.cosa === 'uscito' || r.cosa === 'non uscito'),
    );
    if (ultimo?.cosa !== cosa)
      scriviRiga(cartella, {
        quando,
        bozza: post.bozza,
        cosa,
        ...(v.outcome === 'published' ? (v.url ? { url: v.url } : {}) : { motivo: breve(v.reason) }),
      });
    return `HQ Light: il post di bozze/${post.bozza} è ${cosa}. L'ho segnato in registro/${ELENCO}.`;
  }
  const inizio = giornale.find(
    (r) =>
      (r.cosa === 'carico' || r.cosa === 'invio') &&
      r.chiamata !== undefined &&
      r.chiamata === evento.tool_use_id,
  );
  if (!inizio) return null;
  const { bozza, chiamata } = inizio;
  const risposta = valoreRisposta(evento.tool_response);
  const detto = oggetto(risposta) ? risposta : {};
  const fallita =
    evento.hook_event_name === 'PostToolUseFailure' ||
    detto.success === false ||
    Number(detto.statusCode) >= 400;
  const url = inizio.cosa === 'carico' && !fallita ? uploadedUrl(risposta) : null;
  if (url) {
    scriviRiga(cartella, {
      quando,
      bozza,
      chiamata,
      cosa: 'caricato',
      ...(inizio.file ? { file: inizio.file } : {}),
      ...(inizio.impronta ? { impronta: inizio.impronta } : {}),
      url,
    });
    return `HQ Light: «${basename(inizio.file ?? '')}» è caricato. L'indirizzo lo metto io nel post.`;
  }
  const id = inizio.cosa === 'invio' && !fallita ? createdId(risposta) : null;
  if (id) {
    scriviRiga(cartella, {
      quando,
      bozza,
      chiamata,
      cosa: 'programmato',
      id,
      ...(inizio.data ? { data: inizio.data } : {}),
    });
    return `HQ Light: post programmato, id ${id}. Scrivilo nell'Esecuzione della bozza e segna la bozza eseguita.`;
  }
  const errore = typeof evento.error === 'string' ? evento.error : JSON.stringify(risposta ?? '');
  const certo =
    fallita && evento.is_interrupt !== true && (RIFIUTO.test(errore) || Number(detto.statusCode) >= 400);
  scriviRiga(cartella, {
    quando,
    bozza,
    chiamata,
    cosa: 'errore',
    certo,
    motivo: breve(errore) || 'nessuna risposta',
  });
  if (inizio.cosa === 'carico')
    return 'HQ Light: il file non è stato caricato. Riprova una volta, poi dillo alla Regia.';
  return certo
    ? 'HQ Light: GoHighLevel ha rifiutato il post, quindi non è programmato. Segna la bozza non-riuscita con il motivo.'
    : "HQ Light: non so se il post è stato programmato. Non riprovare: segna la bozza non-riuscita e di' alla Regia che il Capo deve guardare nel pianificatore.";
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url))
  try {
    const evento = JSON.parse(readFileSync(0, 'utf8')) as EventoDopo & { cwd?: string };
    // biome-ignore lint/suspicious/noUndeclaredEnvVars: la mette Claude Code, non turbo
    const detto = dopoChiamata(evento, process.env.CLAUDE_PROJECT_DIR || evento.cwd || process.cwd());
    if (detto)
      process.stdout.write(
        JSON.stringify({
          hookSpecificOutput: { hookEventName: evento.hook_event_name, additionalContext: detto },
        }),
      );
  } catch {
    // un errore qui non ferma il lavoro: il tentativo resta «in dubbio» e non si ripete da solo
  }
