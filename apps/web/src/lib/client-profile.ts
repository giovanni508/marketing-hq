/**
 * Profilo del cliente nella scheda (decisione 540): dalle righe del modulo alle voci salvate e ritorno, senza React.
 * I limiti sono quelli dello schema (`ClientProfilePatch`): qui si controllano prima, con le stesse parole.
 */
import {
  type ClientOffer,
  ClientProfilePatch,
  type ClientProfileView,
  type JsonObject,
} from '@hq/core/browser';

export type ProfileField = 'brandVoice' | 'services' | 'priceList' | 'offers' | 'competitors';
export const PROFILE_FIELDS: readonly ProfileField[] = [
  'brandVoice',
  'services',
  'priceList',
  'offers',
  'competitors',
];

export const PROFILE_LABEL: Record<ProfileField, string> = {
  brandVoice: 'Tono di voce',
  services: 'Servizi',
  priceList: 'Listino',
  offers: 'Offerte in corso',
  competitors: 'Concorrenti',
};

export type ProfileResult =
  | { ok: true; patch: ClientProfilePatch }
  /** `error` è già una frase per chi scrive. */
  | { ok: false; error: string };

const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** `lezione_di_prova` → «Lezione di prova»: il listino scritto dagli agenti usa chiavi con il trattino basso. */
export const priceLabel = (key: string): string => capital(key.replaceAll('_', ' '));

/** Riga con un'identità sua: aggiungendo e togliendo righe, React non scambia i campi già scritti. */
export interface PriceRow {
  id: string;
  /** Chiave di partenza nel listino; null = riga nuova. */
  key: string | null;
  label: string;
  value: string;
  /** Valore di partenza: un numero resta un numero, una voce composta resta com'è. */
  raw?: JsonObject[string];
}
export interface CompetitorRow {
  id: string;
  name: string;
  website: string;
}
export interface OfferRow {
  id: string;
  title: string;
  price: string;
  endsOn: string;
  details: string;
}

let seq = 0;
const rowId = () => {
  seq += 1;
  return `r${seq}`;
};
export const newPriceRow = (): PriceRow => ({ id: rowId(), key: null, label: '', value: '' });
export const newCompetitorRow = (): CompetitorRow => ({ id: rowId(), name: '', website: '' });
export const newOfferRow = (): OfferRow => ({ id: rowId(), title: '', price: '', endsOn: '', details: '' });

const isPlain = (v: unknown): v is string | number => typeof v === 'string' || typeof v === 'number';

/** Una voce con dentro altre voci (es. prezzi per fascia oraria): qui si legge e si toglie, non si riscrive. */
export const isComposite = (row: PriceRow): boolean => row.raw !== undefined && !isPlain(row.raw);

/** Il valore di una voce come testo; quelle composte si leggono «mattina 39 €, sera 49 €». */
export function priceText(v: unknown): string {
  if (v === null || v === undefined) return '';
  if (typeof v === 'boolean') return v ? 'sì' : 'no';
  if (Array.isArray(v)) return v.map(priceText).filter(Boolean).join(', ');
  if (typeof v === 'object')
    return Object.entries(v)
      .map(([k, x]) => `${k.replaceAll('_', ' ')} ${priceText(x)}`.trim())
      .join(', ');
  return String(v);
}

/** Le voci in ordine alfabetico: il database non conserva l'ordine in cui sono state scritte. */
export const priceEntries = (list: ClientProfileView['priceList']): Array<[string, JsonObject[string]]> =>
  Object.entries(list ?? {}).sort(([a], [b]) => priceLabel(a).localeCompare(priceLabel(b), 'it'));

export function priceRows(list: ClientProfileView['priceList']): PriceRow[] {
  return priceEntries(list).map(([key, raw]) => ({
    id: rowId(),
    key,
    label: priceLabel(key),
    value: priceText(raw),
    raw,
  }));
}
export const competitorRows = (list: ClientProfileView['competitors']): CompetitorRow[] =>
  list.map((c) => ({ id: rowId(), name: c.name, website: c.website ?? '' }));
export const offerRows = (list: readonly ClientOffer[]): OfferRow[] =>
  list.map((o) => ({
    id: rowId(),
    title: o.title,
    price: o.price ?? '',
    endsOn: o.endsOn ?? '',
    details: o.details ?? '',
  }));

