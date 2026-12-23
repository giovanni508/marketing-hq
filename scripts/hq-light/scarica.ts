/**
 * HQ Light: scarica nella cartella del cliente le immagini e i video di una bozza (decisione 570).
 *
 *   node scarica.mjs "bozze/<nome>.md"
 *
 * I compagni non hanno il terminale e i servizi che generano danno un indirizzo, che dopo un po' scade. La Regia lancia
 * questo comando: prende gli indirizzi scritti nelle sezioni «## Esecuzione» e «## File da scaricare» della bozza e salva
 * i file in `clienti/<cliente>/consegne/AAAA-MM/`. Solo https, solo immagini e video, controllati dal contenuto. Un file
 * già scaricato non si riscarica.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const PESO_MAX = 100 * 1024 * 1024;
const TEMPO_MAX_MS = 120_000;
const RINVII_MAX = 5;
const FILE_MAX = 60;
const ESTENSIONI = ['jpg', 'png', 'webp', 'mp4'];

export interface Scaricato {
  /** Cosa c'era scritto accanto all'indirizzo. */
  voce: string;
  file: string | null;
  /** Cosa è successo, da leggere. */
  nota: string;
}

/** Gli indirizzi delle due sezioni, nell'ordine in cui compaiono e senza doppioni. */
export function indirizzi(bozza: string): Array<{ url: string; voce: string }> {
  const trovati = new Map<string, string>();
  let dentro = false;
  for (const riga of bozza.split(/\r?\n/)) {
    if (/^##[ \t]/.test(riga)) dentro = /^##[ \t]+(Esecuzione|File da scaricare)\b/i.test(riga);
    if (!dentro) continue;
    for (const m of riga.matchAll(/https:\/\/[^\s<>"'`)\]|]+/g)) {
      const url = m[0].replace(/[.,;:]+$/, '');
      const voce = riga
        .slice(0, m.index)
        .replace(/^[\s\-*|[\]]+|[\s:(<[\]|`]+$/g, '')
        .slice(0, 80);
      if (!trovati.has(url)) trovati.set(url, voce);
    }
  }
  return [...trovati].map(([url, voce]) => ({ url, voce }));
}

/** Un indirizzo pubblico: mai il computer o la rete di chi lancia il comando. */
export function pubblico(indirizzo: string): URL | null {
  let u: URL;
  try {
    u = new URL(indirizzo);
  } catch {
    return null;
  }
  const host = u.hostname.toLowerCase();
  const numerico = /^[\d.]+$/.test(host) || host.includes(':') || host.startsWith('[');
  const interno = !host.includes('.') || /\.(local|internal|localhost|lan|home|corp|test)$/.test(host);
  return u.protocol === 'https:' && !u.username && !u.password && !u.port && !numerico && !interno ? u : null;
}

/** Il collegamento di condivisione di Drive apre una pagina: il file sta a un altro indirizzo. */
export function diretto(u: URL): URL {
  const id =
    /^\/file\/d\/([\w-]{10,})/.exec(u.pathname)?.[1] ??
    (u.pathname === '/open' ? u.searchParams.get('id') : null);
  return u.hostname === 'drive.google.com' && id
    ? new URL(`https://drive.google.com/uc?export=download&id=${encodeURIComponent(id)}`)
    : u;
}

function estensione(b: Uint8Array): string | null {
  const ascii = (da: number, a: number) => String.fromCharCode(...b.subarray(da, a));
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpg';
  if (b[0] === 0x89 && ascii(1, 4) === 'PNG') return 'png';
  if (ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') return 'webp';
  return ascii(4, 8) === 'ftyp' ? 'mp4' : null;
}

/** Il contenuto, o il motivo per cui non è arrivato. */
async function prendiFile(da: URL, prendi: typeof fetch): Promise<Uint8Array | string> {
  let u = da;
  const segnale = AbortSignal.timeout(TEMPO_MAX_MS);
  try {
    for (let giro = 0; giro <= RINVII_MAX; giro++) {
      const r = await prendi(u, { redirect: 'manual', signal: segnale });
      if (r.status >= 300 && r.status < 400) {
        const verso = r.headers.get('location');
        const dopo = verso ? pubblico(new URL(verso, u).href) : null;
        await r.body?.cancel();
        if (!dopo) return 'rimanda a un indirizzo non ammesso';
        u = dopo;
        continue;
      }
      if (!r.ok || !r.body) return `il sito risponde ${r.status}`;
      const pezzi: Uint8Array[] = [];
      let peso = 0;
      for await (const pezzo of r.body) {
        peso += pezzo.length;
        if (peso > PESO_MAX) return `pesa più di ${PESO_MAX / 1024 / 1024} MB`;
        pezzi.push(pezzo);
      }
      return Buffer.concat(pezzi);
    }
    return 'troppi rinvii';
  } catch (e) {
    return (e as Error).name === 'TimeoutError' ? 'il sito non risponde in tempo' : 'non si raggiunge';
  }
}

export async function scarica(
  cartella: string,
  bozza: string,
  opzioni: { prendi?: typeof fetch; adesso?: Date } = {},
): Promise<Scaricato[] | string> {
  const nome = /^bozze\/([A-Za-z0-9][A-Za-z0-9._-]{0,150})\.md$/.exec(bozza)?.[1];
  if (!nome) return 'scrivi il nome della bozza così: node scarica.mjs "bozze/<nome>.md"';
  let testo: string;
  try {
    testo = readFileSync(join(cartella, 'bozze', `${nome}.md`), 'utf8');
  } catch {
    return `la bozza ${bozza} non c'è`;
  }
  const cliente = /^cliente:[ \t]*(\S+)[ \t]*$/m.exec(testo.split(/^---[ \t]*$/m)[1] ?? '')?.[1] ?? '';
  if (!/^[a-z0-9][a-z0-9_-]{0,80}$/i.test(cliente) || !existsSync(join(cartella, 'clienti', cliente)))
    return 'nella bozza manca il cliente (cliente: <cartella>)';
  const lista = indirizzi(testo);
  if (lista.length === 0)
    return 'nella bozza non ci sono indirizzi in «## Esecuzione» o «## File da scaricare»';
  const adesso = opzioni.adesso ?? new Date();
  const mese = `${adesso.getFullYear()}-${String(adesso.getMonth() + 1).padStart(2, '0')}`;
  const dove = `clienti/${cliente}/consegne/${mese}`;
  mkdirSync(join(cartella, dove), { recursive: true });
  const out: Scaricato[] = [];
  for (const [i, { url, voce }] of lista.slice(0, FILE_MAX).entries()) {
    const base = `${dove}/${nome}-${String(i + 1).padStart(2, '0')}`;
    const gia = ESTENSIONI.map((e) => `${base}.${e}`).find((f) => existsSync(join(cartella, f)));
    const u = pubblico(url);
    if (gia || !u) {
      out.push({ voce, file: gia ?? null, nota: gia ? "c'era già" : 'indirizzo non ammesso' });
      continue;
    }
    const dati = await prendiFile(diretto(u), opzioni.prendi ?? fetch);
    const est = typeof dati === 'string' ? null : estensione(dati);
    if (typeof dati === 'string' || !est) {
      const nota =
        typeof dati === 'string'
          ? dati
          : "non è un'immagine né un video. Se è un file di Drive, condividilo con «chiunque abbia il link» o copialo a mano";
      out.push({ voce, file: null, nota });
      continue;
    }
    writeFileSync(join(cartella, `${base}.${est}`), dati);
    out.push({
      voce,
      file: `${base}.${est}`,
      nota: est === 'webp' ? 'scaricato. È un WEBP: per i social va salvato in JPG o PNG' : 'scaricato',
    });
  }
  if (lista.length > FILE_MAX) out.push({ voce: '', file: null, nota: `solo i primi ${FILE_MAX} indirizzi` });
  return out;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const esito = await scarica(dirname(fileURLToPath(import.meta.url)), process.argv[2] ?? '');
  if (typeof esito === 'string') {
    console.log(`Non ho scaricato niente: ${esito}.`);
    process.exitCode = 1;
  } else
    for (const r of esito) console.log(`${r.file ?? 'NON SCARICATO'} (${r.voce || 'senza nome'}): ${r.nota}`);
}
