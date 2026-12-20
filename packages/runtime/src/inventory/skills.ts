import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { sanitizeInventoryText } from '@hq/core';

/** Quanto si legge di un `SKILL.md`: basta l'intestazione (nome e descrizione), mai il corpo. */
const HEAD_BYTES = 8192;

export interface SkillHead {
  name: string | null;
  description: string | null;
}

/**
 * Legge solo il frontmatter (`name`, `description`) di una skill. Il corpo non viene mai restituito: l'inventario
 * contiene metadati, non contenuti (decisione 252). Supporta valori su una riga, tra virgolette e blocchi `>`/`|`.
 */
export function parseSkillFrontmatter(text: string): SkillHead {
  const m = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text.replace(/^\uFEFF/, ''));
  if (!m?.[1]) return { name: null, description: null };
  const lines = m[1].split(/\r?\n/);
  const out: Record<string, string> = {};
  for (let i = 0; i < lines.length; i++) {
    const kv = /^([A-Za-z_-]+):\s*(.*)$/.exec(lines[i] ?? '');
    if (!kv?.[1]) continue;
    const key = kv[1];
    let value = (kv[2] ?? '').trim();
    if (/^[>|][+-]?$/.test(value)) {
      const parts: string[] = [];
      while (i + 1 < lines.length && /^\s+\S/.test(lines[i + 1] ?? '')) parts.push((lines[++i] ?? '').trim());
      value = parts.join(' ');
    } else if (value === '' && /^\s+\S/.test(lines[i + 1] ?? '')) {
      const parts: string[] = [];
      while (i + 1 < lines.length && /^\s+\S/.test(lines[i + 1] ?? '')) parts.push((lines[++i] ?? '').trim());
      value = parts.join(' ');
    }
    value = value.replace(/^(['"])(.*)\1$/, '$2');
    out[key] = value;
  }
  return { name: out.name?.trim() || null, description: sanitizeInventoryText(out.description ?? null) };
}

export interface FoundSkill {
  name: string;
  description: string | null;
}

/** Elenca `<dir>/<skill>/SKILL.md` (un livello). Cartella assente o illeggibile = nessuna skill, mai un errore. */
export function readSkillsDir(dir: string): FoundSkill[] {
  const out: FoundSkill[] = [];
  let entries: string[];
  try {
    if (!existsSync(dir) || !statSync(dir).isDirectory()) return out;
    entries = readdirSync(dir);
  } catch {
    return out;
  }
  for (const entry of entries.sort()) {
    const file = join(dir, entry, 'SKILL.md');
    try {
      const buf = readFileSync(file).subarray(0, HEAD_BYTES).toString('utf8');
      const head = parseSkillFrontmatter(buf);
      const name = sanitizeInventoryText(head.name ?? entry);
      if (name) out.push({ name: name.slice(0, 120), description: head.description });
    } catch {
      /* non è una skill */
    }
  }
  return out;
}
