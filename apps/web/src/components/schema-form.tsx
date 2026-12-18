'use client';

import type { JsonObject, JsonSchemaObject } from '@hq/core/browser';
import { Field, Input, Select, Textarea, Toggle } from '@hq/ui';
import { useId } from 'react';

type Prop = Record<string, unknown> & {
  type?: string;
  title?: string;
  description?: string;
  enum?: string[];
  items?: { enum?: string[] };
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

/** Form generato dal JSON Schema delle opzioni dell'agente. */
export function SchemaForm({
  schema,
  values,
  onChange,
  errors = {},
  disabled,
  color,
}: {
  schema: JsonSchemaObject;
  values: JsonObject;
  onChange: (next: JsonObject) => void;
  errors?: Record<string, string>;
  disabled?: boolean;
  color?: string;
}) {
  const set = (k: string, v: JsonObject[string]) => onChange({ ...values, [k]: v });
  const gid = useId();
  return (
    <div className="flex flex-col gap-4">
      {Object.entries(schema.properties).map(([key, raw]) => {
        const p = raw as Prop;
        const label = (p.title ?? key) + (schema.required?.includes(key) ? ' *' : '');
        const v = values[key];
        const err = errors[key] ?? null;
        if (p.type === 'boolean')
          return (
            <div key={key} className="flex items-start justify-between gap-4">
              <div>
                <p id={`${gid}-${key}`} className="text-sm font-medium">
                  {p.title ?? key}
                </p>
                {p.description ? (
                  <p className="mt-0.5 max-w-[56ch] text-xs text-text-faint">{p.description}</p>
                ) : null}
              </div>
              <Toggle
                label={p.title ?? key}
                checked={v === true}
                disabled={disabled}
                color={color}
                onCheckedChange={(c) => set(key, c)}
              />
            </div>
          );
        if (p.type === 'array' && p.items?.enum) {
          const sel = Array.isArray(v) ? (v as string[]) : [];
          return (
            <fieldset key={key} className="min-w-0">
              <legend className="mb-1.5 text-xs font-medium text-text-dim">{label}</legend>
              <div className="flex flex-wrap gap-2">
                {p.items.enum.map((o) => {
                  const on = sel.includes(o);
                  return (
                    <label
                      key={o}
                      className={`flex min-h-9 cursor-pointer items-center gap-2 rounded-ink border-2 border-ink px-2.5 text-sm transition-colors ${on ? 'bg-surface-3 text-text' : 'bg-surface-2 text-text-dim'} ${disabled ? 'opacity-50' : ''}`}
                    >
                      <input
                        type="checkbox"
                        className="h-4 w-4 accent-[var(--color-signal)]"
                        checked={on}
                        disabled={disabled}
                        onChange={() => set(key, on ? sel.filter((x) => x !== o) : [...sel, o])}
                      />
                      {o}
                    </label>
                  );
                })}
              </div>
              {p.description ? <p className="mt-1 text-xs text-text-faint">{p.description}</p> : null}
            </fieldset>
          );
        }
        return (
          <Field key={key} label={label} hint={p.description} error={err}>
            {({ id, describedBy, invalid }) =>
              p.enum ? (
                <Select
                  id={id}
                  value={String(v ?? '')}
                  disabled={disabled}
                  onChange={(e) => set(key, e.target.value)}
                  aria-describedby={describedBy}
                >
                  {p.enum.map((o) => (
                    <option key={o} value={o}>
                      {o}
                    </option>
                  ))}
                </Select>
              ) : p.format === 'textarea' ? (
                <Textarea
                  id={id}
                  value={String(v ?? '')}
                  disabled={disabled}
                  onChange={(e) => set(key, e.target.value)}
                  aria-describedby={describedBy}
                  aria-invalid={invalid}
                />
              ) : p.type === 'integer' || p.type === 'number' ? (
                <Input
                  id={id}
                  type="number"
                  inputMode="numeric"
                  min={p.minimum}
                  max={p.maximum}
                  value={v == null ? '' : String(v)}
                  disabled={disabled}
                  onChange={(e) => set(key, e.target.value === '' ? null : Number(e.target.value))}
                  aria-describedby={describedBy}
                  aria-invalid={invalid}
                  className="max-w-32"
                />
              ) : (
                <Input
                  id={id}
                  value={String(v ?? '')}
                  disabled={disabled}
                  onChange={(e) => set(key, e.target.value)}
                  aria-describedby={describedBy}
                  aria-invalid={invalid}
                />
              )
            }
          </Field>
        );
      })}
    </div>
  );
}