/** Controllo con lo schema vero; con più righe l'errore dice in quale. */
function check(patch: ClientProfilePatch): ProfileResult {
  const r = ClientProfilePatch.safeParse(patch);
  if (r.success) return { ok: true, patch };
  const issue = r.error.issues[0];
  const row = issue?.path.find((p): p is number => typeof p === 'number');
  const message = issue?.message ?? 'Controlla quello che hai scritto';
  return { ok: false, error: row === undefined ? `${capital(message)}.` : `Riga ${row + 1}: ${message}.` };
}

export const voicePatch = (text: string): ProfileResult => check({ brandVoice: text.trim() || null });

/** Un servizio per riga; trattini e pallini di un elenco incollato si tolgono, i doppioni anche. */
export function servicesPatch(text: string): ProfileResult {
  const seen = new Set<string>();
  const services = text
    .split(/\r?\n/)
    .map((l) => l.replace(/^\s*[-•*]\s+/, '').trim())
    .filter((l) => {
      const k = l.toLocaleLowerCase('it');
      if (!l || seen.has(k)) return false;
      seen.add(k);
      return true;
    });
  return check({ services });
}

export function pricesPatch(rows: readonly PriceRow[]): ProfileResult {
  const entries: Array<[string, JsonObject[string]]> = [];
  const used = new Set<string>();
  for (const r of rows) {
    const label = r.label.trim();
    const value = r.value.trim();
    const composite = isComposite(r);
    if (!label && !value) continue;
    if (!label) return { ok: false, error: `Scrivi a cosa si riferisce il prezzo «${value}».` };
    if (!value && !composite) return { ok: false, error: `Manca il prezzo di «${label}».` };
    // l'etichetta non toccata tiene la sua chiave: gli agenti ritrovano la voce con il nome di prima
    const key = r.key !== null && priceLabel(r.key) === label ? r.key : label;
    const same = priceLabel(key).toLocaleLowerCase('it');
    if (used.has(same)) return { ok: false, error: `«${label}» è nel listino due volte.` };
    used.add(same);
    const untouched = composite || (r.raw !== undefined && String(r.raw) === value);
    entries.push([key, untouched ? (r.raw as JsonObject[string]) : value]);
  }
  return check({ priceList: entries.length ? Object.fromEntries(entries) : null });
}

/** «palestrafit.it» → «https://palestrafit.it». */
export function fullUrl(site: string): string {
  const s = site.trim();
  return !s || /^[a-z][a-z0-9+.-]*:/i.test(s) ? s : `https://${s}`;
}

export function competitorsPatch(rows: readonly CompetitorRow[]): ProfileResult {
  const competitors = rows
    .filter((r) => r.name.trim() || r.website.trim())
    .map((r) => ({
      name: r.name.trim(),
      ...(r.website.trim() ? { website: fullUrl(r.website) } : {}),
    }));
  return check({ competitors });
}

export function offersPatch(rows: readonly OfferRow[]): ProfileResult {
  const offers = rows
    .filter((r) => r.title.trim() || r.price.trim() || r.endsOn || r.details.trim())
    .map((r) => ({
      title: r.title.trim(),
      price: r.price.trim() || null,
      endsOn: r.endsOn || null,
      details: r.details.trim() || null,
    }));
  return check({ offers });
}

/** Il giorno di oggi in Italia, `AAAA-MM-GG`: con quello si capisce se un'offerta è scaduta. */
export const romeDay = (now: Date): string =>
  new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Rome',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);

const longDay = new Intl.DateTimeFormat('it-IT', {
  day: 'numeric',
  month: 'long',
  year: 'numeric',
  timeZone: 'UTC',
});

export function offerWhen(
  o: Pick<ClientOffer, 'endsOn'>,
  today: string,
): { text: string; expired: boolean } | null {
  if (!o.endsOn) return null;
  const expired = o.endsOn < today;
  const day = longDay.format(new Date(`${o.endsOn}T00:00:00Z`));
  return { text: expired ? `scaduta il ${day}` : `fino al ${day}`, expired };
}

export function isEmptyField(p: ClientProfileView, field: ProfileField): boolean {
  if (field === 'brandVoice') return !p.brandVoice?.trim();
  if (field === 'priceList') return Object.keys(p.priceList ?? {}).length === 0;
  return p[field].length === 0;
}
