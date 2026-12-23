import type { ActionSpec, ClientAccount, Draft } from '../contracts/index.ts';
import { checkPayload } from '../runner/output.ts';
import { hasSocialPostCalls, socialPostCallIssue, withSocialPostCalls } from '../social/ghl-post.ts';
import { callRefs } from './call-files.ts';
import { jsonEqual } from './json-equal.ts';
import { META_ACCOUNT_FIELDS, normMetaAccount } from './meta-scope.ts';
import type { ExpectedWriteCall, GuardJsonObject } from './policy.ts';

/**
 * Dalla bozza approvata alla chiamata MCP che la guardia lascerà passare, identica.
 *
 * La bozza che si esegue da una run deve contenere la chiamata nel payload, sotto `mcp`: è quella che chi approva
 * vede e approva (operazione e parametri). Qui si controlla che la chiamata sia coerente con ciò che la bozza
 * mostra (destinatari e testi) e che il destinatario sia un account agganciato al cliente. Se qualcosa non si può
 * verificare, nessuna scrittura: la bozza non si esegue da una run.
 */
export type ExpectedCallResult =
  | {
      ok: true;
      /** La prima chiamata (compatibilità: le bozze con una sola chiamata). */
      call: ExpectedWriteCall;
      /** Tutte le chiamate approvate, nell'ordine (decisione 478). */
      calls: ExpectedWriteCall[];
    }
  | { ok: false; reason: string };

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const no = (reason: string): ExpectedCallResult => ({ ok: false, reason });

/** Campi "destinatario" e "contenuto" con i loro nomi equivalenti (i manifest usano anche nomi italiani). */
export const BOUND_FIELDS: ReadonlyArray<{
  label: string;
  names: readonly string[];
  /** Nomi del campo dentro la chiamata, se diversi (il canale di GHL è `body.type`, es. "SMS"). */
  callNames?: readonly string[];
  /** Confronto senza badare alle maiuscole ("sms" della bozza, "SMS" della chiamata). */
  ignoreCase?: boolean;
}> = [
  { label: 'Location', names: ['locationId', 'location_id'] },
  { label: 'ad account', names: ['adAccountId', 'ad_account_id'] },
  { label: 'pagina', names: ['pageOrIgId', 'pageId', 'page_id'] },
  { label: 'contatto', names: ['contactId', 'contact_id'] },
  { label: 'recensione', names: ['reviewId', 'review_id'] },
  { label: 'testo', names: ['testo', 'text', 'message', 'caption'] },
  {
    label: 'canale',
    names: ['canale', 'channel'],
    callNames: ['canale', 'channel', 'type'],
    ignoreCase: true,
  },
  { label: 'contenuti multimediali', names: ['mediaUrls', 'media_urls'] },
  { label: 'campagna', names: ['spec'] },
  { label: 'nome della campagna', names: ['nome_campagna'], callNames: ['name'] },
];

/** Tutti i valori delle chiavi `names` dentro `value`, a qualunque profondità. */
function collect(value: unknown, names: readonly string[], out: unknown[] = []): unknown[] {
  if (Array.isArray(value)) for (const v of value) collect(v, names, out);
  else if (isObj(value))
    for (const [k, v] of Object.entries(value)) {
      if (names.includes(k)) out.push(v);
      collect(v, names, out);
    }
  return out;
}

/**
 * Coerenza tra ciò che la bozza mostra (campi in cima al payload) e la chiamata: per ogni campo legato presente
 * nel payload, la chiamata deve contenerlo con lo stesso valore, e mai con un valore diverso. Due nomi dello
 * stesso campo con valori diversi nel payload: non si sa cosa è stato approvato.
 */
function checkBound(payload: Obj, call: unknown): string | null {
  for (const f of BOUND_FIELDS) {
    const shown = f.names.filter((n) => Object.hasOwn(payload, n));
    const first = shown[0];
    if (first === undefined) continue;
    const value = payload[first];
    for (const n of shown.slice(1))
      if (!jsonEqual(payload[n], value))
        return `il payload ha "${first}" e "${n}" con valori diversi: non si sa quale sia stato approvato`;
    const found = collect(call, f.callNames ?? f.names);
    if (found.length === 0) return `${f.label} della bozza (${first}) assente dalla chiamata approvata`;
    const same = (a: unknown, b: unknown) =>
      f.ignoreCase && typeof a === 'string' && typeof b === 'string'
        ? a.toLowerCase() === b.toLowerCase()
        : jsonEqual(a, b);
    if (found.some((v) => !same(v, value)))
      return `${f.label} della chiamata diverso da quello mostrato nella bozza (${first})`;
  }
  return checkShownIds(payload, call);
}

