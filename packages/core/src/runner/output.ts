import {
  type ActionSpec,
  type AgentManifest,
  AgentRunOutput,
  type AgentRunOutputInput,
  HQ_OUTPUT_FENCE,
  hostAllowed,
  isActionActive,
  type JsonValue,
  type SocialPlanItem,
} from '../contracts/index.ts';
import { readMediaPlan } from '../media/plan.ts';
import {
  clientGatedSteps,
  EDITORIAL_PLAN_ACTION,
  editorialItems,
  productionIssues,
} from '../social/month.ts';
import { browserPayloadIssues } from './browser-payload.ts';
import { validateAgainstSchema } from './payload-schema.ts';
import { checkDraftSemantics, type SpendPricer, spendQuantity } from './spend-check.ts';
import {
  citesResearch,
  isSourcesIssue,
  missingSourcesIssue,
  SOURCES_LIMITS,
  type Source,
  sourceUrl,
  urlsInText,
  type WebPage,
} from './web-research.ts';

/**
 * Formato di consegna unico `hq-output/1` (agents/_shared/formato-output.md): un solo blocco
 * ```` ```json hq-output ```` alla fine della risposta, preceduto da una sintesi per il Live.
 */

const OPEN_RE = /^```[ \t]*json[ \t]+hq-output[ \t]*$/gim;
const BLOCK_RE = /^```[ \t]*json[ \t]+hq-output[ \t]*\r?\n([\s\S]*?)\r?\n```[ \t]*$/im;

/** Scrive una consegna nel formato atteso (per demo, test e documentazione). */
export function renderHqOutput(output: AgentRunOutputInput, summary = output.summary): string {
  return `${summary}\n\n\`\`\`${HQ_OUTPUT_FENCE}\n${JSON.stringify(output, null, 2)}\n\`\`\``;
}

/**
 * Esito della lettura: con successo, `notes` dice cosa il runner ha ricavato o scartato (per il Live). `text` c'è
 * solo se la normalizzazione ha cambiato il blocco: è la consegna riscritta (stessa sintesi, blocco normalizzato),
 * quella che vedono il revisore, il Capo e il tentativo successivo.
 */
export type ParsedHqOutput =
  { output: AgentRunOutput; notes?: string[]; text?: string } | { issues: string[]; text?: string };

export interface ParseHqOutputOptions {
  /**
   * Manifest dell'agente: azioni (servizio e unità di `costEstimate`) e, se c'è, la rubrica (`eval.rubric`) per
   * leggere i voti dell'autovalutazione scritti in un'altra forma.
   */
  manifest?: Pick<AgentManifest, 'actions'> & Partial<Pick<AgentManifest, 'eval'>>;
  /** Numero del tentativo: `selfAssessment.attempt` mancante si ricava da qui. */
  attempt?: number;
  /** Firma delle risposte (opzione `firma` della run): nei testi delle bozze va su una riga a sé. */
  signature?: string | null;
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
const plain = (k: string) =>
  k
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z]/g, '');
/** Chiavi di `costEstimate` scritte in un altro modo (italiano, camelCase) → chiave del contratto. */
const COST_ALIASES: Record<string, 'service' | 'unit' | 'quantity' | 'eur' | 'model'> = {
  service: 'service',
  servizio: 'service',
  connettore: 'service',
  unit: 'unit',
  unita: 'unit',
  unitadimisura: 'unit',
  quantity: 'quantity',
  quantita: 'quantity',
  qty: 'quantity',
  eur: 'eur',
  euro: 'eur',
  costoeur: 'eur',
  costo: 'eur',
  costototale: 'eur',
  costototaleeur: 'eur',
  totaleeur: 'eur',
  totale: 'eur',
  eurtotale: 'eur',
  totaleur: 'eur',
  totaleuro: 'eur',
  total: 'eur',
  totaleurstimato: 'eur',
  estimatedcosteur: 'eur',
  model: 'model',
  modello: 'model',
};
const UNIT_ALIASES: Record<string, string> = {
  image: 'image',
  images: 'image',
  immagine: 'image',
  immagini: 'image',
  videosecond: 'video_second',
  videoseconds: 'video_second',
  secondi: 'video_second',
  secondo: 'video_second',
  secondivideo: 'video_second',
  character: 'character',
  characters: 'character',
  caratteri: 'character',
  carattere: 'character',
  minute: 'minute',
  minuti: 'minute',
  minuto: 'minute',
  request: 'request',
  richiesta: 'request',
  richieste: 'request',
};

/**
 * `costEstimate` scritto in modo diverso dal contratto (secondo giro di evals reali: Tony Stark ha consegnato un oggetto
 * senza `service`, `unit`, `quantity`, `eur`). Prima della validazione: chiavi alias → contratto; con bozze di spesa i
 * campi mancanti si ricavano dal manifest (servizio e unità dell'azione), dal payload (quantità e modello, come nei
 * controlli sul costo) e dalla somma di `estimatedCostEur`; senza bozze di spesa un oggetto incompleto si scarta (non
 * c'è nulla da stimare). Ciò che non si può ricavare resta mancante e la consegna si rifà come prima.
 */
