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

/** Frasi del motore del database (sempre in inglese): i nostri controlli e le nostre funzioni parlano italiano. */
const DB_ENGINE =
  /^(?:column|relation|function|operator|type|schema|table|sequence|constraint|index|syntax error|invalid|null value|duplicate key|insert or update|update or delete|new row|value (?:too|out)|canceling|deadlock|could not|connection|json object|cannot|there is no|numeric field|date\/time|division by|more than|missing|infinite recursion|out of|remaining|terminating|server closed|query|statement|stack depth|unterminated|malformed|structure of|record)\b/i;
const NETWORK =
  /fetch failed|failed to fetch|econn|enotfound|etimedout|eai_again|socket hang up|network|timed? ?out/i;

/** Il messaggio da mostrare: quello del motore non aiuta nessuno, al suo posto c’è cosa fare e un codice da riferire. */
function readable(msg: string, code?: string | null): string {
  if (/^duplicate key/i.test(msg)) return 'C’è già una voce uguale: controlla l’elenco prima di riprovare.';
  if (!DB_ENGINE.test(msg)) return msg;
  console.error('[hq] errore del database:', code ?? '', msg);
  return `Il database non ha accettato la richiesta${code ? ` (codice ${code})` : ''}. Riprova; se succede ancora, segnalalo al Capo.`;
}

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
    if (e.code === 'P0002' || /non trovat/i.test(msg))
      return new DataError('not_found', readable(msg, e.code));
    if (e.code === '23505' || e.code === '40001') return new DataError('conflict', readable(msg, e.code));
    if (e.code === 'P0001') return new DataError('conflict', msg);
    return new DataError('invalid', readable(msg, e.code));
  }
  const msg = e instanceof Error ? e.message : String(e);
  if (NETWORK.test(msg)) {
    console.error('[hq] rete:', msg);
    return new DataError('offline', 'Non riesco a raggiungere i dati. Riprova tra qualche secondo.');
  }
  return new DataError('offline', readable(msg, (e as { code?: string } | null)?.code));
}
