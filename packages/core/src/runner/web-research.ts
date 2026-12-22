import type { JsonValue } from '../contracts/common.ts';
import type { AgentRunOutput } from '../contracts/run.ts';
import { extractPageUrl, isBrowserTool, safeUrl } from '../guard/browser-rules.ts';

/**
 * Fonti delle ricerche sul web (decisioni 490-494, richiesta di Giovanni: «ogni agente, se fa delle ricerche, deve
 * citare le fonti»). Il runner annota le pagine che vede passare negli strumenti: se la consegna non ne cita nessuna
 * chiede SOLO le fonti, poi completa in codice. Modulo puro, senza `node:`: lo usa anche l'interfaccia.
 * La pulizia degli indirizzi è una sola ed è questa (`publicUrl`).
 */

export type Source = AgentRunOutput['sources'][number];

/** Prefisso dell'unico problema di consegna sulle fonti: ha un giro di correzione suo e non fa mai fallire la run. */
export const MISSING_SOURCES_PREFIX = 'fonti mancanti: ';
export const isSourcesIssue = (issue: string): boolean => issue.startsWith(MISSING_SOURCES_PREFIX);

export const SOURCES_LIMITS = {
  /** Come il contratto `AgentRunOutput.sources`. */
  total: 100,
  url: 2000,
  label: 300,
  /** Pagine aperte e non citate che il codice aggiunge. */
  added: 30,
  /** Risultati di ricerca aggiunti se nessuna pagina è stata aperta né citata. */
  searchFallback: 3,
  linksPerSearch: 20,
  /** Pagine elencate nel giro «solo fonti», e l'indirizzo più lungo che ci entra. */
  asked: 60,
  askedUrl: 500,
} as const;

/**
 * Parametri di tracciamento, segreti e dati personali: non finiscono in `sources`, su Drive, negli eventi. Si prova
 * sul nome in parole (`paramWords`). La usa anche il registro delle ricerche di HQ Light
 * (`scripts/hq-light/ricerche.ts`).
 */
export const PRIVATE_PARAM = new RegExp(
  [
    // basta una di queste parole nel nome
    '(?:^|_)(?:[a-z0-9]*token|tokens|jwt|[a-z0-9]*secret|password|passwd|pwd|passcode|[a-z0-9]*apikey|key|o?auth|authorization|signature|sig|hmac|credentials?|session|[a-z]*sess(?:ion)?id|sid|otp|[a-z]*nonce|e?mail|phone|tel|telefono|cellulare|username|userid|cognome|surname|iban)(?:_|$)',
    // questi solo per intero: `country_code` e `gl` (la nazione, per Google) servono ad aprire la pagina giusta
    '^(?:code|(?:auth|access|verification|reset)_code|user_(?:id|name)|(?:first|last|full)_name|codice_fiscale)$',
    // tracciamento
    '^(?:utm|x_amz|x_goog)_',
    '^(?:gclid|gclsrc|dclid|[gw]braid|srsltid|fbclid|msclkid|ttclid|twclid|yclid|li_fat_id|mc_[ce]id|igshid|igsh|_hsenc|_hsmi|mkt_tok|vero_id|_ga|_gl)$',
  ].join('|'),
);

/** Un segreto riconoscibile dalla forma, ovunque stia: JWT e chiavi dei servizi più usati. */
export const SECRET_VALUE =
  /(?:^|[^A-Za-z0-9])(?:eyJ[\w-]|sk[-_](?:ant|proj|live|test)|[pr]k_(?:live|test)_|gh[oprsu]_\w|github_pat_|xox[a-z]-|ya29\.|EAA\w{20}|AIza[\w-]{20}|AKIA[A-Z0-9]{12}|bot\d{6,}(?::|%3A))/;

/** Il nome di un parametro in parole: `accessToken`, `X-Api-Key`, `user[email]` → `access_token`, `x_api_key`, `user_email_`. */
const paramWords = (name: string): string =>
  name
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .replace(/[^A-Za-z0-9]+/g, '_')
    .toLowerCase();
const isPrivateName = (name: string): boolean => PRIVATE_PARAM.test(paramWords(name));

