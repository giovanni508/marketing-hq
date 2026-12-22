import { readZipEntries } from './zip.ts';

/** Colonne lette per riga: oltre, un foglio non è un listino. */
const MAX_COLUMNS = 60;
const MAX_SHEETS = 20;

type Token =
  { kind: 'text'; text: string } | { kind: 'open' | 'close' | 'empty'; name: string; attrs: string };

/** Scorre un XML una volta sola, in avanti: i file li carica chiunque abbia la cartella, un file ostile non deve bloccare. */
function* xmlTokens(xml: string): Generator<Token> {
  let i = 0;
  while (i < xml.length) {
    const lt = xml.indexOf('<', i);
    if (lt < 0) {
      yield { kind: 'text', text: xml.slice(i) };
      return;
    }
    if (lt > i) yield { kind: 'text', text: xml.slice(i, lt) };
    const gt = xml.indexOf('>', lt + 1);
    if (gt < 0) return;
    const raw = xml.slice(lt + 1, gt);
    i = gt + 1;
    if (raw.startsWith('?') || raw.startsWith('!')) continue;
    const close = raw.startsWith('/');
    const empty = !close && raw.endsWith('/');
    const body = raw.slice(close ? 1 : 0, empty ? -1 : undefined);
    const space = body.search(/\s/);
    const name = space < 0 ? body : body.slice(0, space);
    yield {
      kind: close ? 'close' : empty ? 'empty' : 'open',
      // senza prefisso: `a:t` e `t` sono lo stesso elemento
      name: name.slice(name.indexOf(':') + 1),
      attrs: space < 0 ? '' : body.slice(space),
    };
  }
}

const NAMED: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

function decode(text: string): string {
  return text
    .replace(/&(#x[0-9a-f]{1,6}|#\d{1,7}|amp|lt|gt|quot|apos);/gi, (whole, code: string) => {
      const named = NAMED[code.toLowerCase()];
      if (named) return named;
      const n = /^#x/i.test(code) ? Number.parseInt(code.slice(2), 16) : Number(code.slice(1));
      return Number.isInteger(n) && n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : whole;
    })
    .replace(/_x000D_/g, '');
}

function attr(attrs: string, name: string): string | null {
  const m = new RegExp(`(?:^|[\\s:])${name}="([^"]*)"`).exec(attrs);
  return m ? decode(m[1] ?? '') : null;
}

/** "BC12" → 54 (A = 0). */
function columnOf(ref: string | null): number | null {
  const letters = /^([A-Z]{1,3})\d+$/.exec(ref ?? '')?.[1];
  if (!letters) return null;
  return [...letters].reduce((n, c) => n * 26 + (c.charCodeAt(0) - 64), 0) - 1;
}

/** Testi condivisi del foglio: ogni `<si>` può avere più pezzi formattati. */
function sharedStrings(xml: string): string[] {
  const out: string[] = [];
  let current: string | null = null;
  let inText = false;
  let phonetic = false;
  for (const t of xmlTokens(xml)) {
    if (t.kind === 'text') {
      if (current !== null && inText && !phonetic) current += decode(t.text);
    } else if (t.name === 'si') {
      if (t.kind === 'open') current = '';
      else {
        out.push(current ?? '');
        current = null;
      }
    } else if (t.name === 't') inText = t.kind === 'open';
    else if (t.name === 'rPh') phonetic = t.kind === 'open';
  }
  return out;
}

/** Per ogni stile di cella: il numero va letto come data? */
function dateStyles(xml: string | undefined): boolean[] {
  if (!xml) return [];
  const custom = new Map<number, string>();
  const out: boolean[] = [];
  let inCells = false;
  for (const t of xmlTokens(xml)) {
    if (t.kind === 'text') continue;
    if (t.name === 'numFmt' && t.kind !== 'close')
      custom.set(Number(attr(t.attrs, 'numFmtId')), attr(t.attrs, 'formatCode') ?? '');
    else if (t.name === 'cellXfs') inCells = t.kind === 'open';
    else if (t.name === 'xf' && inCells && t.kind !== 'close') {
      const id = Number(attr(t.attrs, 'numFmtId') ?? 0);
      const code = (custom.get(id) ?? '').replace(/"[^"]*"|\[[^\]]*\]|\\./g, '');
      out.push((id >= 14 && id <= 17) || id === 22 || /[dy]/i.test(code));
    }
  }
  return out;
}

/** Il numero di Excel come data "31/12/2026" (il 1900 di Excel ha un giorno in più: la base è il 30/12/1899). */
function excelDate(value: number): string {
  const d = new Date(Date.UTC(1899, 11, 30) + Math.floor(value) * 86_400_000);
  return d.toISOString().slice(0, 10).split('-').reverse().join('/');
}