function normalizeCostEstimate(
  raw: Record<string, unknown>,
  opts: ParseHqOutputOptions,
  notes: string[],
): void {
  const drafts = Array.isArray(raw.drafts) ? raw.drafts.filter(isRecord) : [];
  const spend = drafts.filter((d) => {
    const action = opts.manifest?.actions.find((a) => a.id === d.actionId);
    return action ? action.level === 'spend' : d.level === 'spend';
  });
  const given = raw.costEstimate;
  if (given != null && !isRecord(given)) return;
  if (given == null && (spend.length === 0 || !opts.manifest)) return;

  const ce: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(given ?? {})) {
    const key = COST_ALIASES[plain(k)];
    if (key && !(key in ce && plain(k) !== key)) ce[key] = v;
    else if (!key) ce[k] = v;
  }
  if (typeof ce.unit === 'string') ce.unit = UNIT_ALIASES[plain(ce.unit)] ?? ce.unit;
  if (typeof ce.quantity === 'string' && /^\d+(?:[.,]\d+)?$/.test(ce.quantity.trim()))
    ce.quantity = Number(ce.quantity.trim().replace(',', '.'));
  if (typeof ce.eur === 'string' && /^\d+(?:[.,]\d+)?$/.test(ce.eur.trim()))
    ce.eur = Number(ce.eur.trim().replace(',', '.'));

  const derived: string[] = [];
  if (spend.length > 0 && opts.manifest) {
    const specs = spend.map((d) => {
      const action = opts.manifest?.actions.find((a) => a.id === d.actionId);
      const q = action ? spendQuantity(action, d.payload as JsonValue) : null;
      return { action, q, eur: typeof d.estimatedCostEur === 'number' ? d.estimatedCostEur : null };
    });
    const one = <T>(xs: Array<T | null | undefined>): T | null => {
      const set = new Set(xs.filter((x): x is T => x != null));
      return set.size === 1 && xs.every((x) => x != null) ? ([...set][0] as T) : null;
    };
    const fill = (key: string, value: unknown) => {
      if ((ce[key] === undefined || ce[key] === null || ce[key] === '') && value != null) {
        ce[key] = value;
        derived.push(key);
      }
    };
    fill('service', one(specs.map((s) => s.q?.service ?? s.action?.cost?.service)));
    fill('unit', one(specs.map((s) => s.action?.cost?.unit)));
    const qs = specs.map((s) => s.q?.quantity);
    if (qs.every((x) => typeof x === 'number'))
      fill(
        'quantity',
        (qs as number[]).reduce((a, b) => a + b, 0),
      );
    const eurs = specs.map((s) => s.eur);
    if (eurs.every((x) => typeof x === 'number'))
      fill('eur', Math.round((eurs as number[]).reduce((a, b) => a + b, 0) * 10_000) / 10_000);
    if (ce.model === undefined) fill('model', one(specs.map((s) => s.q?.model)));
  }

  // Mai una stima più bassa delle bozze: `eur` (anche se dichiarato, o letto da un alias come "costo" che può essere un
  // prezzo unitario) non scende sotto la somma di `estimatedCostEur` delle bozze di spesa, che è ciò che passa dal gate.
  const draftEurs = spend.map((d) => (typeof d.estimatedCostEur === 'number' ? d.estimatedCostEur : null));
  if (spend.length > 0 && draftEurs.every((x) => x !== null)) {
    const floor = Math.round((draftEurs as number[]).reduce((x, y) => x + y, 0) * 10_000) / 10_000;
    if (typeof ce.eur === 'number' && Number.isFinite(ce.eur) && ce.eur < floor - 1e-9) {
      notes.push(
        `costEstimate: eur ${ce.eur} sotto la somma delle bozze di spesa (${floor}): usata la somma, mai una stima più bassa`,
      );
      ce.eur = floor;
    }
  }

  const complete =
    ['service', 'unit', 'quantity'].every((k) => ce[k] !== undefined && ce[k] !== null) && 'eur' in ce;
  // nessun costEstimate e campi non tutti ricavabili: resta null (il controllo sul manifest dice cosa manca)
  if (given == null && !complete) return;
  if (spend.length === 0 && given != null && !complete) {
    raw.costEstimate = null;
    notes.push('costEstimate incompleto scartato: la consegna non contiene bozze di spesa');
    return;
  }
  if (derived.length > 0)
    notes.push(`costEstimate: ${derived.join(', ')} ricavati dal manifest e dalle bozze di spesa`);
  const renamed = Object.keys(given ?? {}).filter(
    (k) => COST_ALIASES[plain(k)] && COST_ALIASES[plain(k)] !== k,
  );
  if (renamed.length > 0)
    notes.push(`costEstimate: chiavi ${renamed.join(', ')} lette come quelle del contratto`);
  raw.costEstimate = ce;
}

// ---------------------------------------------------------------------------
// Normalizzazione sicura della forma (terzo giro di evals reali, decisione 122)
// ---------------------------------------------------------------------------

/** Primo valore stringa non vuoto tra le chiavi indicate. */
function pick(o: Record<string, unknown>, keys: readonly string[]): string | undefined {
  for (const k of keys) {
    const v = o[k];
    if (typeof v === 'string' && v.trim() !== '') return v.trim();
  }
  return undefined;
}
const clipText = (s: string, max: number): string => (s.length > max ? `${s.slice(0, max - 1)}…` : s);
const missing = (v: unknown): boolean => typeof v !== 'string' || v.trim() === '';

