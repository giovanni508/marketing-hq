import type { DiscoveryCandidate, DiscoveryHints } from '../contracts/account-discovery.ts';
import { DISCOVERY_MAX_CANDIDATES, DiscoveryExternalId } from '../contracts/account-discovery.ts';

/**
 * Confronto tra ciò che si sa del cliente (nome, sito, parole chiave) e il nome di un account trovato in GHL o Meta.
 * Funzioni pure: il punteggio finale lo decide il codice (il modello può solo spostarlo un po'), così un nome di
 * account scritto per ingannare non può salire in cima da solo.
 */

/** Parole che non distinguono un'azienda da un'altra: forme legali, articoli, parole d'uso comune dei nomi account. */
const STOP_WORDS = new Set([
  'srl',
  'srls',
  'spa',
  'snc',
  'sas',
  'sapa',
  'ltd',
  'llc',
  'inc',
  'gmbh',
  'di',
  'del',
  'della',
  'dei',
  'delle',
  'da',
  'il',
  'lo',
  'la',
  'le',
  'un',
  'una',
  'e',
  'ed',
  'the',
  'and',
  'of',
  'ads',
  'ad',
  'adv',
  'account',
  'conto',
  'location',
  'sub',
  'subaccount',
  'crm',
  'www',
  'http',
  'https',
  'com',
  'it',
  'net',
  'org',
  'eu',
]);

/** Minuscolo, senza accenni né simboli: lettere e numeri separati da uno spazio. */
export function normalizeName(s: string): string {
  return s
    .normalize('NFD')
    .replace(/\p{M}+/gu, '')
    .toLowerCase()
    .replace(/&/g, ' e ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

/** Parole che contano (senza forme legali e parole comuni), almeno due caratteri. */
export function nameTokens(s: string): string[] {
  return normalizeName(s)
    .split(' ')
    .filter((t) => t.length >= 2 && !STOP_WORDS.has(t));
}

/** Parole del sito: l'host senza `www` e senza l'ultimo pezzo (il dominio di primo livello), diviso da `.` e `-`. */
export function siteTokens(website: string | null | undefined): string[] {
  if (!website) return [];
  let host: string;
  try {
    host = new URL(website).hostname.toLowerCase();
  } catch {
    return [];
  }
  host = host.replace(/^www\./, '');
  const labels = host.split('.');
  if (labels.length > 1) labels.pop();
  // un secondo livello come "co.uk" o "com.au" non è una parola del nome
  if (labels.length > 1 && ['co', 'com', 'org', 'net'].includes(labels[labels.length - 1] as string))
    labels.pop();
  return labels.flatMap((l) => nameTokens(l.replace(/-/g, ' ')));
}

function editDistanceAtMostOne(a: string, b: string): boolean {
  if (a === b) return true;
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  let j = 0;
  let edits = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      i++;
      j++;
      continue;
    }
    if (++edits > 1) return false;
    if (a.length > b.length) i++;
    else if (a.length < b.length) j++;
    else {
      i++;
      j++;
    }
  }
  return edits + (a.length - i) + (b.length - j) <= 1;
}

/** Due parole "uguali": identiche, una prefisso dell'altra (da 4 lettere), o a un errore di battitura (da 5). */
function sameWord(a: string, b: string): boolean {
  if (a === b) return true;
  if (a.length >= 4 && b.length >= 4 && (a.startsWith(b) || b.startsWith(a))) return true;
  return a.length >= 5 && b.length >= 5 && editDistanceAtMostOne(a, b);
}

/** Sostituisce ciò che somiglia a un token, una chiave o una credenziale (non devono finire nel risultato). */
export function redactAccountText(text: string): string {
  return text
    .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/gi, '«nascosto»')
    .replace(/\b(?:sk|pk|rk|xox[abprs]|ghp|gho|ya29|EAA[A-Za-z]?)[-_.A-Za-z0-9]{12,}/g, '«nascosto»')
    .replace(/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}(?:\.[A-Za-z0-9_-]*)?/g, '«nascosto»')
    .replace(/\b[A-Za-z0-9_-]{40,}\b/g, '«nascosto»')
    .replace(/\b(?:token|password|secret|api[_ -]?key)\s*[:=]\s*\S+/gi, '«nascosto»');
}

/** Indirizzo da mostrare: solo http(s), senza credenziali, parametri né frammento; altrimenti nessuno. */
export function cleanUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    const u = new URL(url.trim());
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
    if (u.username || u.password) return null;
    const clean = `${u.protocol}//${u.host}${u.pathname === '/' ? '' : u.pathname}`;
    return clean.length <= 300 && /^https?:\/\/[^\s<>"@]+$/.test(clean) ? clean : null;
  } catch {
    return null;
  }
}

const hasWord = (words: readonly string[], w: string) => words.some((x) => sameWord(x, w));
const compact = (s: string) => normalizeName(s).replace(/ /g, '');
const round2 = (n: number) => Math.round(n * 100) / 100;
const cap = (s: string) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);

export interface MatchScore {
  score: number;
  reason: string;
}

