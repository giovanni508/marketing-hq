import type { JsonObject, JsonSchemaObject } from '@hq/core/browser';

export type Prop = Record<string, unknown> & {
  type?: string;
  title?: string;
  description?: string;
  enum?: string[];
  items?: { type?: string; enum?: string[] };
  minimum?: number;
  maximum?: number;
  pattern?: string;
  format?: string;
};

/** Valida i valori rispetto allo schema (campi obbligatori, minimi/massimi, pattern). */
export function validateOptions(schema: JsonSchemaObject, values: JsonObject): Record<string, string> {
  const errors: Record<string, string> = {};
  for (const [key, raw] of Object.entries(schema.properties)) {
    const p = raw as Prop;
    const v = values[key];
    const label = p.title ?? key;
    if (schema.required?.includes(key) && (v == null || v === '')) errors[key] = `${label} è obbligatorio.`;
    else if ((p.type === 'integer' || p.type === 'number') && v != null && v !== '') {
      const n = Number(v);
      if (Number.isNaN(n)) errors[key] = `${label} deve essere un numero.`;
      else if (p.minimum != null && n < p.minimum)
        errors[key] = `${label} non può essere sotto ${p.minimum}.`;
      else if (p.maximum != null && n > p.maximum) errors[key] = `${label} non può superare ${p.maximum}.`;
      else if (p.type === 'integer' && !Number.isInteger(n))
        errors[key] = `${label} deve essere un numero intero.`;
    } else if (p.type === 'string' && typeof v === 'string' && v && p.format === 'email') {
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v))
        errors[key] = `${label} deve essere un indirizzo email valido.`;
    } else if (p.type === 'string' && typeof v === 'string' && v && p.format === 'uri') {
      if (!/^https?:\/\/\S+$/.test(v))
        errors[key] = `${label} deve essere un indirizzo che inizia con https://.`;
    } else if (
      p.type === 'string' &&
      typeof v === 'string' &&
      v &&
      p.pattern &&
      !new RegExp(p.pattern).test(v)
    ) {
      errors[key] =
        key === 'orario' ? 'Usa il formato HH:MM, ad esempio 08:00.' : `${label} non ha il formato corretto.`;
    }
  }
  return errors;
}