const MEMORY_SCOPES = ['client', 'sector', 'team', 'agent'] as const;
/** Livelli di memoria scritti in italiano (o al plurale) → livello del contratto. Altro resta com'è (e fallisce). */
const SCOPE_ALIASES: Record<string, (typeof MEMORY_SCOPES)[number]> = {
  client: 'client',
  cliente: 'client',
  clienti: 'client',
  sector: 'sector',
  settore: 'sector',
  settori: 'sector',
  team: 'team',
  squadra: 'team',
  agent: 'agent',
  agente: 'agent',
};
const SEVERITY_ALIASES: Record<string, 'info' | 'warning' | 'critical'> = {
  info: 'info',
  informazione: 'info',
  warning: 'warning',
  avviso: 'warning',
  attenzione: 'warning',
  critical: 'critical',
  critico: 'critical',
  critica: 'critical',
  grave: 'critical',
};

function normalizeScope(o: Record<string, unknown>, alias: readonly string[]): boolean {
  const given = typeof o.scope === 'string' ? o.scope : pick(o, alias);
  if (given === undefined || (MEMORY_SCOPES as readonly string[]).includes(o.scope as string)) return false;
  const k = SCOPE_ALIASES[plain(given)];
  if (!k) return false;
  o.scope = k;
  return true;
}

/** Un voto da 1 a 5: numero, stringa numerica ("4,5") o oggetto `{score|voto|punteggio}`. */
function toScore(v: unknown): number | null {
  if (isRecord(v)) return toScore(v.score ?? v.voto ?? v.punteggio ?? v.valore);
  const n =
    typeof v === 'number'
      ? v
      : typeof v === 'string' && /^\s*\d+(?:[.,]\d+)?\s*$/.test(v)
        ? Number(v.trim().replace(',', '.'))
        : Number.NaN;
  return Number.isFinite(n) && n >= 1 && n <= 5 ? n : null;
}

/**
 * Voti dell'autovalutazione scritti in un'altra forma → `{ <criterio>: voto }`, solo se c'è un voto valido per
 * OGNI criterio della rubrica (altrimenti nulla: la consegna si rifà, il runner non inventa voti).
 */
function scoresFrom(candidate: unknown, ids: readonly string[]): Record<string, number> | null {
  if (ids.length === 0) return null;
  let rec: Record<string, unknown> | null = null;
  if (isRecord(candidate)) rec = candidate;
  else if (Array.isArray(candidate)) {
    rec = {};
    for (const item of candidate) {
      if (!isRecord(item)) return null;
      const id = pick(item, ['criterio', 'criterion', 'id', 'nome', 'name']);
      if (!id) return null;
      rec[id] = item.voto ?? item.score ?? item.punteggio ?? item.valore;
    }
  }
  if (!rec) return null;
  const out: Record<string, number> = {};
  for (const id of ids) {
    const s = toScore(rec[id]);
    if (s === null) return null;
    out[id] = s;
  }
  return out;
}

function normalizeSelfAssessment(raw: Record<string, unknown>, opts: ParseHqOutputOptions, notes: string[]) {
  const sa = raw.selfAssessment;
  if (!isRecord(sa)) return;
  const fixed: string[] = [];
  const attemptOk = (v: unknown) => typeof v === 'number' && Number.isInteger(v) && v >= 1;
  if (!attemptOk(sa.attempt)) {
    const alias = sa.attempt ?? sa.tentativo;
    const n = typeof alias === 'string' && /^\s*\d+\s*$/.test(alias) ? Number(alias) : alias;
    if (attemptOk(n)) sa.attempt = n;
    else if (opts.attempt !== undefined && attemptOk(opts.attempt)) sa.attempt = opts.attempt;
    if (attemptOk(sa.attempt)) fixed.push('attempt');
  }
  const ids = opts.manifest?.eval?.rubric.map((c) => c.id) ?? [];
  const scoresOk = isRecord(sa.scores) && Object.values(sa.scores).every((v) => typeof v === 'number');
  if (!scoresOk) {
    for (const c of [sa.scores, sa.punteggi, sa.voti, sa.valutazioni, sa.criteri, sa.punteggio, sa]) {
      const s = scoresFrom(c, ids);
      if (s) {
        sa.scores = s;
        fixed.push('scores');
        break;
      }
    }
  }
  if (sa.weakest === undefined) {
    const w = pick(sa, ['piu_debole', 'criterio_piu_debole', 'debole']);
    if (w) sa.weakest = w;
  }
  if (sa.notes === undefined) {
    const n = pick(sa, ['note', 'commento', 'commenti']);
    if (n) sa.notes = clipText(n, 2000);
  }
  if (fixed.length > 0)
    notes.push(
      `selfAssessment: ${fixed.join(' e ')} ricavati dal runner (tentativo e criteri della rubrica)`,
    );
}

/**
 * Una fonte nella forma del contratto, o null se non dice niente. Restituisce lo stesso oggetto se era già in ordine
 * (una consegna buona non si riscrive).
 */
