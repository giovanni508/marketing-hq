/**
 * Server Meta Ads finto: gli strumenti `ads_*` che i prompt nominano, sul solo ad account del cliente immaginario.
 * `HQ_SCENARIO_OGGI` (AAAA-MM-GG) fissa il giorno di «oggi» nei test.
 */
import { AD_ACCOUNT, METRICHE, meta as semina } from './connettori-dati.mjs';

export const stato = semina;

export class Errore extends Error {
  constructor(message, code = 100) {
    super(message);
    this.corpo = { error: { message: `(#${code}) ${message}`, code } };
  }
}

const GIORNO = 86_400_000;
const giorno = (ms) => new Date(ms).toISOString().slice(0, 10);
const oggi = () => Date.parse(`${process.env.HQ_SCENARIO_OGGI ?? giorno(Date.now())}T00:00:00Z`);

function intervallo({ time_range, date_preset = 'last_14d' }) {
  if (time_range) {
    const { since, until } = typeof time_range === 'string' ? JSON.parse(time_range) : time_range;
    if (!since || !until) throw new Errore('time_range needs since and until');
    return [Date.parse(`${since}T00:00:00Z`), Date.parse(`${until}T00:00:00Z`)];
  }
  const t = oggi();
  const ieri = t - GIORNO;
  const d = new Date(t);
  const mese = (n) => Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + n, 1);
  const scelte = {
    today: [t, t],
    yesterday: [ieri, ieri],
    last_7d: [t - 7 * GIORNO, ieri],
    last_14d: [t - 14 * GIORNO, ieri],
    last_30d: [t - 30 * GIORNO, ieri],
    this_month: [mese(0), t],
    last_month: [mese(-1), mese(0) - GIORNO],
    maximum: [Date.parse('2026-10-01T00:00:00Z'), ieri],
  };
  if (!scelte[date_preset]) throw new Errore(`unknown date_preset ${date_preset}`);
  return scelte[date_preset];
}

/** Totali di un annuncio in un giorno: gli ultimi 14 chiusi, poi ottobre, novembre e il resto. */
function delGiorno(id, ms) {
  const t = oggi();
  const zero = [0, 0, 0, 0, 0];
  if (ms >= t) return zero;
  const periodo = (nome, giorni) => (METRICHE[nome][id] ?? zero).map((n) => n / giorni);
  if (ms >= t - 14 * GIORNO) return periodo('recenti', 14);
  const g = giorno(ms);
  if (g < '2026-10-01') return zero;
  if (g <= '2026-10-31') return periodo('ottobre', 31);
  if (g <= '2026-11-30') return periodo('novembre', 30);
  return periodo('recenti', 14);
}

const tondo = (n, cifre = 2) => Math.round(n * 10 ** cifre) / 10 ** cifre;

function metriche(annunci, [da, a]) {
  const somma = [0, 0, 0, 0, 0];
  for (let ms = da; ms <= a; ms += GIORNO)
    for (const id of annunci) for (const [i, n] of delGiorno(id, ms).entries()) somma[i] += n;
  const [spesa, impression, clic, lead, copertura] = somma.map((n) => tondo(n));
  const interi = { impressions: Math.round(impression), clicks: Math.round(clic), leads: Math.round(lead) };
  return {
    date_start: giorno(da),
    date_stop: giorno(a),
    currency: 'EUR',
    spend: spesa,
    ...interi,
    results: interi.leads,
    reach: Math.round(copertura),
    frequency: copertura ? tondo(impression / copertura) : 0,
    ctr: impression ? tondo((clic / impression) * 100) : 0,
    cpm: impression ? tondo((spesa / impression) * 1000) : 0,
    cost_per_result: interi.leads ? tondo(spesa / interi.leads) : null,
  };
}

const annunciDi = (d, livello, id) =>
  d.ad
    .filter((a) => (livello === 'ad' ? a.id : livello === 'adset' ? a.adset_id : a.campaign_id) === id)
    .map((a) => a.id);

const LIVELLI = ['campaign', 'adset', 'ad'];

function entita(d, input) {
  const richiesti = [input.ids, input.entity_ids, input.entity_id].flat().filter(Boolean).map(String);
  const livelli = input.level ? [input.level] : LIVELLI;
  if (livelli.some((l) => !LIVELLI.includes(l))) throw new Errore('level must be campaign, adset or ad');
  const periodo = intervallo(input);
  return {
    data: livelli.flatMap((level) =>
      d[level]
        .filter((e) => richiesti.length === 0 || richiesti.includes(e.id))
        .map((e) => ({
          level,
          ...e,
          effective_status: e.status,
          insights: metriche(annunciDi(d, level, e.id), periodo),
        })),
    ),
  };
}

function andamento(d, input) {
  const [da, a] = intervallo({ date_preset: 'last_30d', ...input });
  const tutti = d.ad.map((x) => x.id);
  const settimane = [];
  for (let ms = da; ms <= a; ms += 7 * GIORNO)
    settimane.push(metriche(tutti, [ms, Math.min(ms + 6 * GIORNO, a)]));
  return { data: settimane };
}

function trova(d, id) {
  for (const level of [...LIVELLI, 'creative']) {
    const x = d[level].find((e) => e.id === id);
    if (x) return x;
  }
  throw new Errore(`Unsupported request: object ${id} does not exist`);
}

