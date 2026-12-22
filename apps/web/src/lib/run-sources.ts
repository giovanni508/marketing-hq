import {
  cleanSourceText,
  pageName,
  publicUrl,
  type RunEvent,
  sourceHost,
  urlKey,
  urlsInText,
} from '@hq/core/browser';

/**
 * Le fonti di una run da mostrare (decisione 493). Funzioni pure: leggono senza fidarsi della forma (run vecchie
 * comprese), tengono solo indirizzi http(s) puliti e non restituiscono mai l'input grezzo di uno strumento.
 */

export interface RunSource {
  label: string;
  url: string | null;
  /** Host senza `www.`, da mostrare accanto al titolo. */
  host: string | null;
  tool: string | null;
  retrievedAt: string | null;
  /** Com'è arrivata nell'elenco, quando non è una citazione dell'agente. */
  note: string | null;
}

/** Le voci aggiunte dal sistema lo dicono nel titolo (decisione 492): qui diventano una nota a parte. */
const ADDED: ReadonlyArray<[prefix: string, note: string]> = [
  ["Pagina letta nella run, non citata dall'agente: ", 'letta, non citata'],
  ['Risultato di ricerca web, pagina non aperta: ', 'trovata, non aperta'],
];

export interface LiveSource extends RunSource {
  /** Vero se la pagina è stata aperta; falso se è solo comparsa tra i risultati di una ricerca. */
  opened: boolean;
}

const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
const text = (v: unknown, max: number): string | null =>
  typeof v === 'string' && v.trim() !== '' ? v.trim().slice(0, max) : null;

/** Le fonti della consegna (`run.output.sources`), senza doppioni. */
export function runSources(output: unknown): RunSource[] {
  if (!isObj(output) || !Array.isArray(output.sources)) return [];
  const out = new Map<string, RunSource>();
  for (const item of output.sources) {
    const s: Record<string, unknown> = isObj(item) ? item : { label: item };
    const rawLabel = text(s.label, 300);
    const url = publicUrl(s.url) ?? (rawLabel ? (urlsInText(rawLabel)[0] ?? null) : null);
    const added = ADDED.find(([prefix]) => rawLabel?.startsWith(prefix));
    const own = added ? (rawLabel as string).slice(added[0].length) : rawLabel;
    const label = (own ? cleanSourceText(own) : '') || (url ? pageName(url) : '');
    if (!label) continue;
    const key = url ? `url ${urlKey(url)}` : `testo ${label.toLowerCase()}`;
    if (out.has(key)) continue;
    out.set(key, {
      label,
      url,
      host: url ? sourceHost(url) : null,
      tool: text(s.tool, 200),
      retrievedAt: text(s.retrievedAt, 40),
      note: added?.[1] ?? null,
    });
  }
  return [...out.values()];
}

const TOOL_OF = { fetch: 'WebFetch', search: 'WebSearch', browser: 'browser' } as const;

/**
 * Le pagine cercate e aperte, dagli eventi salvati di una run: per mostrarle mentre l'agente lavora. In ordine di
 * comparsa, senza doppioni (una pagina aperta vale più dello stesso link trovato con la ricerca).
 */
export function sourcesOfEvents(
  events: ReadonlyArray<Pick<RunEvent, 'kind' | 'message' | 'data' | 'createdAt'>>,
): LiveSource[] {
  const out = new Map<string, LiveSource>();
  // pagine solo richieste, con ciò che c'era prima: un fallimento toglie la richiesta, non una pagina già letta o trovata
  const pending = new Map<string, LiveSource | undefined>();
  const add = (raw: unknown, tool: string, opened: boolean, at: string) => {
    const url = publicUrl(raw);
    if (!url) return;
    const key = urlKey(url) as string;
    const old = out.get(key);
    if (old && (old.opened || !opened)) return;
    out.set(key, {
      label: pageName(url),
      url,
      host: sourceHost(url),
      tool,
      retrievedAt: at,
      note: null,
      opened,
    });
  };
  for (const ev of events) {
    if (!isObj(ev.data)) continue;
    // la richiesta di una pagina si vede subito, prima del risultato
    if (ev.kind === 'tool_use') {
      const url = ev.message === 'WebFetch' ? publicUrl(ev.data.url) : null;
      if (!url) continue;
      const key = urlKey(url) as string;
      const before = out.get(key);
      if (before?.opened) continue;
      pending.set(key, before);
      add(url, 'WebFetch', true, ev.createdAt);
      continue;
    }
    if (ev.kind !== 'tool_result') continue;
    if (Array.isArray(ev.data.webFailed))
      for (const raw of ev.data.webFailed) {
        const url = publicUrl(raw);
        const key = url ? (urlKey(url) as string) : null;
        if (!key || !pending.has(key)) continue;
        const before = pending.get(key);
        if (before) out.set(key, before);
        else out.delete(key);
        pending.delete(key);
      }
    if (Array.isArray(ev.data.web))
      for (const p of ev.data.web) {
        if (!isObj(p)) continue;
        const via = p.via === 'fetch' || p.via === 'search' || p.via === 'browser' ? p.via : null;
        if (!via) continue;
        const url = publicUrl(p.url);
        // l'esito è arrivato: la richiesta non è più in sospeso
        if (url && via !== 'search') pending.delete(urlKey(url) as string);
        add(p.url, TOOL_OF[via], via !== 'search', ev.createdAt);
      }
  }
  return [...out.values()];
}
