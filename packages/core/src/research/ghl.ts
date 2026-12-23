import { redactAccountText } from '../accounts/match.ts';
import type { DiscoveryServiceResult } from '../contracts/account-discovery.ts';
import {
  GHL_WORK_KINDS,
  GHL_WORK_NAMES_MAX,
  type GhlWork,
  type GhlWorkKind,
  type GhlWorkSection,
  type ResearchGhl,
} from '../contracts/client-research.ts';

/**
 * Il lavoro già fatto in GoHighLevel (decisione 582), letto dalle risposte degli strumenti e non da ciò che ne scrive il
 * modello. La guardia le riduce a nomi, stato e date (`brief`): qui si contano e si mettono in ordine.
 */

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const list = (v: unknown): Obj[] | null => (Array.isArray(v) ? v.filter(isObj) : null);
const num = (v: unknown): number | null =>
  typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.trunc(v) : null;

const nameOf = (o: Obj): string | null => {
  const raw = typeof o.name === 'string' ? o.name : null;
  const clean = raw
    ? redactAccountText(raw.replace(/[\s\p{Cc}]+/gu, ' '))
        .trim()
        .slice(0, 120)
    : '';
  return clean || null;
};

/** Come si dice ogni elenco, al singolare e al plurale. */
export const GHL_WORK_LABEL: Record<GhlWorkKind, readonly [one: string, many: string]> = {
  funnel: ['funnel', 'funnel'],
  sito: ['sito', 'siti'],
  workflow: ['workflow', 'workflow'],
  modulo: ['modulo', 'moduli'],
  sondaggio: ['sondaggio', 'sondaggi'],
  calendario: ['calendario', 'calendari'],
  pipeline: ['pipeline', 'pipeline'],
  email: ['modello di email', 'modelli di email'],
  campo: ['campo personalizzato', 'campi personalizzati'],
  tag: ['tag', 'tag'],
};
/** «3 attivi»: solo dove lo stato conta. */
export const GHL_ACTIVE_LABEL: Partial<Record<GhlWorkKind, readonly [one: string, many: string]>> = {
  workflow: ['pubblicato', 'pubblicati'],
  calendario: ['acceso', 'accesi'],
};

interface ListRule {
  kind: GhlWorkKind;
  /** Dove sta l'elenco nella risposta. */
  items: string;
  total?: string;
  active?: (o: Obj) => boolean;
}
/** Un'operazione, un elenco. `getFunnels` dà funnel o siti a seconda del `type` chiesto. */
const LISTS: Readonly<Record<string, ListRule>> = {
  'get-workflow': { kind: 'workflow', items: 'workflows', active: (o) => o.status === 'published' },
  'get-forms': { kind: 'modulo', items: 'forms', total: 'total' },
  'get-surveys': { kind: 'sondaggio', items: 'surveys', total: 'total' },
  'get-calendars': { kind: 'calendario', items: 'calendars', active: (o) => o.isActive !== false },
  'get-pipelines': { kind: 'pipeline', items: 'pipelines' },
  'list-email-templates': { kind: 'email', items: 'items', total: 'total' },
  'get-custom-fields': { kind: 'campo', items: 'customFields' },
  'get-location-tags': { kind: 'tag', items: 'tags' },
};

/** Una chiamata riuscita: l'operazione, la query mandata e la risposta già ridotta. */
export interface GhlWorkCall {
  operationId: string;
  query: Record<string, unknown>;
  data: unknown;
}

/** Le letture che dicono quanto lavoro c'è: le stesse nella web e nella versione light. */
export function ghlResearchCalls(
  locationId: string,
): Array<{ operationId: string } & Record<string, unknown>> {
  const call = (operationId: string, params?: Record<string, unknown>) => ({
    operationId,
    locationId,
    ...(params ? { params } : {}),
  });
  const query = (operationId: string, q: Record<string, string>) => call(operationId, { query: q });
  return [
    call('get-location'),
    query('getFunnels', { type: 'funnel', limit: '50', offset: '0' }),
    query('getFunnels', { type: 'website', limit: '50', offset: '0' }),
    call('get-workflow'),
    query('get-forms', { limit: '50', skip: '0' }),
    query('get-surveys', { limit: '50', skip: '0' }),
    call('get-calendars'),
    call('get-pipelines'),
    query('list-email-templates', { limit: '20', offset: '0' }),
    call('get-custom-fields'),
    call('get-location-tags'),
    call('count-contacts', { body: { locationId } }),
    query('search-opportunity', { status: 'open', limit: '1' }),
    query('search-opportunity', { status: 'won', limit: '1' }),
  ];
}

/** Ciò che si è letto dell'azienda nella sua Location: aiuta la ricerca sul web. */
export interface GhlLocationFacts {
  name: string | null;
  website: string | null;
  city: string | null;
}

export function locationFacts(calls: readonly GhlWorkCall[]): GhlLocationFacts | null {
  const call = calls.find((c) => c.operationId === 'get-location');
  const loc = isObj(call?.data) && isObj(call.data.location) ? call.data.location : null;
  if (!loc) return null;
  const business = isObj(loc.business) ? loc.business : {};
  const text = (...v: unknown[]): string | null =>
    v.find((x): x is string => typeof x === 'string' && x.trim() !== '')?.trim() ?? null;
  return {
    name: nameOf(loc) ?? nameOf(business),
    website: text(loc.website, business.website),
    city: text(loc.city, business.city),
  };
}

