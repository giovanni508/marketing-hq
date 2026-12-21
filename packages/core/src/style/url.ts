import { STYLE_LIMITS } from './limits.ts';

/**
 * Indirizzi delle pagine pubbliche degli esempi (anti-SSRF, decisione 434). Prima barriera, solo sintassi: http/https,
 * niente credenziali, porta standard, niente nomi locali né indirizzi IP scritti a mano. La seconda barriera è
 * sul computer: ogni nome si risolve e ogni indirizzo ottenuto (anche dopo un redirect) passa da `isPrivateAddress`.
 */

export type PublicUrlCheck = { ok: true; url: string; host: string } | { ok: false; reason: string };

const LOCAL_SUFFIXES = ['.localhost', '.local', '.internal', '.lan', '.home.arpa', '.intranet', '.corp'];

export function checkPublicUrl(raw: string): PublicUrlCheck {
  const text = raw.trim();
  if (!text) return { ok: false, reason: 'Scrivi l’indirizzo della pagina.' };
  if (text.length > STYLE_LIMITS.maxUrl)
    return { ok: false, reason: `Indirizzo troppo lungo (al massimo ${STYLE_LIMITS.maxUrl} caratteri).` };
  let u: URL;
  try {
    u = new URL(text);
  } catch {
    return { ok: false, reason: 'Indirizzo non valido: deve iniziare con https://' };
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:')
    return { ok: false, reason: 'Solo pagine web: l’indirizzo deve iniziare con https:// o http://' };
  if (u.username || u.password)
    return { ok: false, reason: 'L’indirizzo non deve contenere nome utente o password.' };
  if (u.port && u.port !== '80' && u.port !== '443')
    return { ok: false, reason: 'Solo pagine pubbliche sulle porte standard.' };
  const host = u.hostname.toLowerCase().replace(/\.$/, '');
  if (!host) return { ok: false, reason: 'Indirizzo senza dominio.' };
  // un indirizzo IP scritto a mano (anche pubblico) non è una landing: si chiede il nome del sito (stessa regola nel DB)
  if (host.startsWith('[') || /^[0-9.]+$/.test(host))
    return {
      ok: false,
      reason: isPrivateAddress(host.replace(/^\[|\]$/g, ''))
        ? 'Indirizzo interno o locale: si leggono solo pagine pubbliche.'
        : 'Usa l’indirizzo con il nome del sito, non un indirizzo IP.',
    };
  if (host === 'localhost' || !host.includes('.') || LOCAL_SUFFIXES.some((s) => host.endsWith(s)))
    return { ok: false, reason: 'Indirizzo interno o locale: si leggono solo pagine pubbliche.' };
  u.hash = '';
  return { ok: true, url: u.toString(), host };
}

/** Indirizzo IPv4 come numero, o null se non è un IPv4 puntato. */
function ipv4(ip: string): number | null {
  const m = ip.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!m) return null;
  const parts = m.slice(1).map(Number);
  if (parts.some((p) => p > 255)) return null;
  return (
    (((parts[0] as number) << 24) >>> 0) +
    ((parts[1] as number) << 16) +
    ((parts[2] as number) << 8) +
    (parts[3] as number)
  );
}

const V4_BLOCKED: Array<[string, number]> = [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.88.99.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
];

function v4Blocked(n: number): boolean {
  return V4_BLOCKED.some(([base, bits]) => {
    const b = ipv4(base) as number;
    const mask = bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0;
    return (n & mask) >>> 0 === (b & mask) >>> 0;
  });
}

/** Otto gruppi da 16 bit di un IPv6 (anche con `::` e con un IPv4 in coda), o null. */
function ipv6(ip: string): number[] | null {
  let s = ip.toLowerCase().replace(/%.*$/, '');
  const tail = s.match(/(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})$/);
  if (tail) {
    const n = ipv4(tail[1] as string);
    if (n === null) return null;
    s = `${s.slice(0, -(tail[1] as string).length)}${(n >>> 16).toString(16)}:${(n & 0xffff).toString(16)}`;
  }
  const halves = s.split('::');
  if (halves.length > 2) return null;
  const head = halves[0] ? (halves[0] as string).split(':') : [];
  const rest = halves.length === 2 && halves[1] ? (halves[1] as string).split(':') : [];
  const missing = 8 - head.length - rest.length;
  if (halves.length === 1 ? missing !== 0 : missing < 1) return null;
  const groups = [...head, ...Array(halves.length === 2 ? missing : 0).fill('0'), ...rest];
  if (groups.length !== 8 || groups.some((g) => !/^[0-9a-f]{1,4}$/.test(g))) return null;
  return groups.map((g) => Number.parseInt(g, 16));
}

/**
 * Vero per ogni indirizzo che non è Internet pubblico: loopback, reti private, link-local, CGNAT, documentazione,
 * multicast, IPv6 locali e IPv4 dentro IPv6. Un testo che non è un indirizzo vale "privato" (si fallisce chiusi).
 */
export function isPrivateAddress(ip: string): boolean {
  const v4 = ipv4(ip);
  if (v4 !== null) return v4Blocked(v4);
  const g = ipv6(ip);
  if (!g) return true;
  const [a, b, c, d, e, f, h1, h2] = g as [number, number, number, number, number, number, number, number];
  if (g.every((x) => x === 0)) return true; // ::
  if (a === 0 && b === 0 && c === 0 && d === 0 && e === 0 && f === 0 && h1 === 0 && h2 === 1) return true; // ::1
  // IPv4 dentro IPv6: ::ffff:a.b.c.d, ::a.b.c.d, 64:ff9b::a.b.c.d
  const embedded = ((h1 << 16) >>> 0) + h2;
  if (a === 0 && b === 0 && c === 0 && d === 0 && e === 0 && (f === 0xffff || f === 0))
    return v4Blocked(embedded);
  if (a === 0x64 && b === 0xff9b) return v4Blocked(embedded);
  if ((a & 0xfe00) === 0xfc00) return true; // fc00::/7
  if ((a & 0xffc0) === 0xfe80) return true; // fe80::/10
  if ((a & 0xff00) === 0xff00) return true; // multicast
  if (a === 0x2001 && b === 0x0db8) return true; // documentazione
  return false;
}