function sheetRows(xml: string, strings: readonly string[], dates: readonly boolean[]): string[] {
  const rows: string[] = [];
  let row: string[] = [];
  let cell: { column: number; type: string | null; style: number; value: string } | null = null;
  let reading = false;
  for (const t of xmlTokens(xml)) {
    if (t.kind === 'text') {
      if (cell && reading) cell.value += decode(t.text);
      continue;
    }
    if (t.name === 'row') {
      if (t.kind === 'open') row = [];
      else if (t.kind === 'close') {
        const cells = Array.from(row, (c) => c ?? '');
        while (cells.length > 0 && cells.at(-1) === '') cells.pop();
        if (cells.length > 0) rows.push(cells.join(' | '));
      }
    } else if (t.name === 'c') {
      if (t.kind === 'open')
        cell = {
          column: columnOf(attr(t.attrs, 'r')) ?? row.length,
          type: attr(t.attrs, 't'),
          style: Number(attr(t.attrs, 's') ?? 0),
          value: '',
        };
      else if (t.kind === 'close' && cell) {
        const raw = cell.value.trim();
        let text = raw.replace(/\s+/g, ' ');
        if (raw !== '' && cell.type === 's') text = (strings[Number(raw)] ?? '').trim().replace(/\s+/g, ' ');
        else if (raw !== '' && cell.type === 'b') text = raw === '1' ? 'sì' : 'no';
        else if (raw !== '' && (cell.type === null || cell.type === 'n') && Number.isFinite(Number(raw)))
          text = dates[cell.style] ? excelDate(Number(raw)) : String(Number(raw));
        if (cell.column < MAX_COLUMNS) row[cell.column] = text;
        cell = null;
      }
    } else if (t.name === 'v' || t.name === 't') reading = t.kind === 'open';
  }
  return rows;
}

/** Testo di un foglio Excel: ogni foglio visibile con il suo nome, una riga per riga, le celle separate da " | ". */
export function xlsxText(bytes: Uint8Array, limits: { maxUnzippedBytes: number; maxChars: number }): string {
  const files = readZipEntries(bytes, limits.maxUnzippedBytes, (n) =>
    /^xl\/(workbook\.xml|_rels\/workbook\.xml\.rels|sharedStrings\.xml|styles\.xml|worksheets\/[^/]+\.xml)$/.test(
      n,
    ),
  );
  const read = (name: string) => files.get(name)?.toString('utf8');
  const workbook = read('xl/workbook.xml');
  if (!workbook) throw new Error('foglio Excel non valido');
  const targets = new Map<string, string>();
  for (const t of xmlTokens(read('xl/_rels/workbook.xml.rels') ?? ''))
    if (t.kind !== 'text' && t.name === 'Relationship' && t.kind !== 'close') {
      const target = attr(t.attrs, 'Target') ?? '';
      targets.set(attr(t.attrs, 'Id') ?? '', target.startsWith('/') ? target.slice(1) : `xl/${target}`);
    }
  const strings = sharedStrings(read('xl/sharedStrings.xml') ?? '');
  const dates = dateStyles(read('xl/styles.xml'));
  const parts: string[] = [];
  let chars = 0;
  let sheets = 0;
  for (const t of xmlTokens(workbook)) {
    if (t.kind === 'text' || t.kind === 'close' || t.name !== 'sheet') continue;
    // un foglio nascosto è un appunto di chi l'ha fatto, non materiale da usare
    if ((attr(t.attrs, 'state') ?? 'visible') !== 'visible') continue;
    const xml = read(targets.get(attr(t.attrs, 'id') ?? '') ?? '');
    if (!xml) continue;
    const rows = sheetRows(xml, strings, dates);
    if (rows.length === 0) continue;
    const text = `Foglio «${attr(t.attrs, 'name') ?? 'senza nome'}»\n${rows.join('\n')}`;
    parts.push(text);
    chars += text.length;
    if (++sheets >= MAX_SHEETS || chars > limits.maxChars) break;
  }
  return parts.join('\n\n');
}

/** Testo di una presentazione PowerPoint: una sezione per diapositiva. */
export function pptxText(bytes: Uint8Array, limits: { maxUnzippedBytes: number; maxChars: number }): string {
  const files = readZipEntries(bytes, limits.maxUnzippedBytes, (n) => /^ppt\/slides\/slide\d+\.xml$/.test(n));
  if (files.size === 0) throw new Error('presentazione non valida');
  const number = (n: string) => Number(/slide(\d+)\.xml$/.exec(n)?.[1] ?? 0);
  const parts: string[] = [];
  let chars = 0;
  for (const [i, name] of [...files.keys()].sort((a, b) => number(a) - number(b)).entries()) {
    const lines: string[] = [];
    let line = '';
    let reading = false;
    for (const t of xmlTokens(files.get(name)?.toString('utf8') ?? '')) {
      if (t.kind === 'text') {
        if (reading) line += decode(t.text);
      } else if (t.name === 't') reading = t.kind === 'open';
      else if (t.name === 'p' && t.kind === 'close') {
        if (line.trim()) lines.push(line.trim());
        line = '';
      }
    }
    if (lines.length === 0) continue;
    const text = `Diapositiva ${i + 1}\n${lines.join('\n')}`;
    parts.push(text);
    chars += text.length;
    if (chars > limits.maxChars) break;
  }
  return parts.join('\n\n');
}