function normalizeSource(given: unknown): unknown {
  if (typeof given === 'number' || typeof given === 'string') {
    const t = String(given).trim();
    if (t === '') return null;
    return {
      label: clipText(t, SOURCES_LIMITS.label),
      tool: null,
      url: urlsInText(t)[0] ?? null,
      retrievedAt: null,
    };
  }
  if (!isRecord(given)) return null;
  const s = { ...given };
  let changed = false;
  const set = (key: string, value: unknown) => {
    if (s[key] === value) return;
    s[key] = value;
    changed = true;
  };
  // indirizzo scritto con un altro nome o dentro l'etichetta: senza, Zod lo perderebbe in silenzio
  if (missing(s.url)) {
    const url =
      pick(s, ['link', 'href', 'uri', 'indirizzo']) ??
      (typeof s.label === 'string' ? urlsInText(s.label)[0] : undefined);
    if (url) set('url', url);
    else if (s.url !== undefined && typeof s.url !== 'string') set('url', null);
  }
  if (typeof s.url === 'string' && s.url.length > SOURCES_LIMITS.url) {
    const short = sourceUrl(s.url);
    set('url', short && short.length <= SOURCES_LIMITS.url ? short : null);
  }
  if (typeof s.label === 'number') set('label', String(s.label));
  if (missing(s.label)) {
    const l = pick(s, [
      'title',
      'titolo',
      'nome',
      'name',
      'descrizione',
      'description',
      'fonte',
      'source',
      'url',
    ]);
    if (!l) return null;
    set('label', l);
  }
  set('label', clipText(s.label as string, SOURCES_LIMITS.label));
  if (Array.isArray(s.tool)) set('tool', s.tool.filter((x) => typeof x === 'string').join(', ') || null);
  if (typeof s.tool === 'string') set('tool', clipText(s.tool, 200));
  else if (s.tool !== undefined) set('tool', null);
  if (typeof s.retrievedAt === 'string') {
    // oltre i 40 caratteri di solito è una data con un commento accanto: resta la data
    if (s.retrievedAt.length > 40)
      set('retrievedAt', ISO_DATE.exec(s.retrievedAt)?.[0] ?? clipText(s.retrievedAt, 40));
  } else if (s.retrievedAt !== undefined) set('retrievedAt', null);
  return changed ? s : given;
}

const ISO_DATE = /\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:?\d{2})?)?/;

/** Le forme univoche dei campi accessori (fonti, avvisi, memoria, lezioni, domande, alert) → forma del contratto. */
function normalizeAccessories(raw: Record<string, unknown>, notes: string[]) {
  const counts = new Map<string, number>();
  const hit = (k: string) => counts.set(k, (counts.get(k) ?? 0) + 1);

  if (raw.sources !== undefined) {
    // le fonti non fanno mai rifare una consegna: ciò che non entra nel contratto si sistema o si scarta
    let list = raw.sources;
    if (!Array.isArray(list)) {
      list = typeof list === 'string' || isRecord(list) ? [list] : [];
      hit('sources');
    }
    raw.sources = (list as unknown[])
      .flatMap((s) => {
        const source = normalizeSource(s);
        if (source !== s) hit('sources');
        return source ? [source] : [];
      })
      .slice(0, SOURCES_LIMITS.total);
  }

  if (Array.isArray(raw.warnings))
    raw.warnings = raw.warnings.map((w) => {
      if (typeof w === 'string' && w.trim() !== '') {
        hit('warnings');
        return { type: 'avviso', source: null, detail: clipText(w.trim(), 2000) };
      }
      if (!isRecord(w)) return w;
      let changed = false;
      if (missing(w.detail)) {
        const d = pick(w, [
          'message',
          'messaggio',
          'descrizione',
          'description',
          'testo',
          'text',
          'dettaglio',
          'dettagli',
          'details',
          'nota',
        ]);
        if (d) {
          w.detail = clipText(d, 2000);
          changed = true;
        }
      }
      if (missing(w.type)) {
        w.type = pick(w, ['tipo', 'kind', 'categoria', 'category']) ?? 'avviso';
        changed = true;
      }
      if (w.source === undefined) {
        const s = pick(w, ['fonte', 'origine', 'origin']);
        if (s) {
          w.source = s;
          changed = true;
        }
      }
      if (changed) hit('warnings');
      return w;
    });

  if (Array.isArray(raw.memoryWrites))
    for (const m of raw.memoryWrites) {
      if (!isRecord(m)) continue;
      let changed = normalizeScope(m, ['livello', 'ambito']);
      if (missing(m.body)) {
        const b = pick(m, ['testo', 'text', 'contenuto', 'content', 'fatto', 'descrizione', 'corpo']);
        if (b) {
          m.body = b;
          changed = true;
        }
      }
      if (missing(m.title)) {
        const t = pick(m, ['titolo', 'nome', 'chiave']);
        if (t) {
          m.title = clipText(t, 200);
          changed = true;
        }
      }
      if (changed) hit('memoryWrites');
    }

  if (Array.isArray(raw.lessonProposals))
    for (const l of raw.lessonProposals) {
      if (!isRecord(l)) continue;
      let changed = normalizeScope(l, ['livello', 'ambito']);
      if (missing(l.text)) {
        const t = pick(l, ['lezione', 'testo', 'regola', 'istruzione']);
        if (t) {
          l.text = t;
          changed = true;
        }
      }
      if (Array.isArray(l.evidence) && l.evidence.some((e) => typeof e === 'string')) {
        l.evidence = l.evidence.map((e) =>
          typeof e === 'string' ? { kind: 'note', summary: clipText(e.trim() || '-', 1000) } : e,
        );
        changed = true;
      }
      if (changed) hit('lessonProposals');
    }

  if (Array.isArray(raw.questions))
    raw.questions = raw.questions.map((q) => {
      if (!isRecord(q)) return q;
      const t = pick(q, ['domanda', 'question', 'testo', 'text']);
      if (!t) return q;
      hit('questions');
      const opzioni = [q.opzioni, q.options, q.scelte].find(Array.isArray) as unknown[] | undefined;
      const scelte = (opzioni ?? []).filter((x): x is string => typeof x === 'string');
      return clipText(scelte.length > 0 ? `${t} (opzioni: ${scelte.join('; ')})` : t, 2000);
    });

  if (Array.isArray(raw.alerts))
    for (const a of raw.alerts) {
      if (!isRecord(a)) continue;
      let changed = false;
      if (typeof a.severity === 'string' && !['info', 'warning', 'critical'].includes(a.severity)) {
        const s = SEVERITY_ALIASES[plain(a.severity)];
        if (s) {
          a.severity = s;
          changed = true;
        }
      }
      if (missing(a.title)) {
        const t = pick(a, ['titolo']);
        if (t) {
          a.title = clipText(t, 200);
          changed = true;
        }
      }
      const extra: string[] = [];
      if (missing(a.body)) {
        const b = pick(a, [
          'summary',
          'riassunto',
          'descrizione',
          'testo',
          'dettaglio',
          'message',
          'messaggio',
        ]);
        if (b) extra.push(b);
        const next = pick(a, ['nextStep', 'prossimo_passo', 'prossimoPasso']);
        if (next) extra.push(`Prossimo passo: ${next}`);
      }
      if (typeof a.link === 'string' && !URL.canParse(a.link)) {
        extra.push(`(${a.link})`);
        a.link = null;
      }
      if (extra.length > 0) {
        a.body = clipText(
          [typeof a.body === 'string' ? a.body : '', ...extra].filter(Boolean).join(' '),
          2000,
        );
        changed = true;
      }
      if (changed) hit('alerts');
    }

  for (const [k, n] of counts)
    notes.push(`${k}: ${n} ${n === 1 ? 'voce' : 'voci'} nella forma del contratto`);
}

