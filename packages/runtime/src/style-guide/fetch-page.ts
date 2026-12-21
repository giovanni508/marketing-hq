import { lookup as dnsLookup } from 'node:dns/promises';
import { request as httpRequest, type IncomingMessage } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { isIP, type LookupFunction } from 'node:net';
import { checkPublicUrl, isPrivateAddress, STYLE_LIMITS } from '@hq/core';
import { PageFetchError, type PageFetcher } from './types.ts';

/**
 * Lettura di una pagina pubblica sul computer di chi prepara la guida (decisione 434), con difese anti-SSRF:
 *   * l'indirizzo passa da `checkPublicUrl` (http/https, niente credenziali, porte standard, niente nomi locali né IP);
 *   * il nome si risolve QUI e ogni indirizzo ottenuto deve essere pubblico (`isPrivateAddress`); la connessione usa
 *     proprio l'indirizzo controllato (niente seconda risoluzione: nessun "DNS rebinding");
 *   * i redirect si seguono a mano (al massimo 3), ognuno ricontrollato da capo;
 *   * solo HTML o testo, al massimo 2 MB, 15 secondi in tutto; niente cookie né credenziali inviate.
 * Il contenuto letto è un DATO: chi lo usa lo mette dentro `<dati_esterni>`.
 */

export type Resolver = (host: string) => Promise<string[]>;

export interface SafePageFetcherOptions {
  resolve?: Resolver;
  maxBytes?: number;
  timeoutMs?: number;
  maxRedirects?: number;
  /** Solo per i test: richiesta HTTP finta. */
  request?: (
    url: URL,
    address: string,
    signal: AbortSignal,
  ) => Promise<{
    status: number;
    headers: Record<string, string | undefined>;
    body: AsyncIterable<Uint8Array>;
  }>;
}

/**
 * `lookup` che porta la connessione sempre all'indirizzo già controllato. Node (dalla 20, con `autoSelectFamily`
 * acceso per difetto) lo chiama con `{ all: true }` e vuole un elenco: rispondere con un solo indirizzo dava
 * «Invalid IP address: undefined» e nessuna pagina si leggeva davvero.
 */
export function pinnedLookup(address: string): LookupFunction {
  const family = isIP(address) === 6 ? 6 : 4;
  return (_host, opts, cb) => {
    if (opts?.all) cb(null, [{ address, family }]);
    else cb(null, address, family);
  };
}

const defaultResolve: Resolver = async (host) =>
  (await dnsLookup(host, { all: true, verbatim: true })).map((a) => a.address);

function nodeRequest(url: URL, address: string, signal: AbortSignal) {
  return new Promise<{
    status: number;
    headers: Record<string, string | undefined>;
    body: AsyncIterable<Uint8Array>;
  }>((resolve, reject) => {
    const req = (url.protocol === 'https:' ? httpsRequest : httpRequest)(
      url,
      {
        method: 'GET',
        signal,
        // la connessione va all'indirizzo già controllato; il nome resta per il certificato e l'host
        lookup: pinnedLookup(address),
        headers: {
          'user-agent': 'HQLab-StyleReader/1.0',
          accept: 'text/html,application/xhtml+xml,text/plain;q=0.8',
          'accept-language': 'it,en;q=0.5',
        },
      },
      (res: IncomingMessage) => {
        const headers: Record<string, string | undefined> = {};
        for (const [k, v] of Object.entries(res.headers)) headers[k] = Array.isArray(v) ? v[0] : v;
        resolve({ status: res.statusCode ?? 0, headers, body: res });
      },
    );
    req.on('error', reject);
    req.end();
  });
}

export class SafePageFetcher implements PageFetcher {
  private readonly o: SafePageFetcherOptions;
  constructor(o: SafePageFetcherOptions = {}) {
    this.o = o;
  }

  async fetch(raw: string, outer?: AbortSignal): Promise<{ url: string; html: string }> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.o.timeoutMs ?? STYLE_LIMITS.fetch.timeoutMs);
    const onAbort = () => controller.abort();
    outer?.addEventListener('abort', onAbort, { once: true });
    try {
      let current = raw;
      for (let hop = 0; hop <= (this.o.maxRedirects ?? STYLE_LIMITS.fetch.maxRedirects); hop++) {
        const check = checkPublicUrl(current);
        if (!check.ok) throw new PageFetchError(check.reason);
        const url = new URL(check.url);
        let addresses: string[];
        try {
          addresses = await (this.o.resolve ?? defaultResolve)(check.host);
        } catch {
          throw new PageFetchError('Il sito non risponde (nome non trovato).');
        }
        if (addresses.length === 0 || addresses.some((a) => isPrivateAddress(a)))
          throw new PageFetchError('Il nome del sito porta a un indirizzo interno: pagina non letta.');
        const res = await (this.o.request ?? nodeRequest)(
          url,
          addresses[0] as string,
          controller.signal,
        ).catch((e: Error) => {
          throw new PageFetchError(
            controller.signal.aborted
              ? 'La pagina ci ha messo troppo a rispondere.'
              : `Pagina non raggiungibile (${e.message.slice(0, 80)}).`,
          );
        });
        if (res.status >= 300 && res.status < 400) {
          const location = res.headers.location;
          if (!location) throw new PageFetchError('Redirect senza destinazione.');
          current = new URL(location, url).toString();
          continue;
        }
        if (res.status !== 200) throw new PageFetchError(`La pagina ha risposto con l’errore ${res.status}.`);
        const type = (res.headers['content-type'] ?? '').toLowerCase();
        if (type && !/text\/html|application\/xhtml|text\/plain/.test(type))
          throw new PageFetchError('Non è una pagina web (tipo di contenuto non supportato).');
        const max = this.o.maxBytes ?? STYLE_LIMITS.fetch.maxBytes;
        const declared = Number(res.headers['content-length'] ?? 0);
        if (declared > max) throw new PageFetchError('Pagina troppo grande (oltre 2 MB).');
        const chunks: Uint8Array[] = [];
        let size = 0;
        for await (const chunk of res.body) {
          size += chunk.length;
          if (size > max) {
            controller.abort();
            throw new PageFetchError('Pagina troppo grande (oltre 2 MB).');
          }
          chunks.push(chunk);
        }
        const bytes = new Uint8Array(size);
        let at = 0;
        for (const c of chunks) {
          bytes.set(c, at);
          at += c.length;
        }
        return { url: url.toString(), html: new TextDecoder('utf-8', { fatal: false }).decode(bytes) };
      }
      throw new PageFetchError('Troppi redirect.');
    } catch (e) {
      if (e instanceof PageFetchError) throw e;
      throw new PageFetchError(
        controller.signal.aborted ? 'La pagina ci ha messo troppo a rispondere.' : 'Pagina non leggibile.',
      );
    } finally {
      clearTimeout(timer);
      outer?.removeEventListener('abort', onAbort);
    }
  }
}
