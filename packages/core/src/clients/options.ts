import type { JsonObject } from '../contracts/common.ts';

/**
 * Opzioni di un agente per un cliente (decisione 533): quelle salvate per l'agenzia sono il valore di partenza, quelle
 * proprie del cliente vincono, anche se vuote. `CLIENT_BOUND_OPTIONS` parlano di un cliente preciso (offerta, pubblico,
 * pagina…): salvandole dalla scheda di un cliente restano sue anche se uguali a quelle dell'agenzia.
 */
export const CLIENT_BOUND_OPTIONS = [
  'offerta',
  'target',
  'url_pagina',
  'link_recensioni',
  'firma',
  'temi_fissi',
  'competitor_extra',
] as const;

const isBound = (k: string): boolean => (CLIENT_BOUND_OPTIONS as readonly string[]).includes(k);
const empty = (v: unknown): boolean =>
  v === undefined || v === null || v === '' || (Array.isArray(v) && v.length === 0);

export function mergeClientOptions(base: JsonObject, client: JsonObject | null | undefined): JsonObject {
  const out: JsonObject = { ...base, ...(client ?? {}) };
  for (const [k, v] of Object.entries(out)) if (empty(v)) delete out[k];
  return out;
}

/** Cosa salvare per il cliente: solo ciò che differisce dall'agenzia, più le voci che sono sue per natura. */
export function clientOptionsToSave(base: JsonObject, values: JsonObject): JsonObject {
  const out: JsonObject = {};
  for (const [k, v] of Object.entries(values)) {
    if (empty(v)) continue;
    if (isBound(k) || JSON.stringify(v) !== JSON.stringify(base[k])) out[k] = v;
  }
  // svuotata per questo cliente: il valore dell'agenzia non deve ricomparire (riscrivendolo uguale si torna a seguirlo)
  for (const k of Object.keys(base)) if (!empty(base[k]) && empty(values[k])) out[k] = '';
  return out;
}
