/**
 * Diff testuale per riga (unificato, stile `diff -u`, intestazioni `--- originale` / `+++ modificato`) e misure
 * di quanto una bozza è stata modificata. È il formato di `Draft.diff` e `Feedback.diff`: lo calcola il DataStore
 * quando una bozza viene approvata con modifiche, e lo stesso codice è disponibile al frontend (@hq/core/browser).
 */

type Op = { t: ' ' | '-' | '+'; line: string };

function splitLines(s: string): string[] {
  if (s === '') return [];
  return s.replace(/\r\n?/g, '\n').split('\n');
}

/** LCS per righe (programmazione dinamica; i testi delle bozze sono corti). Oltre il limite si ricade su un diff grossolano. */
function lineOps(a: string[], b: string[]): Op[] {
  // taglia prefisso e suffisso comuni: nelle modifiche reali è la quasi totalità del testo
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA--;
    endB--;
  }
  const head: Op[] = a.slice(0, start).map((line) => ({ t: ' ', line }));
  const tail: Op[] = a.slice(endA).map((line) => ({ t: ' ', line }));
  const x = a.slice(start, endA);
  const y = b.slice(start, endB);
  let mid: Op[];
  if (x.length * y.length > 4_000_000) {
    mid = [...x.map((line): Op => ({ t: '-', line })), ...y.map((line): Op => ({ t: '+', line }))];
  } else {
    const n = x.length;
    const m = y.length;
    const lcs: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
    for (let i = n - 1; i >= 0; i--)
      for (let j = m - 1; j >= 0; j--)
        (lcs[i] as number[])[j] =
          x[i] === y[j]
            ? ((lcs[i + 1] as number[])[j + 1] as number) + 1
            : Math.max((lcs[i + 1] as number[])[j] as number, (lcs[i] as number[])[j + 1] as number);
    mid = [];
    let i = 0;
    let j = 0;
    while (i < n && j < m) {
      if (x[i] === y[j]) {
        mid.push({ t: ' ', line: x[i] as string });
        i++;
        j++;
      } else if (((lcs[i + 1] as number[])[j] as number) >= ((lcs[i] as number[])[j + 1] as number)) {
        mid.push({ t: '-', line: x[i++] as string });
      } else mid.push({ t: '+', line: y[j++] as string });
    }
    while (i < n) mid.push({ t: '-', line: x[i++] as string });
    while (j < m) mid.push({ t: '+', line: y[j++] as string });
  }
  return [...head, ...mid, ...tail];
}

export interface DiffStats {
  addedLines: number;
  removedLines: number;
  unchangedLines: number;
  /** 0 = identico, 1 = completamente riscritto (righe cambiate / righe totali del confronto). */
  editRatio: number;
}

export interface TextDiff {
  /** Diff unificato; stringa vuota se i testi sono uguali. */
  unified: string;
  stats: DiffStats;
}

/** Diff unificato (stile `diff -u`) tra due testi, con 3 righe di contesto. */
export function diffText(
  original: string,
  edited: string,
  options: { context?: number; originalLabel?: string; editedLabel?: string } = {},
): TextDiff {
  const context = options.context ?? 3;
  const ops = lineOps(splitLines(original), splitLines(edited));
  const added = ops.filter((o) => o.t === '+').length;
  const removed = ops.filter((o) => o.t === '-').length;
  const unchanged = ops.length - added - removed;
  const stats: DiffStats = {
    addedLines: added,
    removedLines: removed,
    unchangedLines: unchanged,
    editRatio:
      ops.length === 0
        ? 0
        : Math.min(1, Math.max(added, removed) / Math.max(1, unchanged + Math.max(added, removed))),
  };
  if (added === 0 && removed === 0) return { unified: '', stats };

  // raggruppa le modifiche in "hunk" con il contesto
  const changeIdx = ops.flatMap((o, i) => (o.t === ' ' ? [] : [i]));
  const hunks: Array<[number, number]> = [];
  for (const idx of changeIdx) {
    const from = Math.max(0, idx - context);
    const to = Math.min(ops.length - 1, idx + context);
    const last = hunks[hunks.length - 1];
    if (last && from <= last[1] + 1) last[1] = Math.max(last[1], to);
    else hunks.push([from, to]);
  }
  const out: string[] = [
    `--- ${options.originalLabel ?? 'originale'}`,
    `+++ ${options.editedLabel ?? 'modificato'}`,
  ];
  let oldLine = 1;
  let newLine = 1;
  let cursor = 0;
  for (const [from, to] of hunks) {
    for (; cursor < from; cursor++) {
      const o = ops[cursor] as Op;
      if (o.t !== '+') oldLine++;
      if (o.t !== '-') newLine++;
    }
    const slice = ops.slice(from, to + 1);
    const oldCount = slice.filter((o) => o.t !== '+').length;
    const newCount = slice.filter((o) => o.t !== '-').length;
    out.push(
      `@@ -${oldCount === 0 ? oldLine - 1 : oldLine},${oldCount} +${newCount === 0 ? newLine - 1 : newLine},${newCount} @@`,
    );
    for (const o of slice) out.push(`${o.t}${o.line}`);
    for (; cursor <= to; cursor++) {
      const o = ops[cursor] as Op;
      if (o.t !== '+') oldLine++;
      if (o.t !== '-') newLine++;
    }
  }
  return { unified: `${out.join('\n')}\n`, stats };
}

function sortKeys(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(sortKeys);
  if (v && typeof v === 'object')
    return Object.fromEntries(
      Object.entries(v as Record<string, unknown>)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([k, val]) => [k, sortKeys(val)]),
    );
  return v;
}

/** Testo confrontabile di un payload: le stringhe restano com'erano, il resto è JSON con chiavi ordinate e indentato. */
export function payloadToText(payload: unknown): string {
  if (typeof payload === 'string') return payload;
  if (payload === null || payload === undefined) return '';
  return JSON.stringify(sortKeys(payload), null, 2);
}

/** Diff tra due payload di bozza (testo o JSON). */
export function diffPayloads(original: unknown, edited: unknown): TextDiff {
  return diffText(payloadToText(original), payloadToText(edited));
}