/**
 * Id mostrati a chi approva (oggetti `annuncio`, `workflow`, `opportunita` del payload) e campo che li porta nella
 * chiamata: l'id che si esegue deve essere quello approvato, non un altro.
 */
const SHOWN_IDS: ReadonlyArray<{ label: string; object: string; callNames: readonly string[] }> = [
  { label: 'annuncio', object: 'annuncio', callNames: ['id', 'entity_id'] },
  { label: 'workflow', object: 'workflow', callNames: ['workflowId'] },
  { label: 'opportunità', object: 'opportunita', callNames: ['id'] },
];

function checkShownIds(payload: Obj, call: unknown): string | null {
  for (const b of SHOWN_IDS) {
    const shown = payload[b.object];
    if (!isObj(shown)) continue;
    const found = collect(call, b.callNames);
    const id = shown.id;
    if (found.length === 0 && id === undefined) continue; // oggetto descrittivo, la chiamata non agisce su un id
    if (typeof id !== 'string' || id === '')
      return `${b.label}: la bozza non mostra l'id (${b.object}.id) dell'oggetto su cui agisce la chiamata`;
    if (found.length === 0) return `id ${b.label} (${id}) assente dalla chiamata approvata`;
    if (found.some((v) => v !== id))
      return `l'id ${b.label} della chiamata è diverso da quello mostrato nella bozza (${b.object}.id)`;
  }
  return null;
}

/** Il workflow che si pubblica deve essere uno creato da HQ (nome con prefisso "[HQ]"): mai uno dell'agenzia o del cliente. */
function checkWorkflowOwnership(operation: string, payload: Obj): string | null {
  if (operation !== 'update-workflow-status') return null;
  const w = payload.workflow;
  const name = isObj(w) ? w.nome : undefined;
  if (typeof name !== 'string' || !name.startsWith('[HQ]'))
    return 'si cambia lo stato solo dei workflow creati da HQ (nome che inizia con "[HQ]"): il workflow della bozza non lo è o non è indicato';
  return null;
}

const asJson = (v: unknown): GuardJsonObject => JSON.parse(JSON.stringify(v)) as GuardJsonObject;

/** Nomi dei campi che indicano su quale account esterno agisce la chiamata (a qualunque profondità). */
export const DESTINATION_FIELDS = {
  location: ['locationId', 'location_id'],
  adAccount: ['adAccountId', 'ad_account_id', 'account_id'],
  page: ['pageId', 'page_id', 'pageOrIgId'],
} as const;

/** Oggetti `{ altId, altType: "location" }` (API GHL): `altId` è una Location. */
function altLocations(value: unknown, out: unknown[] = []): unknown[] {
  if (Array.isArray(value)) for (const v of value) altLocations(v, out);
  else if (isObj(value)) {
    if (typeof value.altType === 'string' && value.altType.toLowerCase() === 'location')
      out.push(value.altId);
    for (const v of Object.values(value)) altLocations(v, out);
  }
  return out;
}

const normMeta = normMetaAccount;

/** Campi dell'id dell'oggetto in `ads_update_entity` (DA VERIFICARE con lo schema sul computer). */
export const META_ENTITY_FIELDS: readonly string[] = ['entity_id', 'object_id', 'id'];
/** Campo del tipo dell'oggetto (facoltativo). */
const META_TYPE_FIELDS: readonly string[] = ['entity_type'];
const META_ENTITY_TYPES: readonly string[] = ['campaign', 'adset', 'ad'];

/** Campi ammessi in `ads_create_campaign` (DA VERIFICARE con lo schema sul computer): niente budget né date. */
export const META_CAMPAIGN_FIELDS: readonly string[] = [
  ...META_ACCOUNT_FIELDS,
  'name',
  'objective',
  'status',
  'special_ad_categories',
  'buying_type',
  'is_adset_budget_sharing_enabled',
];