/** Il lavoro fatto, da tutte le risposte. Null se non si è letto nessun elenco. */
export function ghlWorkOf(locationId: string, calls: readonly GhlWorkCall[], readAt: string): GhlWork | null {
  const parts = new Map<GhlWorkKind, { items: Obj[]; total: number; rule: ListRule }>();
  const add = (rule: ListRule, data: unknown): void => {
    const all = isObj(data) ? list(data[rule.items]) : null;
    if (!all) return;
    // una cartella non è un lavoro
    const items = all.filter((o) => o.type !== 'folder' && o.deleted !== true);
    const total = (rule.total && isObj(data) ? num(data[rule.total]) : null) ?? 0;
    // la stessa lettura rifatta con meno elementi non cancella quella più ricca
    const cur = parts.get(rule.kind);
    if (cur && cur.items.length >= items.length) cur.total = Math.max(cur.total, total);
    else parts.set(rule.kind, { items, total: Math.max(cur?.total ?? 0, total), rule });
  };
  let contacts: number | null = null;
  let openDeals: number | null = null;
  let wonDeals: number | null = null;
  for (const c of calls) {
    const data = isObj(c.data) ? c.data : {};
    if (c.operationId === 'getFunnels') {
      const kind: GhlWorkKind = c.query.type === 'website' ? 'sito' : 'funnel';
      add({ kind, items: 'funnels', total: 'count' }, data);
    } else if (c.operationId === 'count-contacts') contacts = num(data.count) ?? contacts;
    else if (c.operationId === 'search-opportunity') {
      const total = isObj(data.meta) ? num(data.meta.total) : null;
      if (c.query.status === 'won') wonDeals = total ?? wonDeals;
      else if (c.query.status === 'open') openDeals = total ?? openDeals;
    } else {
      const rule = LISTS[c.operationId];
      if (rule) add(rule, data);
    }
  }
  if (parts.size === 0) return null;
  const sections = GHL_WORK_KINDS.flatMap((kind): GhlWorkSection[] => {
    const p = parts.get(kind);
    if (!p) return [];
    const { items } = p;
    const count = Math.max(items.length, p.total);
    const whole = items.length === count;
    return [
      {
        kind,
        count,
        active: p.rule.active && whole ? items.filter(p.rule.active).length : null,
        names: [...new Set(items.flatMap((o) => nameOf(o) ?? []))].slice(0, GHL_WORK_NAMES_MAX),
      },
    ];
  });
  return {
    locationId,
    locationName: locationFacts(calls)?.name ?? null,
    sections,
    contacts,
    openDeals,
    wonDeals,
    readAt,
  };
}

const countText = (n: number, [one, many]: readonly [string, string]): string =>
  `${n} ${n === 1 ? one : many}`;

/** «4 workflow, 3 pubblicati». */
export function ghlSectionText(s: Pick<GhlWorkSection, 'kind' | 'count' | 'active'>): string {
  const label = GHL_ACTIVE_LABEL[s.kind];
  const active = s.active !== null && label && s.count > 0 ? `, ${countText(s.active, label)}` : '';
  return `${countText(s.count, GHL_WORK_LABEL[s.kind])}${active}`;
}

/** Una riga per dire quanto c'è già, senza le voci vuote. */
export function ghlWorkSummary(w: GhlWork): string {
  const full = w.sections.filter((s) => s.count > 0 && s.kind !== 'campo' && s.kind !== 'tag');
  return full.length > 0
    ? full.map((s) => countText(s.count, GHL_WORK_LABEL[s.kind])).join(', ')
    : 'ancora niente';
}

/** Cosa ha letto il computer nella Location: le risposte degli strumenti e, se è andata male, perché. */
export interface RawGhlWork {
  status: ResearchGhl['status'];
  detail?: string | null;
  calls: GhlWorkCall[];
  blocked?: number;
}

const CONNECT: Record<'not_connected' | 'needs_auth', string> = {
  not_connected:
    'GoHighLevel non è collegato al tuo Claude: in claude.ai apri Impostazioni, Connettori, collegalo e riprova.',
  needs_auth:
    'Il connettore GoHighLevel chiede di nuovo l’accesso: in claude.ai apri Impostazioni, Connettori, ricollegalo e riprova.',
};
const failure = (status: Exclude<ResearchGhl['status'], 'ok'>, detail?: string | null): string => {
  if (status !== 'error') return CONNECT[status];
  const why = detail?.replace(/[.\s]+$/, '');
  return `Non sono riuscito a leggere GoHighLevel${why ? `: ${why}` : ''}. Riprova tra poco.`.slice(0, 400);
};

/** Il lavoro letto nella Location già collegata. Se non è arrivato nessun elenco è un errore, non «non c'è niente». */
export function finalizeGhlWork(locationId: string, raw: RawGhlWork, readAt: string): ResearchGhl {
  const work = ghlWorkOf(locationId, raw.calls, readAt);
  if (work) return { status: 'ok', message: `C’è già: ${ghlWorkSummary(work)}.`, work, locations: [] };
  const status = raw.status === 'ok' ? 'error' : raw.status;
  return { status, message: failure(status, raw.detail), work: null, locations: [] };
}

/** Sotto questa somiglianza chiedere «è questo?» è solo rumore. */
const LOCATION_SIMILAR = 0.5;

/** Senza Location collegata: quelle che somigliano al cliente, da confermare. */
export function finalizeGhlLocations(found: DiscoveryServiceResult): ResearchGhl {
  const locations = found.candidates.filter((c) => c.score >= LOCATION_SIMILAR);
  return {
    status: found.status,
    message:
      found.status !== 'ok'
        ? failure(found.status, /: (.+?)\. Riprova/.exec(found.message)?.[1])
        : locations.length > 0
          ? 'Il suo account GoHighLevel non è ancora collegato. È uno di questi?'
          : 'Tra gli account GoHighLevel a cui hai accesso non ce n’è uno che gli somiglia. Se ha un altro nome, collegalo tu da «Collegamenti».',
    work: null,
    locations,
  };
}