/** Somiglianza (0-1) di un account con il cliente, con il motivo in una riga. */
export function scoreAccount(
  hints: Pick<DiscoveryHints, 'name' | 'website' | 'keywords'>,
  account: { name: string; url?: string | null },
): MatchScore {
  const wanted = nameTokens(hints.name);
  const have = [...nameTokens(account.name), ...siteTokens(account.url)];
  const accountOnly = nameTokens(account.name);
  const normWanted = normalizeName(hints.name);
  const normHave = normalizeName(account.name);

  if (normWanted && normWanted === normHave) return { score: 1, reason: 'Il nome è identico' };
  const compactWanted = compact(hints.name);
  const compactHave = compact(account.name);
  if (compactWanted.length >= 3 && compactWanted === compactHave)
    return { score: 0.97, reason: 'Il nome è identico a meno di spazi e simboli' };

  const matched = wanted.filter((w) => hasWord(have, w));
  const coverage = wanted.length ? matched.length / wanted.length : 0;
  const precision = accountOnly.length
    ? accountOnly.filter((t) => hasWord(wanted, t)).length / accountOnly.length
    : 0;
  let score = 0.7 * coverage + 0.3 * precision * (coverage > 0 ? 1 : 0);
  const reasons: string[] = [];

  if (wanted.length && coverage === 1) {
    reasons.push(`Contiene tutte le parole del nome (${matched.map(cap).join(', ')})`);
    if (normHave.includes(normWanted)) score = Math.max(score, 0.88);
  } else if (matched.length) {
    reasons.push(`Ha in comune solo ${matched.map(cap).join(', ')}`);
  }

  const siteWords = siteTokens(hints.website);
  const siteCompact = siteWords.join('');
  if (siteCompact.length >= 4) {
    if (
      compactHave.includes(siteCompact) ||
      siteCompact.includes(compactHave) ||
      siteWords.every((w) => hasWord(have, w))
    ) {
      score += 0.12;
      reasons.push('Somiglia al sito del cliente');
    }
  }
  const kw = hints.keywords.flatMap((k) => nameTokens(k));
  const kwHits = [...new Set(kw.filter((k) => hasWord(have, k)))];
  if (kwHits.length) {
    score += Math.min(0.1, 0.05 * kwHits.length);
    reasons.push(`Parole chiave: ${kwHits.map(cap).join(', ')}`);
  }
  score = round2(Math.max(0, Math.min(0.99, score)));
  if (reasons.length === 0) return { score: 0, reason: 'Nessuna parola in comune con il cliente' };
  return { score, reason: reasons.join('; ') };
}

/** Meta vuole gli ad account con il prefisso `act_`: un numero nudo lo riceve (così `123` e `act_123` sono lo stesso). */
export function normalizeMetaAdAccountId(id: string): string {
  return /^\d+$/.test(id) ? `act_${id}` : id;
}

/** Candidato come lo dice il modello (o un finto): `score` e `reason` sono suggerimenti. */
export interface RawCandidate {
  externalId: string;
  name: string;
  url?: string | null;
  score?: number | null;
  reason?: string | null;
}

/** Quanto pesa il punteggio del modello rispetto a quello del codice. */
const MODEL_WEIGHT = 0.3;

/**
 * Ordina i candidati per somiglianza: scarta gli ID non validi e i doppioni, ricalcola il punteggio dal nome (il
 * modello pesa il 30%: con un nome che non somiglia a niente nessun punteggio del modello porta oltre 0,30) e tiene i
 * primi cinque. Il motivo è sempre quello del codice (il testo del modello nasce da dati esterni e non si mostra).
 * Nome e indirizzo sono ripuliti: niente stringhe che somigliano a token o chiavi, né indirizzi con credenziali.
 */
export function rankCandidates(
  hints: Pick<DiscoveryHints, 'name' | 'website' | 'keywords'>,
  raw: readonly RawCandidate[],
  options: { service: 'ghl' | 'meta' },
): DiscoveryCandidate[] {
  const seen = new Set<string>();
  const out: DiscoveryCandidate[] = [];
  for (const c of raw) {
    const externalId =
      options.service === 'meta' ? normalizeMetaAdAccountId(c.externalId.trim()) : c.externalId.trim();
    if (!DiscoveryExternalId.safeParse(externalId).success) continue;
    const key = externalId.toLowerCase();
    if (seen.has(key)) continue;
    const name = redactAccountText(c.name.replace(/\p{Cc}+/gu, ' '))
      .trim()
      .slice(0, 200);
    if (!name) continue;
    seen.add(key);
    const url = cleanUrl(c.url);
    const code = scoreAccount(hints, { name, url });
    const model =
      typeof c.score === 'number' && Number.isFinite(c.score) ? Math.max(0, Math.min(1, c.score)) : null;
    const score =
      model === null
        ? code.score
        : round2(Math.min(0.99, (1 - MODEL_WEIGHT) * code.score + MODEL_WEIGHT * model));
    const finalScore = code.score === 1 ? 1 : score;
    out.push({
      externalId,
      name,
      url,
      score: finalScore,
      reason: code.reason,
    });
  }
  out.sort(
    (a, b) =>
      b.score - a.score || a.name.localeCompare(b.name, 'it') || a.externalId.localeCompare(b.externalId),
  );
  return out.slice(0, DISCOVERY_MAX_CANDIDATES);
}