/**
 * Operazioni GHL mai eseguibili da una run, anche se un manifest le dichiarasse: `test-email-template` invia davvero
 * una mail di prova (capacità verificate il 21/12/2026, decisione 485).
 */
export const GHL_NEVER_OPERATIONS: readonly string[] = ['test-email-template'];

/** Regole per operazione GHL che uno schema non sa esprimere (sorprese verificate, decisione 485). */
function ghlOperationIssue(operation: string, params: unknown): string | null {
  if (GHL_NEVER_OPERATIONS.includes(operation))
    return `l'operazione "${operation}" non si esegue mai da una run (invia davvero)`;
  if (operation === 'create-calendar' || operation === 'update-calendar') {
    const body = isObj(params) ? params.body : undefined;
    if (!isObj(body) || body.googleInvitationEmails !== false)
      return `${operation}: googleInvitationEmails deve essere false in modo esplicito (senza, GHL lo salva a true e manda inviti Google)`;
  }
  return null;
}

/**
 * Ogni destinatario che compare nella chiamata, anche annidato nei parametri, deve essere un account agganciato
 * al cliente: la Location fissata per GHL, un ad account o una pagina Meta del cliente. Senza questo controllo
 * `params: { locationId: "<altro cliente>" }` passerebbe accanto a un `locationId` agganciato in cima.
 */
function checkDestinations(
  writeTool: string,
  input: Obj,
  accounts: readonly Pick<ClientAccount, 'service' | 'externalId' | 'kind'>[],
): string | null {
  if (writeTool === 'execute_operation') {
    const location = input.locationId;
    const found = [...collect(input, DESTINATION_FIELDS.location), ...altLocations(input)];
    if (found.some((v) => v !== location))
      return 'la chiamata contiene una Location diversa da quella agganciata al cliente';
    return null;
  }
  if (writeTool === 'ads_update_entity' || writeTool === 'ads_create_campaign') {
    const ads = accounts
      .filter((a) => a.service === 'meta-ads' && a.kind === 'ad_account')
      .map((a) => normMeta(a.externalId));
    const found = collect(input, META_ACCOUNT_FIELDS);
    if (found.length === 0) return "la chiamata non indica l'ad account del cliente";
    for (const v of found)
      if (typeof v !== 'string' || !ads.includes(normMeta(v)))
        return `l'ad account "${String(v)}" della chiamata non è agganciato al cliente`;
    return null;
  }
  if (writeTool === 'meta_ads_write') {
    const meta = accounts.filter((a) => a.service === 'meta-ads');
    const ads = meta.filter((a) => a.kind === 'ad_account').map((a) => normMeta(a.externalId));
    const pages = meta.filter((a) => a.kind !== 'ad_account').map((a) => normMeta(a.externalId));
    for (const v of collect(input, DESTINATION_FIELDS.adAccount))
      if (typeof v !== 'string' || !ads.includes(normMeta(v)))
        return `l'ad account "${String(v)}" della chiamata non è agganciato al cliente`;
    for (const v of collect(input, DESTINATION_FIELDS.page))
      if (typeof v !== 'string' || !pages.includes(normMeta(v)))
        return `la pagina "${String(v)}" della chiamata non è agganciata al cliente`;
  }
  return null;
}

/** Forme note degli strumenti di scrittura (dai cataloghi verificati, docs/CONNETTORI.md). */
const SHAPES: Record<
  string,
  (p: {
    draft: Draft;
    payload: Obj;
    mcp: Obj;
    accounts: readonly Pick<ClientAccount, 'service' | 'externalId' | 'kind'>[];
    /** Posizione nella lista delle chiamate (null: la bozza ne ha una sola). */
    index: number | null;
    /** Unità del budget del connettore Meta verificata dal vivo (registro, decisione 482). */
    metaBudgetUnitVerified: boolean;
  }) => { operation: string; input: Obj; optional: GuardJsonObject; freeText: string[] } | string
