/** Letterali SQL sicuri per il seed generato (nessun input esterno: solo costanti del repository). */
export type SqlValue =
  string | number | boolean | null | undefined | { json: unknown } | { raw: string } | string[];

export function lit(v: SqlValue): string {
  if (v === null || v === undefined) return 'null';
  if (typeof v === 'number') {
    if (!Number.isFinite(v)) throw new Error(`numero non finito: ${v}`);
    return String(v);
  }
  if (typeof v === 'boolean') return v ? 'true' : 'false';
  if (Array.isArray(v)) return `array[${v.map((s) => quote(s)).join(', ')}]::text[]`;
  if (typeof v === 'object' && 'json' in v) return `${quote(JSON.stringify(v.json))}::jsonb`;
  if (typeof v === 'object' && 'raw' in v) return v.raw;
  return quote(v);
}

function quote(s: string): string {
  return `'${s.replaceAll("'", "''")}'`;
}

export function insert(
  table: string,
  rows: Array<Record<string, SqlValue>>,
  conflict = 'on conflict do nothing',
): string {
  const [first] = rows;
  if (!first) return '';
  const cols = Object.keys(first);
  const values = rows.map((r) => `  (${cols.map((c) => lit(r[c])).join(', ')})`).join(',\n');
  return `insert into ${table} (${cols.join(', ')}) values\n${values}\n${conflict};\n`;
}
