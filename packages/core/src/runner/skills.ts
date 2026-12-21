import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

/**
 * Skill nelle run della versione web (decisione 479). Le run partono con `--disable-slash-commands`, quindi Claude Code
 * non carica le skill di progetto: il runner inserisce nel prompt di sistema il testo di `SKILL.md` delle skill
 * dichiarate nel manifest (`skills`), con un limite di dimensione. I file di `references/` non entrano: l'agente li
 * legge con Read nelle run che preparano bozze, se gli servono.
 */
export interface SkillSource {
  /** Testo di `SKILL.md` della skill, o null se non c'è. */
  read(name: string): Promise<string | null>;
}

/** Caratteri massimi per skill e in totale (oltre si tronca, e lo si dice). */
export const SKILL_TEXT_MAX = 12_000;
export const SKILLS_TOTAL_MAX = 24_000;

const SKILL_NAME = /^[a-z0-9][a-z0-9-]{0,119}$/;

/** Skill dalla cartella `.claude/skills` del computer (una sottocartella per skill con `SKILL.md`). */
export function fsSkillSource(dir: string): SkillSource {
  return {
    async read(name) {
      if (!SKILL_NAME.test(name)) return null;
      try {
        return await readFile(join(/* turbopackIgnore: true */ dir, name, 'SKILL.md'), 'utf8');
      } catch {
        return null;
      }
    },
  };
}

/** Toglie il frontmatter YAML iniziale (nome e descrizione servono a Claude Code, non all'agente). */
function stripFrontmatter(text: string): string {
  const t = text.replace(/^\uFEFF/, '');
  if (!t.startsWith('---')) return t;
  const end = t.indexOf('\n---', 3);
  return end < 0 ? t : t.slice(end + 4).replace(/^\r?\n/, '');
}

/**
 * Sezione «Skill» del prompt di sistema: il testo delle skill dichiarate, nell'ordine del manifest, ognuna entro
 * `SKILL_TEXT_MAX` caratteri e tutte entro `SKILLS_TOTAL_MAX`. Le skill mancanti sul computer si elencano (la run
 * prosegue: il prompt dell'agente resta la fonte delle regole). Null se il manifest non ne dichiara.
 */
export async function renderSkillsSection(
  names: readonly string[] | undefined,
  source: SkillSource | undefined,
): Promise<{ text: string | null; missing: string[]; clipped: string[] }> {
  const list = [...new Set(names ?? [])];
  if (list.length === 0 || !source) return { text: null, missing: source ? [] : list, clipped: [] };
  const parts: string[] = [];
  const missing: string[] = [];
  const clipped: string[] = [];
  let total = 0;
  for (const name of list) {
    const raw = await source.read(name).catch(() => null);
    if (raw == null || raw.trim() === '') {
      missing.push(name);
      continue;
    }
    let body = stripFrontmatter(raw).trim();
    const room = Math.min(SKILL_TEXT_MAX, SKILLS_TOTAL_MAX - total);
    if (room <= 200) {
      clipped.push(name);
      continue;
    }
    if (body.length > room) {
      body = `${body.slice(0, room)}\n\n[… skill tagliata a ${room} caratteri: i dettagli sono in .claude/skills/${name}/references/]`;
      clipped.push(name);
    }
    total += body.length;
    parts.push(`### Skill \`${name}\`\n\n${body}`);
  }
  if (parts.length === 0) return { text: null, missing, clipped };
  return {
    text: [
      '## Skill di questa run',
      'Procedure di progetto dichiarate nel tuo manifest (testo fidato di HQ Lab). Valgono insieme al tuo prompt; se una regola della guardia o del prompt è più stretta, vale quella.',
      ...parts,
    ].join('\n\n'),
    missing,
    clipped,
  };
}