> = {
  // GoHighLevel, server MCP ufficiale: { operationId, params, locationId, idempotencyKey, dryRun, reason }
  execute_operation: ({ draft, payload, mcp, accounts, index }) => {
    if (typeof mcp.operationId !== 'string' || !mcp.operationId)
      return 'manca operationId nella chiamata approvata';
    if (mcp.params !== undefined && !isObj(mcp.params))
      return 'params della chiamata approvata non è un oggetto';
    // solo le Location: un altro account GHL del cliente (utente, agenzia) non è una destinazione valida
    const linked = accounts
      .filter((a) => a.service === 'ghl' && a.kind === 'location')
      .map((a) => a.externalId);
    const shown = [mcp.locationId, payload.locationId].filter((x) => x !== undefined);
    if (shown.some((x) => typeof x !== 'string')) return 'Location non valida';
    if (new Set(shown).size > 1) return 'due Location diverse nella bozza';
    let location = shown[0] as string | undefined;
    if (location === undefined) {
      // senza Location esplicita il server userebbe quella del collegamento: si fissa quella del cliente, se unica
      if (linked.length !== 1)
        return 'Location non indicata e non deducibile (il cliente non ne ha una sola agganciata)';
      location = linked[0] as string;
    }
    if (!linked.includes(location)) return `la Location "${location}" non è agganciata al cliente`;
    return {
      operation: mcp.operationId,
      input: {
        operationId: mcp.operationId,
        params: mcp.params ?? {},
        locationId: location,
        // con più chiamate ognuna ha la sua chiave: GHL rifiuta (422) la stessa chiave con un corpo diverso
        idempotencyKey: index === null ? draft.id : `${draft.id}-${index + 1}`,
      },
      optional: { dryRun: false },
      freeText: ['reason'],
    };
  },
  // Meta Ads, connettore UFFICIALE (decisioni 481-483): `{ tool: "ads_update_entity", args: {…} }`. L'input dello
  // strumento è `args`: un ad account del cliente, l'id dell'oggetto mostrato nella bozza e UNA sola modifica.
  // - `status`: solo "PAUSED" (riattivare è una spesa: `ads_activate_entity` è sempre negato e ACTIVE qui pure);
  // - `daily_budget`: solo con l'unità verificata nel registro, valore = dopo_eur × 100 della modifica nella stessa
  //   posizione; finché non è verificata il budget si cambia con il piano del browser (campo in euro).
  ads_update_entity: ({ payload, mcp, accounts, index, metaBudgetUnitVerified }) => {
    if (mcp.tool !== 'ads_update_entity') return 'la chiamata approvata non è ads_update_entity';
    for (const k of Object.keys(mcp))
      if (k !== 'tool' && k !== 'args') return `campo "${k}" non ammesso nella chiamata Meta`;
    const args = mcp.args;
    if (!isObj(args)) return 'args della chiamata approvata non è un oggetto';
    const keys = Object.keys(args);
    const accountKeys = keys.filter((k) => META_ACCOUNT_FIELDS.includes(k));
    const idKeys = keys.filter((k) => META_ENTITY_FIELDS.includes(k));
    const typeKeys = keys.filter((k) => META_TYPE_FIELDS.includes(k));
    const updates = keys.filter(
      (k) => !accountKeys.includes(k) && !idKeys.includes(k) && !typeKeys.includes(k),
    );
    if (accountKeys.length !== 1)
      return 'la chiamata deve indicare un solo ad account (ad_account_id = act_…)';
    const account = args[accountKeys[0] as string];
    if (
      typeof account !== 'string' ||
      !accounts.some(
        (a) =>
          a.service === 'meta-ads' && a.kind === 'ad_account' && normMeta(a.externalId) === normMeta(account),
      )
    )
      return `l'ad account "${String(account)}" non è agganciato al cliente`;
    if (idKeys.length !== 1) return "la chiamata deve indicare l'id di un solo oggetto";
    const id = args[idKeys[0] as string];
    if (typeof id !== 'string' || !/^[0-9]{5,30}$/.test(id)) return "id dell'oggetto non valido";
    for (const k of typeKeys)
      if (typeof args[k] !== 'string' || !META_ENTITY_TYPES.includes(args[k] as string))
        return `tipo dell'oggetto non ammesso (${META_ENTITY_TYPES.join(', ')})`;
    if (updates.length !== 1) return 'una sola modifica per chiamata (status oppure daily_budget)';
    const field = updates[0] as string;
    if (field === 'status') {
      if (args.status !== 'PAUSED')
        return 'si mette solo in pausa (status PAUSED): riattivare è una spesa e non si esegue da una run';
      return { operation: 'ads_update_entity.status', input: args, optional: {}, freeText: [] };
    }
    if (field === 'daily_budget') {
      if (!metaBudgetUnitVerified)
        return "il budget via connettore Meta resta spento finché l'unità (centesimi o euro) non è verificata dal vivo: si esegue con il piano del browser";
      if (payload.valuta !== 'EUR')
        return 'il budget si cambia via connettore solo con la valuta EUR dichiarata';
      const changes = Array.isArray(payload.modifiche) ? payload.modifiche : [];
      const change = index === null ? changes.find((c) => isObj(c) && c.id === id) : changes[index];
      if (!isObj(change) || change.id !== id)
        return `il budget dell'oggetto ${id} non corrisponde alla modifica mostrata nella stessa posizione`;
      const after = change.dopo_eur;
      if (typeof after !== 'number' || args.daily_budget !== Math.round(after * 100))
        return `daily_budget diverso da dopo_eur × 100 della modifica ${id}`;
      return { operation: 'ads_update_entity.daily_budget', input: args, optional: {}, freeText: [] };
    }
    return `campo "${field}" non ammesso: con ads_update_entity si cambiano solo status (PAUSED) o daily_budget`;
  },
  // Meta Ads ufficiale, creazione della campagna di Tony (decisione 484): `{ tool: "ads_create_campaign", args }`.
  // Solo la campagna, in pausa, senza budget né date né strategia d'offerta: non può spendere. Il nome è quello
  // mostrato (`nome_campagna`), l'ad account è quello del cliente. Gruppi e annunci: piano del browser (in pausa).
  ads_create_campaign: ({ payload, mcp, accounts }) => {
    if (mcp.tool !== 'ads_create_campaign') return 'la chiamata approvata non è ads_create_campaign';
    for (const k of Object.keys(mcp))
      if (k !== 'tool' && k !== 'args') return `campo "${k}" non ammesso nella chiamata Meta`;
    const args = mcp.args;
    if (!isObj(args)) return 'args della chiamata approvata non è un oggetto';
    for (const k of Object.keys(args))
      if (!META_CAMPAIGN_FIELDS.includes(k))
        return `campo "${k}" non ammesso: la campagna nasce in pausa, senza budget, date o offerte`;
    const accountKeys = Object.keys(args).filter((k) => META_ACCOUNT_FIELDS.includes(k));
    if (accountKeys.length !== 1)
      return 'la chiamata deve indicare un solo ad account (ad_account_id = act_…)';
    const account = args[accountKeys[0] as string];
    if (
      typeof account !== 'string' ||
      !accounts.some(
        (a) =>
          a.service === 'meta-ads' && a.kind === 'ad_account' && normMeta(a.externalId) === normMeta(account),
      )
    )
      return `l'ad account "${String(account)}" non è agganciato al cliente`;
    if (args.status !== 'PAUSED') return 'la campagna nasce solo in pausa (status PAUSED)';
    if (typeof args.name !== 'string' || args.name !== payload.nome_campagna)
      return 'il nome della campagna della chiamata è diverso da nome_campagna della bozza';
    if (!args.name.startsWith('[HQ]')) return 'il nome della campagna creata da HQ inizia con "[HQ]"';
    if (typeof args.objective !== 'string' || !/^OUTCOME_[A-Z_]+$/.test(args.objective))
      return 'obiettivo della campagna non valido (OUTCOME_…)';
    if (args.is_adset_budget_sharing_enabled !== undefined && args.is_adset_budget_sharing_enabled !== false)
      return 'niente budget condiviso a livello di campagna';
    return { operation: 'ads_create_campaign', input: args, optional: {}, freeText: [] };
  },
  // Meta Ads (connettore di Higgsfield): { card, action, args, context }. Il collegamento (un ad account e una
  // Pagina) lo verifica il runner prima della run (checkMeta).
  meta_ads_write: ({ mcp, payload, accounts }) => {
    if (typeof mcp.card !== 'string' || typeof mcp.action !== 'string')
      return 'mancano card e action nella chiamata approvata';
    if (mcp.args !== undefined && !isObj(mcp.args)) return 'args della chiamata approvata non è un oggetto';
    const ad = payload.adAccountId;
    if (
      ad !== undefined &&
      (typeof ad !== 'string' ||
        !accounts.some((a) => a.service === 'meta-ads' && normMeta(a.externalId) === normMeta(ad)))
    )
      return `l'ad account "${String(ad)}" non è agganciato al cliente`;
    return {
      operation: `${mcp.card}.${mcp.action}`,
      input: { card: mcp.card, action: mcp.action, args: mcp.args ?? {} },
      optional: {},
      freeText: ['context'],
    };
  },
};

