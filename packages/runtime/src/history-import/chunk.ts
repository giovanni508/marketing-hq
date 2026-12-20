import { HISTORY_IMPORT_LIMITS } from '@hq/core';

/**
 * Spezza il testo in pezzi da leggere, ognuno di al massimo `maxChars` caratteri (60.000), a capo riga: una chat
 * non si taglia a metà di un messaggio, e un solo rigo più lungo del tetto si divide a pezzi di lunghezza fissa.
 */
export function chunkText(text: string, maxChars: number = HISTORY_IMPORT_LIMITS.maxCharsPerChunk): string[] {
  const out: string[] = [];
  let cur: string[] = [];
  let len = 0;
  const flush = () => {
    if (cur.length > 0) out.push(cur.join('\n'));
    cur = [];
    len = 0;
  };
  for (const line of text.split('\n')) {
    if (line.length > maxChars) {
      flush();
      for (let i = 0; i < line.length; i += maxChars) out.push(line.slice(i, i + maxChars));
      continue;
    }
    if (len + line.length + 1 > maxChars) flush();
    cur.push(line);
    len += line.length + 1;
  }
  flush();
  return out.filter((c) => c.trim() !== '');
}
