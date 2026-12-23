import { nameTokens, redactAccountText } from '../accounts/match.ts';
import {
  RESEARCH_FIELDS,
  RESEARCH_MANY,
  type ResearchCompany,
  type ResearchConfidence,
  type ResearchField,
  type ResearchFinding,
  type ResearchWeb,
} from '../contracts/client-research.ts';
import { publicUrl, sourceHost, type WebPage } from '../runner/web-research.ts';
import { checkPublicUrl } from '../style/url.ts';

/**
 * Dati pubblici di un'azienda trovati sul web (decisione 582). Il modello propone, il codice decide cosa resta: ogni
 * voce deve avere la forma giusta e una pagina che la ricerca ha visto davvero; la sicurezza la calcola il codice.
 */

/** Una voce come la scrive il modello. */
export interface RawFinding {
  field: ResearchField;
  value: string;
  url?: string | null;
  source: string;
  /** Da 0 a 1. */
  score?: number | null;
}

export interface RawWebResearch {
  status: ResearchWeb['status'];
  detail?: string | null;
  findings: RawFinding[];
  companies: Array<{ name: string; place?: string | null; website?: string | null }>;
  /** Le pagine viste davvero dagli strumenti. */
  pages: ReadonlyArray<Pick<WebPage, 'url'>>;
  /** Il testo della pagina iniziale del sito proposto, letto dal codice. Null = non si è aperta. */
  siteText?: string | null;
  blocked?: number;
}

/** Ciò che si sa già del cliente. */
export interface ResearchClient {
  name: string;
  website: string | null;
  services: readonly string[];
  competitors: ReadonlyArray<{ name: string }>;
}

const oneLine = (s: string, max: number): string => {
  const t = redactAccountText(s.replace(/[\s\p{Cc}]+/gu, ' ')).trim();
  return t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t;
};

/** Il dominio principale, per dire che `shop.sito.it` e `www.sito.it` sono la stessa casa. */
const siteOf = (url: string | null | undefined): string | null => {
  const host = url ? sourceHost(url) : null;
  return host ? host.split('.').slice(-2).join('.') : null;
};
export const sameSite = (a: string | null | undefined, b: string | null | undefined): boolean => {
  const x = siteOf(a);
  return x !== null && x === siteOf(b);
};

/** Social, mappe, elenchi e giornali: parlano dell'azienda ma non sono il suo sito. */
const NOT_A_SITE =
  /(?:^|\.)(?:facebook|instagram|linkedin|tiktok|youtube|x|twitter|pinterest|google|goo|maps|paginegialle|paginebianche|virgilio|tripadvisor|thefork|yelp|trustpilot|booking|justeat|deliveroo|glovoapp|ufficiocamerale|companyreports|reportaziende|fatturatoitalia|registroimprese|wikipedia|amazon|ebay|subito|miodottore|treatwell|tuttocitta|cylex-italia|hotfrog|linktr|linktree)\.[a-z.]{2,8}$/i;