export function buildExpectedWriteCall(p: {
  draft: Draft;
  /** Azione del manifest della bozza: la chiamata deve essere una delle sue `mcpOperations`. */
  action: Pick<ActionSpec, 'id' | 'mcpOperations' | 'inputSchema' | 'maxMcpCalls'> | null;
  /** Nome dello strumento senza prefisso (es. `execute_operation`). */
  writeTool: string;
  /** Nomi completi con cui lo strumento può comparire in Claude Code. */
  toolNames: readonly string[];
  accounts: readonly Pick<ClientAccount, 'service' | 'externalId' | 'kind'>[];
  /** Unità del budget Meta verificata (registro `meta-ads`, `budgetUnitVerified`): senza, il budget via connettore è negato. */
  metaBudgetUnitVerified?: boolean;
}): ExpectedCallResult {
  const shape = SHAPES[p.writeTool];
  if (!shape)
    return no(`lo strumento "${p.writeTool}" non ha una forma verificabile: non si esegue da una run`);
  if (p.toolNames.length === 0) return no('nessun nome noto per lo strumento di scrittura');
  const payload = p.draft.payload;
  if (!isObj(payload)) return no('payload della bozza non verificabile');
  // un'azione senza operazioni MCP dichiarate non si esegue da una run (messaggio specifico, prima dello schema)
  if ((p.action?.mcpOperations ?? []).length === 0)
    return no(
      `l'azione "${p.action?.id ?? '?'}" non dichiara operazioni MCP (mcpOperations): non si esegue da una run`,
    );
  // schema completo dell'azione (anche dentro `mcp`): un payload non conforme non genera nessuna chiamata attesa.
  // Senza schema non c'è nulla che vincoli la chiamata annidata (stato, budget, campi in più): si fallisce chiusi.
  if (!p.action?.inputSchema)
    return no(
      `l'azione "${p.action?.id ?? '?'}" non ha lo schema del payload (inputSchema): la chiamata annidata non è verificabile, non si esegue da una run`,
    );
  const issues = checkPayload(p.action, p.draft.payload);
  if (issues.length > 0)
    return no(`il payload non rispetta lo schema dell'azione (${issues.slice(0, 3).join('; ')})`);
  const raw = payload.mcp;
  if (payload.browser !== undefined)
    return no(
      'la bozza porta sia la chiamata MCP sia il piano del browser: non si sa quale sia stato approvato',
    );
  const multi = Array.isArray(raw);
  const max = p.action?.maxMcpCalls ?? 1;
  if (multi && max <= 1)
    return no(
      `l'azione "${p.action?.id ?? '?'}" ammette una sola chiamata per bozza: "mcp" non può essere una lista`,
    );
  const items: unknown[] = multi ? (raw as unknown[]) : [raw];
  if (multi && (items.length === 0 || items.length > max))
    return no(`la lista "mcp" deve avere da 1 a ${max} chiamate (ne ha ${items.length})`);
  if (!items.every(isObj))
    return no(
      'la bozza non contiene la chiamata MCP approvata (campo "mcp" del payload): non si esegue da una run',
    );
  // l'operazione è legata all'azione del manifest (e quindi a chi la approva): non a ciò che scrive la bozza
  const allowedOps = p.action?.mcpOperations ?? [];
  const built: Array<{ operation: string; input: Obj; optional: GuardJsonObject; freeText: string[] }> = [];
  for (const [i, mcp] of (items as Obj[]).entries()) {
    const one = shape({
      draft: p.draft,
      payload,
      mcp,
      accounts: p.accounts,
      index: multi ? i : null,
      metaBudgetUnitVerified: p.metaBudgetUnitVerified === true,
    });
    const at = multi ? `chiamata ${i + 1}: ` : '';
    if (typeof one === 'string') return no(`${at}${one}`);
    if (!allowedOps.includes(one.operation))
      return no(
        `${at}l'operazione "${one.operation}" non è tra quelle dell'azione "${p.action?.id}" (${allowedOps.join(', ')})`,
      );
    if (p.writeTool === 'execute_operation') {
      const issue = ghlOperationIssue(one.operation, one.input.params);
      if (issue) return no(`${at}${issue}`);
    }
    const ownership = checkWorkflowOwnership(one.operation, payload);
    if (ownership) return no(`${at}${ownership}`);
    built.push(one);
  }
  const { mcp: _call, ...shown } = payload;
  const inputs = built.map((b) => b.input);
  // un post social si confronta per intero: le chiamate si rifanno da ciò che la bozza mostra. Solo lì ci sono file.
  const social = hasSocialPostCalls(payload);
  if (!social && callRefs(inputs).length > 0) return no('questa azione non carica file');
  const why =
    (social ? socialPostCallIssue(payload, p.accounts) : checkBound(shown, multi ? inputs : inputs[0])) ??
    inputs.map((input) => checkDestinations(p.writeTool, input, p.accounts)).find((x) => x !== null) ??
    null;
  if (why) return no(why);
  const calls: ExpectedWriteCall[] = built.map((b) => ({
    tools: [...p.toolNames],
    input: asJson(b.input),
    optional: b.optional,
    freeText: b.freeText,
  }));
  return { ok: true, call: calls[0] as ExpectedWriteCall, calls };
}

