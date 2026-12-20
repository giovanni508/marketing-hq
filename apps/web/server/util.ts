import { DraftPayloadError, GateError, RunnerRefusal } from '@hq/core';
import { HqStoreError } from '@hq/db/supabase';
import type { z } from 'zod';
import { DataError } from '../src/data/types.ts';

const ISO_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}(:?\d{2})?)$/;
const camel = (s: string): string => s.replace(/_([a-z0-9])/g, (_m, c: string) => c.toUpperCase());

function norm(v: unknown): unknown {
  if (v instanceof Date) return v.toISOString();
  if (typeof v === 'bigint') return Number(v);
  if (typeof v === 'string' && ISO_RE.test(v)) {
    const d = new Date(v.includes('T') && /[+-]\d{2}$/.test(v) ? `${v}:00` : v);
    return Number.isNaN(d.getTime()) ? v : d.toISOString();
  }
  return v;
}

/** `snake_case` → `camelCase` sulle chiavi di primo livello, date in ISO (il contenuto di jsonb non si tocca). */
export function camelRow(row: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(row)) out[camel(k)] = norm(v);
  return out;
}

/** Legge righe grezze (tabelle senza repository) con lo schema dei contratti; le righe non valide si saltano. */
export function parseRows<S extends z.ZodType>(
  schema: S,
  rows: Record<string, unknown>[],
  fix?: (r: Record<string, unknown>) => void,
): z.output<S>[] {
  const out: z.output<S>[] = [];
  for (const row of rows) {
    const r = camelRow(row);
    fix?.(r);
    const p = schema.safeParse(r);
    if (p.success) out.push(p.data);
  }
  return out;
}

const num = (v: unknown): unknown => (v == null ? v : Number(v));
export const numerics =
  (...keys: string[]) =>
  (r: Record<string, unknown>) => {
    for (const k of keys) if (k in r) r[k] = num(r[k]);
  };

/** Errori dello store e dei moduli → `DataError` con un messaggio in italiano. */
const RESOURCE_TAKEN = 'Questa risorsa è già collegata a un’altra agenzia o a un altro cliente.';

export function toDataError(e: unknown): DataError {
  if (e instanceof DataError) return e;
  if (e instanceof RunnerRefusal) return new DataError('blocked', e.message);
  // payload fuori schema o fuori controlli (tetto di spesa, stima, conteggi): la bozza non si approva così
  if (e instanceof DraftPayloadError) return new DataError('invalid', e.message);
  if (e instanceof GateError) return new DataError(e.needsConfirmation ? 'blocked' : 'forbidden', e.message);
  // `DriveError` di @hq/drive: riconosciuto dal nome, così il server di produzione non importa il pacchetto del Drive
  if (e instanceof Error && e.name === 'DriveError')
    return new DataError((e as { code?: string }).code === 'not_found' ? 'not_found' : 'invalid', e.message);
  if (e instanceof HqStoreError) {
    const msg = e.message;
    // indici di unicità delle risorse esterne (decisione 312): il testo non dice QUALE agenzia o cliente le ha già
    if (/(client_accounts|drive_folders)_resource_uniq/.test(msg))
      return new DataError('conflict', RESOURCE_TAKEN);
    if (e.code === '42501' || /row-level security|permission denied/i.test(msg))
      return new DataError(
        'forbidden',
        /row-level security/i.test(msg)
          ? 'Il tuo ruolo non permette questa operazione su questo cliente.'
          : msg,
      );
    if (e.code === 'P0002' || /non trovat/i.test(msg)) return new DataError('not_found', msg);
    if (e.code === '23505' || e.code === '40001') return new DataError('conflict', msg);
    if (e.code === 'P0001') return new DataError('conflict', msg);
    return new DataError('invalid', msg);
  }
  const msg = e instanceof Error ? e.message : String(e);
  return new DataError('offline', msg);
}
