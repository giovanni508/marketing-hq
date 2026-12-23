import { isIP } from 'node:net';
import { type MediaKind, type MediaType, mediaType } from '@hq/core';

export type Fetch = (url: string, init: { signal: AbortSignal; redirect: 'manual' }) => Promise<Response>;

const MB = 1024 * 1024;
const MAX_BYTES: Record<MediaKind, number> = { image: 40 * MB, video: 300 * MB };
const TIMEOUT_MS = 5 * 60_000;
const MAX_REDIRECTS = 3;

/** Solo un sito pubblico in https: l'indirizzo lo dà un servizio esterno. */
function publicUrl(raw: string, base?: string): string {
  const u = URL.canParse(raw, base) ? new URL(raw, base) : null;
  // un punto finale è lo stesso nome scritto per esteso: «localhost.» è localhost
  const host = u?.hostname.replace(/^\[|\]$|\.$/g, '') ?? '';
  if (u?.protocol !== 'https:' || isIP(host) !== 0 || !host.includes('.') || /\.(local|internal)$/.test(host))
    throw new Error('indirizzo del file non valido');
  return u.href;
}

export async function downloadMedia(
  fetch: Fetch,
  address: string,
  kind: MediaKind,
  stop: AbortSignal,
): Promise<{ bytes: Uint8Array; type: MediaType }> {
  const signal = AbortSignal.any([stop, AbortSignal.timeout(TIMEOUT_MS)]);
  let url = publicUrl(address);
  let res = await fetch(url, { signal, redirect: 'manual' });
  for (let i = 0; res.status >= 300 && res.status < 400; i++) {
    if (i === MAX_REDIRECTS) throw new Error('troppi rinvii');
    url = publicUrl(res.headers.get('location') ?? '', url);
    res = await fetch(url, { signal, redirect: 'manual' });
  }
  if (!res.ok || !res.body) throw new Error(`il servizio risponde ${res.status}`);
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
    size += chunk.byteLength;
    if (size > MAX_BYTES[kind]) throw new Error(`il file supera ${MAX_BYTES[kind] / MB} MB`);
    chunks.push(chunk);
  }
  const bytes = new Uint8Array(size);
  let at = 0;
  for (const c of chunks) {
    bytes.set(c, at);
    at += c.byteLength;
  }
  const type = mediaType(bytes);
  if (type === null || (type === 'mp4') !== (kind === 'video'))
    throw new Error(`il file non è ${kind === 'video' ? 'un video MP4' : 'un’immagine'}`);
  return { bytes, type };
}
