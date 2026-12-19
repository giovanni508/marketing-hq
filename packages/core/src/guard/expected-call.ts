import type { ActionSpec, ClientAccount, Draft } from '../contracts/index.ts';
import { checkPayload } from '../runner/output.ts';
import { type ExpectedWriteCall, type GuardJsonObject, jsonEqual } from './policy.ts';

/**
 * Dalla bozza approvata alla chiamata MCP che la guardia lascerà passare, identica.
 *
 * La bozza che si esegue da una run deve contenere la chiamata nel payload, sotto `mcp`: è quella che chi approva
 * vede e approva (operazione e parametri). Qui si controlla che la chiamata sia coerente con ciò che la bozza
 * mostra (destinatari e testi) e che il destinatario sia un account agganciato al cliente. Se qualcosa non si può
 * verificare, nessuna scrittura: la bozza non si esegue da una run.
 */
export type ExpectedCallResult = { ok: true; call: ExpectedWriteCall } | { ok: false; reason: string };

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

const normMeta = (s: string) => s.trim().toLowerCase().replace(/^act_/, '');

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
  }) => { operation: string; input: Obj; optional: GuardJsonObject; freeText: string[] } | string
> = {
  // GoHighLevel, server MCP ufficiale: { operationId, params, locationId, idempotencyKey, dryRun, reason }
  execute_operation: ({ draft, payload, mcp, accounts }) => {
    if (typeof mcp.operationId !== 'string' || !mcp.operationId)
      return 'manca operationId nella chiamata approvata';
    if (mcp.params !== undefined && !isObj(mcp.params))
      return 'params della chiamata approvata non è un oggetto';
    const linked = accounts.filter((a) => a.service === 'ghl').map((a) => a.externalId);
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
        idempotencyKey: draft.id,
      },
      optional: { dryRun: false },
      freeText: ['reason'],
    };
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
  action: Pick<ActionSpec, 'id' | 'mcpOperations' | 'inputSchema'> | null;
  /** Nome dello strumento senza prefisso (es. `execute_operation`). */
  writeTool: string;
  /** Nomi completi con cui lo strumento può comparire in Claude Code. */
  toolNames: readonly string[];
  accounts: readonly Pick<ClientAccount, 'service' | 'externalId' | 'kind'>[];
}): ExpectedCallResult {
  const shape = SHAPES[p.writeTool];
  if (!shape)
    return no(`lo strumento "${p.writeTool}" non ha una forma verificabile: non si esegue da una run`);
  if (p.toolNames.length === 0) return no('nessun nome noto per lo strumento di scrittura');
  const payload = p.draft.payload;
  if (!isObj(payload)) return no('payload della bozza non verificabile');
  // schema completo dell'azione (anche dentro `mcp`): un payload non conforme non genera nessuna chiamata attesa
  if (p.action?.inputSchema) {
    const issues = checkPayload(p.action, p.draft.payload);
    if (issues.length > 0)
      return no(`il payload non rispetta lo schema dell'azione (${issues.slice(0, 3).join('; ')})`);
  }
  const mcp = payload.mcp;
  if (!isObj(mcp))
    return no(
      'la bozza non contiene la chiamata MCP approvata (campo "mcp" del payload): non si esegue da una run',
    );
  const built = shape({ draft: p.draft, payload, mcp, accounts: p.accounts });
  if (typeof built === 'string') return no(built);
  // l'operazione è legata all'azione del manifest (e quindi a chi la approva): non a ciò che scrive la bozza
  const allowedOps = p.action?.mcpOperations ?? [];
  if (!allowedOps.includes(built.operation))
    return no(
      allowedOps.length === 0
        ? `l'azione "${p.action?.id ?? '?'}" non dichiara operazioni MCP (mcpOperations): non si esegue da una run`
        : `l'operazione "${built.operation}" non è tra quelle dell'azione "${p.action?.id}" (${allowedOps.join(', ')})`,
    );
  const { mcp: _call, ...shown } = payload;
  const why = checkBound(shown, built.input) ?? checkDestinations(p.writeTool, built.input, p.accounts);
  if (why) return no(why);
  return {
    ok: true,
    call: {
      tools: [...p.toolNames],
      input: asJson(built.input),
      optional: built.optional,
      freeText: built.freeText,
    },
  };
}