/**
 * Firma su una riga a sé e spazi doppi nei testi delle bozze che finiscono con la firma della run (risposte
 * pubbliche). Deterministica: due campi uguali (es. `testo` e il messaggio della chiamata `mcp`) restano uguali.
 * Non tocca una firma già a capo, né una che non segue una frase chiusa (trattino, virgola, due punti, o la firma che
 * è la fine di una frase o di una firma più lunga: "Lo staff di Palestra Demo" con firma "Palestra Demo").
 */
const SENTENCE_END = /(?:[.!?…][)"'»”’]*|\p{Extended_Pictographic}\uFE0F?)$/u;

function placeSignature(s: string, sig: string): string {
  const t = s.replace(/\s+$/, '');
  if (!t.endsWith(sig) || t.length === sig.length) return s;
  const head = t.slice(0, t.length - sig.length);
  const tidy = (x: string) =>
    x
      .split('\n')
      .map((l) => l.replace(/[ \t]+$/, '').replace(/(\S)[ \t]{2,}(?=\S)/g, '$1 '))
      .join('\n');
  if (/\n[ \t]*$/.test(head)) return `${tidy(head).replace(/\n[ \t]*$/, '\n')}${sig}`;
  const h = head.replace(/[ \t]+$/, '');
  // solo dopo una frase chiusa (. ! ? … anche con virgolette o parentesi, o un'emoji) e uno spazio: "…di Palestra
  // Demo" con firma "Palestra Demo", o "SuperTeam" con firma "Team", fanno parte del testo e non si spezzano
  if (h === head || !SENTENCE_END.test(h)) return s;
  return `${tidy(h)}\n${sig}`;
}

function normalizeDraftTexts(
  raw: Record<string, unknown>,
  signature: string | null | undefined,
  notes: string[],
) {
  const sig = signature?.trim();
  if (!sig || !Array.isArray(raw.drafts)) return;
  const replaced = new Map<string, string>();
  const walk = (v: unknown): unknown => {
    if (typeof v === 'string') {
      const n = placeSignature(v, sig);
      if (n !== v) replaced.set(v, n);
      return n;
    }
    if (Array.isArray(v)) return v.map(walk);
    if (isRecord(v)) {
      for (const k of Object.keys(v)) v[k] = walk(v[k]);
      return v;
    }
    return v;
  };
  for (const d of raw.drafts) if (isRecord(d) && 'payload' in d) d.payload = walk(d.payload);
  if (replaced.size === 0) return;
  // gli stessi testi riportati nei file della bozza e nel report (es. il riepilogo in 06_Report) restano uguali
  const sync = (content: unknown): unknown => {
    if (typeof content !== 'string') return content;
    let c = content;
    for (const [from, to] of replaced) c = c.split(from).join(to);
    return c;
  };
  for (const d of raw.drafts)
    if (isRecord(d) && Array.isArray(d.files))
      for (const f of d.files) if (isRecord(f)) f.content = sync(f.content);
  if (isRecord(raw.report)) raw.report.content = sync(raw.report.content);
  notes.push(`firma "${sig}" su una riga a sé (e spazi doppi tolti) in ${replaced.size} testi delle bozze`);
}

/**
 * Normalizza in codice ciò che si ricava senza ambiguità (decisione 122): `costEstimate` (decisione 118), fonti come
 * stringhe, autovalutazione (tentativo dal runner, voti per criterio in un'altra forma), livelli di memoria in
 * italiano e campi con nomi alternativi, avvisi senza `detail`, domande e alert in forma libera, firma su una riga a
 * sé. Bozze, azioni, livelli, payload (salvo la firma) e costi non si correggono: se sbagliati, la consegna si rifà.
 */
function normalizeDelivery(raw: Record<string, unknown>, opts: ParseHqOutputOptions, notes: string[]) {
  normalizeCostEstimate(raw, opts, notes);
  normalizeSelfAssessment(raw, opts, notes);
  normalizeAccessories(raw, notes);
  normalizeDraftTexts(raw, opts.signature, notes);
}

/**
 * Un problema della consegna è "di forma" se si corregge senza i dati della run: blocco mancante, multiplo o non JSON,
 * campi accessori nella forma sbagliata, autovalutazione senza voti. Bozze (`drafts.*`), costi (`costEstimate`),
 * payload, azioni e livelli no: servono contesto, listino e manifest, quindi restano un tentativo di qualità
 * completo (decisione 122). Solo una consegna con SOLO problemi di forma va al giro di riparazione.
 */
export function isFormatIssue(issue: string): boolean {
  if (/^hq-output: /.test(issue)) return !/^hq-output: (drafts|costEstimate)\b/.test(issue);
  return (
    isSourcesIssue(issue) ||
    /^manca il blocco ```json hq-output/.test(issue) ||
    /^trovati \d+ blocchi hq-output/.test(issue) ||
    /^il blocco hq-output /.test(issue) ||
    /^manca l'autocritica/.test(issue) ||
    /^autocritica senza voto/.test(issue)
  );
}

/** La consegna con le fonti cambiate e tutto il resto com'era (giro «solo fonti»). Senza blocco leggibile, invariata. */
export function replaceSources(text: string, sources: readonly Source[]): string {
  const match = BLOCK_RE.exec(text);
  if (!match?.[1]) return text;
  let raw: unknown;
  try {
    raw = JSON.parse(match[1]);
  } catch {
    return text;
  }
  if (!isRecord(raw)) return text;
  raw.sources = sources;
  const block = [`\`\`\`${HQ_OUTPUT_FENCE}`, JSON.stringify(raw, null, 2), '```'].join('\n');
  return text.slice(0, match.index) + block + text.slice(match.index + match[0].length);
}

/** Estrae e valida il blocco `hq-output`. Un JSON del blocco non valido rende non valida l'intera consegna. */
export function parseHqOutput(text: string, opts: ParseHqOutputOptions = {}): ParsedHqOutput {
  const opens = text.match(OPEN_RE)?.length ?? 0;
  if (opens === 0)
    return {
      issues: [
        'manca il blocco ```json hq-output (formato hq-output/1): la consegna deve chiudersi con quel blocco',
      ],
    };
  if (opens > 1)
    return {
      issues: [`trovati ${opens} blocchi hq-output: ne serve un solo blocco, alla fine della risposta`],
    };
  const match = BLOCK_RE.exec(text);
  const body = match?.[1];
  if (!match || body === undefined)
    return { issues: ['il blocco hq-output non è chiuso da ``` su una riga a sé'] };
  let raw: unknown;
  try {
    raw = JSON.parse(body);
  } catch (e) {
    return { issues: [`il blocco hq-output non è JSON valido: ${(e as Error).message}`] };
  }
  const notes: string[] = [];
  let normalizedText: string | undefined;
  if (isRecord(raw)) {
    const before = JSON.stringify(raw);
    normalizeDelivery(raw, opts, notes);
    if (JSON.stringify(raw) !== before)
      normalizedText = `${text.slice(0, match.index)}\`\`\`${HQ_OUTPUT_FENCE}\n${JSON.stringify(raw, null, 2)}\n\`\`\`${text.slice(match.index + match[0].length)}`;
  }
  const withText = normalizedText !== undefined ? { text: normalizedText } : {};
  const parsed = AgentRunOutput.safeParse(raw);
  if (!parsed.success)
    return {
      issues: parsed.error.issues
        .slice(0, 12)
        .map((i) => `hq-output: ${i.path.join('.') || '(radice)'}: ${i.message}`),
      ...withText,
    };
  return notes.length > 0
    ? { output: parsed.data, notes, ...withText }
    : { output: parsed.data, ...withText };
}

// ---------------------------------------------------------------------------

type SchemaProp = { type?: unknown };

function typeMatches(value: JsonValue | undefined, type: unknown): boolean {
  if (value === undefined || typeof type !== 'string') return true;
  switch (type) {
    case 'string':
      return typeof value === 'string';
    case 'integer':
      return typeof value === 'number' && Number.isInteger(value);
    case 'number':
      return typeof value === 'number';
    case 'boolean':
      return typeof value === 'boolean';
    case 'array':
      return Array.isArray(value);
    case 'object':
      return typeof value === 'object' && value !== null && !Array.isArray(value);
    default:
      return true;
  }
}

/**
 * Controllo del payload sullo schema dell'azione: oggetto, campi obbligatori (anche vuoti), tipi, campi in più,
 * poi lo schema completo a ogni livello (`validateAgainstSchema`, anche dentro `mcp`).
 */
export function checkPayload(action: Pick<ActionSpec, 'id' | 'inputSchema'>, payload: JsonValue): string[] {
  const schema = action.inputSchema;
  if (!schema) return [];
  if (typeof payload !== 'object' || payload === null || Array.isArray(payload))
    return [`il payload di "${action.id}" deve essere un oggetto`];
  const issues: string[] = [];
  const props = schema.properties as Record<string, SchemaProp>;
  for (const key of schema.required ?? [])
    if (!(key in payload) || payload[key] === null || payload[key] === '')
      issues.push(`payload di "${action.id}": manca il campo obbligatorio "${key}"`);
  for (const [key, value] of Object.entries(payload)) {
    const prop = props[key];
    if (!prop) {
      if (schema.additionalProperties === false)
        issues.push(`payload di "${action.id}": campo non previsto "${key}"`);
      continue;
    }
    if (!typeMatches(value, prop.type))
      issues.push(`payload di "${action.id}": "${key}" deve essere di tipo ${String(prop.type)}`);
  }
  // Schema completo (Ajv): vincoli a ogni livello, compreso `mcp` annidato. Gli errori di primo livello già
  // segnalati sopra (campo mancante, campo non previsto) non si ripetono.
  const legacy = issues.length > 0;
  for (const m of validateAgainstSchema(schema, payload)) {
    if (legacy && /^\(radice\): (must have required|must NOT have additional)/.test(m)) continue;
    issues.push(`payload di "${action.id}": ${m}`);
  }
  return issues;
}

/**
 * Fase 1: un'azione citata solo da automazioni "in arrivo" (o di un agente non attivo) resta chiusa: niente bozze da
 * un lancio libero, niente esecuzione. Alias di `isActionActive` dei contratti (decisioni 119 e 120, una sola regola).
 */
export const isActionOpenInPhase1: (
  manifest: Pick<AgentManifest, 'phase1' | 'actions' | 'automations'>,
  actionId: string,
) => boolean = isActionActive;

/** Un piano che HQ non sa trasformare in uscite si corregge adesso, non dopo l'ok. */
function editorialIssues(payload: JsonValue, expected: string | undefined): string[] {
  const { period, issues } = editorialItems(payload);
  return expected && period && period !== expected
    ? [`"mese" è ${period}, ma questa run prepara il piano di ${expected}`, ...issues]
    : issues;
}

export interface OutputCheckContext {
  manifest: AgentManifest;
  /** Automazione della run (null per un lancio manuale senza automazione). */
  automationId: string | null;
  /** Run che esegue una bozza già approvata: nessuna nuova bozza, l'autocritica non serve. */
  execution?: boolean;
  /** Listino per ricalcolare il costo delle bozze di spesa (senza: stima sconosciuta, vale il tetto dell'azione). */
  spendPricer?: SpendPricer | undefined;
  /** La run ha usato strumenti del browser (guardia): la consegna deve dichiararlo in `browser` (decisione 256). */
  browserUsed?: boolean;
  /** Domini ammessi alla run (se ha il browser): quelli dichiarati nella consegna devono starci. */
  browserDomains?: readonly string[];
  /**
   * Pagine web della ricerca di questa run (decisione 490): se la consegna "ok" non ne cita nessuna si chiedono le
   * fonti. Il runner non le passa nelle esecuzioni e dopo aver già chiesto.
   */
  webPages?: readonly WebPage[] | undefined;
  /** Immagini e reel del mese: le uscite approvate dal cliente e quelle ancora da preparare (decisione 564). */
  socialWork?: { items: readonly SocialPlanItem[]; todo: readonly SocialPlanItem[] } | undefined;
  /** Mese del piano editoriale su cui lavora la run (AAAA-MM). */
  socialPeriod?: string | undefined;
}

/**
 * Controlla la consegna rispetto al manifest. Ciò che decide i permessi (livello, pubblicazione) viene sempre
 * dal manifest: una bozza che dichiara altro non è valida (si rifà), non viene "corretta" in silenzio.
 */
export function checkAgentOutput(output: AgentRunOutput, ctx: OutputCheckContext): string[] {
  const { manifest } = ctx;
  const issues: string[] = [];
  if (output.agent !== manifest.id)
    issues.push(`l'agente del blocco ("${output.agent}") non è quello della run ("${manifest.id}")`);
  if (output.automationId !== ctx.automationId)
    issues.push(
      `l'automazione del blocco ("${output.automationId}") non è quella della run ("${ctx.automationId}")`,
    );
  if (output.status !== 'ok' && output.drafts.length > 0)
    issues.push(`con status "${output.status}" non ci sono bozze: vanno solo con status "ok"`);
  if (ctx.execution && output.drafts.length > 0)
    issues.push(
      "l'esecuzione di una bozza approvata non crea nuove bozze: riporta l'esito in summary e report",
    );
  if (ctx.browserUsed && !output.browser)
    issues.push(
      'la run ha usato il browser ma la consegna non lo dichiara: aggiungi "browser" con il motivo (nessun MCP o CLI lo faceva) e i domini visitati',
    );
  if (output.browser && ctx.browserDomains)
    for (const d of output.browser.domains)
      if (!hostAllowed(d, ctx.browserDomains))
        issues.push(`il browser dichiarato (${d}) non è tra i domini ammessi alla run`);
  if (output.status === 'needs_input' && output.questions.length === 0)
    issues.push('status "needs_input" senza domande in "questions"');

  const automation = ctx.automationId
    ? manifest.automations.find((a) => a.id === ctx.automationId)
    : undefined;
  if (automation?.level === 'read' && output.drafts.length > 0)
    issues.push(`l'automazione "${automation.id}" è di sola lettura: nessuna bozza, solo report e avvisi`);

  let spend = false;
  for (const [i, d] of output.drafts.entries()) {
    const at = `bozza ${i + 1} ("${d.title}")`;
    const action = manifest.actions.find((a) => a.id === d.actionId);
    if (!action) {
      issues.push(`${at}: l'azione "${d.actionId}" non è nel manifest di ${manifest.name}`);
      continue;
    }
    if (action.level === 'read') {
      issues.push(`${at}: "${action.id}" è un'azione di lettura: va nel report, non in una bozza`);
      continue;
    }
    if (!isActionActive(manifest, action.id)) {
      issues.push(
        `${at}: l'azione "${action.id}" non è attiva in Fase 1 (è di un'automazione in arrivo, non attiva in Fase 1): nessuna bozza, consegna status "blocked" con il motivo`,
      );
      continue;
    }
    if (manifest.automations.some((a) => a.builtin && a.actionId === action.id)) {
      issues.push(`${at}: "${action.id}" la prepara HQ da solo dai contenuti approvati, non un agente`);
      continue;
    }
    if (d.level !== action.level)
      issues.push(
        `${at}: livello "${d.level}" diverso da quello dell'azione nel manifest ("${action.level}")`,
      );
    if (d.isPublication !== action.publishes)
      issues.push(
        `${at}: isPublication deve essere ${action.publishes} (l'azione ${action.publishes ? 'pubblica' : 'non pubblica'})`,
      );
    if (action.level === 'spend') {
      spend = true;
      if (d.estimatedCostEur == null) issues.push(`${at}: una bozza di spesa richiede estimatedCostEur`);
    }
    const schemaIssues = checkPayload(action, d.payload);
    issues.push(...schemaIssues.map((x) => `${at}: ${x}`));
    const browserIssues = browserPayloadIssues(action, d.payload);
    issues.push(...browserIssues.map((x) => `${at}: ${x}`));
    // dopo l'ok HQ genera da solo (decisione 554): una bozza che non si può generare si corregge adesso
    if (schemaIssues.length === 0 && action.id === EDITORIAL_PLAN_ACTION)
      issues.push(...editorialIssues(d.payload, ctx.socialPeriod).map((x) => `${at}: ${x}`));
    if (schemaIssues.length === 0)
      issues.push(...(readMediaPlan(action.id, d.payload)?.issues ?? []).map((x) => `${at}: ${x}`));
    if (schemaIssues.length === 0 && browserIssues.length === 0)
      issues.push(
        ...checkDraftSemantics(action, d.payload, {
          stage: 'creazione',
          estimatedCostEur: d.estimatedCostEur ?? null,
          pricer: ctx.spendPricer,
        }).issues.map((x) => `${at}: ${x}`),
      );
  }
  for (const [i, d] of output.drafts.entries()) {
    const wrong = clientGatedSteps(d.payload);
    if (wrong.length > 0)
      issues.push(
        `bozza ${i + 1}: ${wrong.join(', ')} non ${wrong.length === 1 ? 'è un passo' : 'sono passi'} di un piano, parte da sé dopo il sì del cliente al piano editoriale: togli${wrong.length === 1 ? 'lo' : 'li'} e nomina${wrong.length === 1 ? 'lo' : 'li'} nel risultato atteso di wanda-maximoff.piano-editoriale`,
      );
  }
  if (ctx.socialWork && output.status === 'ok' && issues.length === 0)
    issues.push(
      ...productionIssues(
        output.drafts,
        ctx.socialWork,
        JSON.stringify([output.alerts, output.questions, output.warnings]),
      ),
    );
  if (spend && !output.costEstimate)
    issues.push('le bozze di spesa richiedono costEstimate (servizio, unità, quantità, euro, modello)');

  // Autocritica: obbligatoria sulle consegne "ok", salvo gli agenti che nel manifest non la prevedono.
  if (output.status === 'ok' && manifest.models.critique !== null && !ctx.execution) {
    if (!output.selfAssessment)
      issues.push("manca l'autocritica (selfAssessment): una consegna senza punteggio non passa");
    else
      for (const c of manifest.eval.rubric)
        if (typeof output.selfAssessment.scores[c.id] !== 'number')
          issues.push(`autocritica senza voto per il criterio "${c.id}"`);
  }
  // Fonti: solo quando il resto è a posto, così il giro di correzione chiede soltanto quelle e non tocca altro.
  if (
    issues.length === 0 &&
    !ctx.execution &&
    output.status === 'ok' &&
    ctx.webPages?.length &&
    !citesResearch(output.sources, ctx.webPages)
  )
    issues.push(missingSourcesIssue(ctx.webPages));
  return issues;
}