/**
 * Coerenza tra ciò che la bozza mostra in cima al payload (testo, destinatario, canale, id…) e la chiamata `mcp`
 * annidata. Serve a chi modifica una bozza: una modifica che li rende incoerenti va rifiutata (o riallineata con
 * `reconcileEditedPayload`), altrimenti si approverebbe un testo e se ne eseguirebbe un altro.
 */
export function payloadCoherenceIssue(payload: unknown): string | null {
  if (!isObj(payload) || !(isObj(payload.mcp) || Array.isArray(payload.mcp))) return null;
  if (hasSocialPostCalls(payload)) return socialPostCallIssue(payload);
  const { mcp, ...shown } = payload;
  return checkBound(shown, mcp);
}

/** Sostituisce, dentro `value`, ogni campo di nome in `names` il cui valore è `from` con `to`. */
function replaceNested(value: unknown, names: readonly string[], from: unknown, to: unknown): unknown {
  if (Array.isArray(value)) return value.map((v) => replaceNested(v, names, from, to));
  if (isObj(value))
    return Object.fromEntries(
      Object.entries(value).map(([k, v]) => [
        k,
        names.includes(k) && jsonEqual(v, from) ? to : replaceNested(v, names, from, to),
      ]),
    );
  return value;
}

/**
 * Chi approva modifica il testo (o un altro campo legato) in cima al payload: il valore corrispondente dentro
 * `mcp` (es. `params.body.message`) si riallinea se era uguale al vecchio; il risultato deve essere coerente
 * (`payloadCoherenceIssue`), altrimenti l'errore dice cosa non torna.
 */
export function reconcileEditedPayload(
  previous: unknown,
  edited: unknown,
): { payload: unknown; issue: string | null } {
  if (!isObj(previous) || !isObj(edited) || !(isObj(edited.mcp) || Array.isArray(edited.mcp)))
    return { payload: edited, issue: null };
  if (hasSocialPostCalls(previous)) {
    const payload = withSocialPostCalls(edited);
    return { payload, issue: payloadCoherenceIssue(payload) };
  }
  let mcp: unknown = edited.mcp;
  for (const f of BOUND_FIELDS) {
    const name = f.names.find((n) => Object.hasOwn(edited, n));
    if (name === undefined || !Object.hasOwn(previous, name)) continue;
    if (jsonEqual(previous[name], edited[name])) continue;
    mcp = replaceNested(mcp, f.callNames ?? f.names, previous[name], edited[name]);
  }
  const payload = { ...edited, mcp };
  return { payload, issue: payloadCoherenceIssue(payload) };
}