/** Vero se nel testo c'è un parametro privato: un indirizzo dentro l'altro (`next=/reset?token=…`). */
const hasPrivateParam = (text: string): boolean =>
  [...text.matchAll(/(?:^|[?&;#])([^=&?;#]{1,80})=/g)].some((m) => isPrivateName(m[1] as string));

const isPrivatePair = (name: string, value: string): boolean =>
  isPrivateName(name) ||
  [name, value].some((x) => x.includes('@') || SECRET_VALUE.test(x)) ||
  hasPrivateParam(value);

/** Un pezzo di percorso che è un'email o un segreto. `/@profilo` e `pacchetto@18.2.0` no. */
const isPrivateSegment = (segment: string): boolean =>
  SECRET_VALUE.test(segment) || /^[^@]+@[^@]+\.[a-z]{2}/i.test(segment.replace(/%40/gi, '@'));

/**
 * Indirizzo da poter mostrare e salvare: solo http(s), senza credenziali, frammento e parametri privati; se nel percorso
 * c'è un'email o un segreto si ferma prima. Null se non è un indirizzo web o è troppo lungo per il contratto.
 */
export function publicUrl(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const t = raw.trim();
  if (!/^https?:\/\//i.test(t)) return null;
  let u: URL;
  try {
    u = new URL(t);
  } catch {
    return null;
  }
  if (!u.hostname) return null;
  u.username = '';
  u.password = '';
  u.hash = '';
  // percorso e query si riscrivono solo se c'è qualcosa da togliere (riscriverli cambia la codifica)
  const path = u.pathname.replace(/;([^=;/]*)=[^;/]*/g, (m, name: string) => (isPrivateName(name) ? '' : m));
  if (path !== u.pathname) u.pathname = path;
  const parts = path.split('/');
  const cut = parts.findIndex(isPrivateSegment);
  if (cut >= 0) {
    u.pathname = `${parts.slice(0, cut).join('/')}/`;
    u.search = '';
  }
  const params = [...u.searchParams];
  const kept = params.filter(([name, value]) => !isPrivatePair(name, value));
  if (kept.length < params.length) u.search = new URLSearchParams(kept).toString();
  let out = u.href;
  // "https://sito.example" resta com'è scritto, senza la barra aggiunta da URL
  if (u.pathname === '/' && !u.search && !(t.split(/[?#]/)[0] ?? '').endsWith('/')) out = out.slice(0, -1);
  return out.length <= SOURCES_LIMITS.url ? out : null;
}

/** Come `publicUrl`, ma un indirizzo troppo lungo si accorcia: senza query, o solo il sito. */
function pageUrl(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  return (
    publicUrl(raw) ?? publicUrl(raw.split(/[?#]/)[0]) ?? publicUrl(/^\s*https?:\/\/[^/\\?#]+/i.exec(raw)?.[0])
  );
}

/** Gli indirizzi in un testo, anche «www.…». Si fermano a `](`: in Markdown anche il testo di un link può esserlo. */
const URL_IN_TEXT = /(?:https?:\/\/|\bwww\.)[^\s<>"'`|\]]+(?:\](?!\()[^\s<>"'`|\]]*)*/gi;

/** Toglie la punteggiatura che chiude la frase (le parentesi solo se non fanno coppia nell'indirizzo). */
function trimPunctuation(url: string): string {
  const unpaired = (open: string, close: string) => url.split(close).length - url.split(open).length;
  const extra: Record<string, number> = { ')': unpaired('(', ')'), ']': unpaired('[', ']') };
  let end = url.length;
  for (; end > 0; end--) {
    const last = url[end - 1] as string;
    if ((extra[last] ?? 0) > 0) extra[last] = (extra[last] as number) - 1;
    else if (!'.,;:!?}»”’'.includes(last)) break;
  }
  return url.slice(0, end);
}

const cleanMatch = (url: string): string | null => publicUrl(/^www\./i.test(url) ? `https://${url}` : url);

/** Tutti gli indirizzi web scritti in un testo, già puliti. */
export function urlsInText(text: string): string[] {
  return (text.match(URL_IN_TEXT) ?? []).flatMap((m) => cleanMatch(trimPunctuation(m)) ?? []);
}

/** Il testo com'è, con ogni indirizzo pulito (uno illeggibile si toglie). Regge anche il JSON dei risultati. */
export function cleanUrls(text: string): string {
  return (
    text
      // protetti dal JSON, nasconderebbero un parametro privato
      .replace(/\\u0026/gi, '&')
      .replace(/\\\//g, '/')
      .replace(URL_IN_TEXT, (m) => {
        const url = trimPunctuation(m);
        return `${cleanMatch(url) ?? ''}${m.slice(url.length)}`;
      })
      // un indirizzo scritto senza «https://»: almeno i parametri privati
      .replace(/[?&]([^=&?#\s]{1,80})=[^&#\s)\]"'<>]*/g, (m, name: string) => (isPrivateName(name) ? '' : m))
  );
}

/** Un testo di una riga, senza caratteri di controllo e con gli indirizzi puliti. */
export const cleanSourceText = (text: string): string =>
  cleanUrls(text)
    .replace(/[\s\p{Cc}]+/gu, ' ')
    .trim();

/** «www.sito.example», «sito.example/pagina». Un punto da solo non basta: «listino.pdf» è un file. */
const BARE_URL = /^(?:www\.[^\s/?#]+\.[a-z]{2,}|(?:[a-z0-9-]+\.)+[a-z]{2,}(?::\d+)?\/)\S*$/i;

/**
 * L'indirizzo di una fonte come va salvato: quello web è pulito, anche scritto senza «https://» o in mezzo ad altro
 * testo; un file o un identificativo resta com'è. Null se è illeggibile o mostrerebbe email, segreti o altri protocolli.
 */
export function sourceUrl(raw: string): string | null {
  const t = raw.trim();
  if (/^https?:\S*$/i.test(t)) return pageUrl(t);
  const inside = urlsInText(t)[0];
  if (inside) return inside;
  if (BARE_URL.test(t)) return pageUrl(`https://${t}`);
  const hidden =
    t === '' ||
    t.includes('@') ||
    SECRET_VALUE.test(t) ||
    hasPrivateParam(t) ||
    /^(?:javascript|data|vbscript|blob|file|mailto|tel|sms|s?ftps?|ssh|https?):/i.test(t);
  return hidden ? null : t;
}

/** Host da mostrare, senza `www.`. */
export function sourceHost(url: string): string | null {
  const clean = publicUrl(url);
  return clean ? new URL(clean).hostname.replace(/^www\./, '') : null;
}

/** Chiave di confronto tra pagine: senza protocollo, `www.` e barra finale. */
export function urlKey(url: string): string | null {
  const clean = publicUrl(url);
  if (!clean) return null;
  const u = new URL(clean);
  return `${u.host.replace(/^www\./, '')}${u.pathname.replace(/\/+$/, '')}${u.search}`;
}

/** `sito.example/percorso`: il nome di una pagina senza usare il titolo scritto da chi l'ha pubblicata. */
export function pageName(url: string): string {
  const u = new URL(url);
  const name = `${u.host.replace(/^www\./, '')}${u.pathname.replace(/\/+$/, '')}`;
  return name.length > 200 ? `${name.slice(0, 199)}…` : name;
}

export type WebVia = 'fetch' | 'search' | 'browser';

export interface WebPage {
  url: string;
  via: WebVia;
  tool: string;
  at: string;
}

/** Cosa ha visto una singola chiamata: va nei dati dell'evento `tool_result`, al posto dell'input grezzo. */
export interface WebCallSeen {
  pages: Array<{ url: string; via: WebVia }>;
  /** Indirizzi chiesti e non letti (errore, rifiuto della guardia, rimando). */
  failed: string[];
}

const inputUrl = (input: unknown): unknown =>
  typeof input === 'object' && input !== null ? (input as Record<string, JsonValue>).url : null;

/** Link dei risultati di `WebSearch` (`Links: [{"title":…,"url":…}]`). I titoli si ignorano apposta. */
export function searchLinks(content: string): string[] {
  const out = new Set<string>();
  // la stringa JSON intera: l'indirizzo può avere caratteri protetti (`\u0026`, `\/`)
  for (const m of content.matchAll(/"url"\s*:\s*("(?:[^"\\]|\\.)*")/g)) {
    let url: string | null = null;
    try {
      url = publicUrl(JSON.parse(m[1] as string));
    } catch {
      /* non è JSON: non è un risultato */
    }
    if (url) out.add(url);
    if (out.size >= SOURCES_LIMITS.linksPerSearch) break;
  }
  return [...out];
}

/** Il browser scrive solo indirizzo senza query: i pannelli ci mettono identificativi e token. */
const browserUrl = (url: unknown): string | null => (typeof url === 'string' ? pageUrl(safeUrl(url)) : null);

/** Risposte che `WebFetch` dà come riuscite senza aver letto la pagina: un rimando a un altro sito, un errore HTTP. */
export const PAGE_NOT_READ = /^\s*(?:REDIRECT DETECTED|The server returned HTTP [3-5]\d\d)\b/i;

/** Le pagine viste in una run, dagli eventi degli strumenti. Vale l'uso osservato, non ciò che dice il manifest. */
export class WebResearchLog {
  private readonly calls = new Map<string, { tool: string; url: string | null }>();
  private readonly seen = new Map<string, WebPage>();

  use(ev: { id: string; name: string; input: unknown }): void {
    if (ev.name === 'WebSearch') this.calls.set(ev.id, { tool: ev.name, url: null });
    else if (ev.name === 'WebFetch')
      this.calls.set(ev.id, { tool: ev.name, url: pageUrl(inputUrl(ev.input)) });
    else if (isBrowserTool(ev.name))
      this.calls.set(ev.id, { tool: 'browser', url: browserUrl(inputUrl(ev.input)) });
  }

  /** Null se la chiamata non riguarda il web. */
  result(ev: { toolUseId: string; content: string }, failed: boolean, at: Date): WebCallSeen | null {
    const call = this.calls.get(ev.toolUseId);
    if (!call) return null;
    if (failed || (call.tool === 'WebFetch' && PAGE_NOT_READ.test(ev.content)))
      return { pages: [], failed: call.url ? [call.url] : [] };
    let via: WebVia = 'browser';
    let urls: string[];
    if (call.tool === 'WebSearch') {
      via = 'search';
      urls = searchLinks(ev.content);
    } else if (call.tool === 'WebFetch') {
      via = 'fetch';
      urls = call.url ? [call.url] : [];
    } else {
      const url = browserUrl(extractPageUrl(ev.content)) ?? call.url;
      urls = url ? [url] : [];
    }
    for (const url of urls) {
      const key = `${via} ${urlKey(url)}`;
      if (!this.seen.has(key)) this.seen.set(key, { url, via, tool: call.tool, at: at.toISOString() });
    }
    return { pages: urls.map((url) => ({ url, via })), failed: [] };
  }

  private pick(vias: readonly WebVia[]): WebPage[] {
    const out = new Map<string, WebPage>();
    // l'ordine di `vias` dà la precedenza: una pagina aperta vale più dello stesso link trovato con la ricerca
    for (const via of vias)
      for (const p of this.seen.values()) {
        const key = urlKey(p.url) as string;
        if (p.via === via && !out.has(key)) out.set(key, p);
      }
    return [...out.values()];
  }

  /** Ricerca sul web: pagine aperte con `WebFetch` e link trovati da `WebSearch`. */
  research(): WebPage[] {
    return this.pick(['fetch', 'search']);
  }

  /** Pagine davvero aperte (`WebFetch` e browser). */
  opened(): WebPage[] {
    return this.pick(['fetch', 'browser']);
  }

  /** Tutto ciò che la run ha visto. */
  all(): WebPage[] {
    return this.pick(['fetch', 'browser', 'search']);
  }
}

/** Vero se almeno una fonte ha l'host di una pagina vista (l'indirizzo esatto può cambiare con i rimandi). */
export function citesResearch(
  sources: ReadonlyArray<{ url: string | null }>,
  pages: ReadonlyArray<{ url: string }>,
): boolean {
  const hosts = new Set(pages.map((p) => sourceHost(p.url)));
  return sources.some((s) => {
    const url = s.url ? sourceUrl(s.url) : null;
    const host = url ? sourceHost(url) : null;
    return host !== null && hosts.has(host);
  });
}

export function missingSourcesIssue(pages: ReadonlyArray<{ url: string }>): string {
  return `${MISSING_SOURCES_PREFIX}la consegna non cita nessuna delle ${pages.length} pagine web viste nella run: in "sources" ogni pagina usata va con il suo indirizzo completo`;
}

const clipLabel = (text: string): string =>
  text.length > SOURCES_LIMITS.label ? `${text.slice(0, SOURCES_LIMITS.label - 1)}…` : text;

const byKey = (pages: readonly WebPage[]) => new Map(pages.map((p) => [urlKey(p.url) as string, p]));

/** Le voci che aggiunge il codice lo dicono nel titolo, prima dei due punti. */
export const ADDED_LABELS = {
  read: "Pagina letta nella run, non citata dall'agente",
  found: 'Risultato di ricerca web, pagina non aperta',
} as const;
const isAdded = (s: Source): boolean => Object.values(ADDED_LABELS).some((l) => s.label.startsWith(`${l}: `));

/**
 * Il completamento in codice, sempre dopo la consegna: pulisce gli indirizzi, mette strumento e ora veri alle pagine
 * riconosciute e aggiunge le pagine aperte che l'agente non ha citato, dette per quello che sono. Si può ripetere:
 * `added` conta tutte le voci aggiunte, anche in un passaggio prima.
 */
export function completeSources(
  sources: readonly Source[],
  log: WebResearchLog,
): { sources: Source[]; added: number } {
  const seen = byKey(log.all());
  const cited = new Set<string>();
  let out: Source[] = sources.map((s) => {
    const url = s.url ? sourceUrl(s.url) : null;
    const key = url ? urlKey(url) : null;
    if (key) cited.add(key);
    const page = key ? seen.get(key) : undefined;
    // l'agente non ha un orologio e può dire «aperta» di una pagina solo trovata: vale ciò che si è visto, a meno che
    // non dica di averla da un altro strumento (GoHighLevel, Shopify…)
    const observed = page && (!s.tool || /web|fetch|search|browser/i.test(s.tool)) ? page : null;
    return {
      label: clipLabel(cleanSourceText(s.label) || 'Fonte senza titolo'),
      tool: observed?.tool ?? s.tool,
      url,
      retrievedAt: observed?.at ?? s.retrievedAt,
    };
  });

  const entry = (p: WebPage, label: string): Source => ({
    label: clipLabel(`${label}: ${pageName(p.url)}`),
    tool: p.tool,
    url: p.url,
    retrievedAt: p.at,
  });
  const opened = log.opened();
  let add = opened
    .filter((p) => !cited.has(urlKey(p.url) as string))
    .slice(0, SOURCES_LIMITS.added)
    .map((p) => entry(p, ADDED_LABELS.read));
  if (opened.length === 0 && !citesResearch(out, log.research()))
    add = log
      .research()
      .slice(0, SOURCES_LIMITS.searchFallback)
      .map((p) => entry(p, ADDED_LABELS.found));

  // elenco pieno di voci senza nessuna pagina vista: si fa posto, gli indirizzi non possono mancare
  if (out.length + add.length > SOURCES_LIMITS.total && !citesResearch(out, log.all()))
    out = out.slice(0, SOURCES_LIMITS.total - add.length);
  add = add.slice(0, Math.max(0, SOURCES_LIMITS.total - out.length));
  const all = [...out, ...add];
  return { sources: all, added: all.filter(isAdded).length };
}

/** La risposta al giro «solo fonti»: un array JSON, anche dentro un blocco o sotto `sources`. */
function parseAnswer(answer: string): unknown[] | null {
  if (answer.length > 200_000) return null;
  const candidates = [
    ...[...answer.matchAll(/```[^\n]*\n([\s\S]*?)```/g)].map((m) => m[1] ?? ''),
    answer,
    answer.slice(answer.indexOf('['), answer.lastIndexOf(']') + 1),
  ];
  for (const c of candidates) {
    try {
      const v = JSON.parse(c.trim()) as unknown;
      const list = Array.isArray(v) ? v : (v as { sources?: unknown } | null)?.sources;
      if (Array.isArray(list)) return list;
    } catch {
      /* si prova la forma dopo */
    }
  }
  return null;
}

/**
 * Unisce la risposta del giro «solo fonti» a quelle già consegnate. Entra solo ciò che ha l'indirizzo di una pagina
 * vista nella run (nella forma vista, non in quella riscritta dal modello). Null se non c'è niente da aggiungere.
 */
export function mergeSourcesAnswer(
  sources: readonly Source[],
  answer: string,
  pages: readonly WebPage[],
): Source[] | null {
  const seen = byKey(pages);
  const out = sources.map((s) => ({ ...s }));
  const keyOf = (url: unknown) => (typeof url === 'string' ? urlKey(sourceUrl(url) ?? '') : null);
  const cited = new Set(out.map((s) => keyOf(s.url)));
  let changed = false;
  for (const item of parseAnswer(answer) ?? []) {
    const { url, label } = (item ?? {}) as { url?: unknown; label?: unknown };
    const key = keyOf(url);
    const page = key ? seen.get(key) : undefined;
    if (!page || cited.has(key)) continue;
    const text = typeof label === 'string' ? cleanSourceText(label) : '';
    // una fonte già scritta senza indirizzo, con lo stesso titolo, lo riceve invece di raddoppiare
    const same = out.find((s) => !s.url && s.label === text);
    if (same) Object.assign(same, { url: page.url, tool: same.tool ?? page.tool, retrievedAt: page.at });
    else if (out.length < SOURCES_LIMITS.total)
      out.push({
        label: clipLabel(text || pageName(page.url)),
        tool: page.tool,
        url: page.url,
        retrievedAt: page.at,
      });
    else continue;
    cited.add(key);
    changed = true;
  }
  return changed ? out : null;
}
