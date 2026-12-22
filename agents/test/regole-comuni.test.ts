import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { AGENT_CATALOG } from '@hq/core';
import { describe, expect, it } from 'vitest';

/**
 * `agents/_shared/regole-comuni.md` è copiato a mano in fondo a ogni `prompt.md` (nessun codice lo aggiunge): qui le
 * copie si confrontano parola per parola, così una correzione non resta a metà (decisione 495).
 */
const AGENTS_DIR = join(dirname(fileURLToPath(import.meta.url)), '..');
const TITOLO = '## Regole fisse di HQ Lab';
const SLUGS = AGENT_CATALOG.map((a) => a.slug);
const REGOLE = readFileSync(join(AGENTS_DIR, '_shared', 'regole-comuni.md'), 'utf8');
const promptOf = (slug: string) => readFileSync(join(AGENTS_DIR, slug, 'prompt.md'), 'utf8');

/** Prima parola diversa tra due testi, con un po' di contesto (null = uguali). */
function differenza(copia: string, fonte: string): string | null {
  if (copia === fonte) return null;
  const a = copia.split(/(\s+)/);
  const b = fonte.split(/(\s+)/);
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  const vicino = (x: string[]) => JSON.stringify(x.slice(Math.max(0, i - 8), i + 8).join(''));
  return `copia ${vicino(a)} · fonte ${vicino(b)}`;
}

describe('Regole comuni: una fonte, 19 copie', () => {
  it('ogni prompt finisce con la copia esatta di regole-comuni.md, una volta sola', () => {
    expect(SLUGS).toHaveLength(19);
    expect(REGOLE.startsWith(TITOLO)).toBe(true);
    expect(REGOLE).not.toContain('\r');
    const diverse: string[] = [];
    for (const slug of SLUGS) {
      const testo = promptOf(slug);
      expect(testo.split(TITOLO), `${slug}: titolo assente o doppio`).toHaveLength(2);
      const d = differenza(testo.slice(testo.indexOf(TITOLO)), REGOLE);
      if (d) diverse.push(`${slug}: ${d}`);
    }
    expect(diverse, 'aggiorna le copie: la fonte è agents/_shared/regole-comuni.md').toEqual([]);
  });

  it('numeri in ordine, e chi cita «regola 4» trova la regola su numeri e fatti', () => {
    const titoli = [...REGOLE.matchAll(/^(\d+)\. \*\*(.+?)\*\*/gm)].map((m) => [Number(m[1]), m[2]]);
    expect(titoli.map(([n]) => n)).toEqual(titoli.map((_, i) => i + 1));
    expect(titoli[3]?.[1]).toMatch(/Numeri e fatti/);
    for (const slug of SLUGS) {
      const proprio = promptOf(slug).split(TITOLO)[0] ?? '';
      for (const m of proprio.matchAll(/regol[ae] (?:comune |fissa )?(\d+)/gi))
        expect(m[1], `${slug}: «${m[0]}»`).toBe('4');
    }
  });

  it('la regola 4 copre conti, esclusioni e pagine web', () => {
    const quarta = /^4\. .*$/m.exec(REGOLE)?.[0] ?? '';
    expect(quarta).toMatch(/svolgi il conto passo per passo.*anche quando ti viene chiesto solo il numero/);
    expect(quarta).toMatch(/\*\*non\*\* è compreso.*è un'affermazione e vuole una fonte/);
    expect(quarta).toMatch(/ogni pagina che hai usato va in `sources`.*indirizzo completo.*data di lettura/);
  });
});