/** Un indirizzo pubblico, senza parametri né frammento. */
function cleanSite(raw: string): string | null {
  const url = publicUrl(/^https?:\/\//i.test(raw.trim()) ? raw : `https://${raw.trim()}`);
  if (!url) return null;
  const check = checkPublicUrl(url);
  if (!check.ok) return null;
  const u = new URL(check.url);
  return `${u.protocol}//${u.host}${u.pathname === '/' ? '' : u.pathname.replace(/\/+$/, '')}`;
}

/** La cifra di controllo di una partita IVA: una trascritta male non passa. */
export function isVatNumber(digits: string): boolean {
  if (!/^\d{11}$/.test(digits) || /^0{11}$/.test(digits)) return false;
  let sum = 0;
  for (let i = 0; i < 11; i++) {
    const n = Number(digits[i]);
    const x = i % 2 === 0 ? n : n * 2;
    sum += x > 9 ? x - 9 : x;
  }
  return sum % 10 === 0;
}

/** Caselle dell'azienda, non di una persona. */
const COMPANY_MAILBOX =
  /^(?:info|contatti|contatto|contact|contacts|hello|ciao|segreteria|reception|prenotazioni|booking|ordini|amministrazione|commerciale|vendite|sales|marketing|assistenza|support|supporto|customer|servizioclienti|ufficio|office|studio|negozio|shop|store|hr|lavoraconnoi|privacy|mail|posta|pec)[\w.+-]*$/i;

const SOCIAL_HOST: Partial<Record<ResearchField, RegExp>> = {
  facebook: /(?:^|\.)(?:facebook|fb)\.com$/i,
  instagram: /(?:^|\.)instagram\.com$/i,
  social: /(?:^|\.)(?:linkedin|tiktok|youtube|x|twitter|pinterest|threads)\.(?:com|net)$/i,
};

/** La voce nella forma giusta, o null se non è quello che dice di essere. */
function normalize(field: ResearchField, raw: RawFinding, site: string | null): string | null {
  const text = oneLine(raw.value, field === 'description' ? 600 : 300);
  if (!text) return null;
  switch (field) {
    case 'website': {
      const url = cleanSite(text);
      const host = url ? sourceHost(url) : null;
      return url && host && !NOT_A_SITE.test(host) ? url : null;
    }
    case 'facebook':
    case 'instagram':
    case 'social': {
      const url = cleanSite(text);
      const host = url ? sourceHost(url) : null;
      // la pagina iniziale del social non è un profilo
      return url && host && SOCIAL_HOST[field]?.test(host) && new URL(url).pathname.length > 1 ? url : null;
    }
    case 'phone': {
      const digits = text.replace(/\D/g, '');
      return /^[+()\d\s./-]+$/.test(text) && digits.length >= 6 && digits.length <= 15 ? text : null;
    }
    case 'email': {
      const m = /^([\w.+-]+)@((?:[a-z0-9-]+\.)+[a-z]{2,})$/i.exec(text);
      if (!m) return null;
      // l'indirizzo di una persona non è un dato dell'azienda: vale la casella generica o quella sul suo dominio
      return COMPANY_MAILBOX.test(m[1] as string) || (site !== null && sameSite(site, `https://${m[2]}`))
        ? text.toLowerCase()
        : null;
    }
    case 'vat': {
      const digits = text
        .replace(/^\s*(?:p\.?\s*iva|partita\s+iva|it)?[\s:.]*(?:it)?\s*/i, '')
        .replace(/\s/g, '');
      return isVatNumber(digits) ? digits : null;
    }
    case 'service':
    case 'competitor':
      return oneLine(text, 120);
    default:
      return text;
  }
}

const key = (s: string): string =>
  s
    .normalize('NFD')
    .replace(/\p{M}+/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '');

/** Quanto la pagina iniziale parla di questo cliente: tutte le parole del nome, alcune, nessuna. */
export function siteMatches(name: string, siteText: string | null | undefined): ResearchConfidence {
  if (!siteText) return 'bassa';
  const words = nameTokens(name);
  const text = key(siteText);
  const found = words.filter((w) => text.includes(key(w))).length;
  if (words.length === 0) return text.includes(key(name)) && key(name).length >= 3 ? 'alta' : 'bassa';
  return found === words.length ? 'alta' : found > 0 ? 'media' : 'bassa';
}

const MESSAGE: Record<ResearchWeb['status'], string> = {
  ok: 'Controlla se è giusto: agli agenti arriva solo ciò che confermi.',
  ambiguous: 'Ci sono più aziende con questo nome. Scegli la sua e cerco di nuovo.',
  not_found:
    'Sul web non ho trovato niente di sicuro. Dammi un indizio, per esempio la città o il sito, e riprovo.',
  error: 'Non sono riuscito a cercare sul web',
};

export function webMessage(status: ResearchWeb['status'], detail?: string | null): string {
  if (status !== 'error') return MESSAGE[status];
  const why = detail?.replace(/[.\s]+$/, '');
  return `${MESSAGE.error}${why ? `: ${why}` : ''}. Riprova tra poco.`.slice(0, 400);
}

/** Dal grezzo a ciò che si mostra: forma controllata, pagine viste davvero, doppioni e cose già note tolti. */
export function finalizeWebResearch(raw: RawWebResearch, client: ResearchClient): ResearchWeb {
  if (raw.status === 'error')
    return { status: 'error', message: webMessage('error', raw.detail), findings: [], companies: [] };
  const hosts = new Set(raw.pages.map((p) => sourceHost(p.url)).filter((h) => h !== null));
  const seen = (url: string): boolean => {
    const h = sourceHost(url);
    return h !== null && hosts.has(h);
  };
  const rawSite = raw.findings.find((f) => f.field === 'website');
  const site = client.website ?? (rawSite ? normalize('website', rawSite, null) : null);
  const siteTrust: ResearchConfidence = client.website ? 'alta' : siteMatches(client.name, raw.siteText);

  const known: Partial<Record<ResearchField, Set<string>>> = {
    service: new Set(client.services.map(key)),
    competitor: new Set([...client.competitors.map((c) => key(c.name)), key(client.name)]),
  };
  const findings: ResearchFinding[] = [];
  for (const field of RESEARCH_FIELDS) {
    const max = RESEARCH_MANY[field] ?? 1;
    const taken = new Set<string>();
    for (const f of raw.findings) {
      if (f.field !== field || taken.size >= max) continue;
      const source = publicUrl(f.source);
      const value = normalize(field, f, site);
      if (!source || source.length > 500 || !value || !seen(source)) continue;
      // il sito che c'è già nella scheda non si chiede di nuovo
      if (field === 'website' && client.website) continue;
      const k = key(value);
      if (!k || taken.has(k) || known[field]?.has(k)) continue;
      const url = field === 'competitor' && f.url ? cleanSite(f.url) : null;
      const fromSite = site !== null && sameSite(site, source);
      const confidence: ResearchConfidence =
        field === 'website' ? siteTrust : fromSite ? siteTrust : (f.score ?? 0) >= 0.7 ? 'media' : 'bassa';
      findings.push({
        id: max > 1 ? `${field}-${taken.size + 1}` : field,
        field,
        value,
        url: url && url.length <= 500 ? url : null,
        source,
        confidence,
      });
      taken.add(k);
    }
  }
  const companies =
    raw.status === 'ambiguous'
      ? raw.companies.slice(0, 5).flatMap((c): ResearchCompany[] => {
          const name = oneLine(c.name, 120);
          return name
            ? [
                {
                  name,
                  place: c.place ? oneLine(c.place, 120) || null : null,
                  website: c.website ? cleanSite(c.website) : null,
                },
              ]
            : [];
        })
      : [];
  const status: ResearchWeb['status'] =
    companies.length > 1 ? 'ambiguous' : findings.length > 0 ? 'ok' : 'not_found';
  return {
    status,
    message: webMessage(status),
    findings: status === 'ambiguous' ? [] : findings,
    companies: status === 'ambiguous' ? companies : [],
  };
}

/** L'indizio con cui si cerca di nuovo dopo aver scelto un'azienda dall'elenco. */
export const companyHint = (c: ResearchCompany): string =>
  [c.name, c.place, c.website]
    .filter((x) => x)
    .join(', ')
    .slice(0, 200);
