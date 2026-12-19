import { Ajv, type ErrorObject, type ValidateFunction } from 'ajv';
import addFormats from 'ajv-formats';
import type { JsonValue } from '../contracts/index.ts';

/**
 * Validazione completa (JSON Schema, Ajv 8) del payload di una bozza contro `ActionSpec.inputSchema`:
 * `const`, `enum`, `required`, `additionalProperties`, `pattern`, limiti e tipi a ogni livello, quindi anche
 * dentro il campo `mcp` annidato (es. `status: "PAUSED"`, solo `type: "SMS"`). Non entra nel punto d'ingresso
 * per il browser (`@hq/core/browser`).
 */
// `strict: false`: gli schemi dei manifest possono avere parole chiave descrittive; i vincoli restano tutti applicati.
// Un `format` sconosciuto si ignora (ajv-formats copre quelli standard); il resto è sempre verificato.
const ajv = new Ajv({ allErrors: true, strict: false, allowUnionTypes: true });
(addFormats as unknown as (a: Ajv) => void)(ajv);

const compiled = new WeakMap<object, ValidateFunction>();

function validatorFor(schema: object): ValidateFunction {
  let v = compiled.get(schema);
  if (!v) {
    v = ajv.compile(schema);
    compiled.set(schema, v);
  }
  return v;
}

const describeError = (e: ErrorObject): string => {
  const where = e.instancePath ? e.instancePath.replace(/^\//, '') : '(radice)';
  const extra =
    e.keyword === 'additionalProperties' && typeof e.params.additionalProperty === 'string'
      ? ` "${e.params.additionalProperty}"`
      : e.keyword === 'const' || e.keyword === 'enum'
        ? ` (${JSON.stringify(e.params.allowedValue ?? e.params.allowedValues)})`
        : '';
  return `${where}: ${e.message ?? 'non valido'}${extra}`;
};

/** Errori del payload rispetto allo schema (vuoto = conforme). Uno schema non compilabile è un errore (fail closed). */
export function validateAgainstSchema(schema: object, payload: JsonValue): string[] {
  let validate: ValidateFunction;
  try {
    validate = validatorFor(schema);
  } catch (e) {
    return [`schema dell'azione non valido: ${(e as Error).message}`];
  }
  return validate(payload) ? [] : (validate.errors ?? []).map(describeError);
}