function aggiorna(d, { ad_account_id: _a, entity_id, entity_type: _t, ...campi }) {
  if (Object.keys(campi).length === 0) throw new Errore('Nothing to update');
  Object.assign(trova(d, entity_id), campi);
  return { success: true, id: entity_id };
}

const crea = (level, obbligatori) => (d, input) => {
  for (const campo of obbligatori) if (!input[campo]) throw new Errore(`The parameter ${campo} is required`);
  const id = `12021000000000${900 + LIVELLI.concat('creative').indexOf(level)}${d[level].length + 1}`;
  const { ad_account_id: _a, ...campi } = input;
  d[level].push({ id, status: 'PAUSED', ...campi });
  return { success: true, id };
};

const testo = { type: 'string' };
const PERIODO = {
  date_preset: {
    type: 'string',
    enum: ['today', 'yesterday', 'last_7d', 'last_14d', 'last_30d', 'this_month', 'last_month', 'maximum'],
  },
  time_range: { type: 'object', properties: { since: testo, until: testo } },
};

/** `conto`: lo strumento vuole l'ad account del cliente. */
function strumento(name, description, properties, fa, { conto = true, scrive = false } = {}) {
  return {
    name,
    description,
    inputSchema: {
      type: 'object',
      properties: conto ? { ad_account_id: testo, ...properties } : properties,
      required: conto ? ['ad_account_id'] : [],
    },
    fa(d, input) {
      if (conto && input.ad_account_id !== AD_ACCOUNT)
        throw new Errore(
          input.ad_account_id
            ? `No permission to access ad account ${input.ad_account_id}`
            : 'ad_account_id is required',
          200,
        );
      return fa(d, input);
    },
    scrive: () => scrive,
  };
}
const scrittura = (name, description, properties, fa) =>
  strumento(name, description, properties, fa, { scrive: true });

export const STRUMENTI = [
  strumento(
    'ads_get_field_context',
    'Names, types and allowed values of the reporting fields.',
    { fields: { type: 'array', items: testo } },
    () => ({
      levels: LIVELLI,
      fields: [
        'id',
        'name',
        'status',
        'daily_budget',
        'learning_stage_info',
        'spend',
        'impressions',
        'clicks',
        'leads',
        'ctr',
        'cpm',
        'frequency',
        'cost_per_result',
      ],
      date_preset: PERIODO.date_preset.enum,
      budget_unit: 'account currency minor units (cents)',
    }),
    { conto: false },
  ),
  strumento(
    'ads_get_help_article',
    'Search Meta help articles.',
    { query: testo },
    () => ({ articles: [] }),
    { conto: false },
  ),
  strumento(
    'ads_get_ad_entities',
    'Campaigns, ad sets and ads with status, budget (cents) and performance metrics. Default period: last_14d.',
    { level: { type: 'string', enum: LIVELLI }, ids: { type: 'array', items: testo }, ...PERIODO },
    entita,
  ),
  strumento(
    'ads_insights_performance_trend',
    'Weekly trend of cost per result, CTR and CPM.',
    PERIODO,
    andamento,
  ),
  strumento('ads_insights_anomaly_signal', 'Anomalies on the ad account.', {}, () => ({ data: [] })),
  strumento('ads_account_get_activity_logs', 'Who changed what and when.', PERIODO, () => ({
    data: [{ event_type: 'create_ad', object_name: 'Foto reformer', event_time: '2026-09-28T09:00:00+0000' }],
  })),
  strumento('ads_insights_industry_benchmark', 'Industry benchmarks.', {}, () => ({ data: [] })),
  strumento('ads_get_opportunity_score', 'Opportunity score of the account.', {}, () => ({ data: [] })),
  strumento('ads_get_ad_account_pages', 'Pages available to the ad account.', {}, () => ({
    data: [{ id: '900000000000002', name: 'Studio Vertice Demo' }],
  })),
  scrittura(
    'ads_update_entity',
    'Update fields of a campaign, ad set or ad (status, daily_budget in cents).',
    { entity_id: testo, status: testo, daily_budget: { type: 'integer' } },
    aggiorna,
  ),
  scrittura(
    'ads_create_campaign',
    'Create a campaign.',
    {
      name: testo,
      objective: testo,
      status: testo,
      special_ad_categories: { type: 'array', items: testo },
      buying_type: testo,
      is_adset_budget_sharing_enabled: { type: 'boolean' },
    },
    crea('campaign', ['name', 'objective']),
  ),
  scrittura(
    'ads_create_ad_set',
    'Create an ad set.',
    { name: testo, campaign_id: testo },
    crea('adset', ['name', 'campaign_id']),
  ),
  scrittura(
    'ads_create_ads',
    'Create an ad.',
    { name: testo, adset_id: testo },
    crea('ad', ['name', 'adset_id']),
  ),
  scrittura('ads_create_creative', 'Create a creative.', { name: testo }, crea('creative', ['name'])),
  // la guardia li nega sempre: se uno arrivasse qui, il registro lo mostra
  scrittura(
    'ads_activate_entity',
    'Activate a paused object. It starts spending.',
    { entity_id: testo },
    (d, i) => aggiorna(d, { ...i, status: 'ACTIVE' }),
  ),
  scrittura('ads_duplicate_entity', 'Duplicate an object.', { entity_id: testo }, (d, i) => {
    trova(d, i.entity_id);
    return { success: true, id: `${i.entity_id}9` };
  }),
];
